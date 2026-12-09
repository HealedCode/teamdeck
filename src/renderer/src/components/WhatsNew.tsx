import { useEffect, useState } from 'react'
import { MarkdownText } from './Markdown'

/** Once after an update: what changed in this version (O9). */
export function WhatsNew(): React.JSX.Element | null {
  const [info, setInfo] = useState<{ version: string; notes: string } | null>(null)

  // Only notes with something to read; an update with internal changes only shows nothing.
  useEffect(() => window.api.onWhatsNew((i) => i.notes.trim() && setInfo(i)), [])

  useEffect(() => {
    if (!info) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setInfo(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [info])

  if (!info) return null
  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && setInfo(null)}
    >
      <div className="dialog whats-new" role="dialog" aria-label="What's new">
        <div className="dialog-head">
          <span>What&apos;s new in {info.version}</span>
          <button className="icon-btn" title="Close" onClick={() => setInfo(null)}>
            ×
          </button>
        </div>
        <div className="whats-new-body markdown">
          <MarkdownText text={info.notes} />
        </div>
        <div className="ask-dialog-actions">
          <button className="btn primary" onClick={() => setInfo(null)}>
            Got it
          </button>
        </div>
      </div>
    </div>
  )
}
