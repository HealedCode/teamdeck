import { query, listSessions, getSessionMessages } from '@anthropic-ai/claude-agent-sdk'
import type { Query, SDKMessage, SDKUserMessage, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { contentToItems, mergeItems, uid } from '../shared/items'
import type {
  ChatItem,
  ChatRef,
  Effort,
  ImageAttachment,
  PermissionDecision,
  PermissionMode,
  SessionSummary,
  StartTabArgs,
  TabEvent
} from '../shared/types'
import { app } from 'electron'
import { createRequire } from 'module'
import { proxiedEnv } from './proxy'
import { CHAT_TOOL_NAMES, attachedChatBlock, chatToolsServer } from './chats'
import { refreshCatalog } from './catalog'

/**
 * In a packaged app the SDK's bundled claude binary sits in app.asar.unpacked, where the
 * SDK's own lookup (inside app.asar) cannot execute it. Point it there explicitly.
 */
export function claudeExecutable(): string | undefined {
  if (!app.isPackaged) return undefined
  const ext = process.platform === 'win32' ? '.exe' : ''
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`
  const dir = createRequire(__filename).resolve(pkg).replace(/package\.json$/, '')
  return `${dir}claude${ext}`.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

type Emit = (tabId: string, event: TabEvent) => void

/** The model menu's "default" entry means: let Claude Code choose. */
const modelOption = (model: string): string | undefined => (model && model !== 'default' ? model : undefined)
type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One open conversation: a long-lived Claude Code process fed through streaming input. */
class Tab {
  private queue: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private closed = false
  private draft = ''
  private pending = new Map<string, (decision: PermissionDecision) => void>()
  private q: Query | null = null
  private mode: PermissionMode
  private sessionId: string | null
  private model: string
  private effort: Effort

  constructor(
    readonly id: string,
    private readonly args: StartTabArgs,
    private readonly emit: Emit
  ) {
    this.mode = args.permissionMode ?? 'default'
    this.sessionId = args.resumeSessionId ?? null
    this.model = args.model ?? ''
    this.effort = args.effort ?? ''
  }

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
        permissionMode: this.mode,
        model: modelOption(this.model),
        effort: this.effort || undefined,
        // Read-only tools over the person's other chats; they never need a permission prompt.
        mcpServers: { teamdeck: chatToolsServer(() => this.sessionId) },
        allowedTools: CHAT_TOOL_NAMES,
        // Lets the person switch a running tab to "bypass" from the mode menu; the tab still
        // starts in whatever mode they picked.
        allowDangerouslySkipPermissions: true,
        canUseTool: (toolName, input, { signal, suggestions }) => this.askPermission(toolName, input, signal, suggestions)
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

  async send(text: string, images: ImageAttachment[], refs: ChatRef[]): Promise<void> {
    this.emit(this.id, { type: 'items', items: [{ kind: 'user', id: uid(), text, images, refs: refs.map((r) => r.title) }] })
    this.emit(this.id, { type: 'status', status: 'running' })
    const content: any[] = images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType as ImageMediaType, data: img.data }
    }))
    for (const ref of refs) content.push({ type: 'text', text: await attachedChatBlock(ref) })
    if (text.trim()) content.push({ type: 'text', text })
    this.queue.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null })
    this.ensureStarted()
    this.wake?.()
  }

  async interrupt(): Promise<void> {
    await this.q?.interrupt()
  }

  respond(requestId: string, decision: PermissionDecision): void {
    this.pending.get(requestId)?.(decision)
  }

  async setMode(mode: PermissionMode): Promise<void> {
    this.mode = mode
    // Before the first message there is no process yet; ensureStarted picks the mode up.
    await this.q?.setPermissionMode(mode)
  }

  async setModel(model: string): Promise<void> {
    this.model = model
    // Before the first message there is no process yet; ensureStarted picks the model up.
    await this.q?.setModel(modelOption(model))
  }

  async setEffort(effort: Effort): Promise<void> {
    this.effort = effort
    // null goes back to the model's default effort.
    await this.q?.applyFlagSettings({ effortLevel: effort || null })
  }

  close(): void {
    this.closed = true
    for (const resolve of this.pending.values()) resolve('deny')
    this.wake?.()
    this.q?.close()
  }

  private askPermission(
    toolName: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
    suggestions: PermissionUpdate[] | undefined
  ): Promise<PermissionResult> {
    const requestId = uid()
    const canAlwaysAllow = !!suggestions?.length
    this.emit(this.id, { type: 'permission', request: { requestId, toolName, input, canAlwaysAllow } })
    return new Promise<PermissionResult>((resolve) => {
      const finish = (decision: PermissionDecision): void => {
        if (!this.pending.has(requestId)) return
        this.pending.delete(requestId)
        this.emit(this.id, { type: 'permission-resolved', requestId })
        if (decision === 'deny') resolve({ behavior: 'deny', message: 'The user declined this action.' })
        // "Always" applies the rules Claude Code suggested, the same as the terminal's
        // "don't ask again" choice.
        else if (decision === 'always' && canAlwaysAllow) resolve({ behavior: 'allow', updatedInput: input, updatedPermissions: suggestions })
        else resolve({ behavior: 'allow', updatedInput: input })
      }
      this.pending.set(requestId, finish)
      signal.addEventListener('abort', () => finish('deny'), { once: true })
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
        if (msg.subtype === 'init') {
          this.sessionId = msg.session_id
          if (this.q) void refreshCatalog(this.q)
          this.emit(this.id, { type: 'session', sessionId: msg.session_id, model: msg.model })
        }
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

  send(tabId: string, text: string, images: ImageAttachment[], refs: ChatRef[]): Promise<void> {
    return this.require(tabId).send(text, images, refs)
  }

  interrupt(tabId: string): Promise<void> {
    return this.require(tabId).interrupt()
  }

  respond(tabId: string, requestId: string, decision: PermissionDecision): void {
    this.tabs.get(tabId)?.respond(requestId, decision)
  }

  setMode(tabId: string, mode: PermissionMode): Promise<void> {
    return this.require(tabId).setMode(mode)
  }

  setModel(tabId: string, model: string): Promise<void> {
    return this.require(tabId).setModel(model)
  }

  setEffort(tabId: string, effort: Effort): Promise<void> {
    return this.require(tabId).setEffort(effort)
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
