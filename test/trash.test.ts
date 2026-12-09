import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The recycle bin, chat marks and the session list are replaced; files are real, in a temp folder.
const binned: string[] = []
const marks = { pinned: {} as Record<string, boolean> }
vi.mock('electron', () => ({
  shell: { trashItem: async (p: string) => void binned.push(p) },
  app: { getPath: () => tmpdir() }
}))
vi.mock('../src/main/chatMeta', () => ({
  getMeta: () => ({ pinned: marks.pinned, archived: {}, forks: {} }),
  forget: () => {},
  setArchived: () => {}
}))
vi.mock('../src/main/sessionIndex', () => ({
  allSessions: async () => [],
  invalidateSessions: () => {},
  claudeDir: () => process.env.CLAUDE_CONFIG_DIR,
  projectsRoot: () => join(process.env.CLAUDE_CONFIG_DIR!, 'projects')
}))

const { trash } = await import('../src/main/chatStore')
const { forgetPaths } = await import('../src/main/chatStats')

let root: string
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const file = (): string => join(root, 'projects', 'C--work-my-app', `${ID}.jsonl`)

/** A chat file last changed this many minutes ago. */
function chat(minutesAgo: number): number {
  mkdirSync(join(root, 'projects', 'C--work-my-app'), { recursive: true })
  writeFileSync(file(), '{"type":"user"}\n')
  const t = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(file(), t, t)
  return t.getTime()
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'trash-'))
  process.env.CLAUDE_CONFIG_DIR = root
  binned.length = 0
  marks.pinned = {}
  forgetPaths()
})
afterEach(() => {
  delete process.env.CLAUDE_CONFIG_DIR
  rmSync(root, { recursive: true, force: true })
})

const closed = (): boolean => false

describe('trash', () => {
  it('moves an old chat to the recycle bin', async () => {
    chat(60)
    const r = await trash([ID], closed)
    expect(r.trashed).toEqual([ID])
    expect(binned).toContain(file())
  })

  it('keeps a chat changed a moment ago by something else, and says it can be forced', async () => {
    chat(2)
    const r = await trash([ID], closed)
    expect(r.trashed).toEqual([])
    expect(r.kept[0]).toMatchObject({ sessionId: ID, canForce: true })
    expect(binned).toEqual([])
  })

  it('moves a chat whose last change was this app closing its tab', async () => {
    const mtime = chat(1)
    const r = await trash([ID], closed, { ownWrite: () => mtime })
    expect(r.trashed).toEqual([ID])
  })

  it('moves a freshly changed chat when the person insists', async () => {
    chat(1)
    const r = await trash([ID], closed, { force: true })
    expect(r.trashed).toEqual([ID])
  })

  it('never moves a pinned or an open chat, forced or not', async () => {
    chat(60)
    marks.pinned = { [ID]: true }
    expect((await trash([ID], closed, { force: true })).kept[0].reason).toBe('pinned')
    marks.pinned = {}
    expect((await trash([ID], () => true, { force: true })).kept[0].reason).toBe('open in a tab')
    expect(binned).toEqual([])
  })
})
