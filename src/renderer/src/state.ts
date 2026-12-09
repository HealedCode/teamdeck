import { mergeItems } from '../../shared/items'
import type { ComposerDraft } from './components/Composer'
import type {
  AgentInfo,
  AgentPatch,
  ChatItem,
  Effort,
  PermissionMode,
  PermissionRequest,
  TabEvent,
  TabStatus
} from '../../shared/types'

export interface TabState {
  id: string
  title: string
  cwd: string
  sessionId: string | null
  model: string | null
  items: ChatItem[]
  draft: string
  status: TabStatus
  permissions: PermissionRequest[]
  mode: PermissionMode
  /** Model menu value for this tab. */
  modelChoice: string
  effortChoice: Effort
  /** Subagents of this tab, by the id of the Agent tool call that started them. */
  agents: Record<string, AgentInfo>
  /** Unsent message in this tab's composer. */
  composer: ComposerDraft
  /** When the current turn started; null when idle. */
  runningSince: number | null
  /** What Claude does now (the last tool it started), for the status line. */
  activity: string | null
  /** Predicted next message for the empty composer; cleared when a turn starts. */
  suggestion: string | null
  /** How full the context is after the last turn. */
  context: { percentage: number; used: number; max: number } | null
}

const MAX_AGENT_STEPS = 300

const NEW_AGENT: AgentInfo = {
  status: 'running',
  description: '',
  agentType: null,
  toolUses: 0,
  tokens: 0,
  durationMs: 0,
  activity: null,
  error: null,
  steps: []
}

function applyAgent(prev: AgentInfo | undefined, patch: AgentPatch): AgentInfo {
  const { steps, stepDone, ...fields } = patch
  const base = prev ?? { ...NEW_AGENT, startedAt: Date.now() }
  let nextSteps = steps ? [...base.steps, ...steps].slice(-MAX_AGENT_STEPS) : base.steps
  if (stepDone) {
    nextSteps = nextSteps.map((s) =>
      s.kind === 'tool' && s.id === stepDone.id
        ? { ...s, state: stepDone.isError ? ('error' as const) : ('done' as const) }
        : s
    )
  }
  // Tool uses counted from the steps until Claude Code reports its own count.
  const counted = nextSteps.filter((s) => s.kind === 'tool').length
  const next = { ...base, ...fields, steps: nextSteps }
  if (fields.toolUses === undefined && next.toolUses < counted) next.toolUses = counted
  // The moment it stopped working, for the list of finished agents.
  if (base.status === 'running' && next.status !== 'running') next.endedAt = Date.now()
  return next
}

export interface DeckState {
  tabs: TabState[]
  activeTabId: string | null
}

export type Action =
  | { type: 'open'; tab: TabState }
  | { type: 'close'; tabId: string }
  | { type: 'activate'; tabId: string }
  | { type: 'rename'; tabId: string; title: string }
  | { type: 'composer'; tabId: string; draft: ComposerDraft }
  | { type: 'replaceItems'; tabId: string; items: ChatItem[] }
  | { type: 'mode'; tabId: string; mode: PermissionMode }
  | { type: 'model'; tabId: string; model: string }
  | { type: 'effort'; tabId: string; effort: Effort }
  | { type: 'event'; tabId: string; event: TabEvent }

export const initialState: DeckState = { tabs: [], activeTabId: null }

function applyEvent(tab: TabState, event: TabEvent): TabState {
  switch (event.type) {
    case 'items':
      return { ...tab, items: mergeItems(tab.items, event.items) }
    case 'draft':
      return { ...tab, draft: event.text }
    case 'status': {
      const running = event.status === 'running'
      return {
        ...tab,
        status: event.status,
        draft: running ? tab.draft : '',
        runningSince: running ? (tab.runningSince ?? Date.now()) : null,
        activity: running ? tab.activity : null,
        suggestion: running ? null : (tab.suggestion ?? null)
      }
    }
    case 'session':
      return { ...tab, sessionId: event.sessionId, model: event.model ?? tab.model }
    case 'permission':
      return { ...tab, permissions: [...tab.permissions, event.request] }
    // 1.3 events, wired into the UI next: kept so the tab state stays valid meanwhile.
    case 'mode':
      return { ...tab, mode: event.mode }
    case 'context':
      return { ...tab, context: { percentage: event.percentage, used: event.used, max: event.max } }
    case 'activity':
      return { ...tab, activity: event.text }
    case 'suggestion':
      return { ...tab, suggestion: event.text }
    case 'agent':
      return {
        ...tab,
        agents: {
          ...tab.agents,
          [event.toolUseId]: applyAgent(tab.agents[event.toolUseId], event.patch)
        }
      }
    case 'permission-resolved':
      return { ...tab, permissions: tab.permissions.filter((p) => p.requestId !== event.requestId) }
  }
}

export function reducer(state: DeckState, action: Action): DeckState {
  switch (action.type) {
    case 'open':
      return { tabs: [...state.tabs, action.tab], activeTabId: action.tab.id }
    case 'close': {
      const index = state.tabs.findIndex((t) => t.id === action.tabId)
      const tabs = state.tabs.filter((t) => t.id !== action.tabId)
      const activeTabId =
        state.activeTabId === action.tabId
          ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null)
          : state.activeTabId
      return { tabs, activeTabId }
    }
    case 'replaceItems':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, items: action.items } : t))
      }
    case 'composer':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, composer: action.draft } : t))
      }
    case 'rename':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, title: action.title } : t))
      }
    case 'activate':
      return { ...state, activeTabId: action.tabId }
    case 'mode':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, mode: action.mode } : t))
      }
    case 'model':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === action.tabId ? { ...t, modelChoice: action.model } : t
        )
      }
    case 'effort':
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.id === action.tabId ? { ...t, effortChoice: action.effort } : t
        )
      }
    case 'event':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? applyEvent(t, action.event) : t))
      }
  }
}
