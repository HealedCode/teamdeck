import { useEffect, useRef, useState } from 'react'
import type {
  Catalog,
  ChatListing,
  ChatRef,
  Delivery,
  ImageAttachment
} from '../../../shared/types'
import { imageSrc, toAttachment } from '../util'
import { ChatPicker } from './ChatPicker'
import { confirmAsk } from '../dialogs'
import { PlusMenu } from './PlusMenu'
import { QueueIcon, SendIcon, StopIcon } from './Icons'

interface Props {
  tabId: string
  /** Project folder, for "@" file suggestions. */
  cwd: string
  /** Session of this tab, kept out of the @ picker. */
  sessionId: string | null
  /** Slash commands Claude Code offers, for the "/" hints. */
  commands: Catalog['commands']
  running: boolean
  disabled: boolean
  disabledReason?: string
  /** Placeholder when the session stopped; the next message starts it again. */
  stopped?: boolean
  /** What was typed in this tab before switching away. */
  draft: ComposerDraft
  onDraft: (draft: ComposerDraft) => void
  /** The chat is open elsewhere and the person chose a copy: fork, and carry this message over. */
  onCopyInstead: (draft: ComposerDraft) => void
  /** Predicted next message: the placeholder of an empty field; Tab takes it. */
  suggestion?: string | null
  /** Opens the Plugins & MCP panel of this chat. */
  onOpenMcp: () => void
  /** Opens the Project setup check of this chat's project. */
  onOpenSetup: () => void
}

export interface ComposerDraft {
  text: string
  images: ImageAttachment[]
  refs: ChatRef[]
}

