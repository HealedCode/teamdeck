import { query, listSessions, forkSession } from '@anthropic-ai/claude-agent-sdk'
import type {
  Query,
  SDKUserMessage,
  PermissionResult,
  PermissionUpdate,
  HookJSONOutput
} from '@anthropic-ai/claude-agent-sdk'
import { uid } from '../shared/items'
import type {
  ChatItem,
  ChatRef,
  Delivery,
  Effort,
  ImageAttachment,
  PermissionDecision,
  PermissionReply,
  PermissionMode,
  SessionSummary,
  StartTabArgs,
  TabEvent,
  McpServer
} from '../shared/types'
import { app } from 'electron'
import { createRequire } from 'module'
import { connectionEnv } from './connection'
import { CHAT_TOOL_NAMES, attachedChatBlock, chatToolsServer } from './chats'
import { refreshCatalog } from './catalog'
import { getSettings } from './settings'
import { log } from './log'
import { findChatFile } from './chatFiles'
import { stat } from 'fs/promises'
import { execFile } from 'child_process'
import { TabHandler } from './tabHandler'
import { historyItems } from './searchIndex'

/**
 * In a packaged app the SDK's bundled claude binary sits in app.asar.unpacked, where the
 * SDK's own lookup (inside app.asar) cannot execute it. Point it there explicitly.
 */
export function claudeExecutable(): string | undefined {
  return app.isPackaged ? claudeBinary() : undefined
}

