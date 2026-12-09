import { contentToItems, stripAnsi, toolSummary, uid } from '../shared/items'
import type { AgentPatch, AgentStatus, AgentStep, PermissionMode, TabEvent } from '../shared/types'
import {
  AnyMessage,
  AssistantMessage,
  CompactBoundaryMessage,
  ConversationResetMessage,
  InformationalMessage,
  InitMessage,
  LocalCommandOutputMessage,
  PromptSuggestionMessage,
  ResultMessage,
  StatusMessage,
  StreamEventMessage,
  SystemMessage,
  TaskMessage,
  UserMessage,
  contentBlocks,
  inputField,
  noteUnknownType,
  parseAs
} from './sdkMessages'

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

/** Things only the tab can do, since they need the Claude Code process. */
export interface TabHandlerHooks {
  /** Claude Code reported its session; called before the session event goes out. */
  onInit?: () => void
  /** A real turn finished (not a replayed result); called after its events went out. */
  onTurnEnd?: () => void
}

/**
 * Turns the SDK messages of one tab into tab events. Holds the per-tab state this needs and
 * nothing that needs the process, so it can be fed recorded messages in tests.
 */
export class TabHandler {
  /** The Claude Code session this tab runs, once known. */
  sessionId: string | null
  mode: PermissionMode
  /** The slash command just sent, e.g. "/cost", to title its output. */
  lastCommand: string | null = null

  private draft = ''
  private draftTimer: ReturnType<typeof setTimeout> | null = null

  // Subagents. Each Agent tool call in the main conversation gets one card; an agent that
  // starts its own agents folds their steps into that card.

  /** Agent tool call id (at any depth) → id of the top-level agent card it belongs to. */
  private agentRoot = new Map<string, string>()
  /** Agents Claude Code reports as tasks; they finish with a task event, not their tool result. */
  private tracked = new Set<string>()
  /** Task id → agent card id; task_updated carries only the task id. */
  private taskAgent = new Map<string, string>()
  /** Agents and background commands still running, by card id. */
  private runningCards = new Set<string>()

  constructor(
    private readonly emit: (event: TabEvent) => void,
    init: { sessionId: string | null; mode: PermissionMode },
    private readonly hooks: TabHandlerHooks = {}
  ) {
    this.sessionId = init.sessionId
    this.mode = init.mode
  }

  /** Agents and background commands still running, by card id. */
  get running(): ReadonlySet<string> {
    return this.runningCards
  }

  /**
   * A turn is in progress. Set by live streaming, not only by a message the person sends:
   * a queued message or a turn Claude starts when a background task ends runs too (review 2, 4).
   */
  private turnBusy = false
  get busy(): boolean {
    return this.turnBusy
  }

  /** Called by the tab when it sends a message; the status line is already "running". */
  markBusy(): void {
    this.turnBusy = true
  }

  /** The process ended: nothing runs any more, so working cards stop spinning (review 2, 7). */
  processEnded(): void {
    this.turnBusy = false
    for (const id of [...this.runningCards]) this.agent(id, { status: 'stopped' })
  }

  /** Task ids Claude Code runs for this agent card, to stop it. */
  tasksOf(toolUseId: string): string[] {
    return [...this.taskAgent].filter(([, agentId]) => agentId === toolUseId).map(([id]) => id)
  }

  handle(raw: unknown): void {
    const base = parseAs(AnyMessage, raw, 'SDK')
    if (!base) return
    switch (base.type) {
      case 'system':
        this.system(raw)
        return
      case 'conversation_reset': {
        const msg = parseAs(ConversationResetMessage, raw, 'conversation_reset')
        if (!msg) return
        if (msg.new_conversation_id) {
          this.sessionId = msg.new_conversation_id
          this.emit({ type: 'session', sessionId: msg.new_conversation_id })
        }
        this.notice(
          'Conversation cleared. Claude starts from here without the earlier messages.',
          'info'
        )
        return
      }
      case 'stream_event': {
        const msg = parseAs(StreamEventMessage, raw, 'stream_event')
        if (!msg || msg.parent_tool_use_id) return
        // Live output means a turn runs, whoever started it.
        if (!this.turnBusy) {
          this.turnBusy = true
          this.emit({ type: 'status', status: 'running' })
        }
        const ev = msg.event
        if (ev?.type === 'content_block_start' || ev?.type === 'message_start') this.setDraft('')
        else if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta')
          this.setDraft(this.draft + ev.delta.text)
        return
      }
      case 'assistant':
        this.assistant(raw)
        return
      case 'user':
        this.user(raw)
        return
      case 'result':
        this.result(raw)
        return
      case 'prompt_suggestion': {
        const msg = parseAs(PromptSuggestionMessage, raw, 'prompt_suggestion')
        if (msg?.suggestion.trim()) this.emit({ type: 'suggestion', text: msg.suggestion.trim() })
        return
      }
      default:
        noteUnknownType(base.type)
    }
  }

