import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'

// A throwaway folder stands in for the home folder, userData and the projects on disk.
const env = vi.hoisted(() => ({
  root: '',
  sessions: [] as Partial<SDKSessionInfo>[],
  away: new Set<string>()
}))
env.root = resolve(mkdtempSync(join(tmpdir(), 'teamdeck-projects-')))

vi.mock('electron', () => ({ app: { getPath: () => join(env.root, 'userData') } }))
vi.mock('os', async (importOriginal) => {
  const os = await importOriginal<typeof import('os')>()
  return { ...os, homedir: () => env.root }
})
vi.mock('../src/main/sessionIndex', () => ({ allSessions: async () => env.sessions }))
vi.mock('../src/main/chatStore', () => ({ tuckedAway: async () => env.away }))

import { addProject, listProjects, removeProject } from '../src/main/projects'

const dir = (...parts: string[]): string => {
  const p = join(env.root, ...parts)
  mkdirSync(p, { recursive: true })
  return p
}

let n = 0
const chat = (cwd: string, lastModified: number): Partial<SDKSessionInfo> => ({
  sessionId: `s${++n}`,
  summary: 'chat',
  lastModified,
  cwd
})

const byName = async (name: string): Promise<Awaited<ReturnType<typeof listProjects>>[number]> =>
  (await listProjects()).find((p) => p.name === name)!

beforeEach(() => {
  rmSync(env.root, { recursive: true, force: true })
  dir('userData')
  env.sessions = []
  env.away = new Set()
  delete process.env.TEAMDECK_ROOT
})

afterAll(() => {
  rmSync(env.root, { recursive: true, force: true })
})

describe('listProjects', () => {
  it('lists the folders chats ran in, newest first, with the home folder shortened', async () => {
    const app = dir('code', 'my-app')
    const site = dir('code', 'my-site')
    env.sessions = [chat(app, 100), chat(site, 300)]
    const list = await listProjects()
    expect(list.map((p) => p.name)).toEqual(['my-site', 'my-app'])
    expect(list[1]).toEqual({
      name: 'my-app',
      path: resolve(app),
      displayPath: join('~', 'code', 'my-app'),
      chats: 1,
      lastActive: 100,
      added: false
    })
  })

  it('merges spellings of one folder and counts its chats', async () => {
    const app = dir('my-app')
    env.sessions = [chat(app, 100), chat(`${app}/`, 400), chat(`${app}//`, 200)]
    if (process.platform === 'win32') env.sessions.push(chat(app.toUpperCase(), 50))
    const list = await listProjects()
    expect(list).toHaveLength(1)
    expect(list[0].chats).toBe(env.sessions.length)
    expect(list[0].lastActive).toBe(400)
  })

  it('does not count chats tucked away', async () => {
    const app = dir('my-app')
    env.sessions = [chat(app, 1), chat(app, 2)]
    env.away = new Set([env.sessions[0].sessionId!])
    expect((await byName('my-app')).chats).toBe(1)
  })

  it('leaves out folders that no longer exist and chats without a folder', async () => {
    env.sessions = [chat(join(env.root, 'gone'), 1), { sessionId: 'x', lastModified: 2 }]
    expect(await listProjects()).toEqual([])
  })

  it('names the home folder and shows it in full', async () => {
    env.sessions = [chat(env.root, 1)]
    const [home] = await listProjects()
    expect(home.name).toBe('Home folder')
    expect(home.displayPath).toBe(env.root)
  })

  it('shows a path outside the home folder in full', async () => {
    const outside = resolve(mkdtempSync(join(tmpdir(), 'teamdeck-outside-')))
    try {
      env.sessions = [chat(outside, 1)]
      expect((await listProjects())[0].displayPath).toBe(outside)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('sorts equally recent folders by name', async () => {
    env.sessions = [chat(dir('b-app'), 5), chat(dir('a-app'), 5)]
    expect((await listProjects()).map((p) => p.name)).toEqual(['a-app', 'b-app'])
  })

  it('lists the subfolders of TEAMDECK_ROOT, skipping hidden ones', async () => {
    const root = dir('work')
    dir('work', 'my-app')
    dir('work', '.cache')
    writeFileSync(join(root, 'notes.txt'), '')
    process.env.TEAMDECK_ROOT = root
    expect((await listProjects()).map((p) => p.name)).toEqual(['my-app'])
  })
})

describe('worktrees', () => {
  it('gives a git worktree its main repository as parent', async () => {
    const main = dir('my-app')
    dir('my-app', '.git', 'worktrees', 'feature')
    const wt = dir('my-app-feature')
    writeFileSync(join(wt, '.git'), `gitdir: ${join(main, '.git', 'worktrees', 'feature')}\n`)
    env.sessions = [chat(main, 1), chat(wt, 2)]
    expect((await byName('my-app-feature')).parent).toBe(resolve(main))
    expect((await byName('my-app')).parent).toBeUndefined()
  })

  it('resolves a relative gitdir from the worktree folder', async () => {
    const wt = dir('nested', 'wt')
    writeFileSync(join(wt, '.git'), 'gitdir: ../../my-app/.git/worktrees/wt')
    env.sessions = [chat(wt, 1)]
    expect((await byName('wt')).parent).toBe(resolve(env.root, 'my-app'))
  })

  it('gives no parent for a submodule or a malformed .git file', async () => {
    const sub = dir('sub')
    writeFileSync(
      join(sub, '.git'),
      `gitdir: ${join(env.root, 'my-app', '.git', 'modules', 'sub')}`
    )
    const odd = dir('odd')
    writeFileSync(join(odd, '.git'), 'not a git file')
    env.sessions = [chat(sub, 1), chat(odd, 2)]
    const list = await listProjects()
    expect(list.map((p) => p.parent)).toEqual([undefined, undefined])
  })
})

describe('addProject / removeProject', () => {
  it('keeps a folder added by hand, then hides it until a newer chat', async () => {
    const app = dir('my-app')
    await addProject(app)
    expect(await byName('my-app')).toMatchObject({ added: true, chats: 0 })

    await removeProject(`${app}/`)
    expect(await listProjects()).toEqual([])

    env.sessions = [chat(app, Date.now() + 60_000)]
    expect(await byName('my-app')).toMatchObject({ added: false, chats: 1 })
  })

  it('sets an unreadable store aside instead of failing', async () => {
    writeFileSync(join(env.root, 'userData', 'projects.json'), '{ broken')
    expect(await listProjects()).toEqual([])
    await addProject(dir('my-app'))
    expect((await listProjects()).map((p) => p.name)).toEqual(['my-app'])
  })
})
