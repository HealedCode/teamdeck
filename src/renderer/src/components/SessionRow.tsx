import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProjectInfo, SessionSummary } from '../../../shared/types'
import { relativeTime } from '../util'
import { ipcErrorText } from '../ipcError'
import { JUNK_LABEL } from '../chatLabels'

export type RowChange =
  | { kind: 'rename'; title: string }
  | { kind: 'delete' }
  | { kind: 'move'; toDir: string }
  | { kind: 'marks' }

interface Props {
  s: SessionSummary
  project: ProjectInfo
  /** Other projects, as move targets. */
  projects: ProjectInfo[]
  active: boolean
  /** Open in a tab: it can be renamed, but not moved or deleted. */
  open: boolean
  /** Working or waiting for an answer, when open in a tab. */
  status?: 'running' | 'waiting' | null
  /** Shown under the project name in the flat "Recent" list. */
  showProject?: boolean
  onOpen: () => void
  onFork: () => void
  /** Something changed on disk or in the marks; the lists reload. */
  onChanged: (change: RowChange) => void
}

/** One chat in the sidebar, with a ⋯ menu (also on right-click) for everything you can do with it. */
export function SessionRow({
  s,
  project,
  projects,
  active,
  open,
  status,
  showProject,
  onOpen,
  onFork,
  onChanged
}: Props): React.JSX.Element {
  const [menu, setMenu] = useState<null | 'main' | 'move'>(null)
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(s.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  /** The first try was refused for a fresh change elsewhere; the next click deletes anyway. */
  const [forceDelete, setForceDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const menuBox = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)

  // Below the row, right edges aligned; above it when the window ends first.
  useLayoutEffect(() => {
    if (!menu || !box.current || !menuBox.current) return
    const row = box.current.getBoundingClientRect()
    const size = menuBox.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(row.right - size.width, window.innerWidth - size.width - 8))
    const below = row.bottom + 2
    const top =
      below + size.height <= window.innerHeight - 8 ? below : Math.max(8, row.top - size.height - 2)
    setPlace((p) => (p && p.left === left && p.top === top ? p : { left, top }))
  }, [menu, error, confirmDelete, forceDelete])

  const close = (): void => {
    setMenu(null)
    setConfirmDelete(false)
    setForceDelete(false)
    setError(null)
  }

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent): void => {
      if (box.current?.contains(e.target as Node)) return
      if (menuBox.current?.contains(e.target as Node)) return
      setMenu(null)
      setConfirmDelete(false)
      setForceDelete(false)
      setError(null)
    }
    // The menu has a fixed place: when the list under it moves, it closes.
    const onScroll = (e: Event): void => {
      // Scrolling inside the menu itself (a long list of projects) keeps it open.
      if (e.target instanceof Node && menuBox.current?.contains(e.target)) return
      setMenu(null)
      setConfirmDelete(false)
      setForceDelete(false)
      setError(null)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [menu])

  const dir = s.cwd ?? project.path

  const act = async (
    fn: () => Promise<void>,
    change: RowChange,
    keepOpen = false
  ): Promise<void> => {
    try {
      await fn()
      if (!keepOpen) close()
      onChanged(change)
    } catch (err) {
      setError(ipcErrorText(err))
      setMenu((m) => m ?? 'main')
    }
  }

  const rename = async (): Promise<void> => {
    const next = title.trim()
    setRenaming(false)
    if (!next || next === s.title) return
    await act(() => window.api.renameChat(s.sessionId, dir, next), { kind: 'rename', title: next })
  }

  const move = async (toDir: string | null): Promise<void> => {
    if (toDir)
      await act(() => window.api.moveChat(s.sessionId, dir, toDir), { kind: 'move', toDir })
  }

  const trash = async (): Promise<void> => {
    if (!confirmDelete) return setConfirmDelete(true)
    try {
      const result = await window.api.trashChats([s.sessionId], forceDelete)
      if (result.kept.length) {
        // Changed a moment ago elsewhere: say so, and let one more click delete it anyway.
        setForceDelete(!!result.kept[0].canForce)
        return setError(`Kept: ${result.kept[0].reason}.`)
      }
      close()
      onChanged({ kind: 'delete' })
    } catch (err) {
      setError(ipcErrorText(err))
    }
  }

  const blocked = open ? 'Close the chat first' : s.pinned ? 'Unpin it first' : undefined

  return (
    <div
      className={`session-row ${menu ? 'menu-open' : ''}`}
      ref={box}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenu('main')
      }}
    >
      {renaming ? (
        <input
          className="session-rename"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void rename()
            if (e.key === 'Escape') {
              setTitle(s.title)
              setRenaming(false)
            }
          }}
        />
      ) : (
        <button
          className={`session ${active ? 'active' : ''} ${s.archived ? 'archived' : ''}`}
          onClick={onOpen}
          title={`${s.title}${s.hidden ? `\nHidden: ${JUNK_LABEL[s.hidden]}` : ''}`}
        >
          {status && (
            <span
              className={`status-dot ${status}`}
              title={status === 'running' ? 'Working' : 'Waiting for you'}
            />
          )}
          {s.pinned && (
            <svg
              className="session-pin"
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-label="Pinned"
            >
              <path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-5-5 5-1-1 5-5-5-4 2-2 5 1 4-4z" />
            </svg>
          )}
          <span className="session-text">
            <span className="session-title">{s.title}</span>
            {showProject && <span className="session-project">{project.name}</span>}
          </span>
          {s.hidden && <span className="session-junk">{JUNK_LABEL[s.hidden]}</span>}
          <span className="session-time">{relativeTime(s.lastModified)}</span>
        </button>
      )}
      {!renaming && (
        <button
          className="icon-btn session-more"
          title="Actions"
          onClick={() => (menu ? close() : setMenu('main'))}
        >
          ⋯
        </button>
      )}
      {menu &&
        createPortal(
          <div
            className="session-menu floating"
            ref={menuBox}
            style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
          >
            {menu === 'main' ? (
              <>
                <button
                  onClick={() =>
                    void act(() => window.api.setPinned(s.sessionId, !s.pinned), { kind: 'marks' })
                  }
                >
                  {s.pinned ? 'Unpin' : 'Pin to top'}
                </button>
                <button
                  onClick={() =>
                    void act(() => window.api.setArchived([s.sessionId], !s.archived), {
                      kind: 'marks'
                    })
                  }
                >
                  {s.archived ? 'Bring back from archive' : 'Archive'}
                </button>
                <button
                  onClick={() => {
                    close()
                    onFork()
                  }}
                >
                  Fork into a new tab
                </button>
                <button
                  onClick={() => {
                    setTitle(s.title)
                    setRenaming(true)
                    close()
                  }}
                >
                  Rename
                </button>
                <button
                  disabled={open}
                  title={open ? 'Close the chat first' : undefined}
                  onClick={() => setMenu('move')}
                >
                  Move to project…
                </button>
                <div className="session-menu-sep" />
                <button
                  onClick={() => {
                    void window.api.showFolder(dir)
                    close()
                  }}
                >
                  Open folder
                </button>
                <button
                  onClick={() => {
                    window.api.copyText(`cd "${dir}" && claude --resume ${s.sessionId}`)
                    close()
                  }}
                >
                  Copy terminal command
                </button>
                <div className="session-menu-sep" />
                <button
                  className={`danger ${confirmDelete ? 'confirm' : ''}`}
                  disabled={!!blocked}
                  title={blocked}
                  onClick={() => void trash()}
                >
                  {forceDelete
                    ? 'Move to recycle bin anyway'
                    : confirmDelete
                      ? 'Click again: move to recycle bin'
                      : 'Move to recycle bin'}
                </button>
              </>
            ) : (
              <>
                <div className="session-menu-label">Move to</div>
                {projects
                  .filter((p) => p.path !== project.path)
                  .map((p) => (
                    <button key={p.path} onClick={() => void move(p.path)} title={p.path}>
                      {p.name}
                    </button>
                  ))}
                <button onClick={() => void window.api.pickFolder().then(move)}>
                  Other folder…
                </button>
                <button className="muted" onClick={() => setMenu('main')}>
                  ← Back
                </button>
              </>
            )}
            {error && <div className="session-menu-error">{error}</div>}
          </div>,
          document.body
        )}
    </div>
  )
}
