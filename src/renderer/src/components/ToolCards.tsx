import { memo, useState } from 'react'
import type { ChatItem } from '../../../shared/types'
import { toolSummary } from '../util'
import { MAX_LINES, diffRows, editCounts, edits, relPath } from '../toolText'
import { Code } from './Markdown'
import { safeHref } from '../safeUrl'
import {
  ChevronDown,
  FileIcon,
  GlobeIcon,
  PencilIcon,
  SearchIcon,
  TerminalIcon,
  ToolIcon
} from './Icons'

/* eslint-disable @typescript-eslint/no-explicit-any */

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export function DiffView({ before, after }: { before: string; after: string }): React.JSX.Element {
  const { rows } = diffRows(before, after)
  return (
    <pre className="diff">
      {rows.slice(0, MAX_LINES).map((r, i) =>
        r.kind === 'gap' ? (
          <div key={i} className="diff-gap">
            ⋯
          </div>
        ) : (
          <div key={i} className={`diff-${r.kind}`}>
            {r.kind === 'add' ? '+ ' : r.kind === 'del' ? '- ' : '  '}
            {r.text}
          </div>
        )
      )}
      {rows.length > MAX_LINES && (
        <div className="diff-gap">… {rows.length - MAX_LINES} more lines</div>
      )}
    </pre>
  )
}

/** The diff of an edit, for its card and for the permission request. */
export function EditDiff({ name, input }: { name: string; input: any }): React.JSX.Element | null {
  const list = edits(name, input)
  if (!list) return null
  return (
    <>
      {list.map((e, i) => (
        <DiffView key={i} before={e.before} after={e.after} />
      ))}
    </>
  )
}

const ICONS: Record<string, (p: { size?: number }) => React.JSX.Element> = {
  Bash: TerminalIcon,
  PowerShell: TerminalIcon,
  Read: FileIcon,
  Edit: PencilIcon,
  MultiEdit: PencilIcon,
  Write: PencilIcon,
  NotebookEdit: PencilIcon,
  Grep: SearchIcon,
  Glob: SearchIcon,
  WebFetch: GlobeIcon,
  WebSearch: GlobeIcon
}

/** The one line a card shows closed: what the tool did, in its own terms. */
function headline(item: ToolItem, cwd?: string): string {
  const i = item.input as any
  switch (item.name) {
    case 'Bash':
    case 'PowerShell':
      return i?.description || String(i?.command ?? '').split('\n')[0]
    case 'Read': {
      const range = i?.offset ? ` · lines ${i.offset}–${i.offset + (i.limit ?? 2000)}` : ''
      return relPath(String(i?.file_path ?? ''), cwd) + range
    }
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      return relPath(String(i?.file_path ?? ''), cwd)
    case 'Grep':
      return `${i?.pattern ?? ''}${i?.path ? ` in ${relPath(i.path, cwd)}` : ''}`
    case 'Glob':
      return String(i?.pattern ?? '')
    case 'WebFetch':
      return String(i?.url ?? '')
    case 'WebSearch':
      return String(i?.query ?? '')
    default:
      return toolSummary(item.name, item.input)
  }
}

/** A short fact after the headline: lines changed, matches found, the exit state. */
function badge(item: ToolItem): string | null {
  if (item.result === undefined) return null
  const counts = editCounts(item.name, item.input)
  if (counts) return `+${counts.added} −${counts.removed}`
  if (item.name === 'Grep' || item.name === 'Glob') {
    const n = item.result.trim() ? item.result.trim().split('\n').length : 0
    return n === 0 || /^No (files|matches)/.test(item.result)
      ? 'no matches'
      : `${n} ${n === 1 ? 'match' : 'matches'}`
  }
  if (item.name === 'Read') return `${item.result.split('\n').length} lines`
  return null
}

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])

/** Claude's task list (TodoWrite, older chats) as a checklist. */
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

/** What the card shows open, per tool. */
function Body({ item }: { item: ToolItem }): React.JSX.Element {
  const i = item.input as any
  const result = item.result
  if (item.name === 'Bash' || item.name === 'PowerShell')
    return (
      <>
        <Code code={String(i?.command ?? '')} lang={item.name === 'Bash' ? 'bash' : 'powershell'} />
        {result !== undefined && (
          <pre className={`tool-output ${item.isError ? 'bad' : ''}`}>
            {result || '(no output)'}
          </pre>
        )}
      </>
    )
  if (EDIT_TOOLS.has(item.name))
    return (
      <>
        <EditDiff name={item.name} input={i} />
        {/* A successful edit's "file updated" result says nothing; only errors show. */}
        {item.isError && result && <pre className="tool-output bad">{result}</pre>}
      </>
    )
  if (item.name === 'WebFetch' && i?.url)
    return (
      <>
        {safeHref(String(i.url)) ? (
          <a href={String(i.url)} target="_blank" rel="noreferrer" className="tool-link">
            {String(i.url)}
          </a>
        ) : (
          <span className="tool-link">{String(i.url)}</span>
        )}
        {result !== undefined && <pre className="tool-output">{result}</pre>}
      </>
    )
  return (
    <>
      {item.name !== 'Read' && (
        <>
          <div className="tool-label">Input</div>
          <pre>{JSON.stringify(i, null, 2)}</pre>
        </>
      )}
      {result !== undefined && (
        <>
          <div className="tool-label">{item.isError ? 'Error' : 'Result'}</div>
          <pre className={`tool-output ${item.isError ? 'bad' : ''}`}>{result || '(empty)'}</pre>
        </>
      )}
    </>
  )
}

/** One tool call: an icon, what it did in one line, a short fact, and the details when opened. */
export const ToolCard = memo(function ToolCard({
  item,
  cwd
}: {
  item: ToolItem
  cwd?: string
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  if (item.name === 'TodoWrite') return <TodoCard input={item.input} />
  const state = item.result === undefined ? 'running' : item.isError ? 'error' : 'done'
  const Icon = ICONS[item.name] ?? ToolIcon
  const fact = badge(item)
  return (
    <div className={`tool ${state}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className={`tool-icon ${state}`}>
          <Icon size={14} />
        </span>
        <span className="tool-name">{item.name || 'Tool'}</span>
        <span className="tool-summary">{headline(item, cwd)}</span>
        {fact && (
          <span className={`tool-fact ${fact.startsWith('+') ? 'diffstat' : ''}`}>{fact}</span>
        )}
        <ChevronDown size={14} className={`tool-chevron ${open ? 'open' : ''}`} />
      </button>
      {open && (
        <div className="tool-body">
          <Body item={item} />
        </div>
      )}
    </div>
  )
})

/** Several tool calls in a row, folded to one line; the latest one is named. */
export function ToolRun({ items, cwd }: { items: ToolItem[]; cwd?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const running = items.some((i) => i.result === undefined)
  const failed = items.filter((i) => i.isError).length
  const last = items[items.length - 1]
  return (
    <div className={`tool run ${running ? 'running' : failed ? 'error' : 'done'}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className={`tool-icon ${running ? 'running' : 'done'}`}>
          <ToolIcon size={14} />
        </span>
        <span className="tool-name">{items.length} actions</span>
        <span className="tool-summary">
          {last.name}: {headline(last, cwd)}
        </span>
        {failed > 0 && <span className="tool-fact bad">{failed} failed</span>}
        <ChevronDown size={14} className={`tool-chevron ${open ? 'open' : ''}`} />
      </button>
      {open && (
        <div className="tool-run-list">
          {items.map((i) => (
            <ToolCard key={i.id} item={i} cwd={cwd} />
          ))}
        </div>
      )}
    </div>
  )
}
