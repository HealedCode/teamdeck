import { useEffect, useRef, useState } from 'react'

interface Props {
  title: string
  project: string
  /** Null until the chat has a session: nothing to rename yet. */
  canRename: boolean
  onRename: (title: string) => Promise<void>
}

/** The chat's name in the header; a click renames it (U6). */
export function ChatTitle({ title, project, canRename, onRename }: Props): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) input.current?.select()
  }, [editing])

  const finish = (save: boolean): void => {
    setEditing(false)
    const next = draft.trim()
    if (save && next && next !== title) void onRename(next)
  }

  return (
    <div className="chat-title-wrap">
      {editing ? (
        <input
          ref={input}
          className="chat-title-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') finish(true)
            if (e.key === 'Escape') finish(false)
          }}
        />
      ) : (
        <button
          className="chat-title"
          title={canRename ? 'Rename this chat' : title}
          disabled={!canRename}
          onClick={() => {
            setDraft(title)
            setEditing(true)
          }}
        >
          {title}
        </button>
      )}
      <span className="chat-project">{project}</span>
    </div>
  )
}
