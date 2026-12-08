import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type {
  Catalog,
  ChatItem,
  Effort,
  PermissionMode,
  ProjectInfo,
  ProxyStatus,
  MainSettings,
  SavedTabs,
  SessionSummary,
  UpdateState
} from '../../shared/types'
import { ChatView } from './components/ChatView'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Composer } from './components/Composer'
import { ModelMenu } from './components/ModelMenu'
import { ActivityPanel } from './components/ActivityPanel'
import { Welcome } from './components/Welcome'
import { SettingsDialog } from './components/SettingsDialog'
import { StorageDialog } from './components/StorageDialog'

import { Select } from './components/Select'
import { DialogHost } from './components/Dialog'
import { McpDialog } from './components/McpDialog'
import { WhatsNew } from './components/WhatsNew'
import { Onboarding } from './components/Onboarding'
import { ChatTitle } from './components/ChatTitle'
import { HeaderMenu } from './components/HeaderMenu'
import { MemoryDialog } from './components/MemoryDialog'
import { ProjectSetupDialog } from './components/ProjectSetupDialog'
import { ask, confirmAsk } from './dialogs'
import { QuotaPanel } from './components/QuotaPanel'
import { Sidebar } from './components/Sidebar'
import { initialState, reducer } from './state'
import type { ComposerDraft } from './components/Composer'

const POLL_MS = 5000
/** Where older versions kept chat defaults; read once and handed to the main process. */
const OLD_KEYS = {
  mode: 'teamdeck.permissionMode',
  model: 'teamdeck.model',
  effort: 'teamdeck.effort',
  sidebar: 'teamdeck.sidebar'
}

const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: 'Ask', hint: 'Ask before edits and commands' },
  { value: 'acceptEdits', label: 'Accept edits', hint: 'Edit files freely, ask before commands' },
  { value: 'auto', label: 'Auto', hint: 'Claude Code decides what is safe to run' },
  { value: 'plan', label: 'Plan', hint: 'Read and plan only, no changes' },
  { value: 'bypassPermissions', label: 'Bypass', hint: 'Never ask. Anything runs.' }
]

const EFFORTS: Effort[] = ['', 'low', 'medium', 'high', 'xhigh', 'max']
const EMPTY_DRAFT: ComposerDraft = { text: '', images: [], refs: [] }

const errorText = (err: unknown): string =>
  err instanceof Error
    ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(err)

/** Hands localStorage defaults of older versions to the main process, once. */
async function loadSettings(): Promise<MainSettings> {
  const settings = await window.api.getSettings()
  if (settings.migrated) return settings
  const mode = localStorage.getItem(OLD_KEYS.mode) as PermissionMode | null
  const effort = localStorage.getItem(OLD_KEYS.effort) as Effort | null
  const next = await window.api.setSettings({
    migrated: true,
    ...(mode && MODES.some((m) => m.value === mode) ? { defaultMode: mode } : {}),
    ...(localStorage.getItem(OLD_KEYS.model)
      ? { defaultModel: localStorage.getItem(OLD_KEYS.model)! }
      : {}),
    ...(effort !== null && EFFORTS.includes(effort) ? { defaultEffort: effort } : {}),
    ...(localStorage.getItem(OLD_KEYS.sidebar)
      ? { sidebarOpen: localStorage.getItem(OLD_KEYS.sidebar) !== 'closed' }
      : {})
  })
  Object.values(OLD_KEYS).forEach((k) => localStorage.removeItem(k))
  return next
}

let restoreStarted = false
/** Sessions open in a tab or being opened, kept in step at once: state lags one render behind. */
const opening = new Set<string>()

/** A tab closed with ×, kept for Ctrl+Shift+T. */
interface ClosedTab {
  sessionId: string | null
  cwd: string
  title: string
}

