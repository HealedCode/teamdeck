import { useCallback, useEffect, useMemo, useState } from 'react'
import type { MemoryNote, MemoryPlace } from '../../../shared/types'
import { confirmAsk } from '../dialogs'
import { ipcErrorText } from '../ipcError'
import { Select } from './Select'

const TYPES = [
  { value: 'user', label: 'About you' },
  { value: 'feedback', label: 'How to work' },
  { value: 'project', label: 'Project fact' },
  { value: 'reference', label: 'Link or pointer' }
]
const typeLabel = (t: string): string => TYPES.find((x) => x.value === t)?.label ?? t

/** One note: folded to its description, open as an editor. */
function NoteCard({
  note,
  placeKey,
  onChanged
}: {
  note: MemoryNote
  placeKey: string
  onChanged: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(note.text)
  const [openedAt, setOpenedAt] = useState(note.mtime)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const dirty = text !== note.text

  const [conflict, setConflict] = useState(false)

  /** Saves the note; "over" writes it even though Claude changed the file meanwhile. */
  const save = async (over = false): Promise<void> => {
    setError(null)
    try {
      setOpenedAt(await window.api.memorySave(placeKey, note.file, text, over ? 0 : openedAt))
      setConflict(false)
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
      onChanged()
    } catch (err) {
      const message = ipcErrorText(err)
      setError(message)
      setConflict(/changed this note meanwhile/.test(message))
    }
  }

  const remove = async (): Promise<void> => {
    const yes = await confirmAsk(
      `Delete "${note.name}"?`,
      'The note goes to the recycle bin and its line leaves MEMORY.md, so Claude stops seeing it.',
      'Delete',
      true
    )
    if (!yes) return
    try {
      await window.api.memoryDelete(placeKey, note.file)
      onChanged()
    } catch (err) {
      setError(ipcErrorText(err))
    }
  }

  return (
    <div className={`memory-note ${open ? 'open' : ''}`}>
      <button className="memory-note-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="memory-note-name">{note.name}</span>
        {note.type && <span className="setup-chip">{typeLabel(note.type)}</span>}
        <span className="memory-note-desc">{note.description}</span>
      </button>
      {open && (
        <div className="memory-note-body">
          <textarea
            className="memory-editor"
            value={text}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            rows={Math.min(18, Math.max(6, text.split('\n').length + 1))}
          />
          {error && <div className="composer-error">{error}</div>}
          <div className="memory-actions">
            <button className="btn danger-text" onClick={() => void remove()}>
              Delete
            </button>
            <span className="memory-file">{note.file}</span>
            <button className="btn" disabled={!dirty} onClick={() => setText(note.text)}>
              Undo changes
            </button>
            {conflict && (
              <button
                className="btn"
                title="Replace Claude's newer version with yours"
                onClick={() => void save(true)}
              >
                Save mine anyway
              </button>
            )}
            <button className="btn primary" disabled={!dirty} onClick={() => void save()}>
              {saved ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function AddNote({
  placeKey,
  onAdded
}: {
  placeKey: string
  onAdded: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [type, setType] = useState('project')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (!open)
    return (
      <button className="btn memory-add" onClick={() => setOpen(true)}>
        + Add a note
      </button>
    )

  const add = async (): Promise<void> => {
    setError(null)
    try {
      await window.api.memoryAdd(placeKey, { name, description, type, body })
      setOpen(false)
      setName('')
      setDescription('')
      setBody('')
      onAdded()
    } catch (err) {
      setError(ipcErrorText(err))
    }
  }

  return (
    <div className="memory-new">
      <div className="memory-new-row">
        <input
          className="memory-input"
          placeholder="Short title"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <Select value={type} onChange={setType} options={TYPES} />
      </div>
      <input
        className="memory-input"
        placeholder="One line: when is this useful? Claude reads this line in every chat."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <textarea
        className="memory-editor"
        rows={5}
        placeholder="The fact or rule, in a few sentences."
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {error && <div className="composer-error">{error}</div>}
      <div className="memory-actions">
        <span className="memory-file" />
        <button className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!name.trim() || !description.trim() || !body.trim()}
          onClick={() => void add()}
        >
          Add
        </button>
      </div>
    </div>
  )
}

/** A CLAUDE.md as a plain editor. */
function ClaudeMdEditor({
  placeKey,
  global
}: {
  placeKey: string
  global: boolean
}): React.JSX.Element {
  const [file, setFile] = useState<{ path: string; text: string; mtime: number } | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const load = useCallback(() => {
    window.api
      .claudeMdRead(placeKey)
      .then((f) => {
        setFile(f)
        setText(f.text)
      })
      .catch((err) => setError(ipcErrorText(err)))
  }, [placeKey])
  useEffect(load, [load])

  if (!file) return <div className="setup-empty">{error ?? 'Loading…'}</div>

  const save = async (): Promise<void> => {
    setError(null)
    try {
      const mtime = await window.api.claudeMdSave(placeKey, text, file.mtime)
      setFile({ ...file, text, mtime })
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
    } catch (err) {
      setError(ipcErrorText(err))
    }
  }

  return (
    <div className="memory-claudemd">
      <div className="setting-hint">
        {global
          ? 'Your instructions for every chat in every project.'
          : 'Instructions for every chat in this project. Shared with everyone who uses the repository if it is committed.'}{' '}
        About {Math.round(text.length / 3).toLocaleString()} tokens. <code>{file.path}</code>
      </div>
      <textarea
        className="memory-editor big"
        value={text}
        spellCheck={false}
        placeholder={
          global
            ? 'For example: answer in Russian; prefer small commits.'
            : 'How to build, test and work in this project.'
        }
        onChange={(e) => setText(e.target.value)}
      />
      {error && <div className="composer-error">{error}</div>}
      <div className="memory-actions">
        <span className="memory-file" />
        <button className="btn" disabled={text === file.text} onClick={() => setText(file.text)}>
          Undo changes
        </button>
        <button className="btn primary" disabled={text === file.text} onClick={() => void save()}>
          {saved ? 'Saved' : file.text ? 'Save' : 'Create'}
        </button>
      </div>
    </div>
  )
}

/** Memory: CLAUDE.md files and the notes Claude keeps, per project. */
export function MemoryDialog({
  onClose,
  initialPath
}: {
  onClose: () => void
  initialPath?: string
}): React.JSX.Element {
  const [places, setPlaces] = useState<MemoryPlace[] | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const [tab, setTab] = useState<'notes' | 'claudemd'>('notes')
  const [data, setData] = useState<{ notes: MemoryNote[]; index: string | null } | null>(null)
  const [query, setQuery] = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    void window.api.memoryPlaces().then((list) => {
      setPlaces(list)
      setKey(
        (k) =>
          k ??
          list.find((p) => initialPath && p.path?.toLowerCase() === initialPath.toLowerCase())
            ?.key ??
          list[1]?.key ??
          ''
      )
    })
  }, [version, initialPath])

  const place = places?.find((p) => p.key === key)
  const global = key === ''
  const shownTab = global ? 'claudemd' : tab

  useEffect(() => {
    if (key === null || key === '') return
    let alive = true
    void window.api.memoryNotes(key).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [key, version])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !(e.target as HTMLElement).closest('textarea, input')) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const notes = data?.notes ?? []
    return q ? notes.filter((n) => n.text.toLowerCase().includes(q)) : notes
  }, [data, query])

  const changed = (): void => setVersion((v) => v + 1)

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog memory-dialog" role="dialog" aria-label="Memory">
        <div className="dialog-head">
          <span>Memory</span>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="setting-hint">
          What Claude remembers: your instructions (CLAUDE.md) and the notes it keeps by itself in
          each project. Notes listed in MEMORY.md go into every chat of that project.
        </div>
        <div className="memory-layout">
          <div className="memory-places">
            {places?.map((p) => (
              <button
                key={p.key}
                className={`memory-place ${p.key === key ? 'active' : ''}`}
                title={p.path ?? p.key}
                onClick={() => {
                  setKey(p.key)
                  setData(null)
                  setQuery('')
                }}
              >
                <span className="memory-place-name">{p.name}</span>
                <span className="memory-place-count">
                  {p.key === '' ? (p.hasClaudeMd ? 'CLAUDE.md' : '') : p.notes || ''}
                </span>
              </button>
            ))}
          </div>
          <div className="memory-main">
            {place && !global && (
              <div className="segmented memory-tabs">
                <button
                  className={shownTab === 'notes' ? 'on' : ''}
                  onClick={() => setTab('notes')}
                >
                  Notes{place.notes ? ` · ${place.notes}` : ''}
                </button>
                <button
                  className={shownTab === 'claudemd' ? 'on' : ''}
                  disabled={!place.claudeMd}
                  title={place.claudeMd ? undefined : 'This folder is not in the project list'}
                  onClick={() => setTab('claudemd')}
                >
                  CLAUDE.md
                </button>
              </div>
            )}
            {place && shownTab === 'claudemd' && (
              <ClaudeMdEditor key={place.key} placeKey={place.key} global={global} />
            )}
            {place && shownTab === 'notes' && (
              <>
                <input
                  className="memory-input"
                  placeholder="Search notes"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {!data && <div className="setup-empty">Loading…</div>}
                {data && shown.length === 0 && (
                  <div className="setup-empty">
                    {query ? 'No note matches.' : 'Claude has not kept any notes here yet.'}
                  </div>
                )}
                {shown.map((n) => (
                  <NoteCard key={n.file} note={n} placeKey={place.key} onChanged={changed} />
                ))}
                <AddNote placeKey={place.key} onAdded={changed} />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
