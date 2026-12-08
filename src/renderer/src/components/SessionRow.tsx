import { useEffect, useRef, useState } from 'react'
import type { ProjectInfo, SessionSummary } from '../../../shared/types'
import { relativeTime } from '../util'

interface Props {
  s: SessionSummary
  project: ProjectInfo
  /** Other projects, as move targets. */
  projects: ProjectInfo[]
  active: boolean
  /** Open in a tab: it can be renamed, but not moved or deleted. */
  open: boolean
  onOpen: () => void
  /** Something changed on disk; the lists reload. toDir is set after a move. */
  onChanged: (
    change: { kind: 'rename'; title: string } | { kind: 'delete' } | { kind: 'move'; toDir: string }
  ) => void
}

const errorText = (err: unknown): string =>
  err instanceof Error
    ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(err)

/** One chat in the sidebar, with a ⋯ menu to rename, move or delete it. */
export function SessionRow({
  s,
  project,
  projects,
  active,
  open,
  onOpen,
  onChanged
}: Props): React.JSX.Element {
  const [menu, setMenu] = useState<null | 'main' | 'move'>(null)
  const [renaming, setRenaming] = useState(false)
  const [title, setTitle] = useState(s.title)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  const close = (): void => {
    setMenu(null)
    setConfirmDelete(false)
    setError(null)
  }

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent): void => {
      if (box.current?.contains(e.target as Node)) return
      setMenu(null)
      setConfirmDelete(false)
      setError(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])

  const dir = s.cwd ?? project.path

  const rename = async (): Promise<void> => {
    const next = title.trim()
    setRenaming(false)
    if (!next || next === s.title) return
    try {
      await window.api.renameChat(s.sessionId, dir, next)
      onChanged({ kind: 'rename', title: next })
    } catch (err) {
      setError(errorText(err))
      setMenu('main')
    }
  }

  const move = async (toDir: string | null): Promise<void> => {
    if (!toDir) return
    try {
      await window.api.moveChat(s.sessionId, dir, toDir)
      close()
      onChanged({ kind: 'move', toDir })
    } catch (err) {
      setError(errorText(err))
    }
  }

  const remove = async (): Promise<void> => {
    if (!confirmDelete) return setConfirmDelete(true)
    try {
      await window.api.deleteChat(s.sessionId, dir)
      close()
      onChanged({ kind: 'delete' })
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <div className={`session-row ${menu ? 'menu-open' : ''}`} ref={box}>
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
        <button className={`session ${active ? 'active' : ''}`} onClick={onOpen} title={s.title}>
          <span className="session-title">{s.title}</span>
          <span className="session-time">{relativeTime(s.lastModified)}</span>
        </button>
      )}
      {!renaming && (
        <button
          className="icon-btn session-more"
          title="Rename, move or delete"
          onClick={() => (menu ? close() : setMenu('main'))}
        >
          ⋯
        </button>
      )}
      {menu && (
        <div className="session-menu">
          {menu === 'main' ? (
            <>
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
              <button
                className={`danger ${confirmDelete ? 'confirm' : ''}`}
                disabled={open}
                title={open ? 'Close the chat first' : undefined}
                onClick={() => void remove()}
              >
                {confirmDelete ? 'Click again to delete for good' : 'Delete'}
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
              <button onClick={() => void window.api.pickFolder().then(move)}>Other folder…</button>
              <button className="muted" onClick={() => setMenu('main')}>
                ← Back
              </button>
            </>
          )}
          {open && (
            <div className="session-menu-note">Open in a tab: close it to move or delete.</div>
          )}
          {error && <div className="session-menu-error">{error}</div>}
        </div>
      )}
    </div>
  )
}