  private system(raw: unknown): void {
    const sys = parseAs(SystemMessage, raw, 'system')
    if (!sys) return
    switch (sys.subtype) {
      case 'init': {
        const msg = parseAs(InitMessage, raw, 'system init')
        if (!msg) return
        this.sessionId = msg.session_id
        this.hooks.onInit?.()
        this.emit({ type: 'session', sessionId: msg.session_id, model: msg.model ?? undefined })
        return
      }
      case 'local_command_output': {
        const msg = parseAs(LocalCommandOutputMessage, raw, 'local_command_output')
        if (!msg) return
        const text = stripAnsi(String(msg.content ?? '')).trim()
        if (text) this.notice(text, 'command')
        return
      }
      case 'compact_boundary': {
        const msg = parseAs(CompactBoundaryMessage, raw, 'compact_boundary')
        if (!msg) return
        const m = msg.compact_metadata ?? {}
        const sizes = m.pre_tokens
          ? ` (${Math.round(m.pre_tokens / 1000)}k → ${m.post_tokens ? `${Math.round(m.post_tokens / 1000)}k` : 'summary'} tokens)`
          : ''
        this.notice(
          `Conversation compacted${m.trigger === 'auto' ? ' automatically' : ''}${sizes}. Claude keeps a summary of the earlier part.`,
          'info'
        )
        return
      }
      case 'status': {
        const msg = parseAs(StatusMessage, raw, 'status')
        if (!msg || !msg.permissionMode || msg.permissionMode === this.mode) return
        this.mode = msg.permissionMode as PermissionMode
        this.emit({ type: 'mode', mode: this.mode })
        return
      }
      case 'informational': {
        const msg = parseAs(InformationalMessage, raw, 'informational')
        if (!msg || msg.level === 'info' || !msg.content) return
        this.notice(stripAnsi(String(msg.content)), msg.level === 'warning' ? 'warning' : 'info')
        return
      }
      default:
        if (sys.subtype.startsWith('task_')) {
          const msg = parseAs(TaskMessage, raw, sys.subtype)
          if (msg) this.agentTask(msg)
        }
    }
  }

