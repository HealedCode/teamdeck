import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AgentInfo, ChatItem, PermissionRequest } from '../../../shared/types'
import type { TabState } from '../state'
import { imageSrc, toolSummary } from '../util'
import { AgentCard } from './AgentCard'

const md = (text: string): React.JSX.Element => (
  <Markdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>
    {text}
  </Markdown>
)

function ToolCard({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const state = item.result === undefined ? 'running' : item.isError ? 'error' : 'done'
  return (
    <div className={`tool ${state}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className={`tool-dot ${state}`} />
        <span className="tool-name">{item.name || 'Tool'}</span>
        <span className="tool-summary">{toolSummary(item.name, item.input)}</span>
        <span className="chevron">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="tool-label">Input</div>
          <pre>{JSON.stringify(item.input, null, 2)}</pre>
          {item.result !== undefined && (
            <>
              <div className="tool-label">{item.isError ? 'Error' : 'Result'}</div>
              <pre>{item.result || '(empty)'}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Row({
  item,
  onZoom,
  agents
}: {
  item: ChatItem
  onZoom: (src: string) => void
  agents: Record<string, AgentInfo>
}): React.JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg user">
          {!!item.refs?.length && (
            <div className="refs">
              {item.refs.map((title, i) => (
                <span key={i} className="ref-chip" title={title}>
                  <span className="ref-label">Chat:</span>
                  <span className="ref-title">{title}</span>
                </span>
              ))}
            </div>
          )}
          {item.images.length > 0 && (
            <div className="msg-images">
              {item.images.map((img, i) => (
                <img key={i} src={imageSrc(img)} alt="" onClick={() => onZoom(imageSrc(img))} />
              ))}
            </div>
          )}
          {item.text && <div className="msg-text">{item.text}</div>}
        </div>
      )
    case 'text':
      return <div className="msg assistant markdown">{md(item.text)}</div>
    case 'tool':
      return agents[item.id] ? <AgentCard item={item} agent={agents[item.id]} /> : <ToolCard item={item} />
    case 'result':
      return (
        <div className={`turn-end ${item.ok ? '' : 'bad'}`}>
          <span>
            {item.ok ? 'Done' : 'Stopped'} · {(item.durationMs / 1000).toFixed(1)}s · {item.turns} turns
          </span>
          {item.text && <span className="turn-end-text">{item.text}</span>}
        </div>
      )
    case 'error':
      return <div className="notice danger">{item.text}</div>
    case 'notice':
      return item.tone === 'command' ? (
        <div className="cmd-output">
          <div className="cmd-output-label">{item.title ?? 'Command output'}</div>
          <pre>{item.text}</pre>
        </div>
      ) : (
        <div className={`chat-note ${item.tone}`}>{item.text}</div>
      )
  }
}

function PermissionCard({ tabId, p }: { tabId: string; p: PermissionRequest }): React.JSX.Element {
  return (
    <div className="permission">
      <div className="permission-text">
        <strong>{p.toolName}</strong>
        <span className="mono">{toolSummary(p.toolName, p.input)}</span>
      </div>
      <details>
        <summary>Details</summary>
        <pre>{JSON.stringify(p.input, null, 2)}</pre>
      </details>
      <div className="permission-actions">
        <button className="btn" onClick={() => window.api.respondPermission(tabId, p.requestId, 'deny')}>
          Deny
        </button>
        {p.canAlwaysAllow && (
          <button
            className="btn"
            title="Allow and stop asking for this kind of action"
            onClick={() => window.api.respondPermission(tabId, p.requestId, 'always')}
          >
            Always allow
          </button>
        )}
        <button className="btn primary" onClick={() => window.api.respondPermission(tabId, p.requestId, 'allow')}>
          Allow
        </button>
      </div>
    </div>
  )
}

export function ChatView({ tab }: { tab: TabState }): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [zoom, setZoom] = useState<string | null>(null)

  useEffect(() => {
    stick.current = true
  }, [tab.id])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [tab.items, tab.draft, tab.permissions, tab.id])

  const onScroll = (): void => {
    const el = scroller.current
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }

  return (
    <div className="chat" ref={scroller} onScroll={onScroll}>
      <div className="chat-inner">
        {tab.items.length === 0 && !tab.draft && (
          <div className="empty">
            <div className="empty-title">New chat in {tab.cwd}</div>
            <div className="muted">Paste a screenshot with Ctrl+V, drop files, or just type.</div>
          </div>
        )}
        {tab.items.map((item) => (
          <Row key={item.id} item={item} onZoom={setZoom} agents={tab.agents} />
        ))}
        {tab.draft && <div className="msg assistant markdown streaming">{md(tab.draft)}</div>}
        {tab.status === 'running' && !tab.draft && tab.permissions.length === 0 && (
          <div className="thinking">
            <span />
            <span />
            <span />
          </div>
        )}
        {tab.permissions.map((p) => (
          <PermissionCard key={p.requestId} tabId={tab.id} p={p} />
        ))}
      </div>
      {zoom && (
        <div className="lightbox" onClick={() => setZoom(null)}>
          <img src={zoom} alt="" />
        </div>
      )}
    </div>
  )
}
