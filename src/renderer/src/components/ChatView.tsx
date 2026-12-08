import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import type { AgentInfo, ChatItem, PermissionMode, PermissionRequest } from '../../../shared/types'
import type { TabState } from '../state'
import { imageSrc, toolSummary } from '../util'
import { AgentCard } from './AgentCard'
import { PlanCard, QuestionCard } from './PermissionCards'
import { ErrorBoundary } from './ErrorBoundary'
import { CopyButton, MarkdownText } from './Markdown'
import { EditDiff, ToolCard, ToolRun } from './ToolCards'
import { ArrowDownIcon, ForkIcon } from './Icons'

/** Scroll position per tab while it is in the background; null = follow the bottom. */
const scrollMemory = new Map<string, number | null>()

/** Id of the row a long saved chat starts with; it loads the earlier part. */
const LOAD_EARLIER_ID = 'load-earlier'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

/** Rows as shown: three or more tool calls in a row fold into one line (agents never fold). */
type Block = { kind: 'item'; item: ChatItem } | { kind: 'run'; id: string; items: ToolItem[] }

function blocks(items: ChatItem[], agents: Record<string, AgentInfo>): Block[] {
  const out: Block[] = []
  let run: ToolItem[] = []
  const flush = (): void => {
    if (run.length >= 3) out.push({ kind: 'run', id: `run-${run[0].id}`, items: run })
    else run.forEach((item) => out.push({ kind: 'item', item }))
    run = []
  }
  for (const item of items) {
    if (item.kind === 'tool' && !agents[item.id] && item.name !== 'TodoWrite') run.push(item)
    else {
      flush()
      out.push({ kind: 'item', item })
    }
  }
  flush()
  return out
}

interface RowProps {
  item: ChatItem
  agent?: AgentInfo
  tabId: string
  cwd: string
  onZoom: (src: string) => void
  /** Absent while Claude works: a fork mid-turn would copy a half-written answer. */
  onFork?: (uuid: string) => void
  onLoadEarlier: () => void
}

/** One row. Memoized: while Claude streams, only the draft below re-renders, not the whole chat. */

/** The model's thinking: one folded line, the text on click (U22). */
function ThinkingRow({ text }: { text: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const first = text.trim().split('\n')[0].slice(0, 120)
  return (
    <div className={`thinking ${open ? 'open' : ''}`}>
      <button className="thinking-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="chevron">{open ? '▾' : '▸'}</span>
        <span className="thinking-label">Thinking</span>
        {!open && <span className="thinking-first">{first}</span>}
      </button>
      {open && <div className="thinking-text">{text}</div>}
    </div>
  )
}

/** A warning from Claude Code: a calm card, long ones folded to a few lines. */
function WarningNote({ text }: { text: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const long = text.length > 280
  return (
    <div className="chat-note warning">
      <span className="chat-note-icon" aria-hidden="true">
        !
      </span>
      <div className="chat-note-body">
        <div className={long && !open ? 'chat-note-text folded' : 'chat-note-text'}>{text}</div>
        {long && (
          <button className="chat-note-more" onClick={() => setOpen(!open)}>
            {open ? 'Show less' : 'Show all'}
          </button>
        )}
      </div>
    </div>
  )
}

const Row = memo(function Row({
  item,
  agent,
  tabId,
  cwd,
  onZoom,
  onFork,
  onLoadEarlier
}: RowProps): React.JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        // Pictures sit above the bubble as cards, as in Claude; the bubble holds only words.
        <div className="msg user-turn">
          {item.images.length > 0 && (
            <div className={`msg-images ${item.images.length === 1 ? 'single' : ''}`}>
              {item.images.map((img, i) => (
                <img key={i} src={imageSrc(img)} alt="" onClick={() => onZoom(imageSrc(img))} />
              ))}
            </div>
          )}
          {(item.text || !!item.refs?.length) && (
            <div className="user-bubble">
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
              {item.text && <div className="msg-text">{item.text}</div>}
            </div>
          )}
          {item.delivery && (
            <div className="msg-delivery">
              {item.delivery === 'next' ? 'Sent while Claude worked' : 'Queued for after the turn'}
            </div>
          )}
        </div>
      )
    case 'thinking':
      return <ThinkingRow text={item.text} />
    case 'text':
      return (
        <div className="msg assistant markdown">
          <MarkdownText text={item.text} />
          <div className="msg-actions">
            <CopyButton text={item.text} label="Copy answer" />
            {item.uuid && onFork && (
              <button
                className="msg-action"
                title="Fork from here: a new tab with the chat up to this answer"
                onClick={() => onFork(item.uuid!)}
              >
                <ForkIcon size={13} /> Fork from here
              </button>
            )}
          </div>
        </div>
      )
    case 'tool':
      return agent ? (
        <AgentCard item={item} agent={agent} tabId={tabId} />
      ) : (
        <ToolCard item={item} cwd={cwd} />
      )
    case 'result':
      return (
        <div className={`turn-end ${item.ok ? '' : 'bad'}`}>
          <span>
            {item.ok ? 'Done' : 'Stopped'} · {(item.durationMs / 1000).toFixed(1)}s · {item.turns}{' '}
            turns
          </span>
          {item.text && <span className="turn-end-text">{item.text}</span>}
        </div>
      )
    case 'error':
      return <div className="notice danger">{item.text}</div>
    case 'notice':
      if (item.id === LOAD_EARLIER_ID)
        return (
          <button className="load-earlier" onClick={onLoadEarlier}>
            {item.text} · Show them
          </button>
        )
      return item.tone === 'command' ? (
        <div className="cmd-output">
          <div className="cmd-output-label">{item.title ?? 'Command output'}</div>
          <pre>{item.text}</pre>
        </div>
      ) : item.tone === 'warning' ? (
        <WarningNote text={item.text} />
      ) : (
        <div className={`chat-note ${item.tone}`}>{item.text}</div>
      )
  }
})

