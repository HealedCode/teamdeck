import { parentPort, workerData } from 'worker_threads'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk'
import { CHAT_REF_TAG, buildItems, contentToItems, isInjected } from '../shared/items'
import type { ChatItem } from '../shared/types'

/**
 * Full-text search over all chats, in its own thread so reading big transcripts never blocks
 * the window (PF5, PF6). Each chat's plain text (what the person wrote and Claude answered,
 * no tool output) is cached on disk next to its modification time, so a restart reads small
 * text files instead of parsing the transcripts again.
 */

export interface IndexChat {
  sessionId: string
  path: string
  mtime: number
  title: string
}
export type WorkerRequest =
  | { id: number; type: 'search'; query: string; chats: IndexChat[]; limit: number; around: number }
  | { id: number; type: 'warm'; chats: IndexChat[] }
  | { id: number; type: 'history'; sessionId: string; dir: string }
export type WorkerReply = {
  items?: ChatItem[]
  id: number
  hits?: { sessionId: string; snippet: string }[]
  error?: string
}

const cacheDir: string = (workerData as { cacheDir: string }).cacheDir
mkdirSync(cacheDir, { recursive: true })

/** In this thread only: the newest text of each chat, and its lower-case copy for matching. */
const texts = new Map<string, { mtime: number; text: string; lower: string }>()

/* eslint-disable @typescript-eslint/no-explicit-any */
function extract(path: string): string {
  const turns: string[] = []
  let who = ''
  let parts: string[] = []
  const flush = (): void => {
    if (parts.length) turns.push(`## ${who}\n${parts.join('\n')}`)
    parts = []
  }
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.includes('"message"')) continue
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      continue
    }
    if (m.isSidechain || (m.type !== 'user' && m.type !== 'assistant')) continue
    const content = m.message?.content
    const blocks: any[] =
      typeof content === 'string'
        ? [{ type: 'text', text: content }]
        : Array.isArray(content)
          ? content
          : []
    const speaker = m.type === 'user' ? 'Person' : 'Claude'
    const found = blocks
      .filter(
        (b) =>
          b?.type === 'text' &&
          typeof b.text === 'string' &&
          b.text.trim() &&
          !(m.type === 'user' && isInjected(b.text))
      )
      .map((b) =>
        b.text.startsWith(`<${CHAT_REF_TAG} `) ? '[attached another chat]' : b.text.trim()
      )
    if (!found.length) continue
    if (speaker !== who) {
      flush()
      who = speaker
    }
    parts.push(...found)
  }
  flush()
  return turns.join('\n\n')
}

function textOf(c: IndexChat): { text: string; lower: string } {
  const hit = texts.get(c.sessionId)
  if (hit && hit.mtime === c.mtime) return hit
  const file = join(cacheDir, `${c.sessionId}.txt`)
  let text: string | null = null
  try {
    const cached = readFileSync(file, 'utf8')
    const nl = cached.indexOf('\n')
    if (Number(cached.slice(0, nl)) === c.mtime) text = cached.slice(nl + 1)
  } catch {
    // Not cached yet.
  }
  if (text === null) {
    try {
      text = extract(c.path)
    } catch {
      text = ''
    }
    try {
      writeFileSync(file, `${c.mtime}\n${text}`)
    } catch {
      // The cache is only a speed-up.
    }
  }
  const body = `${c.title}\n${text}`
  const entry = { mtime: c.mtime, text: body, lower: body.toLowerCase() }
  texts.set(c.sessionId, entry)
  return entry
}

/** Drops texts and cache files of chats that are gone. */
function prune(chats: IndexChat[]): void {
  const keep = new Set(chats.map((c) => c.sessionId))
  for (const id of texts.keys()) if (!keep.has(id)) texts.delete(id)
  try {
    for (const f of readdirSync(cacheDir)) {
      if (f.endsWith('.txt') && !keep.has(f.slice(0, -4)))
        rmSync(join(cacheDir, f), { force: true })
    }
  } catch {
    // Nothing to prune.
  }
}

/** A chat's rows as the window shows them: the main conversation, without subagent turns. */
async function history(sessionId: string, dir: string): Promise<ChatItem[]> {
  const messages = await getSessionMessages(sessionId, { dir })
  const batches: ChatItem[][] = []
  for (const m of messages) {
    if (m.parent_tool_use_id || (m.type !== 'user' && m.type !== 'assistant')) continue
    batches.push(contentToItems(m.type, (m.message as any)?.content, m.uuid))
  }
  return buildItems(batches)
}

function search(
  req: Extract<WorkerRequest, { type: 'search' }>
): { sessionId: string; snippet: string }[] {
  const ws = req.query.toLowerCase().split(/\s+/).filter(Boolean)
  const hits: { sessionId: string; snippet: string }[] = []
  if (!ws.length) return hits
  for (const c of req.chats) {
    const { text, lower } = textOf(c)
    if (!ws.every((w) => lower.includes(w))) continue
    const at = lower.indexOf(ws[0])
    const snippet = text
      .slice(Math.max(0, at - req.around), at + req.around * 2)
      .replace(/## (Person|Claude)\n/g, '')
      .replace(/<\/?[a-z][\w-]*(\s[^>]*)?>/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    hits.push({ sessionId: c.sessionId, snippet })
    if (hits.length >= req.limit) break
  }
  return hits
}

parentPort?.on('message', (req: WorkerRequest) => {
  try {
    if (req.type === 'history') {
      void history(req.sessionId, req.dir).then(
        (items) => parentPort?.postMessage({ id: req.id, items } satisfies WorkerReply),
        (err) => parentPort?.postMessage({ id: req.id, error: String(err) } satisfies WorkerReply)
      )
    } else if (req.type === 'warm') {
      for (const c of req.chats) textOf(c)
      prune(req.chats)
      parentPort?.postMessage({ id: req.id } satisfies WorkerReply)
    } else {
      parentPort?.postMessage({ id: req.id, hits: search(req) } satisfies WorkerReply)
    }
  } catch (err) {
    parentPort?.postMessage({ id: req.id, error: String(err) } satisfies WorkerReply)
  }
})
