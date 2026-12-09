import { useState } from 'react'
import type { ProjectInfo, SessionSummary } from '../../shared/types'
import { ActivityPanel } from './components/ActivityPanel'
import { AgentsDrawer } from './components/AgentsDrawer'
import { Banners } from './components/Banners'
import { ChatHeader } from './components/ChatHeader'
import { ChatPane } from './components/ChatPane'
import { DialogHost } from './components/Dialog'
import { McpDialog } from './components/McpDialog'
import { MemoryDialog } from './components/MemoryDialog'
import { Onboarding } from './components/Onboarding'
import { ProjectSetupDialog } from './components/ProjectSetupDialog'
import { QuotaPanel } from './components/QuotaPanel'
import { SettingsDialog } from './components/SettingsDialog'
import { Sidebar } from './components/Sidebar'
import { SidebarResizer } from './components/SidebarResizer'
import { StorageDialog } from './components/StorageDialog'
import { TabBar } from './components/TabBar'
import { Welcome } from './components/Welcome'
import { WhatsNew } from './components/WhatsNew'
import { useAppQuestions } from './hooks/useAppQuestions'
import { useMainEvents } from './hooks/useMainEvents'
import { useProxyStatus } from './hooks/useProxyStatus'
import { useSettings } from './hooks/useSettings'
import { useShortcuts } from './hooks/useShortcuts'
import { useTabs } from './hooks/useTabs'
import { useWindowErrorLog } from './hooks/useWindowErrorLog'
import { MODES } from './modes'

function App(): React.JSX.Element {
  const { settings, settingsRef, adoptSettings, saveSettings } = useSettings()
  const { catalog, notice, setNotice, installPending, update } = useMainEvents()
  const proxy = useProxyStatus()
  const [banner, setBanner] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const { state, dispatch, openTab, forkChat, closeTab, reopenClosed } = useTabs({
    settingsRef,
    adoptSettings,
    setBanner,
    setRefreshKey
  })
  useAppQuestions()
  useWindowErrorLog()
  useShortcuts({
    tabs: state.tabs,
    activeTabId: state.activeTabId,
    dispatch,
    openTab,
    closeTab,
    reopenClosed
  })

  const sidebarOpen = settings?.sidebarOpen ?? true
  /** On a narrow window the pool panel is hidden and opens over the chat. */
  const [poolOpen, setPoolOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [setupFor, setSetupFor] = useState<{ dir: string; name: string } | null>(null)
  /** Live width while dragging; the saved one otherwise. */
  const [dragWidth, setSidebarWidth] = useState<number | null>(null)
  const sidebarWidth = dragWidth ?? settings?.sidebarWidth ?? 260

  const toggleSidebar = (): void => saveSettings({ sidebarOpen: !sidebarOpen })
  const onNewChat = (p: ProjectInfo): void => void openTab(p.path, `New · ${p.name}`)
  const onOpenSession = (p: ProjectInfo, s: SessionSummary): void => {
    const existing = state.tabs.find((t) => t.sessionId === s.sessionId)
    if (existing) dispatch({ type: 'activate', tabId: existing.id })
    else void openTab(p.path, s.title, s)
  }

  const active = state.tabs.find((t) => t.id === state.activeTabId) ?? null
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
        <SidebarResizer
          width={sidebarWidth}
          onDrag={setSidebarWidth}
          onSave={(sidebarWidth) => saveSettings({ sidebarWidth })}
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
      <main className={`main ${agentsOpen ? 'agents-open' : ''}`}>
        <TabBar
          agentsOpen={agentsOpen}
          onToggleAgents={() => setAgentsOpen((o) => !o)}
          tabs={state.tabs}
          activeTabId={state.activeTabId}
          dispatch={dispatch}
          closeTab={closeTab}
          sidebarOpen={sidebarOpen}
          onShowSidebar={toggleSidebar}
          proxy={proxy}
          viaPool={viaPool}
          offline={offline}
          poolPanelOpen={settings?.poolPanelOpen}
          onTogglePool={() => {
            if (window.innerWidth <= 1180) setPoolOpen((o) => !o)
            else saveSettings({ poolPanelOpen: !settings?.poolPanelOpen })
          }}
        />
        <Banners
          update={update}
          notice={notice}
          onDismissNotice={() => setNotice(null)}
          installPending={installPending}
          banner={banner}
          onDismissBanner={() => setBanner(null)}
        />
        {active ? (
          <>
            <ChatHeader
              active={active}
              catalog={catalog}
              dispatch={dispatch}
              setBanner={setBanner}
              onRenamed={() => setRefreshKey((k) => k + 1)}
              forkChat={forkChat}
              onSetup={setSetupFor}
              onOpenMcp={() => setMcpOpen(true)}
              onOpenAgents={() => setAgentsOpen(true)}
            />
            <ChatPane
              active={active}
              catalog={catalog}
              dispatch={dispatch}
              offline={offline}
              forkChat={forkChat}
              onSetup={setSetupFor}
              onOpenMcp={() => setMcpOpen(true)}
            />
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
        {agentsOpen && (
          <AgentsDrawer
            tabs={state.tabs}
            activeTabId={state.activeTabId}
            onOpenChat={(tabId) => dispatch({ type: 'activate', tabId })}
            onClose={() => setAgentsOpen(false)}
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
              // The small card opens the chat and the full agents panel beside it.
              dispatch({ type: 'activate', tabId })
              setAgentsOpen(true)
              setPoolOpen(false)
            }}
          />
        </QuotaPanel>
      )}
    </div>
  )
}

export default App
