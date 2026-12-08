import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChatListing } from '../../../shared/types'
import { relativeTime } from '../util'

interface Props {
  /** The chat being written in; it is not offered. */
  excludeSessionId: string | null
  onPick: (chat: ChatListing) => void
  onClose: () => void
}

/** Popup that finds another chat to attach to the message. */
export function ChatPicker({ excludeSessionId, onPick, onClose }: Props): React.JSX.Element {
  const [chats, setChats] = useState<ChatListing[] | null>(null)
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

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (chats ?? [])
      .filter((c) => c.sessionId !== excludeSessionId)
      .filter((c) => {
        const hay = `${c.title} ${c.project}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
      .slice(0, 50)
  }, [chats, query, excludeSessionId])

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
      if (shown[index]) onPick(shown[index])
    }
  }

  return (
    <div className="picker" ref={box} onKeyDown={onKeyDown}>
      <div className="picker-head">
        <input
          ref={input}
          value={query}
          placeholder="Attach another chat — type to search by title or project"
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
          <div className="muted small pad">No chat matches.</div>
        )}
        {shown.map((c, i) => (
          <button
            key={c.sessionId}
            className={`picker-item ${i === index ? 'active' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
          >
            <span className="picker-title">{c.title}</span>
            <span className="picker-meta">
              {c.project} · {relativeTime(c.lastModified)}
            </span>
          </button>
        ))}
      </div>
      <div className="picker-foot muted small">
        Claude gets the latest part of that chat with your message. In any chat you can also just
        ask about another chat; Claude can search them on its own.
      </div>
    </div>
  )
}
