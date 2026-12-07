import { useEffect, useState } from 'react'
import type { ProjectInfo, SessionSummary } from '../../../shared/types'
import { relativeTime } from '../util'

interface Props {
  onNewChat: (project: ProjectInfo) => void
  onOpenSession: (project: ProjectInfo, session: SessionSummary) => void
  refreshKey: number
}

export function Sidebar({ onNewChat, onOpenSession, refreshKey }: Props): React.JSX.Element {
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [sessions, setSessions] = useState<Record<string, SessionSummary[] | 'loading'>>({})

  useEffect(() => {
    window.api.listProjects().then(setProjects)
  }, [])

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

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" />
        Claude Deck
      </div>
      <div className="section-label">Projects</div>
      <nav className="project-list">
        {projects.map((p) => {
          const isOpen = open === p.path
          const list = sessions[p.path]
          return (
            <div key={p.path} className={`project ${isOpen ? 'open' : ''}`}>
              <div className="project-row">
                <button className="project-name" onClick={() => setOpen(isOpen ? null : p.path)} title={p.path}>
                  <span className="chevron">{isOpen ? '▾' : '▸'}</span>
                  {p.name}
                </button>
                <button className="icon-btn" title="New chat in this project" onClick={() => onNewChat(p)}>
                  +
                </button>
              </div>
              {isOpen && (
                <div className="session-list">
                  {list === 'loading' && <div className="muted small pad">Loading…</div>}
                  {Array.isArray(list) && list.length === 0 && <div className="muted small pad">No sessions yet</div>}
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
    </aside>
  )
}
