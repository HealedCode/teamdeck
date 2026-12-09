import { useCallback, useEffect, useReducer, useRef } from 'react'
import type {
  ChatItem,
  Effort,
  MainSettings,
  PermissionMode,
  SavedTabs,
  SessionSummary
} from '../../../shared/types'
import type { ComposerDraft } from '../components/Composer'
import { confirmAsk } from '../dialogs'
import { ipcErrorText } from '../ipcError'
import { initialState, reducer } from '../state'
import type { Action, DeckState, TabState } from '../state'
import { loadSettings } from './useSettings'

const EMPTY_DRAFT: ComposerDraft = { text: '', images: [], refs: [] }

let restoreStarted = false
/** Sessions open in a tab or being opened, kept in step at once: state lags one render behind. */
const opening = new Set<string>()

/** A tab closed with ×, kept for Ctrl+Shift+T. */
interface ClosedTab {
  sessionId: string | null
  cwd: string
  title: string
}

export type OpenTab = (
  cwd: string,
  title: string,
  resume?: SessionSummary,
  choices?: { mode: PermissionMode; model: string; effort: Effort; draft?: ComposerDraft }
) => Promise<string | null>

export type ForkChat = (
  tab: { sessionId: string | null; cwd: string; title: string },
  upToUuid?: string
) => Promise<string | null>

interface Options {
  settingsRef: React.RefObject<MainSettings | null>
  adoptSettings: (loaded: MainSettings) => void
  setBanner: React.Dispatch<React.SetStateAction<string | null>>
  setRefreshKey: React.Dispatch<React.SetStateAction<number>>
}

export interface TabsApi {
  state: DeckState
  dispatch: React.Dispatch<Action>
  openTab: OpenTab
  forkChat: ForkChat
  closeTab: (tabId: string) => void
  reopenClosed: () => void
}

