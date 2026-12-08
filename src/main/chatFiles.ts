import { deleteSession, renameSession } from '@anthropic-ai/claude-agent-sdk'
import { existsSync } from 'fs'
import { mkdir, readFile, readdir, rename, rm, writeFile, cp } from 'fs/promises'
import { homedir } from 'os'
import { join, resolve, sep } from 'path'

/**
 * Changes to chats on disk: rename, delete, and move to another project folder.
 * Claude Code keeps each chat as ~/.claude/projects/<folder key>/<id>.jsonl, plus an <id>/
 * folder for subagent transcripts and large tool results.
 */

const projectsRoot = (): string =>
  join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')

/** Claude Code's folder key for a project path: every character that is not a letter or digit becomes "-". */
const folderKey = (path: string): string => resolve(path).replace(/[^a-zA-Z0-9]/g, '-')

export async function findChatFile(sessionId: string): Promise<string | null> {
  const root = projectsRoot()
  for (const dir of await readdir(root).catch(() => [] as string[])) {
    const file = join(root, dir, `${sessionId}.jsonl`)
    if (existsSync(file)) return file
  }
  return null
}

export async function renameChat(sessionId: string, dir: string, title: string): Promise<void> {
  await renameSession(sessionId, title.trim(), { dir })
}

export async function deleteChat(sessionId: string, dir: string): Promise<void> {
  await deleteSession(sessionId, { dir })
}

const samePath = (a: string, b: string): boolean =>
  process.platform === 'win32'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b)

/**
 * Moves a chat to another project folder: the transcript goes to that folder's key and every
 * entry's working directory is rewritten, so Claude Code resumes it there. The chat must not be
 * open, or its process would keep writing to the old file.
 */
export async function moveChat(sessionId: string, fromDir: string, toDir: string): Promise<void> {
  if (samePath(fromDir, toDir)) return
  if (!existsSync(toDir)) throw new Error(`Folder not found: ${toDir}`)
  const source = await findChatFile(sessionId)
  if (!source) throw new Error('This chat was not found on disk.')

  const from = resolve(fromDir)
  const to = resolve(toDir)
  const remap = (cwd: string): string => {
    const c = resolve(cwd)
    if (samePath(c, from)) return to
    const prefix = from + sep
    return (
      process.platform === 'win32'
        ? c.toLowerCase().startsWith(prefix.toLowerCase())
        : c.startsWith(prefix)
    )
      ? join(to, c.slice(prefix.length))
      : cwd
  }
  const lines = (await readFile(source, 'utf8')).split('\n').map((line) => {
    if (!line.includes('"cwd"')) return line
    try {
      const entry = JSON.parse(line)
      if (typeof entry.cwd === 'string') entry.cwd = remap(entry.cwd)
      return JSON.stringify(entry)
    } catch {
      return line
    }
  })

  const targetDir = join(projectsRoot(), folderKey(to))
  await mkdir(targetDir, { recursive: true })
  const target = join(targetDir, `${sessionId}.jsonl`)
  if (existsSync(target)) throw new Error('A chat with this id already exists in that project.')
  await writeFile(target, lines.join('\n'))

  const extras = source.replace(/\.jsonl$/, '')
  if (existsSync(extras)) {
    await rename(extras, join(targetDir, sessionId)).catch(async () => {
      await cp(extras, join(targetDir, sessionId), { recursive: true })
      await rm(extras, { recursive: true, force: true })
    })
  }
  await rm(source)
}
