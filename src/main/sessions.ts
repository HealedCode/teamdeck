import {
  query,
  listSessions,
  getSessionMessages,
  forkSession
} from '@anthropic-ai/claude-agent-sdk'
import type {
  Query,
  SDKMessage,
  SDKUserMessage,
  PermissionResult,
  PermissionUpdate,
  HookJSONOutput
} from '@anthropic-ai/claude-agent-sdk'
import { contentToItems, mergeItems, stripAnsi, toolSummary, uid } from '../shared/items'
import type {
  AgentPatch,
  AgentStatus,
  AgentStep,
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

/**
 * In a packaged app the SDK's bundled claude binary sits in app.asar.unpacked, where the
 * SDK's own lookup (inside app.asar) cannot execute it. Point it there explicitly.
 */
export function claudeExecutable(): string | undefined {
  if (!app.isPackaged) return undefined
  const ext = process.platform === 'win32' ? '.exe' : ''
  const pkg = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`
  const dir = createRequire(__filename)
    .resolve(pkg)
    .replace(/package\.json$/, '')
  return `${dir}claude${ext}`.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

type Emit = (tabId: string, event: TabEvent) => void

/** First meaningful line of an agent's text, without Markdown marks, for its one-line status. */
function plainLine(text: string): string {
  const line =
    text
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .split('\n')
      .map((l) => l.replace(/[*_#>`]+/g, '').trim())
      .find((l) => l.length > 2) ?? ''
  return line.slice(0, 160)
}

/** The tool that starts a subagent; "Task" is its former name. */
const AGENT_TOOLS = new Set(['Agent', 'Task'])

