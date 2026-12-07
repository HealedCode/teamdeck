import { useEffect, useState } from 'react'
import type { ProjectInfo, SessionSummary } from '../../../shared/types'
import { relativeTime } from '../util'

interface Props {
  onNewChat: (project: ProjectInfo) => void
  onOpenSession: (project: ProjectInfo, session: SessionSummary) => void
  refreshKey: number
  onCollapse: () => void
}

export function Sidebar({ onNewChat, onOpenSession, refreshKey, onCollapse }: Props): React.JSX.Element {
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [sessions, setSessions] = useState<Record<string, SessionSummary[] | 'loading'>>({})

  const reloadProjects = (): Promise<void> => window.api.listProjects().then(setProjects)

  useEffect(() => {
    void reloadProjects()
  }, [refreshKey])

  const load = (path: string): void => {
    setSessions((s) => ({ ...s, [path]: s[path] && s[path] !== 'loading' ? s[path] : 'loading' }))
    window.api
      .listSessions(path)
      .then((list) => setSessions((s) => ({ ...s, [path]: list })))
      .catch(() => setSessions((s) => ({ ...s, [path]: [] })))
  }

  useEffect(() => {
    if (open) load(open)
  }, [open, refreshKey])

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
        <button className="icon-btn brand-btn" title="Hide projects" onClick={onCollapse}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>
      </div>
      <div className="section-head">
        <div className="section-label">Projects</div>
        <div className="section-hint">A project is a folder on your computer. Claude reads and edits files in it.</div>
      </div>
      <nav className="project-list">
        {projects?.length === 0 && (
          <div className="sidebar-empty">
            <div className="muted small">
              Projects are folders you work in. Folders where you already used Claude Code show up here on their own.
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
                <button className="project-name" onClick={() => setOpen(isOpen ? null : p.path)} title={p.path}>
                  <span className="chevron">{isOpen ? '▾' : '▸'}</span>
                  <span className="project-text">
                    <span className="project-title">
                      <span className="project-title-text">{p.name}</span>
                      {p.chats > 0 && <span className="project-count">{p.chats === 1 ? '1 chat' : `${p.chats} chats`}</span>}
                    </span>
                    <span className="project-meta">{p.displayPath}</span>
                  </span>
                </button>
                <button className="icon-btn row-action" title="Remove from this list. Chats stay on disk." onClick={() => remove(p)}>
                  ×
                </button>
              </div>
              {isOpen && (
                <div className="session-list">
                  <button className="session new-chat" onClick={() => onNewChat(p)}>
                    + New chat
                  </button>
                  {list === 'loading' && <div className="muted small pad">Loading…</div>}
                  {Array.isArray(list) && list.length === 0 && <div className="muted small pad">No chats here yet</div>}
                  {Array.isArray(list) &&
                    list.map((s) => (
                      <button key={s.sessionId} className="session" onClick={() => onOpenSession(p, s)} title={s.title}>
                        <span className="session-title">{s.title}</span>
                        <span className="session-time">{relativeTime(s.lastModified)}</span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )
        })}
      </nav>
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