export function Composer({
  tabId,
  cwd,
  sessionId,
  commands,
  running,
  disabled,
  disabledReason,
  stopped,
  draft,
  onDraft,
  onCopyInstead,
  onOpenMcp,
  suggestion,
  onOpenSetup
}: Props): React.JSX.Element {
  const [text, setText] = useState(draft.text)
  const [images, setImages] = useState<ImageAttachment[]>(draft.images)
  const [refs, setRefs] = useState<ChatRef[]>(draft.refs)
  /** Shown when the chat changed outside TeamDeck a moment ago; holds the message until a choice. */
  const [elsewhere, setElsewhere] = useState(false)
  const checkedElsewhere = useRef(false)

  // Keep the tab's draft current, so switching tabs loses nothing.
  const reportDraft = useRef(onDraft)
  useEffect(() => {
    reportDraft.current = onDraft
  })
  // Reported a moment after typing stops, and at once when the tab is left, so typing stays fast.
  const latest = useRef<ComposerDraft>({ text, images, refs })
  useEffect(() => {
    latest.current = { text, images, refs }
    const timer = setTimeout(() => reportDraft.current(latest.current), 300)
    return () => clearTimeout(timer)
  }, [text, images, refs])
  useEffect(() => () => reportDraft.current(latest.current), [])
  /** Open @ picker: where the typed "@" was, to put it back if nothing is picked; -1 when opened by the button. */
  const [picker, setPicker] = useState<{ at: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    area.current?.focus()
  }, [tabId])

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`
    // A scrollbar only past the limit: at some zoom levels the height rounds a pixel short.
    el.style.overflowY = el.scrollHeight > 281 ? 'auto' : 'hidden'
  }, [text])

  const addBlobs = async (blobs: Blob[]): Promise<void> => {
    try {
      const added = await Promise.all(blobs.map(toAttachment))
      setImages((prev) => [...prev, ...added])
      setError(null)
    } catch {
      setError('Could not read that image.')
    }
  }

  const onPaste = (e: React.ClipboardEvent): void => {
    const blobs = [...e.clipboardData.items]
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .filter((f): f is File => !!f)
    if (blobs.length) {
      e.preventDefault()
      void addBlobs(blobs)
    }
  }

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDragging(false)
    addFiles([...e.dataTransfer.files])
  }

  /** Images go in as pictures; other files as @paths, which Claude Code reads itself. */
  const addFiles = (files: File[]): void => {
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    if (imgs.length) void addBlobs(imgs)
    // Other files go in as paths: Claude Code reads them itself.
    const paths = files
      .filter((f) => !f.type.startsWith('image/'))
      .map((f) => window.api.pathForFile(f))
      .filter(Boolean)
    if (paths.length)
      setText(
        (t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${paths.map((p) => `@"${p}"`).join(' ')} `
      )
  }

  const [capturing, setCapturing] = useState(false)
  const capture = async (): Promise<void> => {
    if (capturing) return
    setCapturing(true)
    try {
      const shot = await window.api.captureScreenshot()
      if (shot) setImages((prev) => [...prev, shot])
    } catch {
      setError('Screenshot failed.')
    } finally {
      setCapturing(false)
      area.current?.focus()
    }
  }

  useEffect(() => {
    // Ctrl+Shift+S anywhere in the window: snip a region straight into this message.
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyS') {
        e.preventDefault()
        void capture()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // "/" hints: while the message is a single word that starts with "/".
  const [cmdIndex, setCmdIndex] = useState(0)
  const [cmdDismissed, setCmdDismissed] = useState(false)
  const cmdQuery = /^\/(\S*)$/.exec(text)?.[1]
  const cmdMatches =
    cmdQuery === undefined || cmdDismissed
      ? []
      : commands
          .filter((c) => c.name.toLowerCase().includes(cmdQuery.toLowerCase()))
          .sort(
            (a, b) => Number(!a.name.startsWith(cmdQuery)) - Number(!b.name.startsWith(cmdQuery))
          )
          .slice(0, 40)

  const pickCommand = (name: string): void => {
    setText(`/${name} `)
    setCmdIndex(0)
    focusAt(name.length + 2)
  }

  const empty = !text.trim() && images.length === 0 && refs.length === 0

  /** True when Claude Code may run here; asks once for a folder with its own settings. */
  const folderAllowed = async (): Promise<boolean> => {
    const trust = await window.api.folderTrust(cwd)
    if (!trust.ask) return true
    const yes = await confirmAsk(
      'Allow this folder’s Claude Code settings?',
      `It comes with: ${trust.details.join('; ')}. They run on this computer with your rights. Allow only folders you trust.`,
      'Allow and send'
    )
    if (yes) await window.api.trustFolder(cwd)
    return yes
  }

  const sendNow = (delivery?: Delivery): void => {
    // Claude Code's /mcp is a terminal menu; here the same thing is the Plugins & MCP panel.
    if (/^\/mcp\s*$/.test(text) && !images.length && !refs.length) {
      setText('')
      return onOpenMcp()
    }
    void folderAllowed().then((ok) => ok && sendChecked(delivery))
  }

  const sendChecked = (delivery?: Delivery): void => {
    // While Claude works the message goes in at once ("next": read mid-turn) or after the turn ("later").
    const when = running ? (delivery ?? 'next') : undefined
    const sent = { text, images, refs }
    window.api.send(tabId, text, images, refs, when).catch((err) => {
      // Not sent (no connection, for one): the message comes back so nothing is lost.
      setError(
        String(err?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      )
      setText((t) => t || sent.text)
      setImages((i) => (i.length ? i : sent.images))
      setRefs((r) => (r.length ? r : sent.refs))
    })
    setText('')
    setImages([])
    setRefs([])
    setElsewhere(false)
  }

  const send = (delivery?: Delivery): void => {
    if (disabled || empty) return
    if (running || checkedElsewhere.current) return sendNow(delivery)
    checkedElsewhere.current = true
    window.api
      .chatOpenElsewhere(tabId)
      .then((busy) => (busy ? setElsewhere(true) : sendNow()))
      .catch(() => sendNow())
  }

  const focusAt = (pos: number): void => {
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(pos, pos)
    })
  }

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>): void => {
    const value = e.target.value
    const caret = e.target.selectionStart
    // A typed "@" at the start of a word opens the chat picker instead of going into the text.
    const typedAt =
      value.length === text.length + 1 &&
      value[caret - 1] === '@' &&
      (caret === 1 || /\s/.test(value[caret - 2]))
    if (typedAt) {
      setText(value.slice(0, caret - 1) + value.slice(caret))
      setPicker({ at: caret - 1 })
    } else {
      setText(value)
    }
    setCmdIndex(0)
    if (!value.startsWith('/')) setCmdDismissed(false)
  }

  const closePicker = (): void => {
    if (!picker) return
    // Nothing picked: the "@" goes back, so file mentions like @src/app.ts still work.
    if (picker.at >= 0) {
      setText((t) => `${t.slice(0, picker.at)}@${t.slice(picker.at)}`)
      focusAt(picker.at + 1)
    } else {
      area.current?.focus()
    }
    setPicker(null)
  }

  const pick = (chat: ChatListing): void => {
    setRefs((prev) =>
      prev.some((r) => r.sessionId === chat.sessionId)
        ? prev
        : [...prev, { sessionId: chat.sessionId, title: chat.title, cwd: chat.cwd }]
    )
    const at = picker?.at ?? -1
    setPicker(null)
    focusAt(at >= 0 ? at : text.length)
  }

  /** A picked file goes into the text as @path, where the "@" was typed. */
  const pickFile = (path: string): void => {
    const mention = /\s/.test(path) ? `@"${path}" ` : `@${path} `
    const at = picker?.at ?? -1
    setPicker(null)
    if (at >= 0) {
      setText((t) => `${t.slice(0, at)}${mention}${t.slice(at)}`)
      focusAt(at + mention.length)
    } else {
      setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${mention}`)
      focusAt(text.length + mention.length + 1)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    // Tab in an empty field takes the suggested next message, as in Claude Code.
    if (e.key === 'Tab' && !e.shiftKey && !text && suggestion && !running) {
      e.preventDefault()
      setText(suggestion)
      focusAt(suggestion.length)
      return
    }
    if (cmdMatches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        setCmdIndex((i) => (i + step + cmdMatches.length) % cmdMatches.length)
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const chosen = cmdMatches[Math.min(cmdIndex, cmdMatches.length - 1)]
        // Enter on a command that is already typed in full sends it.
        if (e.key === 'Tab' || chosen.name !== cmdQuery) {
          e.preventDefault()
          pickCommand(chosen.name)
          return
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setCmdDismissed(true)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    } else if (e.key === 'Escape' && running) {
      void window.api.interrupt(tabId)
    }
  }

  return (
    <div
      className={`composer ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {cmdMatches.length > 0 && !picker && (
        <div className="commands">
          {cmdMatches.map((c, i) => (
            <button
              key={c.name}
              className={`command ${i === Math.min(cmdIndex, cmdMatches.length - 1) ? 'active' : ''}`}
              onMouseEnter={() => setCmdIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pickCommand(c.name)}
            >
              <span className="command-name">/{c.name}</span>
              {c.argumentHint && <span className="command-hint">{c.argumentHint}</span>}
              <span className="command-desc">{c.description}</span>
            </button>
          ))}
        </div>
      )}
      {picker && (
        <ChatPicker
          excludeSessionId={sessionId}
          cwd={cwd}
          onPick={pick}
          onPickFile={pickFile}
          onClose={closePicker}
        />
      )}
      {refs.length > 0 && (
        <div className="refs">
          {refs.map((r) => (
            <span key={r.sessionId} className="ref-chip" title={`${r.title}\n${r.cwd ?? ''}`}>
              <span className="ref-label">Chat:</span>
              <span className="ref-title">{r.title}</span>
              <button
                title="Remove"
                onClick={() => setRefs(refs.filter((x) => x.sessionId !== r.sessionId))}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {images.length > 0 && (
        <div className="attachments">
          {images.map((img, i) => (
            <div key={i} className="thumb">
              <img src={imageSrc(img)} alt="" />
              <button title="Remove" onClick={() => setImages(images.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <div className="composer-error">{error}</div>}
      {elsewhere && (
        <div className="composer-warning">
          <span>
            This chat changed outside TeamDeck a moment ago, probably in a terminal. Two places
            writing to one chat mix up its history.
          </span>
          <span className="composer-warning-actions">
            <button className="btn" onClick={() => setElsewhere(false)}>
              Cancel
            </button>
            <button
              className="btn"
              onClick={() => {
                setElsewhere(false)
                onCopyInstead({ text, images, refs })
                setText('')
                setImages([])
                setRefs([])
              }}
            >
              Make a copy
            </button>
            <button className="btn primary" onClick={() => sendNow()}>
              Continue here
            </button>
          </span>
        </div>
      )}
      <div className="composer-row">
        <PlusMenu
          disabled={disabled}
          capturing={capturing}
          onFiles={() => fileInput.current?.click()}
          onScreenshot={() => void capture()}
          onChat={() => setPicker({ at: -1 })}
          onCommands={() => {
            setText((t) => (t.startsWith('/') ? t : `/${t}`))
            focusAt(1)
          }}
          onMcp={onOpenMcp}
          onSetup={onOpenSetup}
        />
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={
            disabled
              ? disabledReason
              : running
                ? 'Claude is working…'
                : stopped
                  ? 'Your next message starts the chat again'
                  : suggestion
                    ? `${suggestion}   ⇥ Tab`
                    : 'Message Claude'
          }
          disabled={disabled}
          onChange={onChange}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
        />
        {running && (
          <button
            className="round-btn stop"
            title="Stop Claude (Esc)"
            onClick={() => window.api.interrupt(tabId)}
          >
            <StopIcon size={16} />
          </button>
        )}
        {running && !empty && (
          <button
            className="round-btn ghost"
            title="Queue: send after this turn"
            disabled={disabled}
            onClick={() => send('later')}
          >
            <QueueIcon size={16} />
          </button>
        )}
        {(!running || !empty) && (
          <button
            className="round-btn send"
            title={running ? 'Send now: Claude reads it during this turn (Enter)' : 'Send (Enter)'}
            disabled={disabled || empty}
            onClick={() => send()}
          >
            <SendIcon size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
