import { useEffect, useRef, useState } from 'react'
import type { ChatHit, ChatListing, ProjectInfo, SessionSummary } from '../../../shared/types'
import { SessionRow, type RowChange } from './SessionRow'
import { CHAT_DRAG } from '../chatLabels'
import { confirmAsk } from '../dialogs'

interface Props {
  onNewChat: (project: ProjectInfo) => void
  onOpenSession: (project: ProjectInfo, session: SessionSummary) => void
  onForkSession: (project: ProjectInfo, session: SessionSummary) => void
  refreshKey: number
  onCollapse: () => void
  /** The chat open in the front tab, highlighted in the list. */
  activeSessionId: string | null
  /** Chats open in a tab, with whether each works or waits for an answer. */
  openStatus: Record<string, 'running' | 'waiting' | 'idle'>
  /** A chat was renamed on disk; an open tab takes the new title. */
  onRenamed: (sessionId: string, title: string) => void
  onOpenSettings: () => void
  onOpenStorage: () => void
  view: 'projects' | 'recent'
  onView: (view: 'projects' | 'recent') => void
}

/** The drag handlers an element needs to take a dropped chat. */
type DropProps = Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>

const DAY = 24 * 60 * 60 * 1000

/** Today, Yesterday, This week, Earlier, by the start of the local day. */
function bucket(time: number, now = new Date()): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (time >= today) return 'Today'
  if (time >= today - DAY) return 'Yesterday'
  if (time >= today - 6 * DAY) return 'This week'
  return 'Earlier'
}

/** Chats as the sidebar shows them: pinned first, then by time; clutter and archive set apart. */
function arrange(
  list: SessionSummary[],
  showArchived: boolean
): { groups: [string, SessionSummary[]][]; hidden: SessionSummary[] } {
  const visible = list.filter((s) => (showArchived ? s.archived : !s.archived))
  const pinned = visible.filter((s) => s.pinned)
  const hidden = visible.filter((s) => !s.pinned && s.hidden)
  const rest = visible.filter((s) => !s.pinned && !s.hidden)
  const groups: [string, SessionSummary[]][] = []
  if (pinned.length) groups.push(['Pinned', pinned])
  for (const s of rest) {
    const name = bucket(s.lastModified)
    const last = groups[groups.length - 1]
    if (last && last[0] === name) last[1].push(s)
    else groups.push([name, [s]])
  }
  return { groups, hidden }
}

const asProject = (c: { project: string; cwd: string | null }): ProjectInfo => ({
  name: c.project,
  path: c.cwd ?? '',
  displayPath: c.cwd ?? '',
  chats: 0,
  lastActive: 0,
  added: false
})

/** How many chats a project shows before "Show all". */
const FIRST = 30

