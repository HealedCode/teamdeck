import { shell } from 'electron'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { mkdir, readFile, realpath, rename, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import type { MemoryNote, MemoryPlace } from '../shared/types'
import { listProjects } from './projects'
import { claudeDir, projectsRoot } from './sessionIndex'

/**
 * Claude Code's memory: personal instructions in ~/.claude/CLAUDE.md, a project's CLAUDE.md,
 * and the notes Claude keeps by itself per project folder in
 * ~/.claude/projects/<folder>/memory/ (MEMORY.md is their index, loaded into every chat).
 */

/** Claude Code names a project's folder after its path, non-alphanumerics as "-". */
const folderKey = (path: string): string => path.replace(/[^a-zA-Z0-9]/g, '-')

/** Project folders by key, filled each time the places are listed. */
const knownPaths = new Map<string, string>()

const memoryDir = (key: string): string => join(projectsRoot(), key, 'memory')

/** Only plain .md names inside the memory folder; nothing can reach outside it. */
function notePath(key: string, file: string): string {
  if (!/^[\w.-]+$/.test(key) || key.startsWith('.')) throw new Error('Bad project folder')
  if (!/^[\w.-]+\.md$/.test(file) || file.startsWith('.')) throw new Error('Bad note name')
  return join(memoryDir(key), file)
}

const mtime = (path: string): number => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * Saves a text file safely: through a link to the file it points to (a CLAUDE.md may link to
 * AGENTS.md), with the line endings the file already had, via a temporary file and a rename
 * (review 2, 12).
 */
async function writeText(path: string, text: string): Promise<void> {
  let real = path
  let crlf = false
  try {
    real = await realpath(path)
    crlf = (await readFile(real, 'utf8')).includes('\r\n')
  } catch {
    // A new file: written as it is.
  }
  const body = crlf ? text.replace(/\r?\n/g, '\r\n') : text
  const temp = `${real}.${process.pid}.tmp`
  await writeFile(temp, body)
  await rename(temp, real)
}

/** The global CLAUDE.md, and every project that has notes or a CLAUDE.md. */
export async function memoryPlaces(): Promise<MemoryPlace[]> {
  const projects = await listProjects()
  const byKey = new Map(projects.map((p) => [folderKey(p.path), p]))
  for (const p of projects) knownPaths.set(folderKey(p.path), p.path)
  const places: MemoryPlace[] = []
  const globalMd = join(claudeDir(), 'CLAUDE.md')
  places.push({
    key: '',
    name: 'All projects',
    path: null,
    claudeMd: globalMd,
    hasClaudeMd: existsSync(globalMd),
    notes: 0
  })
  const keys = new Set<string>()
  try {
    for (const key of readdirSync(projectsRoot())) if (existsSync(memoryDir(key))) keys.add(key)
  } catch {
    // No projects folder yet.
  }
  for (const p of projects) if (existsSync(join(p.path, 'CLAUDE.md'))) keys.add(folderKey(p.path))
  for (const key of keys) {
    const p = byKey.get(key)
    let notes = 0
    try {
      notes = readdirSync(memoryDir(key)).filter(
        (f) => f.endsWith('.md') && f !== 'MEMORY.md'
      ).length
    } catch {
      // No notes yet.
    }
    const claudeMd = p ? join(p.path, 'CLAUDE.md') : null
    places.push({
      key,
      // A folder no longer in the list: its key without the drive and home part.
      name: p?.name ?? key.replace(/^[A-Za-z]--Users-[^-]+-/, ''),
      path: p?.path ?? null,
      claudeMd,
      hasClaudeMd: !!claudeMd && existsSync(claudeMd),
      notes
    })
  }
  return places.sort((a, b) =>
    a.key === '' ? -1 : b.key === '' ? 1 : b.notes - a.notes || a.name.localeCompare(b.name)
  )
}

/** name, description and type from a note's frontmatter. */
function frontmatter(text: string): {
  name?: string
  description?: string
  type?: string
  body: string
} {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { body: text }
  const field = (k: string): string | undefined =>
    new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm').exec(m[1])?.[1].trim()
  return {
    name: field('name'),
    description: field('description'),
    type: field('type'),
    body: text.slice(m[0].length)
  }
}

export function memoryNotes(key: string): { notes: MemoryNote[]; index: string | null } {
  const dir = memoryDir(key)
  // Checks the key before any read.
  notePath(key, 'MEMORY.md')
  let files: string[]
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md')
  } catch {
    return { notes: [], index: null }
  }
  const notes = files.map((file): MemoryNote => {
    const path = join(dir, file)
    const text = readFileSync(path, 'utf8')
    const fm = frontmatter(text)
    return {
      file,
      name: fm.name ?? basename(file, '.md'),
      description: fm.description ?? '',
      type: fm.type ?? '',
      text,
      mtime: mtime(path)
    }
  })
  notes.sort((a, b) => b.mtime - a.mtime)
  let index: string | null = null
  try {
    index = readFileSync(join(dir, 'MEMORY.md'), 'utf8')
  } catch {
    // No index yet.
  }
  return { notes, index }
}