/** A tool asks to run: the edit's diff or the full command, Allow / Always / Deny with a reason. */
function PermissionCard({ tabId, p }: { tabId: string; p: PermissionRequest }): React.JSX.Element {
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const input = p.input as Record<string, unknown>
  const isEdit = ['Edit', 'MultiEdit', 'Write'].includes(p.toolName)
  const command =
    (p.toolName === 'Bash' || p.toolName === 'PowerShell') && typeof input?.command === 'string'
      ? input.command
      : null
  const deny = (): void => {
    void window.api.respondPermission(
      tabId,
      p.requestId,
      'deny',
      reason.trim() ? { message: `Declined. Instead: ${reason.trim()}` } : undefined
    )
  }
  return (
    <div className="permission">
      <div className="permission-text">
        <strong>{p.toolName}</strong>
        <span className="mono">{toolSummary(p.toolName, p.input)}</span>
      </div>
      {isEdit ? (
        <EditDiff name={p.toolName} input={input} />
      ) : command ? (
        <pre className="permission-command">{command}</pre>
      ) : (
        <details>
          <summary>Details</summary>
          <pre>{JSON.stringify(p.input, null, 2)}</pre>
        </details>
      )}
      {asking && (
        <input
          className="ask-own"
          autoFocus
          placeholder="What should Claude do instead? (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && deny()}
        />
      )}
      <div className="permission-actions">
        <button className="btn" onClick={() => (asking ? deny() : setAsking(true))}>
          {asking ? 'Deny' : 'Deny…'}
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
        <button
          className="btn primary"
          onClick={() => window.api.respondPermission(tabId, p.requestId, 'allow')}
        >
          Allow
        </button>
      </div>
    </div>
  )
}

/**
 * A half-received answer may end inside **bold**, `code` or a fenced block. Closing them for
 * the moment keeps their marks from flashing as raw text until the rest arrives.
 */