const TASK_STATUS: Record<string, AgentStatus | undefined> = {
  pending: 'running',
  running: 'running',
  paused: 'running',
  completed: 'done',
  failed: 'failed',
  killed: 'stopped',
  stopped: 'stopped'
}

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
  private draft = ''
  private pending = new Map<
    string,
    (decision: PermissionDecision, reply?: PermissionReply) => void
  >()
  private q: Query | null = null
  /** Counts Claude Code processes this tab started; a new one replaces a dead one. */
  private generation = 0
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
    this.started = true
    this.q = query({
      prompt: this.input(this.generation),
      options: {
        cwd: this.args.cwd,
        // After a restart this is the session the tab already runs, not only the one it opened with.
        resume: this.sessionId ?? undefined,
        env: {
          ...connectionEnv(),
          ...(getSettings().agentModel
            ? { CLAUDE_CODE_SUBAGENT_MODEL: getSettings().agentModel }
            : {})
        },
        pathToClaudeCodeExecutable: claudeExecutable(),
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        includePartialMessages: true,
        permissionMode: this.mode,
        model: modelOption(this.model),
        effort: this.effort || undefined,
        // Read-only tools over the person's other chats; they never need a permission prompt.
        // Q12: the person decides whether Claude may read other chats, ask first, or not at all.
        ...(getSettings().chatTools === 'off'
          ? {}
          : { mcpServers: { teamdeck: chatToolsServer(() => this.sessionId) } }),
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
    void this.pump(this.q)
    return this.q
  }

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
    this.lastCommand = /^\/\S+/.exec(text.trim())?.[0] ?? null
    this.emit(this.id, {
      type: 'items',
      items: [{ kind: 'user', id: uid(), text, images, refs: refs.map((r) => r.title), delivery }]
    })
    this.emit(this.id, { type: 'status', status: 'running' })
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
  get session(): string | null {
    return this.sessionId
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

  get cwd(): string {
    return this.args.cwd
  }

  async stopAgent(toolUseId: string): Promise<void> {
    for (const [taskId, agentId] of this.taskAgent) {
      if (agentId === toolUseId) await this.q?.stopTask(taskId)
    }
  }

  /**
   * MCP servers as this tab's Claude Code sees them. A new chat starts Claude Code to find out;
   * a reopened one waits for its first message, since it may still be open in a terminal.
   */
  async mcpStatus(): Promise<McpServer[] | null> {
    if (!this.q && this.sessionId) return null
    const list = await this.ensureStarted().mcpServerStatus()
    return list.map((s) => ({
      name: s.name,
      status: s.status,
      error: s.error,
      source: s.source ?? s.scope,
      tools: s.tools?.length ?? 0
    }))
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
      // Not while something still runs or waits for the person.
      if (!this.q || this.running.size || this.pending.size || this.queue.length) return
      log('info', 'tab', `${this.id} idle for ${minutes} min: letting its Claude Code process go`)
      this.asleep = true
      this.q.close()
    }, minutes * 60_000)
  }

  private async pump(q: Query): Promise<void> {
    try {
      for await (const m of q) this.handle(m)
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

  // Subagents. Each Agent tool call in the main conversation gets one card; an agent that
  // starts its own agents folds their steps into that card.

  /** Agent tool call id (at any depth) → id of the top-level agent card it belongs to. */
  private agentRoot = new Map<string, string>()
  /** Agents Claude Code reports as tasks; they finish with a task event, not their tool result. */
  private tracked = new Set<string>()
  /** Task id → agent card id; task_updated carries only the task id. */
  private taskAgent = new Map<string, string>()

  /** Agents and background commands still running, by card id. */
  private running = new Set<string>()

  private agent(toolUseId: string, patch: AgentPatch): void {
    if (patch.status === 'running') this.running.add(toolUseId)
    else if (patch.status) this.running.delete(toolUseId)
    this.emit(this.id, { type: 'agent', toolUseId, patch })
  }

  private async agentGate(toolUseId: string | undefined): Promise<HookJSONOutput> {
    const { askBeforeAgents, agentLimit } = getSettings()
    const others = [...this.running].filter(
      (id) => id !== toolUseId && !id.startsWith('task:')
    ).length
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

  private noteAgentCalls(content: any): void {
    for (const b of Array.isArray(content) ? content : []) {
      if (b?.type !== 'tool_use' || !AGENT_TOOLS.has(b.name)) continue
      this.agentRoot.set(b.id, b.id)
      this.agent(b.id, {
        status: 'running',
        description: String(b.input?.description ?? ''),
        agentType: b.input?.subagent_type ? String(b.input.subagent_type) : null,
        activity: 'Starting…'
      })
    }
  }

  private agentSteps(parentId: string, content: any): void {
    const root = this.agentRoot.get(parentId) ?? parentId
    if (!this.agentRoot.has(root)) return
    const steps: AgentStep[] = []
    for (const b of Array.isArray(content) ? content : []) {
      if (b?.type === 'tool_use') {
        if (AGENT_TOOLS.has(b.name)) this.agentRoot.set(b.id, root)
        steps.push({
          kind: 'tool',
          id: b.id,
          name: b.name,
          summary: toolSummary(b.name, b.input),
          state: 'running'
        })
      } else if (b?.type === 'text' && b.text?.trim()) {
        steps.push({ kind: 'text', id: uid(), text: b.text.trim().slice(0, 600) })
      }
    }
    if (!steps.length) return
    const last = steps[steps.length - 1]
    this.agent(root, {
      steps,
      activity: last.kind === 'tool' ? `${last.name}: ${last.summary}` : plainLine(last.text)
    })
  }

  private agentResults(parentId: string, content: any): void {
    const root = this.agentRoot.get(parentId) ?? parentId
    if (!this.agentRoot.has(root)) return
    for (const b of Array.isArray(content) ? content : []) {
      if (b?.type === 'tool_result')
        this.agent(root, { stepDone: { id: b.tool_use_id, isError: !!b.is_error } })
    }
  }

  private agentTask(msg: any): void {
    let id: string | undefined = msg.tool_use_id ?? this.taskAgent.get(msg.task_id)
    // A top-level task that is not an agent: a shell command left running in the background.
    const shell =
      !!msg.task_id &&
      !msg.parent_task_id &&
      !msg.spawn_depth &&
      !msg.subagent_type &&
      (!id || !this.agentRoot.has(id)) &&
      (this.taskAgent.get(msg.task_id)?.startsWith('task:') || msg.subtype === 'task_started')
    if (shell) {
      id = this.taskAgent.get(msg.task_id) ?? `task:${msg.task_id}`
      if (msg.subtype === 'task_started') {
        this.taskAgent.set(msg.task_id, id)
        this.agent(id, {
          kind: 'shell',
          status: 'running',
          description: String(msg.description ?? 'Background command'),
          agentType: 'background',
          activity: null
        })
        return
      }
    }
    // Otherwise only top-level agent cards; nested agents have none.
    if (!id || (!shell && this.agentRoot.get(id) !== id)) return
    if (msg.task_id) this.taskAgent.set(msg.task_id, id)
    this.tracked.add(id)
    const usage = msg.usage
      ? {
          toolUses: msg.usage.tool_uses ?? 0,
          tokens: msg.usage.total_tokens ?? 0,
          durationMs: msg.usage.duration_ms ?? 0
        }
      : {}
    switch (msg.subtype) {
      case 'task_started':
        this.agent(id, {
          status: 'running',
          ...(msg.description ? { description: String(msg.description) } : {}),
          ...(msg.subagent_type ? { agentType: String(msg.subagent_type) } : {})
        })
        return
      case 'task_progress':
        this.agent(id, {
          ...usage,
          ...(msg.summary
            ? { activity: plainLine(String(msg.summary)) }
            : msg.last_tool_name
              ? { activity: `Using ${msg.last_tool_name}` }
              : {})
        })
        return
      case 'task_updated': {
        const status = TASK_STATUS[msg.patch?.status as string]
        this.agent(id, {
          ...(status ? { status } : {}),
          ...(msg.patch?.error ? { error: String(msg.patch.error) } : {})
        })
        return
      }
      case 'task_notification':
        this.agent(id, {
          status: TASK_STATUS[msg.status as string] ?? 'done',
          ...usage,
          ...(msg.summary ? { activity: plainLine(String(msg.summary)) } : {})
        })
        return
    }
  }

  /** The slash command just sent, e.g. "/cost", to title its output. */
  private lastCommand: string | null = null

  private notice(text: string, tone: 'command' | 'info' | 'warning', title?: string): void {
    this.emit(this.id, { type: 'items', items: [{ kind: 'notice', id: uid(), text, tone, title }] })
  }

  private draftTimer: ReturnType<typeof setTimeout> | null = null

  private setDraft(text: string): void {
    this.draft = text
    // An empty draft (a block ended) goes at once; growing text is batched.
    if (!text) {
      if (this.draftTimer) clearTimeout(this.draftTimer)
      this.draftTimer = null
      this.emit(this.id, { type: 'draft', text })
      return
    }
    if (this.draftTimer) return
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null
      this.emit(this.id, { type: 'draft', text: this.draft })
    }, 50)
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

  private handle(m: SDKMessage): void {
    const msg = m as any
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.sessionId = msg.session_id
          if (this.q) void refreshCatalog(this.q)
          this.emit(this.id, { type: 'session', sessionId: msg.session_id, model: msg.model })
        } else if (msg.subtype === 'local_command_output') {
          const text = stripAnsi(String(msg.content ?? '')).trim()
          if (text) this.notice(text, 'command')
        } else if (msg.subtype === 'compact_boundary') {
          const m = msg.compact_metadata ?? {}
          const sizes = m.pre_tokens
            ? ` (${Math.round(m.pre_tokens / 1000)}k → ${m.post_tokens ? `${Math.round(m.post_tokens / 1000)}k` : 'summary'} tokens)`
            : ''
          this.notice(
            `Conversation compacted${m.trigger === 'auto' ? ' automatically' : ''}${sizes}. Claude keeps a summary of the earlier part.`,
            'info'
          )
        } else if (
          msg.subtype === 'status' &&
          msg.permissionMode &&
          msg.permissionMode !== this.mode
        ) {
          this.mode = msg.permissionMode
          this.emit(this.id, { type: 'mode', mode: msg.permissionMode })
        } else if (msg.subtype === 'informational' && msg.level !== 'info' && msg.content) {
          this.notice(stripAnsi(String(msg.content)), msg.level === 'warning' ? 'warning' : 'info')
        } else if (typeof msg.subtype === 'string' && msg.subtype.startsWith('task_')) {
          this.agentTask(msg)
        }
        return
      case 'conversation_reset':
        if (msg.new_conversation_id) {
          this.sessionId = msg.new_conversation_id
          this.emit(this.id, { type: 'session', sessionId: msg.new_conversation_id })
        }
        this.notice(
          'Conversation cleared. Claude starts from here without the earlier messages.',
          'info'
        )
        return
      case 'stream_event': {
        if (msg.parent_tool_use_id) return
        const ev = msg.event
        if (ev?.type === 'content_block_start' || ev?.type === 'message_start') this.setDraft('')
        else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta')
          this.setDraft(this.draft + ev.delta.text)
        return
      }
      case 'assistant':
        if (msg.parent_tool_use_id) {
          this.agentSteps(msg.parent_tool_use_id, msg.message?.content)
          return
        }
        this.setDraft('')
        // Claude Code answers local commands (/cost, /usage…) itself, as a "<synthetic>" message.
        if (msg.message?.model === '<synthetic>') {
          const content = msg.message?.content
          const text = stripAnsi(
            (Array.isArray(content) ? content : [])
              .filter((b: any) => b?.type === 'text')
              .map((b: any) => b.text)
              .join('\n')
          ).trim()
          if (text)
            this.notice(
              text,
              this.lastCommand ? 'command' : 'info',
              this.lastCommand ? `Output of ${this.lastCommand}` : undefined
            )
          this.lastCommand = null
          return
        }
        this.noteAgentCalls(msg.message?.content)
        this.emit(this.id, {
          type: 'items',
          items: contentToItems('assistant', msg.message?.content, msg.uuid)
        })
        {
          const blocks = Array.isArray(msg.message?.content) ? msg.message.content : []
          const tool = [...blocks].reverse().find((b: any) => b?.type === 'tool_use')
          this.emit(this.id, {
            type: 'activity',
            text: tool ? `${tool.name}: ${toolSummary(tool.name, tool.input)}` : null
          })
        }
        return
      case 'user': {
        if (msg.parent_tool_use_id) {
          this.agentResults(msg.parent_tool_use_id, msg.message?.content)
          return
        }
        // Only tool results: the person's own turns were already shown when sent.
        const rows = contentToItems('user', msg.message?.content).filter((r) => r.kind === 'tool')
        if (rows.length) this.emit(this.id, { type: 'items', items: rows })
        for (const r of rows) {
          // An agent Claude Code tracks as a task reports its own end (a background one long after
          // its tool call returns); for any other, the returned tool call is the end.
          if (r.kind === 'tool' && this.agentRoot.get(r.id) === r.id && !this.tracked.has(r.id)) {
            this.agent(r.id, { status: r.isError ? 'failed' : 'done' })
          }
        }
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
        const text = ok
          ? undefined
          : Array.isArray(msg.errors)
            ? msg.errors.join('\n')
            : msg.subtype
        this.emit(this.id, {
          type: 'items',
          items: [
            {
              kind: 'result',
              id: uid(),
              ok,
              durationMs: msg.duration_ms ?? 0,
              turns: msg.num_turns ?? 0,
              text
            }
          ]
        })
        this.emit(this.id, { type: 'status', status: 'idle' })
        this.emit(this.id, { type: 'activity', text: null })
        void this.reportContext()
        this.scheduleSleep()
        return
      }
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

  mcpStatus(tabId: string): Promise<McpServer[] | null> {
    return this.require(tabId).mcpStatus()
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
  isOpen(sessionId: string): boolean {
    return [...this.tabs.values()].some((t) => t.session === sessionId)
  }

  /** The project folder of an open tab. */
  cwdOf(tabId: string): string | null {
    return this.tabs.get(tabId)?.cwd ?? null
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
  const messages = await getSessionMessages(sessionId, { dir })
  let items: ChatItem[] = []
  for (const m of messages) {
    if (m.parent_tool_use_id) continue
    const raw = m.message as any
    if (m.type !== 'user' && m.type !== 'assistant') continue
    items = mergeItems(items, contentToItems(m.type, raw?.content, m.uuid))
  }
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
