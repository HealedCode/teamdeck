import { query, listSessions, getSessionMessages } from '@anthropic-ai/claude-agent-sdk'
import type { Query, SDKMessage, SDKUserMessage, PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import { contentToItems, mergeItems, uid } from '../shared/items'
import type { ChatItem, ImageAttachment, SessionSummary, StartTabArgs, TabEvent } from '../shared/types'
import { app } from 'electron'
import { createRequire } from 'module'
import { proxiedEnv } from './proxy'

/**
 * In a packaged app the SDK's bundled claude binary sits in app.asar.unpacked, where the
 * SDK's own lookup (inside app.asar) cannot execute it. Point it there explicitly.
 */
function claudeExecutable(): string | undefined {
  if (!app.isPackaged) return undefined
  const ext = process.platform === 'win32' ? '.exe' : ''
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`
  const dir = createRequire(__filename).resolve(pkg).replace(/package\.json$/, '')
  return `${dir}claude${ext}`.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

type Emit = (tabId: string, event: TabEvent) => void
type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One open conversation: a long-lived Claude Code process fed through streaming input. */
class Tab {
  private queue: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private closed = false
  private draft = ''
  private pending = new Map<string, (allow: boolean) => void>()
  private q: Query | null = null

  constructor(
    readonly id: string,
    private readonly args: StartTabArgs,
    private readonly emit: Emit
  ) {}

  /**
   * Claude Code starts on the first message, not when the tab opens: only viewing an old
   * session must not touch it, since it may still be open in a terminal.
   */
  private ensureStarted(): Query {
    if (this.q) return this.q
    this.q = query({
      prompt: this.input(),
      options: {
        cwd: this.args.cwd,
        resume: this.args.resumeSessionId,
        env: proxiedEnv(),
        pathToClaudeCodeExecutable: claudeExecutable(),
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        includePartialMessages: true,
        canUseTool: (toolName, input, { signal }) => this.askPermission(toolName, input, signal)
      }
    })
    void this.pump(this.q)
    return this.q
  }

  private async *input(): AsyncGenerator<SDKUserMessage> {
    while (!this.closed) {
      while (this.queue.length) yield this.queue.shift()!
      await new Promise<void>((resolve) => (this.wake = resolve))
      this.wake = null
    }
  }

  send(text: string, images: ImageAttachment[]): void {
    const content: any[] = images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType as ImageMediaType, data: img.data }
    }))
    if (text.trim()) content.push({ type: 'text', text })
    this.queue.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })
    this.emit(this.id, { type: 'items', items: [{ kind: 'user', id: uid(), text, images }] })
    this.emit(this.id, { type: 'status', status: 'running' })
    this.ensureStarted()
    this.wake?.()
  }

  async interrupt(): Promise<void> {
    await this.q?.interrupt()
  }

  respond(requestId: string, allow: boolean): void {
    this.pending.get(requestId)?.(allow)
  }

  close(): void {
    this.closed = true
    for (const resolve of this.pending.values()) resolve(false)
    this.wake?.()
    this.q?.close()
  }

  private askPermission(toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> {
    const requestId = uid()
    this.emit(this.id, { type: 'permission', request: { requestId, toolName, input } })
    return new Promise<PermissionResult>((resolve) => {
      const finish = (allow: boolean): void => {
        this.pending.delete(requestId)
        this.emit(this.id, { type: 'permission-resolved', requestId })
        resolve(allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'The user declined this action.' })
      }
      this.pending.set(requestId, finish)
      signal.addEventListener('abort', () => finish(false), { once: true })
    })
  }

  private async pump(q: Query): Promise<void> {
    try {
      for await (const m of q) this.handle(m)
    } catch (err) {
      if (!this.closed) {
        this.emit(this.id, { type: 'items', items: [{ kind: 'error', id: uid(), text: err instanceof Error ? err.message : String(err) }] })
        this.emit(this.id, { type: 'status', status: 'error' })
      }
      return
    }
    this.emit(this.id, { type: 'status', status: 'closed' })
  }

  private setDraft(text: string): void {
    this.draft = text
    this.emit(this.id, { type: 'draft', text })
  }

  private handle(m: SDKMessage): void {
    const msg = m as any
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') this.emit(this.id, { type: 'session', sessionId: msg.session_id, model: msg.model })
        return
      case 'stream_event': {
        if (msg.parent_tool_use_id) return
        const ev = msg.event
        if (ev?.type === 'content_block_start' || ev?.type === 'message_start') this.setDraft('')
        else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') this.setDraft(this.draft + ev.delta.text)
        return
      }
      case 'assistant':
        if (msg.parent_tool_use_id) return
        this.setDraft('')
        this.emit(this.id, { type: 'items', items: contentToItems('assistant', msg.message?.content) })
        return
      case 'user': {
        if (msg.parent_tool_use_id) return
        // Only tool results: the person's own turns were already shown when sent.
        const rows = contentToItems('user', msg.message?.content).filter((r) => r.kind === 'tool')
        if (rows.length) this.emit(this.id, { type: 'items', items: rows })
        return
      }
      case 'result': {
        this.setDraft('')
        const ok = msg.subtype === 'success' && !msg.is_error
        // A resumed session reports empty results for replayed state; they are not turns.
        if (ok && !msg.num_turns) {
          this.emit(this.id, { type: 'status', status: 'idle' })
          return
        }
        const text = ok ? undefined : Array.isArray(msg.errors) ? msg.errors.join('\n') : msg.subtype
        this.emit(this.id, { type: 'items', items: [{ kind: 'result', id: uid(), ok, durationMs: msg.duration_ms ?? 0, turns: msg.num_turns ?? 0, text }] })
        this.emit(this.id, { type: 'status', status: 'idle' })
        return
      }
    }
  }
}

export class SessionManager {
  private tabs = new Map<string, Tab>()

  constructor(private readonly emit: Emit) {}

  start(args: StartTabArgs): string {
    const id = uid()
    this.tabs.set(id, new Tab(id, args, this.emit))
    return id
  }

  send(tabId: string, text: string, images: ImageAttachment[]): void {
    this.require(tabId).send(text, images)
  }

  interrupt(tabId: string): Promise<void> {
    return this.require(tabId).interrupt()
  }

  respond(tabId: string, requestId: string, allow: boolean): void {
    this.tabs.get(tabId)?.respond(requestId, allow)
  }

  close(tabId: string): void {
    this.tabs.get(tabId)?.close()
    this.tabs.delete(tabId)
  }

  closeAll(): void {
    for (const id of [...this.tabs.keys()]) this.close(id)
  }

  private require(tabId: string): Tab {
    const tab = this.tabs.get(tabId)
    if (!tab) throw new Error(`No open tab ${tabId}`)
    return tab
  }
}

export async function summaries(dir: string): Promise<SessionSummary[]> {
  const list = await listSessions({ dir, limit: 30, includeWorktrees: false })
  return list.map((s) => ({
    sessionId: s.sessionId,
    title: s.customTitle || s.summary || s.firstPrompt || s.sessionId,
    lastModified: s.lastModified,
    cwd: s.cwd ?? null
  }))
}

export async function history(sessionId: string, dir: string): Promise<ChatItem[]> {
  const messages = await getSessionMessages(sessionId, { dir })
  let items: ChatItem[] = []
  for (const m of messages) {
    if (m.parent_tool_use_id) continue
    const raw = m.message as any
    if (m.type !== 'user' && m.type !== 'assistant') continue
    items = mergeItems(items, contentToItems(m.type, raw?.content))
  }
  return items
}
