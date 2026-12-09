import { useEffect, useRef, useState } from 'react'
import type { AgentInfo } from '../../../shared/types'
import type { TabState } from '../state'

interface Props {
  tabs: TabState[]
  activeTabId: string | null
  onOpenChat: (tabId: string) => void
  onClose: () => void
}

interface Entry {
  tab: TabState
  id: string
  agent: AgentInfo
}

const STATUS: Record<AgentInfo['status'], string> = {
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

const tokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** How many of the newest steps a working agent shows before it is opened. */
const TAIL = 4

function Steps({ agent, all }: { agent: AgentInfo; all: boolean }): React.JSX.Element | null {
  const box = useRef<HTMLDivElement>(null)
  const shown = all ? agent.steps : agent.steps.slice(-TAIL)
  const count = agent.steps.length
  // An opened, working agent follows its newest step.
  useEffect(() => {
    if (all && agent.status === 'running' && box.current)
      box.current.scrollTop = box.current.scrollHeight
  }, [all, count, agent.status])
  if (!shown.length) return null
  return (
    <div className={`ag-steps ${all ? 'all' : ''}`} ref={box}>
      {!all && count > shown.length && (
        <div className="ag-more">{count - shown.length} earlier steps</div>
      )}
      {shown.map((s) =>
        s.kind === 'tool' ? (
          <div key={s.id} className="ag-step">
            <span className={`tool-dot ${s.state}`} />
            <span className="ag-step-name">{s.name}</span>
            <span className="ag-step-summary">{s.summary}</span>
          </div>
        ) : (
          <div key={s.id} className="ag-step text">
            {s.text}
          </div>
        )
      )}
    </div>
  )
}

function Row({
  entry,
  now,
  onStop
}: {
  entry: Entry
  now: number
  onStop: () => void
}): React.JSX.Element {
  const { agent } = entry
  const [open, setOpen] = useState(false)
  const running = agent.status === 'running'
  const started = agent.startedAt ?? now
  const elapsed = running ? now - started : agent.durationMs || (agent.endedAt ?? started) - started
  const shell = agent.kind === 'shell'
  return (
    <div className={`ag-row ${agent.status} ${open ? 'open' : ''}`}>
      <button className="ag-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        {running ? (
          <span className="spinner" />
        ) : (
          <span className={`tool-dot ${agent.status === 'done' ? 'done' : 'error'}`} />
        )}
        <span className="ag-main">
          <span className="ag-title">
            <span className="agent-type">{shell ? 'command' : (agent.agentType ?? 'agent')}</span>
            {agent.description || 'Subagent'}
          </span>
          <span className="ag-meta">
            {STATUS[agent.status]} · {duration(elapsed)}
            {!shell && ` · ${agent.toolUses} ${agent.toolUses === 1 ? 'tool' : 'tools'}`}
            {agent.tokens > 0 && ` · ${tokens(agent.tokens)} tokens`}
          </span>
          {agent.activity && (
            <span className="ag-now">
              {running ? '↳ ' : ''}
              {agent.activity}
            </span>
          )}
          {agent.error && <span className="ag-now error">{agent.error}</span>}
        </span>
        <span className="chevron">{open ? '▾' : '▸'}</span>
      </button>
      {running && (
        <button
          className="ag-stop"
          title={
            shell
              ? 'Stop this command; the chat keeps going'
              : 'Stop this agent; the chat keeps going'
          }
          onClick={onStop}
        >
          Stop
        </button>
      )}
      {(open || running) && <Steps agent={agent} all={open} />}
      {open && agent.steps.length === 0 && <div className="ag-more">No steps yet.</div>}
    </div>
  )
}

/**
 * Every agent and background command of the open chats, in a panel beside the chat: what each
 * one is for, what it is doing now and its latest steps, without cutting the text. Finished
 * ones stay listed under the working ones.
 */
export function AgentsDrawer({ tabs, activeTabId, onOpenChat, onClose }: Props): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  const entries: Entry[] = tabs.flatMap((tab) =>
    Object.entries(tab.agents).map(([id, agent]) => ({ tab, id, agent }))
  )
  const working = entries.filter((e) => e.agent.status === 'running')
  // Only agents that finished while the app was open; newest first.
  const finished = entries
    .filter((e) => e.agent.status !== 'running' && e.agent.endedAt)
    .sort((a, b) => (b.agent.endedAt ?? 0) - (a.agent.endedAt ?? 0))
    .slice(0, 20)
  const anyWorking = working.length > 0

  useEffect(() => {
    if (!anyWorking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [anyWorking])

  // Working agents grouped by chat, the open chat first.
  const groups = tabs
    .map((tab) => ({ tab, list: working.filter((e) => e.tab.id === tab.id) }))
    .filter((g) => g.list.length)
    .sort((a, b) => Number(b.tab.id === activeTabId) - Number(a.tab.id === activeTabId))

  const row = (e: Entry): React.JSX.Element => (
    <Row
      key={`${e.tab.id}:${e.id}`}
      entry={e}
      now={now}
      onStop={() => void window.api.stopAgent(e.tab.id, e.id)}
    />
  )

  return (
    <aside className="agents-drawer" aria-label="Agents">
      <div className="ag-drawer-head">
        <span className="ag-drawer-title">Agents</span>
        <span className="ag-drawer-count">
          {working.length ? `${working.length} working` : 'none working'}
          {finished.length > 0 && ` · ${finished.length} finished`}
        </span>
        <button className="icon-btn" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ag-drawer-body">
        {groups.map(({ tab, list }) => (
          <section key={tab.id} className="ag-group">
            <button
              className="ag-chat"
              title="Open this chat"
              onClick={() => onOpenChat(tab.id)}
              disabled={tab.id === activeTabId}
            >
              {tab.title}
              {tab.id === activeTabId && <span className="ag-chat-here">this chat</span>}
            </button>
            {tab.permissions.length > 0 && (
              <button className="ag-waiting" onClick={() => onOpenChat(tab.id)}>
                <span className="tab-waiting">!</span>
                {tab.permissions.length === 1
                  ? 'One action waits for your answer in the chat'
                  : `${tab.permissions.length} actions wait for your answer in the chat`}
              </button>
            )}
            {list.map(row)}
          </section>
        ))}
        {!working.length && !finished.length && (
          <div className="ag-empty">
            No agents yet. When Claude starts subagents or leaves a command running in the
            background, they show up here with what they are doing.
          </div>
        )}
        {finished.length > 0 && (
          <section className="ag-group">
            <div className="ag-chat plain">Finished</div>
            {finished.map(row)}
          </section>
        )}
      </div>
    </aside>
  )
}
