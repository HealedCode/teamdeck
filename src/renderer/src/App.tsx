import { useCallback, useEffect, useReducer, useState } from 'react'
import type {
  ChatItem,
  PermissionMode,
  ProjectInfo,
  ProxyStatus,
  SessionSummary,
  UpdateState
} from '../../shared/types'
import { ChatView } from './components/ChatView'
import { Composer } from './components/Composer'
import { QuotaPanel } from './components/QuotaPanel'
import { Sidebar } from './components/Sidebar'
import { initialState, reducer } from './state'
import { shortPath } from './util'

const POLL_MS = 5000
const MODE_KEY = 'teamdeck.permissionMode'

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

function App(): React.JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState)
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

  useEffect(
    () =>
      window.api.onTabEvent((tabId, event) => {
        dispatch({ type: 'event', tabId, event })
        if (event.type === 'status' && event.status === 'idle') setRefreshKey((k) => k + 1)
      }),
    []
  )

  const openTab = useCallback(async (cwd: string, title: string, resume?: SessionSummary) => {
    setBanner(null)
    try {
      let items: ChatItem[] = []
      if (resume) items = await window.api.history(resume.sessionId, cwd)
      const mode = loadDefaultMode()
      const { tabId } = await window.api.startTab({ cwd, resumeSessionId: resume?.sessionId, permissionMode: mode })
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
          mode
        }
      })
    } catch (err) {
      setBanner(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    }
  }, [])

  const onNewChat = (p: ProjectInfo): void => void openTab(p.path, `New · ${p.name}`)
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
    <div className="layout">
      <Sidebar onNewChat={onNewChat} onOpenSession={onOpenSession} refreshKey={refreshKey} />
      <main className="main">
        <div className="tabs">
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
        </div>
        {update && (
          <div className="notice update banner">
            {update.status === 'ready' ? `Version ${update.version} is ready.` : `Downloading version ${update.version}…`}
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
              {active.model && <span className="badge">{active.model}</span>}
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
              <span className="badge accent">via teamclaude</span>
            </div>
            <ChatView tab={active} />
            <Composer
              key={active.id}
              tabId={active.id}
              running={active.status === 'running'}
              disabled={offline || active.status === 'closed' || active.status === 'error'}
              disabledReason={offline ? 'teamclaude is offline — start it with: teamclaude server' : 'This session has ended'}
            />
          </>
        ) : (
          <div className="welcome">
            <div className="welcome-title">Pick a project on the left</div>
            <div className="muted">
              <strong>+</strong> starts a new chat. Click an old session to continue it. Every chat goes through teamclaude, so it
              uses your subscriptions only.
            </div>
          </div>
        )}
      </main>
      <QuotaPanel status={proxy} />
    </div>
  )
}

export default App