export function Sidebar(props: Props): React.JSX.Element {
  const {
    onNewChat,
    onOpenSession,
    onForkSession,
    refreshKey,
    onCollapse,
    activeSessionId,
    openStatus,
    onRenamed
  } = props
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [sessions, setSessions] = useState<Record<string, SessionSummary[] | 'loading'>>({})
  const [recent, setRecent] = useState<ChatListing[] | null>(null)
  const [showAll, setShowAll] = useState<Set<string>>(new Set())
  const [showHidden, setShowHidden] = useState<Set<string>>(new Set())
  const [showArchived, setShowArchived] = useState(false)
  const [changed, setChanged] = useState(0)
  /** Where a dragged chat would land: a project path, or "pin:<path>" / "unpin:<path>". */
  const [dropAt, setDropAt] = useState<string | null>(null)
  const [dropError, setDropError] = useState<string | null>(null)

  const dragged = (
    e: React.DragEvent
  ): { sessionId: string; dir: string; pinned: boolean; open: boolean } | null => {
    try {
      return JSON.parse(e.dataTransfer.getData(CHAT_DRAG))
    } catch {
      return null
    }
  }

  /** Props that make an element take a dropped chat. */
  const dropZone = (
    target: string,
    onDrop: (chat: {
      sessionId: string
      dir: string
      pinned: boolean
      open: boolean
    }) => Promise<void>
  ): DropProps => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(CHAT_DRAG)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropAt !== target) setDropAt(target)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropAt(null)
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      setDropAt(null)
      const chat = dragged(e)
      if (!chat) return
      setDropError(null)
      onDrop(chat).catch((err) =>
        setDropError(
          String(err?.message ?? err).replace(
            /^Error invoking remote method '[^']+': (Error: )?/,
            ''
          )
        )
      )
    }
  })

  const moveInto = (p: ProjectInfo): DropProps =>
    dropZone(p.path, async (chat) => {
      if (chat.dir.toLowerCase() === p.path.toLowerCase()) return
      if (chat.open) throw new Error('Close the chat before moving it.')
      await window.api.moveChat(chat.sessionId, chat.dir, p.path)
      void reloadProjects()
      load(p.path)
      load(chat.dir)
      setChanged((n) => n + 1)
    })

  const pinZone = (p: ProjectInfo, pin: boolean): DropProps =>
    dropZone(`${pin ? 'pin' : 'unpin'}:${p.path}`, async (chat) => {
      if (chat.pinned === pin) return
      await window.api.setPinned(chat.sessionId, pin)
      load(p.path)
    })
  const [query, setQuery] = useState('')
  const [titleHits, setTitleHits] = useState<ChatHit[]>([])
  const [textHits, setTextHits] = useState<ChatHit[] | 'loading'>([])
  const search = useRef<HTMLInputElement>(null)

  // Chats changed on disk (another terminal, a fork, a deletion): reload what is shown.
  useEffect(() => window.api.onChatsChanged(() => setChanged((n) => n + 1)), [])

  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let alive = true
    const timer = setTimeout(() => {
      window.api.searchChats(q, false, showArchived).then((hits) => alive && setTitleHits(hits))
      setTextHits('loading')
      window.api
        .searchChats(q, true, showArchived)
        .then((hits) => alive && setTextHits(hits))
        .catch(() => alive && setTextHits([]))
    }, 200)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [query, showArchived])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.shiftKey && e.code === 'KeyK') {
        e.preventDefault()
        search.current?.focus()
        search.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const reloadProjects = (): Promise<void> => window.api.listProjects().then(setProjects)

  useEffect(() => {
    void reloadProjects()
  }, [refreshKey, changed])

  const load = (path: string): void => {
    window.api
      .listSessions(path)
      .then((list) => setSessions((s) => ({ ...s, [path]: list })))
      .catch(() => setSessions((s) => ({ ...s, [path]: [] })))
  }

  useEffect(() => {
    if (open) load(open)
  }, [open, refreshKey, changed])

  useEffect(() => {
    if (props.view !== 'recent') return
    void window.api.listAllChats().then(setRecent)
  }, [props.view, refreshKey, changed])

  const openFolder = async (): Promise<void> => {
    const path = await window.api.openProject()
    if (!path) return
    await reloadProjects()
    setOpen(path)
  }

  const remove = async (p: ProjectInfo): Promise<void> => {
    const yes = await confirmAsk(
      `Remove "${p.name}" from the list?`,
      'Its chats stay on disk, and a new chat there brings it back.',
      'Remove'
    )
    if (!yes) return
    await window.api.removeProject(p.path)
    if (open === p.path) setOpen(null)
    await reloadProjects()
  }

  const afterChange = (p: ProjectInfo, s: SessionSummary, change: RowChange): void => {
    if (change.kind === 'rename') onRenamed(s.sessionId, change.title)
    void reloadProjects()
    load(p.path)
    if (change.kind === 'move') load(change.toDir)
    setChanged((n) => n + 1)
  }

  const row = (p: ProjectInfo, s: SessionSummary, showProject = false): React.JSX.Element => {
    const st = openStatus[s.sessionId]
    return (
      <SessionRow
        key={s.sessionId}
        s={s}
        project={p}
        projects={projects ?? []}
        active={s.sessionId === activeSessionId}
        open={st !== undefined}
        status={st === 'running' || st === 'waiting' ? st : null}
        showProject={showProject}
        onOpen={() => onOpenSession(p, s)}
        onFork={() => onForkSession(p, s)}
        onChanged={(change) => afterChange(p, s, change)}
      />
    )
  }

  // Worktrees sit under their main repository; a main repo with no chats of its own still shows.
  const top = (projects ?? []).filter(
    (p) =>
      !p.parent || !(projects ?? []).some((x) => x.path.toLowerCase() === p.parent!.toLowerCase())
  )
  const childrenOf = (p: ProjectInfo): ProjectInfo[] =>
    (projects ?? []).filter((x) => x.parent && x.parent.toLowerCase() === p.path.toLowerCase())

  const projectBlock = (p: ProjectInfo, nested = false): React.JSX.Element => {
    const isOpen = open === p.path
    // Not loaded yet reads as loading; a reload keeps showing the old list until the new one arrives.
    const list = sessions[p.path] ?? (isOpen ? 'loading' : undefined)
    const kids = childrenOf(p)
    const arranged = Array.isArray(list) ? arrange(list, showArchived) : null
    const shownCount = arranged ? arranged.groups.reduce((n, [, l]) => n + l.length, 0) : 0
    let budget = showAll.has(p.path) ? Infinity : FIRST
    return (
      <div key={p.path} className={`project ${isOpen ? 'open' : ''} ${nested ? 'nested' : ''}`}>
        <div className={`project-row ${dropAt === p.path ? 'drop' : ''}`} {...moveInto(p)}>
          <button
            className="project-name"
            onClick={() => setOpen(isOpen ? null : p.path)}
            title={p.path}
          >
            <span className="chevron">{isOpen ? '▾' : '▸'}</span>
            <span className="project-title-text">{p.name}</span>
            {p.chats > 0 && <span className="project-count">{p.chats}</span>}
          </button>
          <button
            className="icon-btn row-action"
            title="New chat here"
            onClick={() => onNewChat(p)}
          >
            +
          </button>
        </div>
        {isOpen && (
          <div
            className="session-list"
            onContextMenu={(e) => e.target === e.currentTarget && e.preventDefault()}
          >
            <button className="session new-chat" onClick={() => onNewChat(p)}>
              + New chat
            </button>
            {dropError && <div className="drop-error">{dropError}</div>}
            {/* Somewhere to drop a chat to pin it when nothing is pinned yet. */}
            {arranged && !arranged.groups.some(([n]) => n === 'Pinned') && dropAt !== null && (
              <div
                className={`pin-drop ${dropAt === `pin:${p.path}` ? 'drop' : ''}`}
                {...pinZone(p, true)}
              >
                Drop here to pin
              </div>
            )}
            {list === 'loading' && <div className="muted small pad">Loading…</div>}
            {arranged && shownCount === 0 && arranged.hidden.length === 0 && (
              <div className="muted small pad">
                {showArchived ? 'No archived chats here' : 'No chats here yet'}
              </div>
            )}
            {arranged?.groups.map(([name, items]) => {
              const take = items.slice(0, Math.max(0, budget))
              budget -= take.length
              if (!take.length) return null
              return (
                <div
                  key={name}
                  className={`session-group ${dropAt === `${name === 'Pinned' ? 'pin' : 'unpin'}:${p.path}` ? 'drop' : ''}`}
                  {...pinZone(p, name === 'Pinned')}
                >
                  <div className="session-group-label">{name}</div>
                  {take.map((s) => row(p, s))}
                </div>
              )
            })}
            {arranged && !showAll.has(p.path) && shownCount > FIRST && (
              <button
                className="session more"
                onClick={() => setShowAll((all) => new Set(all).add(p.path))}
              >
                Show all {shownCount} chats
              </button>
            )}
            {arranged && arranged.hidden.length > 0 && (
              <>
                <button
                  className="session more"
                  onClick={() =>
                    setShowHidden((all) => {
                      const next = new Set(all)
                      if (next.has(p.path)) next.delete(p.path)
                      else next.add(p.path)
                      return next
                    })
                  }
                  title="Empty, very short and old, untitled, or unused fork chats"
                >
                  {showHidden.has(p.path) ? 'Fold' : `${arranged.hidden.length} more hidden`}
                </button>
                {showHidden.has(p.path) && arranged.hidden.map((s) => row(p, s))}
              </>
            )}
            <div className="project-actions">
              <button className="link-btn" onClick={() => void window.api.showFolder(p.path)}>
                Open folder
              </button>
              <button className="link-btn" onClick={() => void remove(p)}>
                Remove from list
              </button>
            </div>
          </div>
        )}
        {kids.length > 0 && (
          <div className="worktrees">{kids.map((k) => projectBlock(k, true))}</div>
        )}
      </div>
    )
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" />
        TeamDeck
        <button
          className="icon-btn brand-btn"
          title="Storage and clean-up"
          onClick={props.onOpenStorage}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <ellipse cx="12" cy="5" rx="8" ry="3" />
            <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
          </svg>
        </button>
        <button className="icon-btn brand-btn next" title="Settings" onClick={props.onOpenSettings}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
        <button className="icon-btn brand-btn next" title="Hide projects" onClick={onCollapse}>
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
      </div>
      <div className="search">
        <input
          ref={search}
          value={query}
          placeholder="Search chats  (Ctrl+K)"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
          }}
        />
        {query && (
          <button
            className="icon-btn search-clear"
            title="Clear search"
            onClick={() => setQuery('')}
          >
            ×
          </button>
        )}
      </div>
      {!query.trim() && (
        <div className="view-bar">
          <div className="segmented">
            <button
              className={props.view === 'projects' ? 'on' : ''}
              onClick={() => props.onView('projects')}
            >
              Projects
            </button>
            <button
              className={props.view === 'recent' ? 'on' : ''}
              onClick={() => props.onView('recent')}
            >
              Recent
            </button>
          </div>
          <button
            className={`chip ${showArchived ? 'on' : ''}`}
            title="Show archived chats instead"
            onClick={() => setShowArchived((v) => !v)}
          >
            Archive
          </button>
        </div>
      )}
      {query.trim() ? (
        <nav className="project-list">
          <div className="search-section">Titles and projects</div>
          {titleHits.length === 0 && <div className="muted small pad">No title matches.</div>}
          {titleHits.map((h) => row(asProject(h), h, true))}
          <div className="search-section">In messages</div>
          {textHits === 'loading' && <div className="muted small pad">Searching message text…</div>}
          {Array.isArray(textHits) &&
            textHits.every((h) => titleHits.some((t) => t.sessionId === h.sessionId)) && (
              <div className="muted small pad">No message matches.</div>
            )}
          {Array.isArray(textHits) &&
            textHits
              .filter((h) => !titleHits.some((t) => t.sessionId === h.sessionId))
              .map((h) => (
                <div key={h.sessionId} className="search-hit-wrap">
                  {row(asProject(h), h, true)}
                  {h.snippet && <div className="search-hit-snippet">…{h.snippet}…</div>}
                </div>
              ))}
        </nav>
      ) : props.view === 'recent' ? (
        <nav className="project-list">
          {recent === null && <div className="muted small pad">Loading…</div>}
          {recent?.length === 0 && <div className="muted small pad">No chats yet.</div>}
          {recent &&
            (() => {
              const groups: [string, ChatListing[]][] = []
              for (const c of recent) {
                const name = bucket(c.lastModified)
                const last = groups[groups.length - 1]
                if (last && last[0] === name) last[1].push(c)
                else groups.push([name, [c]])
              }
              return groups.map(([name, items]) => (
                <div key={name} className="session-group">
                  <div className="session-group-label">{name}</div>
                  {items.map((c) => row(asProject(c), c, true))}
                </div>
              ))
            })()}
        </nav>
      ) : (
        <nav className="project-list">
          {projects?.length === 0 && (
            <div className="sidebar-empty">
              <div className="muted small">
                Projects are folders you work in. Folders where you already used Claude Code show up
                here on their own.
              </div>
              <button className="btn primary wide" onClick={openFolder}>
                Open folder…
              </button>
            </div>
          )}
          {top.map((p) => projectBlock(p))}
        </nav>
      )}
      {!!projects?.length && (
        <div className="sidebar-foot">
          <button className="btn ghost wide" onClick={openFolder}>
            Open folder…
          </button>
        </div>
      )}
    </aside>
  )
}
