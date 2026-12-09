import { listSessions } from '@anthropic-ai/claude-agent-sdk'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import { existsSync, watch, type FSWatcher } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

/**
 * Every Claude Code session on this computer, read once and kept until the history folder
 * changes. Before, each finished turn walked all project folders again.
 */

export const claudeDir = (): string => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
export const projectsRoot = (): string => join(claudeDir(), 'projects')

let cache: Promise<SDKSessionInfo[]> | null = null
let watcher: FSWatcher | null = null
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

/** All sessions, newest first. */
export function allSessions(): Promise<SDKSessionInfo[]> {
  if (!cache) {
    cache = listSessions()
      .catch(() => [] as SDKSessionInfo[])
      .then((list) => list.sort((a, b) => b.lastModified - a.lastModified))
  }
  return cache
}

/** Forget the list now, e.g. right after this app deleted or moved a chat. */
export function invalidateSessions(): void {
  cache = null
  for (const fn of listeners) fn()
}

export function onSessionsChanged(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

let retry: ReturnType<typeof setTimeout> | null = null

/**
 * Watches the history folder; a burst of writes counts as one change a second later. A
 * first-time user has no folder until the first chat, and a watcher can fail: both try again
 * in a few seconds (review 2, 6).
 */
export function watchSessions(): void {
  if (watcher) return
  const again = (): void => {
    if (retry) return
    retry = setTimeout(() => {
      retry = null
      watchSessions()
    }, 5000)
  }
  if (!existsSync(projectsRoot())) return again()
  try {
    watcher = watch(projectsRoot(), { recursive: true }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(invalidateSessions, 1000)
    })
    // The folder just appeared: what is in it now counts as a change.
    invalidateSessions()
    watcher.on('error', () => {
      watcher?.close()
      watcher = null
      again()
    })
  } catch {
    watcher = null
    again()
  }
}
