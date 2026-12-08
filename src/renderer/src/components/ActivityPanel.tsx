import type { TabState } from '../state'

interface Props {
  tabs: TabState[]
  activeTabId: string | null
  onOpen: (tabId: string) => void
}

/** Every subagent at work, from all open chats, with what it is doing now and a Stop button. */
export function ActivityPanel({ tabs, activeTabId, onOpen }: Props): React.JSX.Element | null {
  const working = tabs.flatMap((t) =>
    Object.entries(t.agents)
      .filter(([, a]) => a.status === 'running')
      .map(([toolUseId, agent]) => ({ tab: t, toolUseId, agent }))
  )
  if (!working.length) return null

  return (
    <div className="activity">
      <div className="activity-title">{working.length} at work</div>
      {working.map(({ tab, toolUseId, agent }) => (
        // A div, not a button: the Stop button inside must not be nested in another button.
        <div
          key={toolUseId}
          role="button"
          tabIndex={0}
          className={`activity-item ${tab.id === activeTabId ? 'current' : ''}`}
          onClick={() => onOpen(tab.id)}
          onKeyDown={(e) => e.key === 'Enter' && onOpen(tab.id)}
          title={`Open the chat: ${tab.title}`}
        >
          <span className="activity-head">
            <span className="tool-dot running" />
            <span className="agent-type">
              {agent.kind === 'shell' ? 'background command' : (agent.agentType ?? 'agent')}
            </span>
            <span className="activity-desc">{agent.description || 'Subagent'}</span>
          </span>
          {agent.activity && <span className="activity-now">↳ {agent.activity}</span>}
          <span className="activity-tab">
            {tab.title}
            {agent.kind !== 'shell' &&
              ` · ${agent.toolUses} ${agent.toolUses === 1 ? 'tool' : 'tools'}`}
          </span>
          <button
            className="agent-stop"
            title={
              agent.kind === 'shell'
                ? 'Stop this command; the chat keeps going'
                : 'Stop this agent; the chat keeps going'
            }
            onClick={(e) => {
              e.stopPropagation()
              void window.api.stopAgent(tab.id, toolUseId)
            }}
          >
            Stop
          </button>
        </div>
      ))}
    </div>
  )
}
