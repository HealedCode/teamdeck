import { app } from 'electron'
import { getSettings } from './settings'
import { existsSync } from 'fs'
import { readdir, readFile, rename } from 'fs/promises'
import { writeJson } from './fileStore'
import { allSessions } from './sessionIndex'
import { tuckedAway } from './chatStore'
import { homedir } from 'os'
import { basename, join, resolve, sep } from 'path'
import type { ProjectInfo } from '../shared/types'

/**
 * The sidebar lists the folders where the person has used Claude Code (from its own session
 * history, the same data `/resume` reads), plus folders they added with "Open folder…".
 * TEAMDECK_ROOT, when set, also lists every subfolder of that folder.
 */

interface Store {
  /** Folders added by hand, kept even before they have a session. */
  added: { path: string; at: number }[]
  /** Folders removed from the list; a new session in one brings it back. */
  hidden: { path: string; at: number }[]
}

const storeFile = (): string => join(app.getPath('userData'), 'projects.json')

async function readStore(): Promise<Store> {
  try {
    const data = JSON.parse(await readFile(storeFile(), 'utf8'))
    return {
      added: Array.isArray(data.added) ? data.added : [],
      hidden: Array.isArray(data.hidden) ? data.hidden : []
    }
  } catch {
    // An unreadable file is set aside rather than overwritten by the next save.
    if (existsSync(storeFile())) await rename(storeFile(), `${storeFile()}.broken`).catch(() => {})
    return { added: [], hidden: [] }
  }
}

async function writeStore(store: Store): Promise<void> {
  await writeJson(storeFile(), store)
}

/** Windows paths compare without case and trailing slashes. */
function key(path: string): string {
  const p = resolve(path).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? p.toLowerCase() : p
}

function displayName(path: string): string {
  return key(path) === key(homedir()) ? 'Home folder' : basename(path) || path
}

function displayPath(path: string): string {
  const home = resolve(homedir())
  const k = key(path)
  // The home folder itself shows in full: a bare "~" explains nothing.
  const inHome = k.startsWith(key(home) + sep)
  return inHome ? `~${resolve(path).slice(home.length)}` : resolve(path)
}

export async function listProjects(): Promise<ProjectInfo[]> {
  const store = await readStore()
  const byKey = new Map<string, ProjectInfo>()
  const add = (path: string, lastActive: number, added: boolean, chats: number): void => {
    const k = key(path)
    const prev = byKey.get(k)
    if (prev) {
      prev.lastActive = Math.max(prev.lastActive, lastActive)
      prev.added ||= added
      prev.chats += chats
    } else {
      byKey.set(k, {
        name: displayName(path),
        path: resolve(path),
        displayPath: displayPath(path),
        chats,
        lastActive,
        added
      })
    }
  }

  const sessions = await allSessions()
  const away = await tuckedAway()
  for (const s of sessions)
    if (s.cwd) add(s.cwd, s.lastModified, false, away.has(s.sessionId) ? 0 : 1)
  for (const a of store.added) add(a.path, a.at, true, 0)

  const root = getSettings().projectsRoot || process.env.TEAMDECK_ROOT
  if (root) {
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const e of entries)
      if (e.isDirectory() && !e.name.startsWith('.')) add(join(root, e.name), 0, false, 0)
  }

  const hidden = new Map(store.hidden.map((h) => [key(h.path), h.at]))
  const list = [...byKey.entries()]
    .filter(([k, p]) => existsSync(p.path) && !(hidden.has(k) && p.lastActive <= hidden.get(k)!))
    .map(([, p]) => p)
  for (const p of list) {
    const parent = await worktreeParent(p.path)
    if (parent) p.parent = parent
  }
  return list.sort((a, b) => b.lastActive - a.lastActive || a.name.localeCompare(b.name))
}

/**
 * A git worktree has a .git file, not a folder, pointing at <main repo>/.git/worktrees/<name>.
 * Such a project is shown inside its main repository instead of as a project of its own.
 */
async function worktreeParent(path: string): Promise<string | undefined> {
  try {
    const text = await readFile(join(path, '.git'), 'utf8')
    const m = /^gitdir:\s*(.+)$/m.exec(text)
    if (!m) return undefined
    const gitdir = resolve(path, m[1].trim())
    const at = gitdir.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/')
    return at > 0 ? resolve(gitdir.slice(0, at)) : undefined
  } catch {
    return undefined
  }
}

export async function addProject(path: string): Promise<void> {
  const store = await readStore()
  const k = key(path)
  store.hidden = store.hidden.filter((h) => key(h.path) !== k)
  store.added = [
    ...store.added.filter((a) => key(a.path) !== k),
    { path: resolve(path), at: Date.now() }
  ]
  await writeStore(store)
}

export async function removeProject(path: string): Promise<void> {
  const store = await readStore()
  const k = key(path)
  store.added = store.added.filter((a) => key(a.path) !== k)
  store.hidden = [
    ...store.hidden.filter((h) => key(h.path) !== k),
    { path: resolve(path), at: Date.now() }
  ]
  await writeStore(store)
}
