import { useEffect, useRef, useState } from 'react'

export interface HeaderAction {
  label: string
  hint?: string
  disabled?: boolean
  run: () => void
}

/** The chat header's "⋯" menu: actions that need not sit in the header itself. */
export function HeaderMenu({ actions }: { actions: HeaderAction[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="header-menu" ref={box}>
      <button
        className={`icon-btn ${open ? 'active' : ''}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div className="header-menu-list" role="menu">
          {actions.map((a) => (
            <button
              key={a.label}
              role="menuitem"
              className="plus-item"
              disabled={a.disabled}
              title={a.hint}
              onClick={() => {
                setOpen(false)
                a.run()
              }}
            >
              <span className="plus-label">{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