function App(): React.JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [settings, setSettings] = useState<MainSettings | null>(null)
  const settingsRef = useRef<MainSettings | null>(null)
  useEffect(() => {
    settingsRef.current = settings
  })
  const sidebarOpen = settings?.sidebarOpen ?? true
  const [installPending, setInstallPending] = useState(false)
  const closedTabs = useRef<ClosedTab[]>([])
  /** Saving waits until the saved tabs came back, or it would overwrite them with nothing. */
  const restored = useRef(false)
  /** On a narrow window the pool panel is hidden and opens over the chat. */
  const [poolOpen, setPoolOpen] = useState(false)
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  /** Live width while dragging; the saved one otherwise. */
  const [dragWidth, setSidebarWidth] = useState<number | null>(null)
  const sidebarWidth = dragWidth ?? settings?.sidebarWidth ?? 260
  const tabsBar = useRef<HTMLDivElement>(null)
  // The active tab stays in view when many tabs overflow the bar.
  useEffect(() => {
    tabsBar.current
      ?.querySelector<HTMLElement>(`[data-tab="${state.activeTabId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [state.activeTabId])
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [setupFor, setSetupFor] = useState<{ dir: string; name: string } | null>(null)
  /** A line about something done on its own, e.g. auto-archive. */
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => window.api.onNotice(setNotice), [])

  useEffect(() => {
    window.api.getCatalog().then((c) => c && setCatalog(c))
    return window.api.onCatalog(setCatalog)
  }, [])

  const saveSettings = (patch: Partial<MainSettings>): void => {
    void window.api.setSettings(patch).then(setSettings)
  }
  const toggleSidebar = (): void => saveSettings({ sidebarOpen: !sidebarOpen })

  useEffect(() => window.api.onInstallPending(setInstallPending), [])

  // Questions from the main process, asked in the app's own dialog.
  useEffect(
    () =>
      window.api.onAsk((q) => {
        const chats = `${q.count} ${q.count === 1 ? 'chat is' : 'chats are'} still working`
        const detail =
          'Stopping now ends them mid-task. Their history stays on disk and they can be continued.'
        if (q.kind === 'quit')
          void ask({
            title: chats,
            message: detail,
            cancel: 'stay',
            buttons: [
              { value: 'stay', label: 'Keep working' },
              { value: 'quit', label: 'Quit anyway', kind: 'danger' }
            ]
          }).then((choice) => window.api.answer('quit', choice))
        else
          void ask({
            title: chats,
            message: `${detail} The update can also wait until they finish.`,
            cancel: 'cancel',
            buttons: [
              { value: 'cancel', label: 'Cancel' },
              { value: 'now', label: 'Install now', kind: 'danger' },
              { value: 'wait', label: 'Install when they finish', kind: 'primary' }
            ]
          }).then((choice) => window.api.answer('install', choice))
      }),
    []
  )
  const [proxy, setProxy] = useState<ProxyStatus | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [update, setUpdate] = useState<UpdateState | null>(null)

  useEffect(() => window.api.onUpdate(setUpdate), [])

  useEffect(() => {
    let alive = true
    const tick = (): void => {
      window.api.proxyStatus().then((s) => alive && setProxy(s))
    }
    tick()
    const timer = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  // The composer's height, as a CSS variable: the chat keeps that much room at its bottom.
  const chatArea = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const activeId = state.activeTabId
  useEffect(() => {
    const area = chatArea.current
    const el = dock.current
    if (!area || !el) return
    const observer = new ResizeObserver(() =>
      area.style.setProperty('--dock-h', `${el.offsetHeight}px`)
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [activeId])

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
  }, [])

  const openTab = useCallback(
    async (
      cwd: string,
      title: string,
      resume?: SessionSummary,
      choices?: { mode: PermissionMode; model: string; effort: Effort; draft?: ComposerDraft }
    ) => {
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
            context: null
          }
        })
        return tabId
      } catch (err) {
        if (resume) opening.delete(resume.sessionId)
        setBanner(errorText(err))
        return null
      }
    },
    []
  )

  // Settings first (with the one-time hand-over), then the tabs open at the last quit (R1).
  useEffect(() => {
    // Once per window: React may run this effect twice in development.
    if (restoreStarted) return
    restoreStarted = true
    void (async () => {
      const loaded = await loadSettings()
      setSettings(loaded)
      settingsRef.current = loaded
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
              effort: t.effortChoice
            }
          )
        )
      }
      const front = saved && saved.active >= 0 ? ids[saved.active] : null
      if (front) dispatch({ type: 'activate', tabId: front })
      restored.current = true
    })()
  }, [openTab])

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
        effortChoice: t.effortChoice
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

  // Errors in the window go to the log file (Q6).
  useEffect(() => {
    const onError = (e: ErrorEvent): void =>
      window.api.logError('window', `${e.message} at ${e.filename}:${e.lineno}`)
    const onRejection = (e: PromiseRejectionEvent): void =>
      window.api.logError('window', `unhandled rejection: ${String(e.reason?.stack ?? e.reason)}`)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  const onNewChat = (p: ProjectInfo): void => void openTab(p.path, `New · ${p.name}`)
  useEffect(() => window.api.onActivateTab((tabId) => dispatch({ type: 'activate', tabId })), [])

  /** Copies the chat (up to a message, when given) into a new tab; the original stays as it is. */
  const forkChat = async (
    tab: { sessionId: string | null; cwd: string; title: string },
    upToUuid?: string
  ): Promise<string | null> => {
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
      setBanner(errorText(err))
      return null
    }
  }

  const onOpenSession = (p: ProjectInfo, s: SessionSummary): void => {
    const existing = state.tabs.find((t) => t.sessionId === s.sessionId)
    if (existing) dispatch({ type: 'activate', tabId: existing.id })
    else void openTab(p.path, s.title, s)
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

  const doClose = (tab: (typeof state.tabs)[number]): void => {
    const tabId = tab.id
    closedTabs.current.push({ sessionId: tab.sessionId, cwd: tab.cwd, title: tab.title })
    if (closedTabs.current.length > 20) closedTabs.current.shift()
    void window.api.closeTab(tabId)
    if (tab.sessionId) opening.delete(tab.sessionId)
    dispatch({ type: 'close', tabId })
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
  // Tab shortcuts (U4): Ctrl+T new chat in this project, Ctrl+W close, Ctrl+Tab cycle, Ctrl+1…9.
  const shortcut = (e: KeyboardEvent): boolean => {
    if (!e.ctrlKey || e.altKey) return false
    // Zoom (U7): Ctrl +, Ctrl −, Ctrl 0.
    if (
      e.code === 'Equal' ||
      e.code === 'NumpadAdd' ||
      e.code === 'Minus' ||
      e.code === 'NumpadSubtract' ||
      e.code === 'Digit0' ||
      e.code === 'Numpad0'
    ) {
      window.api.zoom(
        e.code === 'Digit0' || e.code === 'Numpad0'
          ? 'reset'
          : e.code === 'Equal' || e.code === 'NumpadAdd'
            ? 'in'
            : 'out'
      )
      return true
    }
    const tabs = state.tabs
    const at = tabs.findIndex((t) => t.id === state.activeTabId)
    if (e.code === 'KeyT' && !e.shiftKey) {
      const cwd = tabs[at]?.cwd
      if (cwd) void openTab(cwd, `New · ${cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd}`)
      return true
    }
    if (e.code === 'KeyW' && !e.shiftKey) {
      if (tabs[at]) closeTab(tabs[at].id)
      return true
    }
    if (e.code === 'Tab' && tabs.length > 1) {
      const next = (at + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length
      dispatch({ type: 'activate', tabId: tabs[next].id })
      return true
    }
    const digit = /^Digit([1-9])$/.exec(e.code)
    if (digit && !e.shiftKey) {
      const n = Number(digit[1])
      const target = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1]
      if (target) dispatch({ type: 'activate', tabId: target.id })
      return true
    }
    return false
  }
  const shortcutRef = useRef(shortcut)
  useEffect(() => {
    shortcutRef.current = shortcut
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (shortcutRef.current(e)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Theme (U26): system, dark or light; the window frame follows.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = (): void => {
      const choice = settings?.theme ?? 'system'
      const theme = choice === 'system' ? (media.matches ? 'light' : 'dark') : choice
      document.documentElement.dataset.theme = theme
      window.api.setWindowTheme(theme)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings?.theme])

  const reopenRef = useRef(reopenClosed)
  useEffect(() => {
    reopenRef.current = reopenClosed
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') {
        e.preventDefault()
        reopenRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const active = state.tabs.find((t) => t.id === state.activeTabId) ?? null
  const agentsWorking = state.tabs.reduce(
    (n, t) => n + Object.values(t.agents).filter((a) => a.status === 'running').length,
    0
  )
  const currentAccount = proxy?.online ? proxy.accounts.find((a) => a.current) : undefined
  const poolLabel = !proxy
    ? 'Pool'
    : !proxy.online
      ? 'Pool offline'
      : currentAccount?.weekly != null
        ? `${Math.round(currentAccount.weekly * 100)}% · ${proxy.accounts.filter((a) => !a.disabled).length} accounts`
        : `${proxy.accounts.length} accounts`

  /** Each open chat's state, for the dots in the sidebar. */
  const openStatus: Record<string, 'running' | 'waiting' | 'idle'> = {}
  for (const t of state.tabs) {
    if (t.sessionId)
      openStatus[t.sessionId] = t.permissions.length
        ? 'waiting'
        : t.status === 'running'
          ? 'running'
          : 'idle'
  }
  const viaPool = (settings?.connection ?? 'teamclaude') === 'teamclaude'
  // Only the pool can be "offline" here; other connections fail in the chat with a clear error.
  const offline = viaPool && proxy !== null && !proxy.online

  return (
    <div
      className={`layout ${sidebarOpen ? '' : 'no-sidebar'} ${(settings && !settings.poolPanelOpen) || !viaPool ? 'pool-closed' : ''}`}
      style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
    >
      {sidebarOpen && (
        <div
          className="sidebar-resizer"
          title="Drag to resize"
          onPointerDown={(e) => {
            e.preventDefault()
            const startX = e.clientX
            const startW = sidebarWidth
            let last = startW
            const move = (ev: PointerEvent): void => {
              last = Math.min(480, Math.max(220, startW + ev.clientX - startX))
              setSidebarWidth(last)
            }
            const up = (): void => {
              window.removeEventListener('pointermove', move)
              window.removeEventListener('pointerup', up)
              document.body.classList.remove('resizing')
              saveSettings({ sidebarWidth: last })
            }
            document.body.classList.add('resizing')
            window.addEventListener('pointermove', move)
            window.addEventListener('pointerup', up)
          }}
          onDoubleClick={() => {
            setSidebarWidth(260)
            saveSettings({ sidebarWidth: 260 })
          }}
        />
      )}
      {sidebarOpen && (
        <Sidebar
          onNewChat={onNewChat}
          onOpenSession={onOpenSession}
          refreshKey={refreshKey}
          onCollapse={toggleSidebar}
          activeSessionId={active?.sessionId ?? null}
          openStatus={openStatus}
          onRenamed={(sessionId, title) => {
            const tab = state.tabs.find((t) => t.sessionId === sessionId)
            if (tab) dispatch({ type: 'rename', tabId: tab.id, title })
          }}
          onForkSession={(p, s) =>
            void forkChat({ sessionId: s.sessionId, cwd: s.cwd ?? p.path, title: s.title })
          }
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenStorage={() => setStorageOpen(true)}
          onProjectSetup={(p) => setSetupFor({ dir: p.path, name: p.name })}
          onOpenMemory={() => setMemoryOpen(true)}
          view={settings?.sidebarView ?? 'projects'}
          onView={(sidebarView) => saveSettings({ sidebarView })}
        />
      )}
      <main className="main">
        <div
          className="tabs"
          ref={tabsBar}
          role="tablist"
          onWheel={(e) => {
            if (e.deltaY && tabsBar.current) tabsBar.current.scrollLeft += e.deltaY
          }}
        >
          {!sidebarOpen && (
            <button className="icon-btn tabs-btn" title="Show projects" onClick={toggleSidebar}>
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          {state.tabs.map((t) => (
            <div
              key={t.id}
              role="tab"
              tabIndex={0}
              aria-selected={t.id === state.activeTabId}
              data-tab={t.id}
              className={`tab ${t.id === state.activeTabId ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'activate', tabId: t.id })}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  dispatch({ type: 'activate', tabId: t.id })
                }
                if (e.key === 'Delete') closeTab(t.id)
              }}
              onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
              title={`${t.title}\n${t.cwd}${t.permissions.length ? '\nWaiting for your answer' : ''}`}
            >
              {t.permissions.length ? (
                <span className="tab-waiting" aria-label="Waiting for your answer">
                  !
                </span>
              ) : (
                <span className={`status-dot ${t.status}`} />
              )}
              <span className="tab-title">{t.title}</span>
              <button
                className="tab-close"
                title="Close (Ctrl+W)"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(t.id)
                }}
              >
                ×
              </button>
            </div>
          ))}
          <span className="tabs-spacer" />
          {agentsWorking > 0 && (
            <button
              className="tabs-pill agents"
              title="Agents at work in all chats"
              onClick={() => setAgentsOpen((o) => !o)}
            >
              <span className="spinner" /> {agentsWorking} working
            </button>
          )}
          {viaPool && (
            <button
              className={`tabs-pill pool ${offline ? 'bad' : ''}`}
              title={settings?.poolPanelOpen ? 'Hide the pool panel' : 'Show the pool panel'}
              onClick={() => {
                if (window.innerWidth <= 1180) setPoolOpen((o) => !o)
                else saveSettings({ poolPanelOpen: !settings?.poolPanelOpen })
              }}
            >
              <span className={`dot ${offline ? 'bad' : 'ok'}`} />
              {poolLabel}
            </button>
          )}
        </div>
        {agentsOpen && agentsWorking > 0 && (
          <div className="agents-pop">
            <ActivityPanel
              tabs={state.tabs}
              activeTabId={state.activeTabId}
              onOpen={(tabId) => {
                dispatch({ type: 'activate', tabId })
                setAgentsOpen(false)
              }}
            />
          </div>
        )}
        {update && (
          <div className="notice update banner">
            {update.status === 'ready'
              ? `Version ${update.version} is ready.`
              : `Downloading version ${update.version}…`}
            {update.status === 'ready' && (
              <button className="btn primary" onClick={() => window.api.installUpdate()}>
                Restart to update
              </button>
            )}
          </div>
        )}
        {notice && (
          <div className="notice update banner">
            {notice}
            <button className="icon-btn" onClick={() => setNotice(null)}>
              ×
            </button>
          </div>
        )}
        {installPending && (
          <div className="notice update banner">
            The update installs as soon as the working chats finish.
          </div>
        )}
        {banner && (
          <div className="notice danger banner">
            {banner}
            <button className="icon-btn" onClick={() => setBanner(null)}>
              ×
            </button>
          </div>
        )}
        {active ? (
          <>
            <div className="chat-header">
              <ChatTitle
                title={active.title}
                project={active.cwd.split(/[\\/]/).filter(Boolean).pop() ?? active.cwd}
                canRename={!!active.sessionId}
                onRename={async (title) => {
                  if (!active.sessionId) return
                  try {
                    await window.api.renameChat(active.sessionId, active.cwd, title)
                    dispatch({ type: 'rename', tabId: active.id, title })
                    setRefreshKey((k) => k + 1)
                  } catch (err) {
                    setBanner(String(err))
                  }
                }}
              />
              {active.context && (
                <span
                  className={`badge context-badge ${active.context.percentage >= 80 ? 'warn' : ''}`}
                  title={`${Math.round(active.context.used / 1000)}k of ${Math.round(active.context.max / 1000)}k tokens. Claude Code compacts on its own near the limit.`}
                >
                  {active.context.percentage}% context
                </span>
              )}
              {active.context && active.context.percentage >= 80 && active.status !== 'running' && (
                <button
                  className="btn small"
                  title="Summarize the earlier part to free context"
                  onClick={() => void window.api.send(active.id, '/compact', [], [])}
                >
                  Compact
                </button>
              )}
              {(() => {
                const busy = Object.values(active.agents).filter(
                  (a) => a.status === 'running' && a.kind !== 'shell'
                ).length
                return busy > 0 ? (
                  <span
                    className="badge agents-badge"
                    title="Subagents Claude started that are still working"
                  >
                    <span className="tool-dot running" /> {busy} {busy === 1 ? 'agent' : 'agents'}{' '}
                    working
                  </span>
                ) : null
              })()}
              <ModelMenu
                catalog={catalog}
                model={active.modelChoice}
                effort={active.effortChoice}
                running={active.model}
                onModel={(model) => {
                  dispatch({ type: 'model', tabId: active.id, model })
                  window.api.setModel(active.id, model).catch((err) => setBanner(String(err)))
                }}
                onEffort={(effort) => {
                  dispatch({ type: 'effort', tabId: active.id, effort })
                  window.api.setEffort(active.id, effort).catch((err) => setBanner(String(err)))
                }}
              />
              <Select
                className="mode-menu"
                value={active.mode}
                menuWidth={300}
                options={MODES.map((m) => ({
                  value: m.value,
                  label: m.label,
                  hint: m.hint,
                  danger: m.value === 'bypassPermissions'
                }))}
                onChange={(mode) => {
                  const apply = (): void => {
                    dispatch({ type: 'mode', tabId: active.id, mode })
                    window.api.setMode(active.id, mode).catch((err) => setBanner(String(err)))
                  }
                  if (mode !== 'bypassPermissions') return apply()
                  void confirmAsk(
                    'Turn on Bypass for this chat?',
                    'Bypass runs every tool without asking, including shell commands that change or delete files.',
                    'Turn on Bypass',
                    true
                  ).then((yes) => yes && apply())
                }}
              />
              <HeaderMenu
                actions={[
                  {
                    label: 'Fork into a new tab',
                    hint: active.sessionId
                      ? 'Copy this chat and continue in a new tab'
                      : 'Send a message first',
                    disabled: !active.sessionId,
                    run: () => void forkChat(active)
                  },
                  {
                    label: 'Project setup',
                    run: () =>
                      setSetupFor({
                        dir: active.cwd,
                        name: active.cwd.split(/[\\/]/).filter(Boolean).pop() ?? active.cwd
                      })
                  },
                  { label: 'Plugins & MCP', run: () => setMcpOpen(true) },
                  {
                    label: 'Open project folder',
                    run: () => void window.api.showFolder(active.cwd)
                  }
                ]}
              />
            </div>
            {/* The chat scrolls the full height; the composer floats over its bottom, as in Claude. */}
            <div className="chat-area" ref={chatArea}>
              <ErrorBoundary key={`boundary-${active.id}`} where="chat">
                <ChatView
                  key={`chat-${active.id}`}
                  tab={active}
                  onFork={(uuid) => void forkChat(active, uuid)}
                  onMode={(mode) => dispatch({ type: 'mode', tabId: active.id, mode })}
                  onLoadEarlier={() => {
                    const { id, sessionId, cwd } = active
                    if (!sessionId) return
                    void window.api
                      .history(sessionId, cwd, true)
                      .then((items) => dispatch({ type: 'replaceItems', tabId: id, items }))
                  }}
                />
              </ErrorBoundary>
              <div className="composer-dock" ref={dock}>
                <Composer
                  key={active.id}
                  tabId={active.id}
                  cwd={active.cwd}
                  sessionId={active.sessionId}
                  commands={catalog?.commands ?? []}
                  running={active.status === 'running'}
                  disabled={offline}
                  disabledReason="teamclaude is not running. Start it with: teamclaude server (Settings → Connection)"
                  stopped={active.status === 'closed' || active.status === 'error'}
                  draft={active.composer}
                  onDraft={(draft) => dispatch({ type: 'composer', tabId: active.id, draft })}
                  onOpenMcp={() => setMcpOpen(true)}
                  onOpenSetup={() =>
                    setSetupFor({
                      dir: active.cwd,
                      name: active.cwd.split(/[\\/]/).pop() || active.cwd
                    })
                  }
                  onCopyInstead={(draft) =>
                    void forkChat(active).then(
                      (tabId) => tabId && dispatch({ type: 'composer', tabId, draft })
                    )
                  }
                />
              </div>
            </div>
          </>
        ) : (
          <Welcome
            proxy={proxy}
            onNewChat={onNewChat}
            viaPool={viaPool}
            onOpenChat={(c) =>
              c.cwd &&
              onOpenSession(
                {
                  name: c.project,
                  path: c.cwd,
                  displayPath: c.cwd,
                  chats: 0,
                  lastActive: 0,
                  added: false
                },
                c
              )
            }
          />
        )}
      </main>
      {storageOpen && (
        <StorageDialog
          settings={settings}
          onSettings={saveSettings}
          openIds={state.tabs.map((t) => t.sessionId).filter((id): id is string => !!id)}
          onClose={() => setStorageOpen(false)}
          onChanged={() => setRefreshKey((k) => k + 1)}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          catalog={catalog}
          modes={MODES}
          settings={settings}
          onChange={saveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {mcpOpen && active && <McpDialog tabId={active.id} onClose={() => setMcpOpen(false)} />}
      {setupFor && (
        <ProjectSetupDialog
          key={setupFor.dir}
          dir={setupFor.dir}
          name={setupFor.name}
          onClose={() => setSetupFor(null)}
        />
      )}
      {memoryOpen && (
        <MemoryDialog initialPath={active?.cwd} onClose={() => setMemoryOpen(false)} />
      )}
      <DialogHost />
      <WhatsNew />
      {settings && !settings.onboarded && (
        <Onboarding
          settings={settings}
          onChange={saveSettings}
          onStart={onNewChat}
          onDone={() => saveSettings({ onboarded: true })}
        />
      )}
      {viaPool && (
        <QuotaPanel
          status={proxy}
          floating={poolOpen}
          onClose={() => {
            setPoolOpen(false)
            if (window.innerWidth > 1180) saveSettings({ poolPanelOpen: false })
          }}
        >
          <ActivityPanel
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onOpen={(tabId) => {
              dispatch({ type: 'activate', tabId })
              setPoolOpen(false)
            }}
          />
        </QuotaPanel>
      )}
    </div>
  )
}

export default App
