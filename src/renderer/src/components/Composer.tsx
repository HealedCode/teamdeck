import { useEffect, useRef, useState } from 'react'
import type { ImageAttachment } from '../../../shared/types'
import { imageSrc, toAttachment } from '../util'

interface Props {
  tabId: string
  running: boolean
  disabled: boolean
  disabledReason?: string
}

export function Composer({ tabId, running, disabled, disabledReason }: Props): React.JSX.Element {
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    area.current?.focus()
  }, [tabId])

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`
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
    const files = [...e.dataTransfer.files]
    const imgs = files.filter((f) => f.type.startsWith('image/'))
    if (imgs.length) void addBlobs(imgs)
    // Other files go in as paths: Claude Code reads them itself.
    const paths = files
      .filter((f) => !f.type.startsWith('image/'))
      .map((f) => window.api.pathForFile(f))
      .filter(Boolean)
    if (paths.length) setText((t) => `${t}${t && !t.endsWith(' ') ? ' ' : ''}${paths.map((p) => `@"${p}"`).join(' ')} `)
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

  const send = (): void => {
    if (disabled || running || (!text.trim() && images.length === 0)) return
    window.api.send(tabId, text, images).catch((err) => setError(String(err)))
    setText('')
    setImages([])
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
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
      <div className="composer-row">
        <button
          className={`icon-btn snip ${capturing ? 'active' : ''}`}
          title={capturing ? 'Select an area… (Esc cancels)' : 'Screenshot an area (Ctrl+Shift+S)'}
          disabled={disabled}
          onClick={() => void capture()}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <textarea
          ref={area}
          rows={1}
          value={text}
          placeholder={disabled ? disabledReason : running ? 'Claude is working… Esc to stop' : 'Message Claude — Ctrl+V pastes images, Ctrl+Shift+S snips the screen'}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
        />
        {running ? (
          <button className="btn danger" onClick={() => window.api.interrupt(tabId)}>
            Stop
          </button>
        ) : (
          <button className="btn primary" disabled={disabled || (!text.trim() && images.length === 0)} onClick={send}>
            Send
          </button>
        )}
      </div>
    </div>
  )
}
