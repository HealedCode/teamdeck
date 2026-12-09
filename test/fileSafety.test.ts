import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  shell: { trashItem: async () => {} },
  app: { getPath: () => tmpdir() }
}))
vi.mock('../src/main/projects', () => ({ listProjects: async () => [] }))

const { saveNote } = await import('../src/main/memory')
const { readOwnJson } = await import('../src/main/fileStore')

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'files-'))
  process.env.CLAUDE_CONFIG_DIR = root
})
afterEach(() => {
  delete process.env.CLAUDE_CONFIG_DIR
  rmSync(root, { recursive: true, force: true })
})

describe('memory notes are saved safely', () => {
  const key = 'C--work-my-app'
  const dir = (): string => join(root, 'projects', key, 'memory')

  it('keeps Windows line endings of a note that had them', async () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'a.md'), 'line one\r\nline two\r\n')
    await saveNote(key, 'a.md', 'line one\nline two\nline three\n', 0)
    expect(readFileSync(join(dir(), 'a.md'), 'utf8')).toBe('line one\r\nline two\r\nline three\r\n')
  })

  it('writes through a link to the file it points to', async () => {
    mkdirSync(dir(), { recursive: true })
    const real = join(root, 'real.md')
    writeFileSync(real, 'old')
    try {
      symlinkSync(real, join(dir(), 'b.md'))
    } catch {
      return // Creating links needs Developer Mode on Windows; nothing to check then.
    }
    await saveNote(key, 'b.md', 'new', 0)
    expect(readFileSync(real, 'utf8')).toBe('new')
  })
})

describe('readOwnJson', () => {
  it('reads a good file and gives null for a missing one', () => {
    writeFileSync(join(root, 'ok.json'), '{"a":1}')
    expect(readOwnJson(join(root, 'ok.json'))).toEqual({ a: 1 })
    expect(readOwnJson(join(root, 'missing.json'))).toBeNull()
  })

  it('keeps a broken file aside instead of losing it', () => {
    writeFileSync(join(root, 'settings.json'), '{ broken')
    expect(readOwnJson(join(root, 'settings.json'))).toBeNull()
    const kept = readdirSync(root).filter((f) => f.startsWith('settings.json.unreadable-'))
    expect(kept).toHaveLength(1)
    expect(existsSync(join(root, 'settings.json'))).toBe(true)
  })
})
