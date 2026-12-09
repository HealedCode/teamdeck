import { useEffect, useState } from 'react'
import type { ChatListing, ProjectInfo, ProxyStatus } from '../../../shared/types'
import { relativeTime } from '../util'
import appIcon from '../assets/icon.png'

interface Props {
  proxy: ProxyStatus | null
  onOpenChat: (chat: ChatListing) => void
  onNewChat: (project: ProjectInfo) => void
  /** Connected through the teamclaude pool: show its state. */
  viaPool: boolean
}

const STEPS = [
  {
    title: 'Pick a project',
    text: 'A project is a folder with your code. Folders you used with Claude Code are already on the left.',
    icon: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  },
  {
    title: 'Start or continue a chat',
    text: 'New chat, or any old one, including chats from the terminal. Claude works only inside that folder.',
    icon: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
  },
  {
    title: 'Let it work',
    text: 'Watch tools and agents live, fork a chat to try another way, and get a notification when it is done.',
    icon: <path d="M13 3 4 14h7l-1 7 9-11h-7z" />
  }
]

const KEYS: [string, string][] = [
  ['Ctrl K', 'search all chats'],
  ['@', 'a file or another chat'],
  ['/', 'Claude Code commands'],
  ['Ctrl Shift S', 'snip the screen']
]

/** Start screen: what TeamDeck is, how to begin, and the chats you were last in. */
export function Welcome({ proxy, onOpenChat, onNewChat, viaPool }: Props): React.JSX.Element {
  const [recent, setRecent] = useState<ChatListing[] | null>(null)
  const [projects, setProjects] = useState<ProjectInfo[]>([])

  useEffect(() => {
    window.api
      .listAllChats()
      .then((list) => setRecent(list.slice(0, 12)))
      .catch(() => setRecent([]))
    window.api
      .listProjects()
      .then((list) =>
        setProjects([...list].sort((a, b) => b.lastActive - a.lastActive).slice(0, 4))
      )
      .catch(() => setProjects([]))
  }, [])

  // The how-to cards are for a first run; someone with chats sees their chats (U30).
  const firstRun = recent !== null && recent.length < 3

  const accounts = proxy?.online ? proxy.accounts.filter((a) => !a.disabled).length : 0

  return (
    <div className="welcome">
      <div className="welcome-hero">
        <img className="welcome-mark" src={appIcon} alt="" />
        <h1>TeamDeck</h1>
        <p>
          Claude Code in a window: every chat from this computer in one place, running on your
          subscription pool.
        </p>
        {viaPool && (
          <span className={`welcome-pool ${proxy?.online ? 'ok' : 'bad'}`}>
            <span className={`dot ${proxy?.online ? 'ok' : 'bad'}`} />
            {proxy === null
              ? 'Checking the pool…'
              : proxy.online
                ? `Pool online · ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`
                : 'Pool offline — start it with: teamclaude server'}
          </span>
        )}
      </div>

      {projects.length > 0 && (
        <div className="welcome-new">
          {projects.map((p) => (
            <button key={p.path} className="btn" title={p.path} onClick={() => onNewChat(p)}>
              + New chat in {p.name}
            </button>
          ))}
        </div>
      )}

      {firstRun && (
        <div className="welcome-steps">
          {STEPS.map((s, i) => (
            <div key={s.title} className="welcome-step">
              <div className="welcome-step-icon">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {s.icon}
                </svg>
                <span className="welcome-step-n">{i + 1}</span>
              </div>
              <div className="welcome-step-title">{s.title}</div>
              <div className="welcome-step-text">{s.text}</div>
            </div>
          ))}
        </div>
      )}

      {recent && recent.length > 0 && (
        <div className="welcome-recent">
          <div className="welcome-label">Jump back in</div>
          <div className="welcome-recent-list">
            {recent.map((c) => (
              <button
                key={c.sessionId}
                className="welcome-chat"
                onClick={() => onOpenChat(c)}
                disabled={!c.cwd}
              >
                <span className="welcome-chat-title">{c.title}</span>
                <span className="welcome-chat-meta">
                  {c.project} · {relativeTime(c.lastModified)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="welcome-keys">
        {KEYS.map(([k, label]) => (
          <span key={k} className="welcome-key">
            <kbd>{k}</kbd> {label}
          </span>
        ))}
      </div>
    </div>
  )
}
