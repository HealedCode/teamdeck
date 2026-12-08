import { app } from 'electron'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import { existsSync } from 'fs'
import { readFile, readdir, stat } from 'fs/promises'
import { join } from 'path'
import { isInjected } from '../shared/items'
import type { JunkReason } from '../shared/types'
import { getMeta } from './chatMeta'
import { readJson, writeJson } from './fileStore'
import { claudeDir, projectsRoot } from './sessionIndex'

/**
 * How many messages a chat has and how much disk it takes, for hiding clutter and for the
 * storage screen. Counted once per file version and kept in userData/chatstats.json.
 */

export interface ChatStats {
  /** File time this was counted at. */
  mtime: number
  /** Bytes of the transcript alone. */
  size: number
  /** Messages the person typed; a large file is not read and counts as "many". */
  humans: number
  /** Answers from Claude, without Claude Code's own "<synthetic>" ones. */
  answers: number
}

/** Files above this are never clutter, so they are not read to count messages. */
const READ_LIMIT = 300 * 1024
const MANY = 99

const statsFile = (): string => join(app.getPath('userData'), 'chatstats.json')
let cache: Record<string, ChatStats> | null = null
let dirty = false

function stats(): Record<string, ChatStats> {
  if (!cache) cache = readJson<Record<string, ChatStats>>(statsFile()) ?? {}
  return cache
}

function saveSoon(): void {
  if (dirty) return
  dirty = true
  setTimeout(() => {
    dirty = false
    void writeJson(statsFile(), stats())
  }, 2000)
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function count(text: string): { humans: number; answers: number } {
  let humans = 0
  let answers = 0
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue
    let entry: any
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.isSidechain || entry.parent_tool_use_id) continue
    if (entry.type === 'assistant' && entry.message?.model !== '<synthetic>') answers++
    if (entry.type === 'user') {
      const content = entry.message?.content
      const texts: string[] =
        typeof content === 'string'
          ? [content]
          : Array.isArray(content)
            ? content.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text ?? ''))
            : []
      if (texts.some((t) => t.trim() && !isInjected(t))) humans++
    }
  }
  return { humans, answers }
}

export async function statsOf(s: SDKSessionInfo, file: string | null): Promise<ChatStats | null> {
  const known = stats()[s.sessionId]
  if (known && known.mtime === s.lastModified) return known
  if (!file) return null
  try {
    const info = await stat(file)
    const counted =
      info.size > READ_LIMIT ? { humans: MANY, answers: MANY } : count(await readFile(file, 'utf8'))
    const next = { mtime: s.lastModified, size: info.size, ...counted }
    stats()[s.sessionId] = next
    saveSoon()
    return next
  } catch {
    return null
  }
}

/** Where Claude Code keeps a chat: every path removing it must cover. */
export function chatPaths(sessionId: string, transcript: string): string[] {
  return [
    transcript,
    transcript.replace(/\.jsonl$/, ''),
    join(claudeDir(), 'file-history', sessionId),
    join(claudeDir(), 'session-env', sessionId)
  ]
}

async function sizeOf(path: string): Promise<number> {
  try {
    const info = await stat(path)
    if (!info.isDirectory()) return info.size
    let total = 0
    for (const entry of await readdir(path)) total += await sizeOf(join(path, entry))
    return total
  } catch {
    return 0
  }
}

/** Bytes of every place a chat occupies. */
export async function diskUsage(sessionId: string, transcript: string): Promise<number> {
  let total = 0
  for (const p of chatPaths(sessionId, transcript)) if (existsSync(p)) total += await sizeOf(p)
  return total
}

/** Where a session's transcript lives: <projects>/<folder key>/<id>.jsonl, folder found by scan. */
let fileIndex: Map<string, string> | null = null
export async function transcriptPath(sessionId: string): Promise<string | null> {
  if (!fileIndex || !fileIndex.has(sessionId)) {
    fileIndex = new Map()
    for (const dir of await readdir(projectsRoot()).catch(() => [] as string[])) {
      for (const f of await readdir(join(projectsRoot(), dir)).catch(() => [] as string[])) {
        if (f.endsWith('.jsonl')) fileIndex.set(f.slice(0, -6), join(projectsRoot(), dir, f))
      }
    }
  }
  return fileIndex.get(sessionId) ?? null
}

export function forgetPaths(): void {
  fileIndex = null
}

const DAY = 24 * 60 * 60 * 1000

/**
 * Why a chat counts as clutter, or null. Pinned chats never do. The thresholds are the ones the
 * owner chose: "short" = at most 2 typed messages and older than 7 days.
 */
export function junkReason(
  s: SDKSessionInfo,
  st: ChatStats | null,
  now = Date.now()
): JunkReason | null {
  const meta = getMeta()
  if (meta.pinned[s.sessionId]) return null
  const title = s.customTitle || s.summary || s.firstPrompt || ''
  if (
    !title ||
    title === s.sessionId ||
    (s.firstPrompt && isInjected(s.firstPrompt) && !s.customTitle)
  )
    return 'service'
  if (meta.forks[s.sessionId] && s.lastModified - meta.forks[s.sessionId] < 15_000) return 'fork'
  if (st && st.answers === 0) return 'empty'
  if (st && st.humans <= 2 && now - s.lastModified > 7 * DAY) return 'short'
  return null
}
