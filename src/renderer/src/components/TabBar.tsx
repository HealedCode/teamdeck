import { useEffect, useRef, useState } from 'react'
import type { ProxyStatus } from '../../../shared/types'
import type { Action, TabState } from '../state'
import { ActivityPanel } from './ActivityPanel'

interface Props {
  tabs: TabState[]
  activeTabId: string | null
  dispatch: React.Dispatch<Action>
  closeTab: (tabId: string) => void
  sidebarOpen: boolean
  onShowSidebar: () => void
  proxy: ProxyStatus | null
  viaPool: boolean
  offline: boolean
  poolPanelOpen: boolean | undefined
  onTogglePool: () => void
}

/** The row of tabs, with the agents and pool pills at its end and the agents popover under it. */
export function TabBar({
  tabs,
  activeTabId,
  dispatch,
  closeTab,
  sidebarOpen,
  onShowSidebar,
  proxy,
  viaPool,
  offline,
  poolPanelOpen,
  onTogglePool
}: Props): React.JSX.Element {
  const [agentsOpen, setAgentsOpen] = useState(false)
  const tabsBar = useRef<HTMLDivElement>(null)
  // The active tab stays in view when many tabs overflow the bar.
  useEffect(() => {
    tabsBar.current
      ?.querySelector<HTMLElement>(`[data-tab="${activeTabId}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  const agentsWorking = tabs.reduce(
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

  return (
    <>
      <div
        className="tabs"
        ref={tabsBar}
        role="tablist"
        onWheel={(e) => {
          if (e.deltaY && tabsBar.current) tabsBar.current.scrollLeft += e.deltaY
        }}
      >
        {!sidebarOpen && (
          <button className="icon-btn tabs-btn" title="Show projects" onClick={onShowSidebar}>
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
        {tabs.map((t) => (
          <div
            key={t.id}
            role="tab"
            tabIndex={0}
            aria-selected={t.id === activeTabId}
            data-tab={t.id}
            className={`tab ${t.id === activeTabId ? 'active' : ''}`}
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
            title={poolPanelOpen ? 'Hide the pool panel' : 'Show the pool panel'}
            onClick={onTogglePool}
          >
            <span className={`dot ${offline ? 'bad' : 'ok'}`} />
            {poolLabel}
          </button>
        )}
      </div>
      {agentsOpen && agentsWorking > 0 && (
        <div className="agents-pop">
          <ActivityPanel
            tabs={tabs}
            activeTabId={activeTabId}
            onOpen={(tabId) => {
              dispatch({ type: 'activate', tabId })
              setAgentsOpen(false)
            }}
          />
        </div>
      )}
    </>
  )
}