/** The Claude Code program the SDK ships, to run its own commands such as "mcp login". */
export function claudeBinary(): string {
  const ext = process.platform === 'win32' ? '.exe' : ''
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`
  const dir = createRequire(__filename)
    .resolve(pkg)
    .replace(/package\.json$/, '')
  return `${dir}claude${ext}`.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

type Emit = (tabId: string, event: TabEvent) => void

/** The model menu's "default" entry means: let Claude Code choose. */
const modelOption = (model: string): string | undefined =>
  model && model !== 'default' ? model : undefined
type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One open conversation: a long-lived Claude Code process fed through streaming input. */
class Tab {
  private queue: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private closed = false
  private pending = new Map<
    string,
    (decision: PermissionDecision, reply?: PermissionReply) => void
  >()
  private q: Query | null = null
  /** Counts Claude Code processes this tab started; a new one replaces a dead one. */
  private generation = 0
  /** Turns this tab's SDK messages into events; also holds its session id and mode. */
  private readonly handler: TabHandler
  private model: string
  private effort: Effort

  constructor(
    readonly id: string,
    private readonly args: StartTabArgs,
    private readonly emit: Emit
  ) {
    this.handler = new TabHandler(
      (event) => this.emit(this.id, event),
      { sessionId: args.resumeSessionId ?? null, mode: args.permissionMode ?? 'default' },
      {
        onInit: () => {
          if (this.q) void refreshCatalog(this.q)
        },
        onTurnEnd: () => {
          void this.reportContext()
          this.scheduleSleep()
        }
      }
    )
    this.model = args.model ?? ''
    this.effort = args.effort ?? ''
  }

  /**
   * Claude Code starts on the first message, not when the tab opens: only viewing an old
   * session must not touch it, since it may still be open in a terminal.
   */
  private ensureStarted(): Query {
    if (this.q) return this.q
    this.started = true
    this.q = query({
      prompt: this.input(this.generation),
      options: {
        cwd: this.args.cwd,
        // After a restart this is the session the tab already runs, not only the one it opened with.
        resume: this.handler.sessionId ?? undefined,
        env: {
          ...connectionEnv(),
          ...(getSettings().agentModel
            ? { CLAUDE_CODE_SUBAGENT_MODEL: getSettings().agentModel }
            : {}),
          // Keeps next-message suggestions on near a usage limit too (and off when turned off).
          CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: getSettings().promptSuggestions ? 'true' : 'false'
        },
        pathToClaudeCodeExecutable: claudeExecutable(),
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        includePartialMessages: true,
        promptSuggestions: getSettings().promptSuggestions,
        permissionMode: this.handler.mode,
        model: modelOption(this.model),
        effort: this.effort || undefined,
        // Read-only tools over the person's other chats; they never need a permission prompt.
        // Q12: the person decides whether Claude may read other chats, ask first, or not at all.
        ...(getSettings().chatTools === 'off'
          ? {}
          : { mcpServers: { teamdeck: chatToolsServer(() => this.handler.sessionId) } }),
        ...(getSettings().chatTools === 'on' ? { allowedTools: CHAT_TOOL_NAMES } : {}),
        // Lets the person switch a running tab to "bypass" from the mode menu; the tab still
        // starts in whatever mode they picked.
        allowDangerouslySkipPermissions: true,
        // F7: before a subagent starts, ask when the person wants that, or when this chat
        // already runs as many agents as allowed.
        hooks: {
          PreToolUse: [
            { matcher: 'Agent|Task', hooks: [(_input, toolUseId) => this.agentGate(toolUseId)] }
          ]
        },
        canUseTool: (toolName, input, { signal, suggestions }) =>
          this.askPermission(toolName, input, signal, suggestions)
      }
    })
    this.pumping = this.pump(this.q)
    return this.q
  }

  /** Resolves when the current Claude Code process has ended. */
  private pumping: Promise<void> | null = null

  private async *input(generation: number): AsyncGenerator<SDKUserMessage> {
    while (!this.closed && generation === this.generation) {
      while (this.queue.length) yield this.queue.shift()!
      await new Promise<void>((resolve) => (this.wake = resolve))
      this.wake = null
    }
  }

  /** True once this tab has started Claude Code; used by the "open elsewhere" check. */
  started = false

  async send(
    text: string,
    images: ImageAttachment[],
    refs: ChatRef[],
    delivery?: Delivery
  ): Promise<void> {
    if (this.sleepTimer) clearTimeout(this.sleepTimer)
    this.sleepTimer = null
    this.handler.lastCommand = /^\/\S+/.exec(text.trim())?.[0] ?? null
    this.emit(this.id, {
      type: 'items',
      items: [{ kind: 'user', id: uid(), text, images, refs: refs.map((r) => r.title), delivery }]
    })
    this.emit(this.id, { type: 'status', status: 'running' })
    this.handler.markBusy()
    const content: any[] = images.map((img) => ({
      type: 'image',
      source: { type: 'base64', media_type: img.mediaType as ImageMediaType, data: img.data }
    }))
    for (const ref of refs) content.push({ type: 'text', text: await attachedChatBlock(ref) })
    if (text.trim()) content.push({ type: 'text', text })
    // While Claude works, "next" reaches it mid-turn (as typing in Claude Code does), "later" after the turn.
    this.queue.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      ...(delivery ? { priority: delivery } : {})
    })
    this.ensureStarted()
    this.wake?.()
  }

  async interrupt(): Promise<void> {
    await this.q?.interrupt()
  }

  respond(requestId: string, decision: PermissionDecision, reply?: PermissionReply): void {
    this.pending.get(requestId)?.(decision, reply)
  }

  /** The Claude Code session this tab runs, once known. */
  /** Agents or background commands of this tab still at work. */
  get hasBackground(): boolean {
    return this.handler.running.size > 0
  }

  get session(): string | null {
    return this.handler.sessionId
  }

  async setMode(mode: PermissionMode): Promise<void> {
    this.handler.mode = mode
    // Before the first message there is no process yet; ensureStarted picks the mode up.
    await this.q?.setPermissionMode(mode)
  }

  async setModel(model: string): Promise<void> {
    this.model = model
    // Before the first message there is no process yet; ensureStarted picks the model up.
    await this.q?.setModel(modelOption(model))
  }

  get cwd(): string {
    return this.args.cwd
  }

  async stopAgent(toolUseId: string): Promise<void> {
    for (const taskId of this.handler.tasksOf(toolUseId)) await this.q?.stopTask(taskId)
  }

  /**
   * MCP servers as this tab's Claude Code sees them. A new chat starts Claude Code to find out;
   * a reopened one waits for its first message, since it may still be open in a terminal.
   */
  async mcpStatus(start = false): Promise<McpServer[] | null> {
    // A reopened chat this app has not started yet waits for its first message, unless the
    // person asks for the servers now.
    if (!start && !this.q && this.handler.sessionId && !this.started) return null
    const list = await this.ensureStarted().mcpServerStatus()
    return list.map((s) => ({
      name: s.name,
      status: s.status,
      error: s.error,
      source: s.source ?? s.scope,
      tools: s.tools?.length ?? 0
    }))
  }

  /**
   * Starts Claude Code again for this chat, so it reads the MCP servers as they are configured
   * now: a server added or signed in to after the chat started shows up. The chat continues
   * where it was. Not while Claude works.
   */
  async mcpReload(): Promise<void> {
    if (this.handler.busy || this.handler.running.size || this.pending.size || this.queue.length)
      throw new Error('Claude is working in this chat. Reload the servers when it has finished.')
    if (!this.q) return
    this.asleep = true
    const ended = this.pumping
    this.q.close()
    await ended
  }

  /**
   * Signs in to an MCP server with Claude Code's own "mcp login": it opens the browser and
   * stores the token where every Claude Code session finds it.
   */
  async mcpLogin(name: string): Promise<void> {
    const known = (await this.mcpStatus())?.some((s) => s.name === name)
    if (!known) throw new Error(`No MCP server named "${name}" in this chat.`)
    await new Promise<void>((resolve, reject) => {
      // No shell: the name is passed as one argument, whatever it contains.
      execFile(
        claudeBinary(),
        ['mcp', 'login', name],
        { cwd: this.args.cwd, windowsHide: true, timeout: 5 * 60_000 },
        (err, stdout, stderr) => {
          if (!err) return resolve()
          const text = `${stderr || stdout || err.message}`.trim().split('\n').slice(-3).join(' ')
          reject(
            new Error(
              (err as { killed?: boolean }).killed
                ? 'Sign-in was not finished within 5 minutes.'
                : text.slice(0, 300)
            )
          )
        }
      )
    })
    await this.q?.reconnectMcpServer(name).catch(() => {})
  }

  async mcpToggle(name: string, enabled: boolean): Promise<void> {
    await this.ensureStarted().toggleMcpServer(name, enabled)
  }

  async mcpReconnect(name: string): Promise<void> {
    await this.ensureStarted().reconnectMcpServer(name)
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
    this.emit(this.id, {
      type: 'permission',
      request: { requestId, toolName, input, canAlwaysAllow }
    })
    return new Promise<PermissionResult>((resolve) => {
      const finish = (decision: PermissionDecision, reply?: PermissionReply): void => {
        if (!this.pending.has(requestId)) return
        this.pending.delete(requestId)
        this.emit(this.id, { type: 'permission-resolved', requestId })
        if (decision === 'deny')
          resolve({
            behavior: 'deny',
            message: reply?.message?.trim() || 'The user declined this action.'
          })
        // Answers to AskUserQuestion travel inside the tool input, as Claude Code's own dialog sends them.
        else if (reply?.answers)
          resolve({ behavior: 'allow', updatedInput: { ...input, answers: reply.answers } })
        // "Always" applies the rules Claude Code suggested, the same as the terminal's
        // "don't ask again" choice.
        else if (decision === 'always' && canAlwaysAllow)
          resolve({ behavior: 'allow', updatedInput: input, updatedPermissions: suggestions })
        else resolve({ behavior: 'allow', updatedInput: input })
      }
      this.pending.set(requestId, finish)
      signal.addEventListener('abort', () => finish('deny'), { once: true })
    })
  }

  private sleepTimer: ReturnType<typeof setTimeout> | null = null
  /** The process was let go on purpose; the tab is idle, not stopped. */
  private asleep = false

  private scheduleSleep(): void {
    if (this.sleepTimer) clearTimeout(this.sleepTimer)
    const minutes = getSettings().idleSleepMinutes
    if (!minutes) return
    this.sleepTimer = setTimeout(() => {
      this.sleepTimer = null
      if (!this.q) return
      // Not while a turn runs, an agent works or something waits for the person: look again later.
      if (this.handler.busy || this.handler.running.size || this.pending.size || this.queue.length)
        return this.scheduleSleep()
      log('info', 'tab', `${this.id} idle for ${minutes} min: letting its Claude Code process go`)
      this.asleep = true
      this.q.close()
    }, minutes * 60_000)
  }

  private async pump(q: Query): Promise<void> {
    try {
      for await (const m of q) this.handler.handle(m)
    } catch (err) {
      if (!this.closed) {
        console.error(`[tab ${this.id}] Claude Code stopped:`, err)
        this.emit(this.id, {
          type: 'items',
          items: [
            { kind: 'error', id: uid(), text: err instanceof Error ? err.message : String(err) }
          ]
        })
        this.emit(this.id, { type: 'status', status: 'error' })
      }
      return
    } finally {
      // The process is gone: the next message starts a new one that resumes this session.
      this.handler.processEnded()
      if (this.q === q) {
        this.q = null
        this.generation++
        this.wake?.()
      }
    }
    if (this.asleep) {
      this.asleep = false
      return
    }
    if (!this.closed) this.emit(this.id, { type: 'status', status: 'closed' })
  }

  private async agentGate(toolUseId: string | undefined): Promise<HookJSONOutput> {
    const { askBeforeAgents, agentLimit } = getSettings()
    // Agents that started before this one (cards keep their start order), so of several
    // started in one message the first ones run and only those over the limit ask.
    const agents = [...this.handler.running].filter((id) => !id.startsWith('task:'))
    const at = toolUseId ? agents.indexOf(toolUseId) : -1
    const others = at >= 0 ? at : agents.length
    const reason = askBeforeAgents
      ? 'TeamDeck asks before each subagent (Settings).'
      : agentLimit > 0 && others >= agentLimit
        ? `This chat already runs ${others} agents; the limit in Settings is ${agentLimit}.`
        : null
    if (!reason) return {}
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: reason
      }
    }
  }

  /** After a turn: how full the context is (F4). Answered from the last usage, no extra API call. */
  private async reportContext(): Promise<void> {
    try {
      const usage = await this.q?.getContextUsage({ detail: 'summary' })
      if (usage)
        this.emit(this.id, {
          type: 'context',
          percentage: Math.round(usage.percentage),
          used: usage.totalTokens,
          max: usage.maxTokens
        })
    } catch {
      // Older Claude Code or a closed process: no number this turn.
    }
  }
}

export class SessionManager {
  private tabs = new Map<string, Tab>()
  /** Session id → when a tab of this app last worked in it. */
  private ownWrites = new Map<string, number>()
  private readonly emit: Emit

  constructor(emit: Emit) {
    this.emit = (tabId, event) => {
      if (event.type === 'status' || event.type === 'items') {
        const session = this.tabs.get(tabId)?.session
        if (session) this.ownWrites.set(session, Date.now())
      }
      emit(tabId, event)
    }
  }

  /** A chat this app just wrote itself, e.g. a fork: not a sign that someone else has it open. */
  markOwn(sessionId: string): void {
    this.ownWrites.set(sessionId, Date.now())
  }

  /**
   * True when a tab is about to resume a chat whose file changed in the last minute without this
   * app: most likely it is open in a terminal, and two writers would tangle its history.
   */
  async openElsewhere(tabId: string): Promise<boolean> {
    const tab = this.tabs.get(tabId)
    const session = tab?.session
    if (!tab || tab.started || !session) return false
    const file = await findChatFile(session)
    if (!file) return false
    const changed = (await stat(file)).mtimeMs
    const ours = this.ownWrites.get(session) ?? 0
    return Date.now() - changed < 60_000 && changed > ours + 2_000
  }

  start(args: StartTabArgs): string {
    const id = uid()
    this.tabs.set(id, new Tab(id, args, this.emit))
    return id
  }

  send(
    tabId: string,
    text: string,
    images: ImageAttachment[],
    refs: ChatRef[],
    delivery?: Delivery
  ): Promise<void> {
    return this.require(tabId).send(text, images, refs, delivery)
  }

  interrupt(tabId: string): Promise<void> {
    return this.require(tabId).interrupt()
  }

  respond(
    tabId: string,
    requestId: string,
    decision: PermissionDecision,
    reply?: PermissionReply
  ): void {
    this.tabs.get(tabId)?.respond(requestId, decision, reply)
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

  mcpStatus(tabId: string, start?: boolean): Promise<McpServer[] | null> {
    return this.require(tabId).mcpStatus(start)
  }

  mcpReload(tabId: string): Promise<void> {
    return this.require(tabId).mcpReload()
  }

  mcpLogin(tabId: string, name: string): Promise<void> {
    return this.require(tabId).mcpLogin(name)
  }

  mcpToggle(tabId: string, name: string, enabled: boolean): Promise<void> {
    return this.require(tabId).mcpToggle(name, enabled)
  }

  mcpReconnect(tabId: string, name: string): Promise<void> {
    return this.require(tabId).mcpReconnect(name)
  }

  stopAgent(tabId: string, toolUseId: string): Promise<void> {
    return this.require(tabId).stopAgent(toolUseId)
  }

  /** True when a tab runs this chat; such a chat must not be moved or deleted. */
  /** Some tab still has an agent or a background command at work. */
  anyBackground(): boolean {
    return [...this.tabs.values()].some((t) => t.hasBackground)
  }

  isOpen(sessionId: string): boolean {
    return [...this.tabs.values()].some((t) => t.session === sessionId)
  }

  /** The project folder of an open tab. */
  cwdOf(tabId: string): string | null {
    return this.tabs.get(tabId)?.cwd ?? null
  }

  close(tabId: string): void {
    const tab = this.tabs.get(tabId)
    // Claude Code writes a last line as it exits: that change is this app's too.
    if (tab?.session) this.ownWrites.set(tab.session, Date.now())
    tab?.close()
    this.tabs.delete(tabId)
  }

  /** When a tab of this app last worked in the chat; 0 when never (since the app started). */
  lastOwnWrite(sessionId: string): number {
    return this.ownWrites.get(sessionId) ?? 0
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

export async function summaries(dir: string, all = false): Promise<SessionSummary[]> {
  const list = await listSessions({ dir, limit: all ? undefined : 30, includeWorktrees: false })
  return list.map((s) => ({
    sessionId: s.sessionId,
    title: s.customTitle || s.summary || s.firstPrompt || s.sessionId,
    lastModified: s.lastModified,
    cwd: s.cwd ?? null
  }))
}

export async function fork(
  sessionId: string,
  dir: string,
  upToUuid?: string
): Promise<{ sessionId: string }> {
  return forkSession(sessionId, { dir, upToMessageId: upToUuid })
}

/** Rows a saved chat opens with; older ones come on request, so long chats open quickly (PF4). */
const HISTORY_TAIL = 300
export const LOAD_EARLIER_ID = 'load-earlier'

export async function history(sessionId: string, dir: string, all = false): Promise<ChatItem[]> {
  // Parsed in the search thread: a long transcript never blocks the window.
  const items = await historyItems(sessionId, dir)
  if (all || items.length <= HISTORY_TAIL) return items
  const hidden = items.length - HISTORY_TAIL
  return [
    {
      kind: 'notice',
      id: LOAD_EARLIER_ID,
      tone: 'info',
      text: `${hidden} earlier rows are not shown`
    },
    ...items.slice(-HISTORY_TAIL)
  ]
}
