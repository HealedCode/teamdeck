import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type {
  Catalog,
  ChatItem,
  Effort,
  PermissionMode,
  ProjectInfo,
  ProxyStatus,
  SessionSummary,
  UpdateState
} from '../../shared/types'
import { ChatView } from './components/ChatView'
import { Composer } from './components/Composer'
import { ModelMenu } from './components/ModelMenu'
import { ActivityPanel } from './components/ActivityPanel'
import { Welcome } from './components/Welcome'
import { SettingsDialog } from './components/SettingsDialog'
import { QuotaPanel } from './components/QuotaPanel'
import { Sidebar } from './components/Sidebar'
import { initialState, reducer } from './state'
import { shortPath } from './util'

const POLL_MS = 5000
const MODE_KEY = 'teamdeck.permissionMode'
const MODEL_KEY = 'teamdeck.model'
const EFFORT_KEY = 'teamdeck.effort'
const SIDEBAR_KEY = 'teamdeck.sidebar'

const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: 'Ask', hint: 'Ask before edits and commands' },
  { value: 'acceptEdits', label: 'Accept edits', hint: 'Edit files freely, ask before commands' },
  { value: 'auto', label: 'Auto', hint: 'Claude Code decides what is safe to run' },
  { value: 'plan', label: 'Plan', hint: 'Read and plan only, no changes' },
  { value: 'bypassPermissions', label: 'Bypass', hint: 'Never ask. Anything runs.' }
]

function loadDefaultMode(): PermissionMode {
  const saved = localStorage.getItem(MODE_KEY) as PermissionMode | null
  return MODES.some((m) => m.value === saved) ? saved! : 'acceptEdits'
}

const loadDefaultModel = (): string => localStorage.getItem(MODEL_KEY) || 'default'
const EFFORTS: Effort[] = ['', 'low', 'medium', 'high', 'xhigh', 'max']
const loadDefaultEffort = (): Effort => {
  const saved = localStorage.getItem(EFFORT_KEY) as Effort | null
  return saved && EFFORTS.includes(saved) ? saved : ''
}

