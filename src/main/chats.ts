import { createSdkMcpServer, getSessionMessages, tool } from '@anthropic-ai/claude-agent-sdk'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import { homedir } from 'os'
import { basename, resolve } from 'path'
import { z } from 'zod'
import { CHAT_REF_TAG, isInjected } from '../shared/items'
import { allSessions } from './sessionIndex'
import { getMeta } from './chatMeta'
import { tuckedAway } from './chatStore'
import type { ChatHit, ChatListing, ChatRef } from '../shared/types'

/**
 * Read-only access to the other Claude Code chats on this computer: the transcripts in
 * ~/.claude/projects. Used by the "teamdeck" tools Claude gets in every chat, and by the
 * @ picker that attaches another chat to a message.
 */

/** Only the newest chats are searched, so a search stays fast on a long history. */
const SEARCH_LIMIT = 300
const ATTACH_CHARS = 12000
const READ_CHARS = 20000

let listCache: { at: number; list: SDKSessionInfo[] } | null = null

async function sessions(): Promise<SDKSessionInfo[]> {
  if (listCache && Date.now() - listCache.at < 10_000) return listCache.list
  const list = await allSessions()
  listCache = { at: Date.now(), list }
  return list
}

const titleOf = (s: SDKSessionInfo): string =>
  s.customTitle || s.summary || s.firstPrompt || s.sessionId
const projectOf = (s: SDKSessionInfo): string =>
  !s.cwd
    ? 'unknown'
    : resolve(s.cwd).toLowerCase() === resolve(homedir()).toLowerCase()
      ? 'Home folder'
      : basename(s.cwd) || s.cwd

const listing = (s: SDKSessionInfo): ChatListing => ({
  sessionId: s.sessionId,
  title: titleOf(s),
  lastModified: s.lastModified,
  cwd: s.cwd ?? null,
  project: projectOf(s)
})

export async function listChats(limit = 200): Promise<ChatListing[]> {
  const archived = getMeta().archived
  return (await sessions())
    .filter((s) => !archived[s.sessionId])
    .slice(0, limit)
    .map(listing)
}

const words = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean)

/**
 * Chats whose text contains every word, newest first, with a snippet around the first one.
 * Only the newest SEARCH_LIMIT chats are read, so a search stays quick on a long history.
 */
