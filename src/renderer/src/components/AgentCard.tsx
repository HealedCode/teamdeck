import { useEffect, useState } from 'react'
import type { AgentInfo, ChatItem } from '../../../shared/types'

const STATUS_LABEL: Record<AgentInfo['status'], string> = {
  running: 'Working',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped'
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** The agent's report without the framing Claude Code wraps around it for the model. */
function report(text: string): string {
  const cut = text.indexOf('The report follows:')
  const body = (cut >= 0 ? text.slice(cut + 'The report follows:'.length) : text).replace(
    /<tools-used-before-summary>[\s\S]*?<\/tools-used-before-summary>/g,
    ''
  )
  const lines = body.split('\n')
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length))
  return lines
    .map((l) => l.slice(Number.isFinite(indent) ? indent : 0))
    .join('\n')
    .trim()
}

const tokens = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

/** Clock that ticks while the agent runs, between Claude Code's own progress reports. */
function useElapsed(running: boolean, reported: number): number {
  const [start] = useState(() => Date.now() - reported)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return running ? Math.max(reported, now - start) : reported || now - start
}

/** A subagent, like Claude Code shows it: what it is for, what it is doing now, and its steps. */
export function AgentCard({
  item,
  agent,
  tabId
}: {
  item: Extract<ChatItem, { kind: 'tool' }>
  agent: AgentInfo
  tabId: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const running = agent.status === 'running'
  const elapsed = useElapsed(running, agent.durationMs)
  const state = running ? 'running' : agent.status === 'done' ? 'done' : 'error'

  return (
    <div className={`tool agent ${state}`}>
      <button className="tool-head agent-head" onClick={() => setOpen(!open)}>
        <span className={`tool-dot ${state}`} />
        <span className="tool-name">Agent</span>
        {agent.agentType && <span className="agent-type">{agent.agentType}</span>}
        <span className="agent-desc">{agent.description || 'Subagent'}</span>
        <span className="agent-stats">
          {STATUS_LABEL[agent.status]} · {agent.toolUses} {agent.toolUses === 1 ? 'tool' : 'tools'}
          {agent.tokens > 0 && ` · ${tokens(agent.tokens)} tokens`} · {duration(elapsed)}
        </span>
        <span className="chevron">{open ? '▾' : '▸'}</span>
      </button>
      {running && (
        <button
          className="agent-stop"
          title="Stop this agent; the chat keeps going"
          onClick={() => void window.api.stopAgent(tabId, item.id)}
        >
          Stop
        </button>
      )}
      {agent.activity && !open && (
        <div className={`agent-activity ${running ? 'live' : ''}`} title={agent.activity}>
          {running ? '↳ ' : ''}
          {agent.activity}
        </div>
      )}
      {agent.error && <div className="agent-activity error">{agent.error}</div>}
      {open && (
        <div className="tool-body agent-body">
          {agent.steps.length === 0 && <div className="muted small">No steps yet.</div>}
          {agent.steps.map((s) =>
            s.kind === 'tool' ? (
              <div key={s.id} className="agent-step">
                <span className={`tool-dot ${s.state}`} />
                <span className="agent-step-name">{s.name}</span>
                <span className="agent-step-summary">{s.summary}</span>
              </div>
            ) : (
              <div key={s.id} className="agent-step text">
                {s.text}
              </div>
            )
          )}
          {item.result !== undefined && (
            <>
              <div className="tool-label">{item.isError ? 'Error' : 'Report'}</div>
              <pre>{report(item.result) || '(empty)'}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}
