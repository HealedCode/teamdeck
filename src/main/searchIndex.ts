import { app } from 'electron'
import { join } from 'path'
import { Worker } from 'worker_threads'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import workerPath from './searchWorker?modulePath'
import type { IndexChat, WorkerReply, WorkerRequest } from './searchWorker'
import type { ChatItem } from '../shared/types'
import { transcriptPath } from './chatStats'
import { log } from './log'

/** The main process side of the search thread (PF5, PF6): requests go out, answers come back. */

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, { resolve: (r: WorkerReply) => void }>()

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(workerPath, {
    workerData: { cacheDir: join(app.getPath('userData'), 'search-cache') }
  })
  worker.on('message', (reply: WorkerReply) => {
    waiting.get(reply.id)?.resolve(reply)
    waiting.delete(reply.id)
  })
  worker.on('error', (err) => log('error', 'search', `search thread failed: ${String(err)}`))
  worker.on('exit', () => {
    worker = null
    for (const w of waiting.values()) w.resolve({ id: 0, error: 'search thread stopped' })
    waiting.clear()
  })
  worker.unref()
  return worker
}

/** A request without its id; spread over the union so each kind keeps its own fields. */
type NewRequest = WorkerRequest extends infer R
  ? R extends unknown
    ? Omit<R, 'id'>
    : never
  : never

function ask(req: NewRequest): Promise<WorkerReply> {
  const id = nextId++
  return new Promise((resolve) => {
    waiting.set(id, { resolve })
    getWorker().postMessage({ ...req, id })
  })
}

async function toIndex(
  list: SDKSessionInfo[],
  titleOf: (s: SDKSessionInfo) => string
): Promise<IndexChat[]> {
  const out: IndexChat[] = []
  for (const s of list) {
    const path = await transcriptPath(s.sessionId)
    if (path) out.push({ sessionId: s.sessionId, path, mtime: s.lastModified, title: titleOf(s) })
  }
  return out
}

/** Chats whose text has every word, in the order given, with a snippet around the first word. */
export async function searchText(
  list: SDKSessionInfo[],
  titleOf: (s: SDKSessionInfo) => string,
  query: string,
  limit: number,
  around: number
): Promise<{ s: SDKSessionInfo; snippet: string }[]> {
  const reply = await ask({
    type: 'search',
    query,
    chats: await toIndex(list, titleOf),
    limit,
    around
  })
  if (reply.error) throw new Error(reply.error)
  const byId = new Map(list.map((s) => [s.sessionId, s]))
  return (reply.hits ?? []).flatMap((h) => {
    const s = byId.get(h.sessionId)
    return s ? [{ s, snippet: h.snippet }] : []
  })
}

/** A chat's rows, read and parsed in the search thread (review 2, 9). */
export async function historyItems(sessionId: string, dir: string): Promise<ChatItem[]> {
  const reply = await ask({ type: 'history', sessionId, dir })
  if (reply.error) throw new Error(reply.error)
  return reply.items ?? []
}

/** Reads every chat into the search cache in the background, a while after start. */
export async function warmSearch(
  list: SDKSessionInfo[],
  titleOf: (s: SDKSessionInfo) => string
): Promise<void> {
  await ask({ type: 'warm', chats: await toIndex(list, titleOf) })
}
