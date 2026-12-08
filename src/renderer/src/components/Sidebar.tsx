import { useEffect, useRef, useState } from 'react'
import type { ChatHit, ProjectInfo, SessionSummary } from '../../../shared/types'
import { relativeTime } from '../util'
import { SessionRow } from './SessionRow'

interface Props {
  onNewChat: (project: ProjectInfo) => void
  onOpenSession: (project: ProjectInfo, session: SessionSummary) => void
  refreshKey: number
  onCollapse: () => void
  /** The chat open in the front tab, highlighted in the list. */
  activeSessionId: string | null
  /** Chats open in any tab: they cannot be moved or deleted. */
  openSessionIds: string[]
  /** A chat was renamed on disk; an open tab takes the new title. */
  onRenamed: (sessionId: string, title: string) => void
  onOpenSettings: () => void
}

export function Sidebar({
  onNewChat,
  onOpenSession,
  refreshKey,
  onCollapse,
  activeSessionId,
  openSessionIds,
  onRenamed,
  onOpenSettings
}: Props): React.JSX.Element {
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [sessions, setSessions] = useState<Record<string, SessionSummary[] | 'loading'>>({})
  /** Projects whose full chat list was asked for, not only the newest 30. */
  const [showAll, setShowAll] = useState<Set<string>>(new Set())
  const [query, setQuery] = useState('')
  const [titleHits, setTitleHits] = useState<ChatHit[]>([])
  const [textHits, setTextHits] = useState<ChatHit[] | 'loading'>([])
  const search = useRef<HTMLInputElement>(null)

  // Titles answer at once; the message text takes a moment, so it follows on its own.
  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let alive = true
    const timer = setTimeout(() => {
      window.api.searchChats(q, false).then((hits) => alive && setTitleHits(hits))
      setTextHits('loading')
      window.api
        .searchChats(q, true)
        .then((hits) => alive && setTextHits(hits))
        .catch(() => alive && setTextHits([]))
    }, 200)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [query])

  // Ctrl+K jumps to the search box from anywhere.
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

  const openHit = (hit: ChatHit): void => {
    if (!hit.cwd) return
    const project: ProjectInfo = {
      name: hit.project,
      path: hit.cwd,
      displayPath: hit.cwd,
      chats: 0,
      lastActive: 0,
      added: false
    }
    onOpenSession(project, hit)
  }

  const reloadProjects = (): Promise<void> => window.api.listProjects().then(setProjects)

  useEffect(() => {
    void reloadProjects()
  }, [refreshKey])

  const load = (path: string): void => {
    setSessions((s) => ({ ...s, [path]: s[path] && s[path] !== 'loading' ? s[path] : 'loading' }))
    window.api
      .listSessions(path, showAll.has(path))
      .then((list) => setSessions((s) => ({ ...s, [path]: list })))
      .catch(() => setSessions((s) => ({ ...s, [path]: [] })))
  }

  useEffect(() => {
    if (open) load(open)
  }, [open, refreshKey, showAll])

  const openFolder = async (): Promise<void> => {
    const path = await window.api.openProject()
    if (!path) return
    await reloadProjects()
    setOpen(path)
  }

  const remove = async (p: ProjectInfo): Promise<void> => {
    await window.api.removeProject(p.path)
    if (open === p.path) setOpen(null)
    await reloadProjects()
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" />
        TeamDeck
        <button className="icon-btn brand-btn" title="Settings" onClick={onOpenSettings}>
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
        <div className="section-head">
          <div className="section-label">Projects</div>
          <div className="section-hint">
            A project is a folder on your computer. Claude reads and edits files in it.
          </div>
        </div>
      )}
      {query.trim() ? (
        <nav className="project-list">
          <div className="search-section">Titles and projects</div>
          {titleHits.length === 0 && <div className="muted small pad">No title matches.</div>}
          {titleHits.map((h) => (
            <SearchRow key={h.sessionId} hit={h} onOpen={openHit} />
          ))}
          <div className="search-section">In messages</div>
          {textHits === 'loading' && <div className="muted small pad">Searching message text…</div>}
          {Array.isArray(textHits) &&
            textHits.every((h) => titleHits.some((t) => t.sessionId === h.sessionId)) && (
              <div className="muted small pad">No message matches.</div>
            )}
          {Array.isArray(textHits) &&
            textHits
              .filter((h) => !titleHits.some((t) => t.sessionId === h.sessionId))
              .map((h) => <SearchRow key={h.sessionId} hit={h} onOpen={openHit} />)}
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
          {projects?.map((p) => {
            const isOpen = open === p.path
            const list = sessions[p.path]
            return (
              <div key={p.path} className={`project ${isOpen ? 'open' : ''}`}>
                <div className="project-row">
                  <button
                    className="project-name"
                    onClick={() => setOpen(isOpen ? null : p.path)}
                    title={p.path}
                  >
                    <span className="chevron">{isOpen ? '▾' : '▸'}</span>
                    <span className="project-text">
                      <span className="project-title">
                        <span className="project-title-text">{p.name}</span>
                        {p.chats > 0 && (
                          <span className="project-count">
                            {p.chats === 1 ? '1 chat' : `${p.chats} chats`}
                          </span>
                        )}
                      </span>
                      <span className="project-meta">{p.displayPath}</span>
                    </span>
                  </button>
                  <button
                    className="icon-btn row-action"
                    title="Remove from this list. Chats stay on disk."
                    onClick={() => remove(p)}
                  >
                    ×
                  </button>
                </div>
                {isOpen && (
                  <div className="session-list">
                    <button className="session new-chat" onClick={() => onNewChat(p)}>
                      + New chat
                    </button>
                    {list === 'loading' && <div className="muted small pad">Loading…</div>}
                    {Array.isArray(list) && list.length === 0 && (
                      <div className="muted small pad">No chats here yet</div>
                    )}
                    {Array.isArray(list) &&
                      list.map((s) => (
                        <SessionRow
                          key={s.sessionId}
                          s={s}
                          project={p}
                          projects={projects ?? []}
                          active={s.sessionId === activeSessionId}
                          open={openSessionIds.includes(s.sessionId)}
                          onOpen={() => onOpenSession(p, s)}
                          onChanged={(change) => {
                            if (change.kind === 'rename') onRenamed(s.sessionId, change.title)
                            void reloadProjects()
                            load(p.path)
                            if (change.kind === 'move') {
                              const target = projects?.find((x) => x.path === change.toDir)
                              if (target) load(target.path)
                            }
                          }}
                        />
                      ))}
                    {Array.isArray(list) && !showAll.has(p.path) && p.chats > list.length && (
                      <button
                        className="session more"
                        onClick={() => setShowAll((all) => new Set(all).add(p.path))}
                      >
                        Show all {p.chats} chats
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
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

function SearchRow({
  hit,
  onOpen
}: {
  hit: ChatHit
  onOpen: (hit: ChatHit) => void
}): React.JSX.Element {
  return (
    <button
      className="search-hit"
      onClick={() => onOpen(hit)}
      title={`${hit.title}
${hit.cwd ?? ''}`}
    >
      <span className="search-hit-head">
        <span className="session-title">{hit.title}</span>
        <span className="session-time">{relativeTime(hit.lastModified)}</span>
      </span>
      <span className="search-hit-meta">{hit.project}</span>
      {hit.snippet && <span className="search-hit-snippet">…{hit.snippet}…</span>}
    </button>
  )
}
