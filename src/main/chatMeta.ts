import { app } from 'electron'
import { join } from 'path'
import { readOwnJson, writeJson } from './fileStore'

/**
 * TeamDeck's own marks on chats: pinned, archived, and which chats are forks. Kept apart from
 * Claude Code's files, which are never changed for this; deleting this file loses only the marks.
 */
export interface ChatMeta {
  /** Session id → when it was pinned. */
  pinned: Record<string, number>
  /** Session id → when it was archived. */
  archived: Record<string, number>
  /** Session id of a fork → when it was made; an untouched fork counts as clutter. */
  forks: Record<string, number>
}

const file = (): string => join(app.getPath('userData'), 'chatmeta.json')

let cache: ChatMeta | null = null

export function getMeta(): ChatMeta {
  if (!cache) {
    const saved = readOwnJson<Partial<ChatMeta>>(file()) ?? {}
    cache = { pinned: saved.pinned ?? {}, archived: saved.archived ?? {}, forks: saved.forks ?? {} }
  }
  return cache
}

function save(): void {
  void writeJson(file(), getMeta())
}

export function setPinned(sessionId: string, on: boolean): void {
  const meta = getMeta()
  if (on) meta.pinned[sessionId] = Date.now()
  else delete meta.pinned[sessionId]
  save()
}

export function setArchived(sessionIds: string[], on: boolean): void {
  const meta = getMeta()
  for (const id of sessionIds) {
    if (on) meta.archived[id] = Date.now()
    else delete meta.archived[id]
  }
  save()
}

export function markFork(sessionId: string): void {
  getMeta().forks[sessionId] = Date.now()
  save()
}

/** A chat is gone: its marks go too. */
export function forget(sessionIds: string[]): void {
  const meta = getMeta()
  for (const id of sessionIds) {
    delete meta.pinned[id]
    delete meta.archived[id]
    delete meta.forks[id]
  }
  save()
}