/** The open tabs: opening, restoring and saving them, closing and reopening, forking. */
export function useTabs({
  settingsRef,
  adoptSettings,
  setBanner,
  setRefreshKey
}: Options): TabsApi {
  const [state, dispatch] = useReducer(reducer, initialState)
  const closedTabs = useRef<ClosedTab[]>([])
  /** Saving waits until the saved tabs came back, or it would overwrite them with nothing. */
  const restored = useRef(false)

  const stateRef = useRef(state)
  useEffect(() => {
    stateRef.current = state
  })

  useEffect(() => {
    /** A new chat's tab says "New · project" until Claude Code has a title for it; then it takes that. */
    const nameNewTab = (tabId: string): void => {
      const tab = stateRef.current.tabs.find((t) => t.id === tabId)
      if (!tab?.sessionId || !tab.title.startsWith('New · ')) return
      const sessionId = tab.sessionId
      window.api
        .listSessions(tab.cwd)
        .then((list) => {
          const title = list.find((s) => s.sessionId === sessionId)?.title
          if (title && title !== sessionId) dispatch({ type: 'rename', tabId, title })
        })
        .catch(() => {})
    }
    return window.api.onTabEvent((tabId, event) => {
      dispatch({ type: 'event', tabId, event })
      if (event.type === 'status' && event.status === 'idle') {
        setRefreshKey((k) => k + 1)
        nameNewTab(tabId)
      }
    })
  }, [setRefreshKey])

  const openTab = useCallback<OpenTab>(
    async (cwd, title, resume, choices) => {
      setBanner(null)
      // Never two tabs on one chat: the same session would get two writers.
      const openAlready =
        resume && stateRef.current.tabs.find((t) => t.sessionId === resume.sessionId)
      if (openAlready) {
        dispatch({ type: 'activate', tabId: openAlready.id })
        return openAlready.id
      }
      if (resume && opening.has(resume.sessionId)) return null
      if (resume) opening.add(resume.sessionId)
      try {
        let items: ChatItem[] = []
        if (resume) items = await window.api.history(resume.sessionId, cwd)
        const defaults = settingsRef.current ?? (await window.api.getSettings())
        const mode = choices?.mode ?? defaults.defaultMode
        const model = choices?.model ?? defaults.defaultModel
        const effort = choices?.effort ?? defaults.defaultEffort
        const { tabId } = await window.api.startTab({
          cwd,
          resumeSessionId: resume?.sessionId,
          permissionMode: mode,
          model,
          effort
        })
        dispatch({
          type: 'open',
          tab: {
            id: tabId,
            title,
            cwd,
            sessionId: resume?.sessionId ?? null,
            model: null,
            items,
            draft: '',
            status: 'idle',
            permissions: [],
            mode,
            modelChoice: model,
            effortChoice: effort,
            agents: {},
            composer: choices?.draft ?? EMPTY_DRAFT,
            runningSince: null,
            activity: null,
            suggestion: null,
            context: null
          }
        })
        // The tab exists now; the open-tab check above guards against a second one.
        if (resume) opening.delete(resume.sessionId)
        return tabId
      } catch (err) {
        if (resume) opening.delete(resume.sessionId)
        setBanner(ipcErrorText(err))
        return null
      }
    },
    [settingsRef, setBanner]
  )

  // Settings first (with the one-time hand-over), then the tabs open at the last quit (R1).
  useEffect(() => {
    // Once per window: React may run this effect twice in development.
    if (restoreStarted) return
    restoreStarted = true
    void (async () => {
      const loaded = await loadSettings()
      adoptSettings(loaded)
      const saved = await window.api.loadTabs().catch(() => null)
      const ids: (string | null)[] = []
      for (const t of saved?.tabs ?? []) {
        ids.push(
          await openTab(
            t.cwd,
            t.title,
            { sessionId: t.sessionId, title: t.title, lastModified: 0, cwd: t.cwd },
            {
              // A tab never comes back in Bypass: after a restart it asks again, as claude --resume does.
              mode: t.mode === 'bypassPermissions' ? loaded.defaultMode : t.mode,
              model: t.modelChoice,
              effort: t.effortChoice,
              ...(t.draft ? { draft: { text: t.draft, images: [], refs: [] } } : {})
            }
          )
        )
      }
      const front = saved && saved.active >= 0 ? ids[saved.active] : null
      if (front) dispatch({ type: 'activate', tabId: front })
      restored.current = true
    })()
  }, [openTab, adoptSettings])

  // Keep the open tabs on disk: only those with a session, without their messages.
  const savedShape = JSON.stringify({
    tabs: state.tabs
      .filter((t) => t.sessionId)
      .map((t) => ({
        sessionId: t.sessionId!,
        cwd: t.cwd,
        title: t.title,
        mode: t.mode,
        modelChoice: t.modelChoice,
        effortChoice: t.effortChoice,
        ...(t.composer.text.trim() ? { draft: t.composer.text } : {})
      })),
    active: state.tabs.filter((t) => t.sessionId).findIndex((t) => t.id === state.activeTabId)
  })
  useEffect(() => {
    if (!restored.current) return
    const timer = setTimeout(
      () => void window.api.saveTabs(JSON.parse(savedShape) as SavedTabs),
      400
    )
    return () => clearTimeout(timer)
  }, [savedShape])

  useEffect(() => window.api.onActivateTab((tabId) => dispatch({ type: 'activate', tabId })), [])

  /** Copies the chat (up to a message, when given) into a new tab; the original stays as it is. */
  const forkChat: ForkChat = async (tab, upToUuid) => {
    if (!tab.sessionId) return null
    try {
      const { sessionId } = await window.api.forkChat(tab.sessionId, tab.cwd, upToUuid)
      const title = `Fork · ${tab.title.replace(/^(Fork|New) · /, '')}`
      return await openTab(tab.cwd, title, {
        sessionId,
        title,
        lastModified: Date.now(),
        cwd: tab.cwd
      })
    } catch (err) {
      setBanner(ipcErrorText(err))
      return null
    }
  }

  const doClose = (tab: TabState): void => {
    const tabId = tab.id
    closedTabs.current.push({ sessionId: tab.sessionId, cwd: tab.cwd, title: tab.title })
    if (closedTabs.current.length > 20) closedTabs.current.shift()
    void window.api.closeTab(tabId)
    if (tab.sessionId) opening.delete(tab.sessionId)
    dispatch({ type: 'close', tabId })
  }

  const closeTab = (tabId: string): void => {
    const tab = state.tabs.find((t) => t.id === tabId)
    if (!tab) return
    if (tab.status === 'running') {
      void confirmAsk(
        `"${tab.title}" is still working`,
        'Closing the tab stops Claude. The chat stays on disk and can be continued.',
        'Close and stop',
        true
      ).then((yes) => yes && doClose(tab))
      return
    }
    doClose(tab)
  }

  const reopenClosed = (): void => {
    const last = closedTabs.current.pop()
    if (!last) return
    const open = last.sessionId && state.tabs.find((t) => t.sessionId === last.sessionId)
    if (open) return dispatch({ type: 'activate', tabId: open.id })
    void openTab(
      last.cwd,
      last.title,
      last.sessionId
        ? { sessionId: last.sessionId, title: last.title, lastModified: 0, cwd: last.cwd }
        : undefined
    )
  }

  return { state, dispatch, openTab, forkChat, closeTab, reopenClosed }
}
