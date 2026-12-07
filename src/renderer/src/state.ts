import { mergeItems } from '../../shared/items'
import type { ChatItem, Effort, PermissionMode, PermissionRequest, TabEvent, TabStatus } from '../../shared/types'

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
}

export interface DeckState {
  tabs: TabState[]
  activeTabId: string | null
}

export type Action =
  | { type: 'open'; tab: TabState }
  | { type: 'close'; tabId: string }
  | { type: 'activate'; tabId: string }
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
    case 'status':
      return { ...tab, status: event.status, draft: event.status === 'running' ? tab.draft : '' }
    case 'session':
      return { ...tab, sessionId: event.sessionId, model: event.model ?? tab.model }
    case 'permission':
      return { ...tab, permissions: [...tab.permissions, event.request] }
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
        state.activeTabId === action.tabId ? (tabs[Math.min(index, tabs.length - 1)]?.id ?? null) : state.activeTabId
      return { tabs, activeTabId }
    }
    case 'activate':
      return { ...state, activeTabId: action.tabId }
    case 'mode':
      return { ...state, tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, mode: action.mode } : t)) }
    case 'model':
      return { ...state, tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, modelChoice: action.model } : t)) }
    case 'effort':
      return { ...state, tabs: state.tabs.map((t) => (t.id === action.tabId ? { ...t, effortChoice: action.effort } : t)) }
    case 'event':
      return {
        ...state,
        tabs: state.tabs.map((t) => (t.id === action.tabId ? applyEvent(t, action.event) : t))
      }
  }
}