async function matchText(
  list: SDKSessionInfo[],
  query: string,
  limit: number,
  around: number,
  withTools = true
): Promise<{ s: SDKSessionInfo; snippet: string }[]> {
  const ws = words(query)
  const hits: { s: SDKSessionInfo; snippet: string }[] = []
  if (!ws.length) return hits
  for (const s of list.slice(0, SEARCH_LIMIT)) {
    const body = `${titleOf(s)}\n${await transcript(s, withTools)}`
    const lower = lowerText(`${s.sessionId}:${withTools}`, s.lastModified, body)
    if (!ws.every((w) => lower.includes(w))) continue
    const at = lower.indexOf(ws[0])
    const piece = body
      .slice(Math.max(0, at - around), at + around * 2)
      .replace(/## (Person|Claude)\n/g, '')
      .replace(/<\/?[a-z][\w-]*(\s[^>]*)?>/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    hits.push({ s, snippet: piece })
    if (hits.length >= limit) break
  }
  return hits
}

const lowerCache = new Map<string, { mtime: number; text: string }>()
function lowerText(cacheKey: string, mtime: number, body: string): string {
  const hit = lowerCache.get(cacheKey)
  if (hit && hit.mtime === mtime) return hit.text
  const text = body.toLowerCase()
  lowerCache.set(cacheKey, { mtime, text })
  return text
}

/**
 * Reads the newest chats into memory once, a while after start, so the first search in the
 * sidebar does not wait for the disk. One chat at a time, with pauses, to stay out of the way.
 */
export async function warmChatCache(): Promise<void> {
  for (const s of (await sessions()).slice(0, SEARCH_LIMIT)) {
    const body = `${titleOf(s)}\n${await transcript(s, false)}`
    lowerText(`${s.sessionId}:false`, s.lastModified, body)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** Sidebar search: titles and project folders only (instant), or the text of the messages too. */
export async function searchChats(
  query: string,
  inMessages: boolean,
  includeHidden = false
): Promise<ChatHit[]> {
  const ws = words(query)
  if (!ws.length) return []
  const away = includeHidden ? new Set<string>() : await tuckedAway()
  const list = (await sessions()).filter((s) => !away.has(s.sessionId))
  if (!inMessages) {
    return list
      .filter((s) => {
        const hay = `${titleOf(s)} ${s.cwd ?? ''}`.toLowerCase()
        return ws.every((w) => hay.includes(w))
      })
      .slice(0, 50)
      .map((s) => ({ ...listing(s), snippet: null }))
  }
  return (await matchText(list, query, 30, 60, false)).map(({ s, snippet }) => ({
    ...listing(s),
    snippet
  }))
}

/* eslint-disable @typescript-eslint/no-explicit-any */

function toolNote(b: any): string {
  const i = b.input ?? {}
  const detail = i.file_path ?? i.command ?? i.pattern ?? i.url ?? i.description ?? ''
  return `[${b.name}${detail ? `: ${String(detail).split('\n')[0].slice(0, 100)}` : ''}]`
}

interface Turn {
  who: 'Person' | 'Claude'
  /** Text and short notes of tool calls, in order. */
  parts: { text: string; tool: boolean }[]
}

const turnCache = new Map<string, { mtime: number; turns: Turn[] }>()

/** What the person wrote and what Claude answered, without tool output; one turn per speaker change. */
async function turns(s: SDKSessionInfo): Promise<Turn[]> {
  const hit = turnCache.get(s.sessionId)
  if (hit && hit.mtime === s.lastModified) return hit.turns
  const messages = await getSessionMessages(s.sessionId, { dir: s.cwd }).catch(() => [])
  const out: Turn[] = []
  const push = (who: Turn['who'], parts: Turn['parts']): void => {
    if (!parts.length) return
    const last = out[out.length - 1]
    if (last?.who === who) last.parts.push(...parts)
    else out.push({ who, parts })
  }
  for (const m of messages) {
    if (m.parent_tool_use_id) continue
    const content = (m.message as any)?.content
    const blocks: any[] =
      typeof content === 'string'
        ? [{ type: 'text', text: content }]
        : Array.isArray(content)
          ? content
          : []
    if (m.type === 'user') {
      push(
        'Person',
        blocks
          .filter((b) => b.type === 'text' && b.text?.trim() && !isInjected(b.text))
          .map((b) => ({
            text: b.text.startsWith(`<${CHAT_REF_TAG} `)
              ? '[attached another chat]'
              : b.text.trim(),
            tool: false
          }))
      )
    } else if (m.type === 'assistant') {
      push(
        'Claude',
        blocks
          .map((b) =>
            b.type === 'text' && b.text?.trim()
              ? { text: b.text.trim(), tool: false }
              : b.type === 'tool_use'
                ? { text: toolNote(b), tool: true }
                : null
          )
          .filter((x): x is { text: string; tool: boolean } => !!x)
      )
    }
  }
  turnCache.set(s.sessionId, { mtime: s.lastModified, turns: out })
  return out
}

/** The chat as plain text. Without tools, tool-call notes are left out too. */
async function transcript(s: SDKSessionInfo, withTools = true): Promise<string> {
  const cacheKey = `${s.sessionId}:${withTools}`
  const hit = textCache.get(cacheKey)
  if (hit && hit.mtime === s.lastModified) return hit.text
  const text = (await turns(s))
    .map((t) => ({ who: t.who, parts: t.parts.filter((p) => withTools || !p.tool) }))
    .filter((t) => t.parts.length)
    .map((t) => `## ${t.who}\n${t.parts.map((p) => p.text).join('\n')}`)
    .join('\n\n')
  textCache.set(cacheKey, { mtime: s.lastModified, text })
  return text
}

const textCache = new Map<string, { mtime: number; text: string }>()

async function find(sessionId: string): Promise<SDKSessionInfo | undefined> {
  const id = sessionId.trim()
  return (await sessions()).find((s) => s.sessionId === id)
}

const header = (s: SDKSessionInfo): string =>
  `${titleOf(s)}\nchat_id: ${s.sessionId}\nproject: ${s.cwd ?? 'unknown'}\nlast active: ${new Date(s.lastModified).toISOString()}`

/** The tail of a chat, where the latest decisions usually are. */
function tail(text: string, chars: number): string {
  return text.length > chars
    ? `… (earlier part left out, ${text.length - chars} characters)\n${text.slice(-chars)}`
    : text
}

const escapeAttr = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** The text block that carries an attached chat inside a message. */
export async function attachedChatBlock(ref: ChatRef): Promise<string> {
  const s = await find(ref.sessionId)
  const body = s
    ? tail(await transcript(s, false), ATTACH_CHARS)
    : '(This chat was not found on disk.)'
  return [
    `<${CHAT_REF_TAG} id="${escapeAttr(ref.sessionId)}" title="${escapeAttr(ref.title)}" project="${escapeAttr(ref.cwd ?? '')}">`,
    'The person attached this earlier Claude Code chat for context. It may be cut at the start;',
    'the teamdeck read_chat tool with this id returns more of it.',
    '',
    body,
    `</${CHAT_REF_TAG}>`
  ].join('\n')
}

const text = (t: string): { content: { type: 'text'; text: string }[] } => ({
  content: [{ type: 'text', text: t }]
})

export const CHAT_TOOL_NAMES = ['list_chats', 'search_chats', 'read_chat'].map(
  (n) => `mcp__teamdeck__${n}`
)

/** The tools Claude gets in every TeamDeck chat. currentSession hides the chat that calls them. */
export function chatToolsServer(
  currentSession: () => string | null
): ReturnType<typeof createSdkMcpServer> {
  const others = async (project?: string): Promise<SDKSessionInfo[]> => {
    const me = currentSession()
    const p = project?.toLowerCase()
    return (await sessions()).filter(
      (s) => s.sessionId !== me && (!p || (s.cwd ?? '').toLowerCase().includes(p))
    )
  }

  return createSdkMcpServer({
    name: 'teamdeck',
    version: '1.0.0',
    // Three small tools: keep them in view, so Claude thinks of them when another chat comes up.
    alwaysLoad: true,
    instructions:
      'The person keeps all their Claude Code chats from this computer in TeamDeck. When they mention another chat, ' +
      'an earlier conversation, or work done "in the other chat", use these tools to find and read it instead of guessing.',
    tools: [
      tool(
        'list_chats',
        "List the person's other Claude Code chats on this computer, newest first: title, chat_id, project folder, last activity.",
        {
          project: z
            .string()
            .optional()
            .describe('Only chats whose project folder path contains this text, e.g. "my-app"'),
          limit: z.number().int().min(1).max(100).optional().describe('How many chats, default 30')
        },
        async ({ project, limit }) => {
          const list = (await others(project)).slice(0, limit ?? 30)
          if (!list.length) return text('No chats found.')
          return text(
            list
              .map(
                (s) =>
                  `- ${titleOf(s)}\n  chat_id: ${s.sessionId} · ${s.cwd ?? 'unknown'} · ${new Date(s.lastModified).toISOString()}`
              )
              .join('\n')
          )
        },
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'search_chats',
        "Search the text of the person's other Claude Code chats. Every word of the query must appear in the chat. Returns matching chats with a snippet.",
        {
          query: z.string().min(1).describe('Words to look for'),
          project: z
            .string()
            .optional()
            .describe('Only chats whose project folder path contains this text'),
          limit: z.number().int().min(1).max(30).optional().describe('How many chats, default 10')
        },
        async ({ query, project, limit }) => {
          const hits = await matchText(await others(project), query, limit ?? 10, 200)
          const lines = hits.map(
            ({ s, snippet }) =>
              `- ${titleOf(s)}\n  chat_id: ${s.sessionId} · ${s.cwd ?? 'unknown'} · ${new Date(s.lastModified).toISOString()}\n  …${snippet}…`
          )
          return text(
            lines.length ? lines.join('\n') : `No chat contains all of: ${words(query).join(', ')}`
          )
        },
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'read_chat',
        'Read another chat as plain text: what the person wrote and what Claude answered. Tool output is left out. Long chats come in parts.',
        {
          chat_id: z.string().describe('chat_id from list_chats or search_chats'),
          from: z
            .enum(['end', 'start'])
            .optional()
            .describe('Read the newest part (end, default) or the beginning (start)'),
          offset: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe('Characters to skip from the chosen side, to page through a long chat')
        },
        async ({ chat_id, from, offset }) => {
          const s = await find(chat_id)
          if (!s) return text(`No chat with id ${chat_id}.`)
          const body = await transcript(s)
          const skip = offset ?? 0
          const part =
            (from ?? 'end') === 'start'
              ? body.slice(skip, skip + READ_CHARS)
              : body.slice(Math.max(0, body.length - skip - READ_CHARS), body.length - skip)
          const shown = `characters ${body.length ? `${part.length} of ${body.length}` : '0'}, from the ${from ?? 'end'}, offset ${skip}`
          return text(`${header(s)}\n(${shown})\n\n${part || '(nothing here)'}`)
        },
        { annotations: { readOnlyHint: true } }
      )
    ]
  })
}
