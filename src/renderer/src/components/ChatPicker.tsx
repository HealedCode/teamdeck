import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChatListing } from '../../../shared/types'
import { relativeTime } from '../util'

interface Props {
  /** The chat being written in; it is not offered. */
  excludeSessionId: string | null
  /** Project folder whose files are offered too (U25). */
  cwd: string
  onPick: (chat: ChatListing) => void
  onPickFile: (path: string) => void
  onClose: () => void
}

type Entry = { kind: 'file'; path: string } | { kind: 'chat'; chat: ChatListing }

/** Popup that finds another chat to attach to the message. */
export function ChatPicker({
  excludeSessionId,
  cwd,
  onPick,
  onPickFile,
  onClose
}: Props): React.JSX.Element {
  const [chats, setChats] = useState<ChatListing[] | null>(null)
  const [files, setFiles] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    input.current?.focus()
    window.api
      .listAllChats()
      .then(setChats)
      .catch(() => setChats([]))
  }, [])

  // A click outside closes the picker. Switching to another window does not.
  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onClose])

  // Files are looked up as the query changes, a moment after typing stops.
  useEffect(() => {
    if (!query.trim()) return
    let alive = true
    const timer = setTimeout(() => {
      window.api
        .findFiles(cwd, query)
        .then((list) => alive && setFiles(list.slice(0, 8)))
        .catch(() => alive && setFiles([]))
    }, 120)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [cwd, query])

  const shownChats = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (chats ?? [])
      .filter((c) => c.sessionId !== excludeSessionId)
      .filter((c) => {
        const hay = `${c.title} ${c.project}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      .slice(0, 50)
  }, [chats, query, excludeSessionId])

  const shown: Entry[] = useMemo(
    () => [
      ...(query.trim() ? files : []).map((path) => ({ kind: 'file' as const, path })),
      ...shownChats.map((chat) => ({ kind: 'chat' as const, chat }))
    ],
    [files, shownChats, query]
  )
  const choose = (e: Entry | undefined): void => {
    if (!e) return
    if (e.kind === 'file') onPickFile(e.path)
    else onPick(e.chat)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex((i) => Math.min(i + 1, shown.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(shown[index])
    }
  }

  return (
    <div className="picker" ref={box} onKeyDown={onKeyDown}>
      <div className="picker-head">
        <input
          ref={input}
          value={query}
          placeholder="Type to find a file of this project or another chat"
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
        />
        <span className="muted small">Esc closes</span>
      </div>
      <div className="picker-list">
        {chats === null && <div className="muted small pad">Loading chats…</div>}
        {chats !== null && shown.length === 0 && (
          <div className="muted small pad">Nothing matches.</div>
        )}
        {shown.map((e, i) => {
          const header =
            i === 0 || shown[i - 1].kind !== e.kind ? (
              <div className="picker-section">{e.kind === 'file' ? 'Files' : 'Chats'}</div>
            ) : null
          return (
            <div key={e.kind === 'file' ? `f:${e.path}` : `c:${e.chat.sessionId}`}>
              {query.trim() && files.length > 0 && header}
              <button
                className={`picker-item ${i === index ? 'active' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onMouseDown={(ev) => ev.preventDefault()}
                onClick={() => choose(e)}
              >
                {e.kind === 'file' ? (
                  <>
                    <span className="picker-title mono">{e.path.split('/').pop()}</span>
                    <span className="picker-meta">{e.path}</span>
                  </>
                ) : (
                  <>
                    <span className="picker-title">{e.chat.title}</span>
                    <span className="picker-meta">
                      {e.chat.project} · {relativeTime(e.chat.lastModified)}
                    </span>
                  </>
                )}
              </button>
            </div>
          )
        })}
      </div>
      <div className="picker-foot muted small">
        A file goes in as @path and Claude reads it. A chat: Claude gets its latest part with your
        message.
      </div>
    </div>
  )
}