/** Saves a note, refusing when Claude changed it since it was opened. */
export async function saveNote(
  key: string,
  file: string,
  text: string,
  openedAt: number
): Promise<number> {
  const path = notePath(key, file)
  if (openedAt && mtime(path) > openedAt + 1)
    throw new Error('Claude changed this note meanwhile. Reopen it to see the new text.')
  await writeText(path, text)
  return mtime(path)
}

/** A new note, and its line in MEMORY.md so Claude finds it. */
export async function addNote(
  key: string,
  note: { name: string; description: string; type: string; body: string }
): Promise<string> {
  const slug =
    note.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'note'
  let file = `${slug}.md`
  for (let i = 2; existsSync(notePath(key, file)); i++) file = `${slug}-${i}.md`
  await mkdir(memoryDir(key), { recursive: true })
  const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const text = `---\nname: ${slug}\ndescription: ${oneLine(note.description)}\nmetadata:\n  type: ${note.type || 'project'}\n---\n\n${note.body.trim()}\n`
  await writeText(notePath(key, file), text)
  const indexPath = notePath(key, 'MEMORY.md')
  const index = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : ''
  const line = `- [${oneLine(note.name)}](${file}) — ${oneLine(note.description)}`
  await writeText(indexPath, `${index.replace(/\s*$/, '')}${index.trim() ? '\n' : ''}${line}\n`)
  return file
}

/** Moves a note to the recycle bin and takes its line out of MEMORY.md. */
export async function deleteNote(key: string, file: string): Promise<void> {
  const path = notePath(key, file)
  await shell.trashItem(path)
  const indexPath = notePath(key, 'MEMORY.md')
  if (!existsSync(indexPath)) return
  const index = readFileSync(indexPath, 'utf8')
  const kept = index
    .split(/\r?\n/)
    .filter((l) => !l.includes(`](${file})`))
    .join('\n')
  if (kept !== index) await writeText(indexPath, kept)
}

/** The global or a project's CLAUDE.md; empty when there is none yet. */
export function readClaudeMd(key: string): { path: string; text: string; mtime: number } {
  const path = claudeMdPath(key)
  return { path, text: existsSync(path) ? readFileSync(path, 'utf8') : '', mtime: mtime(path) }
}

export async function saveClaudeMd(key: string, text: string, openedAt: number): Promise<number> {
  const path = claudeMdPath(key)
  if (openedAt && mtime(path) > openedAt + 1)
    throw new Error('This file changed meanwhile. Reopen it to see the new text.')
  await writeText(path, text)
  return mtime(path)
}

function claudeMdPath(key: string): string {
  if (key === '') return join(claudeDir(), 'CLAUDE.md')
  // Only projects TeamDeck knows: the path comes from the list, never from the window.
  const cached = knownPaths.get(key)
  if (!cached) throw new Error('Unknown project')
  return join(cached, 'CLAUDE.md')
}