function App(): React.JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(
    () => localStorage.getItem(SIDEBAR_KEY) !== 'closed'
  )
  /** On a narrow window the pool panel is hidden and opens over the chat. */
  const [poolOpen, setPoolOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  useEffect(() => {
    window.api.getCatalog().then((c) => c && setCatalog(c))
    return window.api.onCatalog(setCatalog)
  }, [])

  const toggleSidebar = (): void => {
    setSidebarOpen((open) => {
      localStorage.setItem(SIDEBAR_KEY, open ? 'closed' : 'open')
      return !open
    })
  }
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

  const openTab = useCallback(async (cwd: string, title: string, resume?: SessionSummary) => {
    setBanner(null)
    try {
      let items: ChatItem[] = []
      if (resume) items = await window.api.history(resume.sessionId, cwd)
      const mode = loadDefaultMode()
      const model = loadDefaultModel()
      const effort = loadDefaultEffort()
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
          agents: {}
        }
      })
    } catch (err) {
      setBanner(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(err)
      )
    }
  }, [])

  const onNewChat = (p: ProjectInfo): void => void openTab(p.path, `New · ${p.name}`)
  useEffect(() => window.api.onActivateTab((tabId) => dispatch({ type: 'activate', tabId })), [])

  /** Copies the chat (up to a message, when given) into a new tab; the original stays as it is. */
  const forkChat = async (
    tab: { sessionId: string | null; cwd: string; title: string },
    upToUuid?: string
  ): Promise<void> => {
    if (!tab.sessionId) return
    try {
      const { sessionId } = await window.api.forkChat(tab.sessionId, tab.cwd, upToUuid)
      const title = `Fork · ${tab.title.replace(/^(Fork|New) · /, '')}`
      await openTab(tab.cwd, title, { sessionId, title, lastModified: Date.now(), cwd: tab.cwd })
    } catch (err) {
      setBanner(
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(err)
      )
    }
  }

  const onOpenSession = (p: ProjectInfo, s: SessionSummary): void => {
    const existing = state.tabs.find((t) => t.sessionId === s.sessionId)
    if (existing) dispatch({ type: 'activate', tabId: existing.id })
    else void openTab(p.path, s.title, s)
  }

  const closeTab = (tabId: string): void => {
    void window.api.closeTab(tabId)
    dispatch({ type: 'close', tabId })
  }

  const active = state.tabs.find((t) => t.id === state.activeTabId) ?? null
  const offline = proxy !== null && !proxy.online

  return (
    <div className={`layout ${sidebarOpen ? '' : 'no-sidebar'}`}>
      {sidebarOpen && (
        <Sidebar
          onNewChat={onNewChat}
          onOpenSession={onOpenSession}
          refreshKey={refreshKey}
          onCollapse={toggleSidebar}
          activeSessionId={active?.sessionId ?? null}
          openSessionIds={state.tabs.map((t) => t.sessionId).filter((id): id is string => !!id)}
          onRenamed={(sessionId, title) => {
            const tab = state.tabs.find((t) => t.sessionId === sessionId)
            if (tab) dispatch({ type: 'rename', tabId: tab.id, title })
          }}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      <main className="main">
        <div className="tabs">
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
              className={`tab ${t.id === state.activeTabId ? 'active' : ''}`}
              onClick={() => dispatch({ type: 'activate', tabId: t.id })}
              onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
              title={`${t.title}\n${t.cwd}`}
            >
              <span className={`status-dot ${t.permissions.length ? 'waiting' : t.status}`} />
              <span className="tab-title">{t.title}</span>
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(t.id)
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            className={`pool-btn ${offline ? 'bad' : ''}`}
            title="Subscription pool"
            onClick={() => setPoolOpen((o) => !o)}
          >
            <span className={`dot ${offline ? 'bad' : 'ok'}`} />
            Pool
          </button>
        </div>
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
              <span className="mono muted">{shortPath(active.cwd)}</span>
              {(() => {
                const busy = Object.values(active.agents).filter(
                  (a) => a.status === 'running'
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
              <button
                className="icon-btn fork-btn"
                title={
                  active.sessionId
                    ? 'Fork: copy this chat into a new tab and continue there'
                    : 'Send a message first'
                }
                disabled={!active.sessionId}
                onClick={() => void forkChat(active)}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="6" cy="5" r="2" />
                  <circle cx="6" cy="19" r="2" />
                  <circle cx="18" cy="8" r="2" />
                  <path d="M6 7v10M18 10c0 4-6 3-11 7" />
                </svg>
              </button>
              <ModelMenu
                catalog={catalog}
                model={active.modelChoice}
                effort={active.effortChoice}
                running={active.model}
                onModel={(model) => {
                  localStorage.setItem(MODEL_KEY, model)
                  dispatch({ type: 'model', tabId: active.id, model })
                  window.api.setModel(active.id, model).catch((err) => setBanner(String(err)))
                }}
                onEffort={(effort) => {
                  localStorage.setItem(EFFORT_KEY, effort)
                  dispatch({ type: 'effort', tabId: active.id, effort })
                  window.api.setEffort(active.id, effort).catch((err) => setBanner(String(err)))
                }}
              />
              <select
                className={`mode-select ${active.mode === 'bypassPermissions' ? 'danger' : ''}`}
                value={active.mode}
                title={MODES.find((m) => m.value === active.mode)?.hint}
                onChange={(e) => {
                  const mode = e.target.value as PermissionMode
                  localStorage.setItem(MODE_KEY, mode)
                  dispatch({ type: 'mode', tabId: active.id, mode })
                  window.api.setMode(active.id, mode).catch((err) => setBanner(String(err)))
                }}
              >
                {MODES.map((m) => (
                  <option key={m.value} value={m.value} title={m.hint}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <ChatView
              key={`chat-${active.id}`}
              tab={active}
              onFork={(uuid) => void forkChat(active, uuid)}
              onMode={(mode) => dispatch({ type: 'mode', tabId: active.id, mode })}
            />
            <Composer
              key={active.id}
              tabId={active.id}
              sessionId={active.sessionId}
              commands={catalog?.commands ?? []}
              running={active.status === 'running'}
              disabled={offline || active.status === 'closed' || active.status === 'error'}
              disabledReason={
                offline
                  ? 'teamclaude is offline — start it with: teamclaude server'
                  : 'This session has ended'
              }
            />
          </>
        ) : (
          <Welcome
            proxy={proxy}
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
      {settingsOpen && (
        <SettingsDialog
          catalog={catalog}
          modes={MODES}
          keys={{ model: MODEL_KEY, effort: EFFORT_KEY, mode: MODE_KEY }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <QuotaPanel status={proxy} floating={poolOpen} onClose={() => setPoolOpen(false)}>
        <ActivityPanel
          tabs={state.tabs}
          activeTabId={state.activeTabId}
          onOpen={(tabId) => {
            dispatch({ type: 'activate', tabId })
            setPoolOpen(false)
          }}
        />
      </QuotaPanel>
    </div>
  )
}

export default App