function closeOpenMarks(text: string): string {
  let out = text
  if ((out.match(/```/g) ?? []).length % 2) return out + '\n```'
  const lastLine = out.slice(out.lastIndexOf('\n') + 1)
  if ((lastLine.match(/`/g) ?? []).length % 2) out += '`'
  if ((lastLine.match(/\*\*/g) ?? []).length % 2) out += '**'
  return out
}

/**
 * The answer while it streams, as Markdown. Rendering is deferred so React drops stale frames
 * instead of blocking the window; a very long draft stays plain text until it ends.
 */
function DraftView({ text }: { text: string }): React.JSX.Element {
  const deferred = closeOpenMarks(useDeferredValue(text))
  return deferred.length > 8000 ? (
    <div className="msg assistant draft streaming">{deferred}</div>
  ) : (
    <div className="msg assistant markdown streaming">
      <MarkdownText text={deferred} />
    </div>
  )
}

/** What Claude does while it works: the current action and how long the turn runs (U20). */
function StatusLine({
  since,
  activity
}: {
  since: number | null
  activity: string | null
}): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const secs = since ? Math.max(0, Math.round((now - since) / 1000)) : 0
  const time = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`
  return (
    <div className="status-line">
      <span className="thinking">
        <span />
        <span />
        <span />
      </span>
      <span className="status-text">{activity ?? 'Thinking'}</span>
      {since && <span className="status-time">{time}</span>}
    </div>
  )
}

export function ChatView({
  tab,
  onFork,
  onMode,
  onLoadEarlier
}: {
  tab: TabState
  onFork: (uuid: string) => void
  /** A plan was approved with a permission mode; the header menu follows. */
  onMode: (mode: PermissionMode) => void
  /** The "earlier rows" marker was clicked: load the whole chat. */
  onLoadEarlier: () => void
}): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [zoom, setZoom] = useState<string | null>(null)
  const [atBottom, setAtBottom] = useState(true)

  // Stable callbacks, so memoized rows do not re-render when the parent does.
  const forkRef = useRef(onFork)
  const loadRef = useRef(onLoadEarlier)
  useEffect(() => {
    forkRef.current = onFork
    loadRef.current = onLoadEarlier
  })
  const fork = useCallback((uuid: string) => forkRef.current(uuid), [])
  const loadEarlier = useCallback(() => loadRef.current(), [])

  useLayoutEffect(() => {
    const el = scroller.current
    const saved = scrollMemory.get(tab.id)
    stick.current = saved === undefined || saved === null
    if (el && typeof saved === 'number') el.scrollTop = saved
  }, [tab.id])

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [tab.items, tab.draft, tab.permissions, tab.id])

  // Content also grows after a render: images load, code blocks and cards lay out.
  useEffect(() => {
    const el = scroller.current
    const inner = el?.firstElementChild
    if (!el || !inner) return
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(inner)
    return () => observer.disconnect()
  }, [])

  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    setAtBottom(stick.current)
    scrollMemory.set(tab.id, stick.current ? null : el.scrollTop)
  }

  const toBottom = (): void => {
    const el = scroller.current
    if (!el) return
    stick.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }

  const lastUser = [...tab.items].reverse().find((i) => i.kind === 'user')
  const last = tab.items[tab.items.length - 1]
  const failed =
    tab.status !== 'running' &&
    !!last &&
    (last.kind === 'error' || (last.kind === 'result' && !last.ok))
  const retry = (): void => {
    if (lastUser?.kind !== 'user') return
    void window.api.send(tab.id, lastUser.text, lastUser.images, [])
  }

  const canFork = tab.status !== 'running'

  return (
    <div className="chat-wrap">
      <div className="chat" ref={scroller} onScroll={onScroll}>
        <div className="chat-inner">
          {tab.items.length === 0 && !tab.draft && (
            <div className="empty">
              <div className="empty-icon">
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                </svg>
              </div>
              <div className="empty-title">New chat</div>
              <div className="empty-path">{tab.cwd}</div>
              <div className="empty-hints">
                <span>Ask about the code, or say what to build or fix</span>
                <span>
                  <kbd>@</kbd> a file or another chat · <kbd>/</kbd> commands · <kbd>Ctrl V</kbd>{' '}
                  paste a screenshot
                </span>
              </div>
            </div>
          )}
          {blocks(tab.items, tab.agents).map((b) =>
            b.kind === 'run' ? (
              <ErrorBoundary key={b.id} where="row:run">
                <ToolRun items={b.items} cwd={tab.cwd} />
              </ErrorBoundary>
            ) : (
              <ErrorBoundary key={b.item.id} where={`row:${b.item.kind}`}>
                <Row
                  item={b.item}
                  agent={b.item.kind === 'tool' ? tab.agents[b.item.id] : undefined}
                  tabId={tab.id}
                  cwd={tab.cwd}
                  onZoom={setZoom}
                  onFork={canFork ? fork : undefined}
                  onLoadEarlier={loadEarlier}
                />
              </ErrorBoundary>
            )
          )}
          {failed && lastUser && (
            <div className="retry">
              <span>Something went wrong. You can send the last message again.</span>
              <button className="btn primary" onClick={retry}>
                Retry the last message
              </button>
            </div>
          )}
          {tab.draft && <DraftView text={tab.draft} />}
          {tab.status === 'running' && !tab.draft && tab.permissions.length === 0 && (
            <StatusLine since={tab.runningSince} activity={tab.activity} />
          )}
          {tab.permissions.map((p) =>
            p.toolName === 'AskUserQuestion' ? (
              <QuestionCard key={p.requestId} tabId={tab.id} p={p} />
            ) : p.toolName === 'ExitPlanMode' ? (
              <PlanCard key={p.requestId} tabId={tab.id} p={p} onMode={onMode} />
            ) : (
              <PermissionCard key={p.requestId} tabId={tab.id} p={p} />
            )
          )}
        </div>
        {zoom && (
          <div className="lightbox" onClick={() => setZoom(null)}>
            <img src={zoom} alt="" />
          </div>
        )}
      </div>
      {!atBottom && (
        <button className="to-bottom" title="Back to the newest message" onClick={toBottom}>
          <ArrowDownIcon size={16} />
        </button>
      )}
    </div>
  )
}
