import { useEffect, useState } from 'react'
import { dialogListeners, type DialogRequest } from '../dialogs'

/** Renders the dialogs; mounted once in the app. */
export function DialogHost(): React.JSX.Element | null {
  const [queue, setQueue] = useState<DialogRequest[]>([])

  useEffect(() => {
    const add = (r: DialogRequest): void => setQueue((q) => [...q, r])
    dialogListeners.add(add)
    return () => {
      dialogListeners.delete(add)
    }
  }, [])

  const current = queue[0]

  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') answer(current.cancel)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!current) return null

  function answer(value: string): void {
    current.resolve(value)
    setQueue((q) => q.slice(1))
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && answer(current.cancel)}
    >
      <div className="dialog ask-dialog" role="alertdialog" aria-label={current.title}>
        <div className="ask-dialog-title">{current.title}</div>
        {current.message && <div className="ask-dialog-message">{current.message}</div>}
        <div className="ask-dialog-actions">
          {current.buttons.map((b, i) => (
            <button
              key={b.value}
              autoFocus={i === current.buttons.length - 1}
              className={`btn ${b.kind === 'primary' ? 'primary' : b.kind === 'danger' ? 'danger' : ''}`}
              onClick={() => answer(b.value)}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