  private assistant(raw: unknown): void {
    const msg = parseAs(AssistantMessage, raw, 'assistant')
    if (!msg) return
    const content = msg.message?.content
    if (msg.parent_tool_use_id) {
      this.agentSteps(msg.parent_tool_use_id, content)
      return
    }
    this.setDraft('')
    const blocks = contentBlocks(content)
    // Claude Code answers local commands (/cost, /usage…) itself, as a "<synthetic>" message.
    if (msg.message?.model === '<synthetic>') {
      const text = stripAnsi(
        blocks
          .filter((b) => b.type === 'text')
          .map((b) => b.text)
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
    this.noteAgentCalls(content)
    this.emit({ type: 'items', items: contentToItems('assistant', content, msg.uuid) })
    const tool = [...blocks].reverse().find((b) => b.type === 'tool_use')
    this.emit({
      type: 'activity',
      text: tool ? `${tool.name}: ${toolSummary(tool.name, tool.input)}` : null
    })
  }

  private user(raw: unknown): void {
    const msg = parseAs(UserMessage, raw, 'user')
    if (!msg) return
    if (msg.parent_tool_use_id) {
      this.agentResults(msg.parent_tool_use_id, msg.message?.content)
      return
    }
    // Only tool results: the person's own turns were already shown when sent.
    const rows = contentToItems('user', msg.message?.content).filter((r) => r.kind === 'tool')
    if (rows.length) this.emit({ type: 'items', items: rows })
    for (const r of rows) {
      // An agent Claude Code tracks as a task reports its own end (a background one long after
      // its tool call returns); for any other, the returned tool call is the end.
      if (r.kind === 'tool' && this.agentRoot.get(r.id) === r.id && !this.tracked.has(r.id)) {
        this.agent(r.id, { status: r.isError ? 'failed' : 'done' })
      }
    }
  }

  private result(raw: unknown): void {
    const msg = parseAs(ResultMessage, raw, 'result')
    if (!msg) return
    this.turnBusy = false
    this.setDraft('')
    const ok = msg.subtype === 'success' && !msg.is_error
    // A resumed session reports empty results for replayed state; they are not turns.
    if (ok && !msg.num_turns) {
      this.emit({ type: 'status', status: 'idle' })
      return
    }
    const text = ok
      ? undefined
      : Array.isArray(msg.errors)
        ? msg.errors.join('\n')
        : (msg.subtype ?? undefined)
    this.emit({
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
    this.emit({ type: 'status', status: 'idle' })
    this.emit({ type: 'activity', text: null })
    this.hooks.onTurnEnd?.()
  }

  private agent(toolUseId: string, patch: AgentPatch): void {
    if (patch.status === 'running') this.runningCards.add(toolUseId)
    else if (patch.status) this.runningCards.delete(toolUseId)
    this.emit({ type: 'agent', toolUseId, patch })
  }

  private noteAgentCalls(content: unknown): void {
    for (const b of contentBlocks(content)) {
      if (b.type !== 'tool_use' || !AGENT_TOOLS.has(b.name)) continue
      this.agentRoot.set(b.id, b.id)
      const agentType = inputField(b.input, 'subagent_type')
      this.agent(b.id, {
        status: 'running',
        description: String(inputField(b.input, 'description') ?? ''),
        agentType: agentType ? String(agentType) : null,
        activity: 'Starting…'
      })
    }
  }

  private agentSteps(parentId: string, content: unknown): void {
    const root = this.agentRoot.get(parentId) ?? parentId
    if (!this.agentRoot.has(root)) return
    const steps: AgentStep[] = []
    for (const b of contentBlocks(content)) {
      if (b.type === 'tool_use') {
        if (AGENT_TOOLS.has(b.name)) this.agentRoot.set(b.id, root)
        steps.push({
          kind: 'tool',
          id: b.id,
          name: b.name,
          summary: toolSummary(b.name, b.input),
          state: 'running'
        })
      } else if (b.type === 'text' && b.text.trim()) {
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

  private agentResults(parentId: string, content: unknown): void {
    const root = this.agentRoot.get(parentId) ?? parentId
    if (!this.agentRoot.has(root)) return
    for (const b of contentBlocks(content)) {
      if (b.type === 'tool_result')
        this.agent(root, { stepDone: { id: b.tool_use_id, isError: !!b.is_error } })
    }
  }

  private agentTask(msg: TaskMessage): void {
    const taskId = msg.task_id
    let id: string | undefined =
      msg.tool_use_id ?? (taskId ? this.taskAgent.get(taskId) : undefined)
    // A top-level task that is not an agent: a shell command left running in the background.
    const shell =
      !!taskId &&
      !msg.parent_task_id &&
      !msg.spawn_depth &&
      !msg.subagent_type &&
      (!id || !this.agentRoot.has(id)) &&
      (this.taskAgent.get(taskId)?.startsWith('task:') || msg.subtype === 'task_started')
    if (shell) {
      id = this.taskAgent.get(taskId) ?? `task:${taskId}`
      if (msg.subtype === 'task_started') {
        this.taskAgent.set(taskId, id)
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
    if (taskId) this.taskAgent.set(taskId, id)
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
        const status = TASK_STATUS[msg.patch?.status ?? '']
        this.agent(id, {
          ...(status ? { status } : {}),
          ...(msg.patch?.error ? { error: String(msg.patch.error) } : {})
        })
        return
      }
      case 'task_notification':
        this.agent(id, {
          status: TASK_STATUS[msg.status ?? ''] ?? 'done',
          ...usage,
          ...(msg.summary ? { activity: plainLine(String(msg.summary)) } : {})
        })
        return
    }
  }

  private notice(text: string, tone: 'command' | 'info' | 'warning', title?: string): void {
    this.emit({ type: 'items', items: [{ kind: 'notice', id: uid(), text, tone, title }] })
  }

  private setDraft(text: string): void {
    this.draft = text
    // An empty draft (a block ended) goes at once; growing text is batched.
    if (!text) {
      if (this.draftTimer) clearTimeout(this.draftTimer)
      this.draftTimer = null
      this.emit({ type: 'draft', text })
      return
    }
    if (this.draftTimer) return
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null
      this.emit({ type: 'draft', text: this.draft })
    }, 50)
  }
}
