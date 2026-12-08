import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AgentInfo, ChatItem, PermissionMode, PermissionRequest } from '../../../shared/types'
import type { TabState } from '../state'
import { imageSrc, toolSummary } from '../util'
import { AgentCard } from './AgentCard'
import { PlanCard, QuestionCard } from './PermissionCards'
import { ErrorBoundary } from './ErrorBoundary'

/** Scroll position per tab while it is in the background; null = follow the bottom. */
const scrollMemory = new Map<string, number | null>()

const md = (text: string): React.JSX.Element => (
  <Markdown
    remarkPlugins={[remarkGfm]}
    components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}
  >
    {text}
  </Markdown>
)

/* eslint-disable @typescript-eslint/no-explicit-any */

const DIFF_LINES = 400

/** One removed/added block: the old text in red, the new text in green. */
function DiffBlock({ before, after }: { before: string; after: string }): React.JSX.Element {
  const del = before ? before.replace(/\n$/, '').split('\n') : []
  const add = after ? after.replace(/\n$/, '').split('\n') : []
  const cut = del.length + add.length > DIFF_LINES
  return (
    <pre className="diff">
      {del.slice(0, DIFF_LINES / 2).map((l, i) => (
        <div key={`d${i}`} className="diff-del">
          - {l}
        </div>
      ))}
      {add.slice(0, DIFF_LINES / 2).map((l, i) => (
        <div key={`a${i}`} className="diff-add">
          + {l}
        </div>
      ))}
      {cut && <div className="diff-more">… longer than {DIFF_LINES} lines, cut here</div>}
    </pre>
  )
}

/** Edit, MultiEdit and Write as a diff with the file name; null for other tools. */
function editDiff(name: string, input: any): React.JSX.Element | null {
  if (!input || typeof input !== 'object' || typeof input.file_path !== 'string') return null
  if (name === 'Edit' && typeof input.old_string === 'string')
    return (
      <>
        <DiffBlock before={input.old_string} after={input.new_string ?? ''} />
      </>
    )
  if (name === 'MultiEdit' && Array.isArray(input.edits))
    return (
      <>
        {input.edits.map((e: any, i: number) => (
          <DiffBlock
            key={i}
            before={String(e.old_string ?? '')}
            after={String(e.new_string ?? '')}
          />
        ))}
      </>
    )
  if (name === 'Write' && typeof input.content === 'string')
    return (
      <>
        <DiffBlock before="" after={input.content} />
      </>
    )
  return null
}

/** Claude's task list (TodoWrite) as a checklist. */
function TodoCard({ input }: { input: any }): React.JSX.Element {
  const todos: { content: string; status: string; activeForm?: string }[] = Array.isArray(
    input?.todos
  )
    ? input.todos
    : []
  const done = todos.filter((t) => t.status === 'completed').length
  return (
    <div className="tool todo">
      <div className="todo-head">
        <span className="tool-name">Tasks</span>
        <span className="todo-count">
          {done} of {todos.length} done
        </span>
      </div>
      <ul className="todo-list">
        {todos.map((t, i) => (
          <li key={i} className={`todo-item ${t.status}`}>
            <span className="todo-mark">
              {t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'}
            </span>
            <span>{t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ToolCard({ item }: { item: Extract<ChatItem, { kind: 'tool' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (item.name === 'TodoWrite') return <TodoCard input={item.input} />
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
          {editDiff(item.name, item.input) ?? (
            <>
              <div className="tool-label">Input</div>
              <pre>{JSON.stringify(item.input, null, 2)}</pre>
            </>
          )}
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
  agents,
  tabId,
  onFork
}: {
  item: ChatItem
  onZoom: (src: string) => void
  agents: Record<string, AgentInfo>
  tabId: string
  /** Absent while Claude works: a fork mid-turn would copy a half-written answer. */
  onFork?: (uuid: string) => void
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
      return (
        <div className="msg assistant markdown">
          {md(item.text)}
          {item.uuid && onFork && (
            <button
              className="msg-action"
              title="Fork from here: a new tab with the chat up to this answer"
              onClick={() => onFork(item.uuid!)}
            >
              Fork from here
            </button>
          )}
        </div>
      )
    case 'tool':
      return agents[item.id] ? (
        <AgentCard item={item} agent={agents[item.id]} tabId={tabId} />
      ) : (
        <ToolCard item={item} />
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
        <button
          className="btn"
          onClick={() => window.api.respondPermission(tabId, p.requestId, 'deny')}
        >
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

export function ChatView({
  tab,
  onFork,
  onMode
}: {
  tab: TabState
  onFork: (uuid: string) => void
  /** A plan was approved with a permission mode; the header menu follows. */
  onMode: (mode: PermissionMode) => void
}): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [zoom, setZoom] = useState<string | null>(null)

  // Back to where this tab was left: the bottom, or the spot the person had scrolled to.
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

  // Content also grows after a render: images load, code blocks and cards lay out. Stay at the
  // bottom through that too, unless the person has scrolled up.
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
    scrollMemory.set(tab.id, stick.current ? null : el.scrollTop)
  }

  // After a failed turn (network, proxy, a crashed process): send the last message again (R5).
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

  return (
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
                <kbd>@</kbd> attach another chat · <kbd>/</kbd> commands · <kbd>Ctrl V</kbd> paste a
                screenshot
              </span>
            </div>
          </div>
        )}
        {tab.items.map((item) => (
          <ErrorBoundary key={item.id} where={`row:${item.kind}`}>
            <Row
              item={item}
              onZoom={setZoom}
              agents={tab.agents}
              tabId={tab.id}
              onFork={tab.status === 'running' ? undefined : onFork}
            />
          </ErrorBoundary>
        ))}
        {failed && lastUser && (
          <div className="retry">
            <span>Something went wrong. You can send the last message again.</span>
            <button className="btn primary" onClick={retry}>
              Retry the last message
            </button>
          </div>
        )}
        {tab.draft && <div className="msg assistant markdown streaming">{md(tab.draft)}</div>}
        {tab.status === 'running' && !tab.draft && tab.permissions.length === 0 && (
          <div className="thinking">
            <span />
            <span />
            <span />
          </div>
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
  )
}
