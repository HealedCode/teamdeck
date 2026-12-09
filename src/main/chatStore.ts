import { shell } from 'electron'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import { basename, join, resolve } from 'path'
import { homedir } from 'os'
import type { ChatUsage, SessionSummary, TrashResult } from '../shared/types'
import { forget, getMeta, setArchived } from './chatMeta'
import { chatPaths, diskUsage, forgetPaths, junkReason, statsOf, transcriptPath } from './chatStats'
import { readJson, writeJson } from './fileStore'
import { allSessions, claudeDir, invalidateSessions } from './sessionIndex'

/** Lists, clean-up and storage over all chats; the sidebar and the storage screen read from here. */

const key = (path: string): string => {
  const p = resolve(path).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? p.toLowerCase() : p
}

const titleOf = (s: {
  customTitle?: string
  summary: string
  firstPrompt?: string
  sessionId: string
}): string => s.customTitle || s.summary || s.firstPrompt || s.sessionId

/** Every chat of one project folder (not its worktrees), newest first, with its flags. */
export async function projectChats(dir: string): Promise<SessionSummary[]> {
  const meta = getMeta()
  const k = key(dir)
  const list = (await allSessions()).filter((s) => s.cwd && key(s.cwd) === k)
  const out: SessionSummary[] = []
  for (const s of list) {
    const st = await statsOf(s, await transcriptPath(s.sessionId))
    out.push({
      sessionId: s.sessionId,
      title: titleOf(s),
      lastModified: s.lastModified,
      cwd: s.cwd ?? null,
      pinned: !!meta.pinned[s.sessionId],
      archived: !!meta.archived[s.sessionId],
      hidden: junkReason(s, st)
    })
  }
  return out
}

/** Chats that are archived or clutter, which search and the @ picker leave out by default. */
export async function tuckedAway(): Promise<Set<string>> {
  const meta = getMeta()
  const out = new Set(Object.keys(meta.archived))
  for (const s of await allSessions()) {
    if (out.has(s.sessionId)) continue
    if (junkReason(s, await statsOf(s, await transcriptPath(s.sessionId)))) out.add(s.sessionId)
  }
  return out
}

const projectName = (cwd: string | undefined): string =>
  !cwd ? 'unknown' : key(cwd) === key(homedir()) ? 'Home folder' : basename(cwd) || cwd

/** Every chat with its size on disk, for the storage screen. */
export async function usage(): Promise<ChatUsage[]> {
  const meta = getMeta()
  const out: ChatUsage[] = []
  for (const s of await allSessions()) {
    const file = await transcriptPath(s.sessionId)
    const st = await statsOf(s, file)
    out.push({
      sessionId: s.sessionId,
      title: titleOf(s),
      lastModified: s.lastModified,
      cwd: s.cwd ?? null,
      project: projectName(s.cwd),
      pinned: !!meta.pinned[s.sessionId],
      archived: !!meta.archived[s.sessionId],
      hidden: junkReason(s, st),
      humans: st?.humans ?? 0,
      bytes: file ? await diskUsage(s.sessionId, file) : 0
    })
  }
  return out
}

/** A chat written to less than this long ago is left alone: it may still be in use. */
const RECENT_MS = 10 * 60 * 1000

/**
 * Moves chats to the recycle bin, every place each one occupies, so they can be restored from
 * there. Pinned chats, open chats and chats changed a moment ago are kept.
 */
export async function trash(
  sessionIds: string[],
  isOpen: (id: string) => boolean,
  options: {
    /** When this app last wrote to the chat; such a change is no sign of use elsewhere. */
    ownWrite?: (id: string) => number
    /** The person asked for this one chat by name and confirmed: skip the "changed a moment ago" guard. */
    force?: boolean
  } = {}
): Promise<TrashResult> {
  const meta = getMeta()
  const result: TrashResult = { trashed: [], kept: [], freedBytes: 0 }
  for (const id of sessionIds) {
    if (meta.pinned[id]) {
      result.kept.push({ sessionId: id, reason: 'pinned' })
      continue
    }
    if (isOpen(id)) {
      result.kept.push({ sessionId: id, reason: 'open in a tab' })
      continue
    }
    const file = await transcriptPath(id)
    if (!file) {
      result.kept.push({ sessionId: id, reason: 'not found on disk' })
      continue
    }
    const mtime = await stat(file).then(
      (s) => s.mtimeMs,
      () => null
    )
    if (mtime === null) {
      result.kept.push({ sessionId: id, reason: 'could not be read' })
      continue
    }
    // A fresh change may mean a terminal still works in the chat. A change this app made
    // itself (the tab was just closed) does not.
    const byUs = mtime <= (options.ownWrite?.(id) ?? 0) + 5000
    if (!options.force && !byUs && Date.now() - mtime < RECENT_MS) {
      result.kept.push({
        sessionId: id,
        reason: 'changed less than 10 minutes ago outside TeamDeck, it may be open in a terminal',
        canForce: true
      })
      continue
    }
    const bytes = await diskUsage(id, file)
    try {
      for (const p of chatPaths(id, file)) if (existsSync(p)) await shell.trashItem(p)
      result.trashed.push(id)
      result.freedBytes += bytes
    } catch (err) {
      result.kept.push({ sessionId: id, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  if (result.trashed.length) {
    forget(result.trashed)
    forgetPaths()
    invalidateSessions()
  }
  return result
}

const DAY = 24 * 60 * 60 * 1000

/** Archives chats untouched for `days`, except pinned ones; returns how many. */
export async function autoArchive(days: number): Promise<number> {
  if (!days) return 0
  const meta = getMeta()
  const ids = (await allSessions())
    .filter(
      (s) =>
        Date.now() - s.lastModified > days * DAY &&
        !meta.pinned[s.sessionId] &&
        !meta.archived[s.sessionId]
    )
    .map((s) => s.sessionId)
  if (ids.length) setArchived(ids, true)
  return ids.length
}

/** Moves chats untouched for `days` to the recycle bin, except pinned and open ones. */
export async function autoTrash(
  days: number,
  isOpen: (id: string) => boolean
): Promise<TrashResult | null> {
  if (!days) return null
  const ids = (await allSessions())
    .filter((s) => Date.now() - s.lastModified > days * DAY)
    .map((s) => s.sessionId)
  return ids.length ? trash(ids, isOpen) : null
}

// Claude Code's own retention: cleanupPeriodDays in ~/.claude/settings.json.

const claudeSettings = (): string => join(claudeDir(), 'settings.json')

export function getClaudeCleanup(): number | null {
  const value = readJson<Record<string, unknown>>(claudeSettings())?.cleanupPeriodDays
  return typeof value === 'number' ? value : null
}

/** Changes only that one key; every other setting in the file stays as it is. */
export async function setClaudeCleanup(days: number | null): Promise<void> {
  const current = readJson<Record<string, unknown>>(claudeSettings())
  if (current === null && existsSync(claudeSettings()))
    throw new Error('~/.claude/settings.json could not be read; it was left unchanged.')
  const next = { ...(current ?? {}) }
  if (days === null) delete next.cleanupPeriodDays
  else next.cleanupPeriodDays = days
  await writeJson(claudeSettings(), next)
}
