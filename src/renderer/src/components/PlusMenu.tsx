import { useEffect, useRef, useState } from 'react'
import {
  CheckListIcon,
  ChatIcon,
  PaperclipIcon,
  PlugIcon,
  PlusIcon,
  ScreenshotIcon,
  SlashIcon
} from './Icons'

interface Props {
  disabled: boolean
  capturing: boolean
  onFiles: () => void
  onScreenshot: () => void
  onChat: () => void
  onCommands: () => void
  onMcp: () => void
  onSetup: () => void
}

/** The composer's "+" menu: everything that can go into a message, and the chat's tools. */
export function PlusMenu(p: Props): React.JSX.Element {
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

  const item = (
    icon: React.ReactNode,
    label: string,
    hint: string,
    run: () => void
  ): React.JSX.Element => (
    <button
      className="plus-item"
      role="menuitem"
      onClick={() => {
        setOpen(false)
        run()
      }}
    >
      <span className="plus-icon">{icon}</span>
      <span className="plus-label">{label}</span>
      <span className="plus-hint">{hint}</span>
    </button>
  )

  return (
    <div className="plus" ref={box}>
      <button
        className={`icon-btn snip ${open || p.capturing ? 'active' : ''}`}
        title={
          p.capturing ? 'Select an area… (Esc cancels)' : 'Add files, a screenshot, another chat…'
        }
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={p.disabled}
        onClick={() => setOpen(!open)}
      >
        <PlusIcon size={18} />
      </button>
      {open && (
        <div className="plus-menu" role="menu">
          {item(<PaperclipIcon size={16} />, 'Add photos & files', 'or drop, Ctrl+V', p.onFiles)}
          {item(<ScreenshotIcon size={16} />, 'Screenshot an area', 'Ctrl+Shift+S', p.onScreenshot)}
          {item(<ChatIcon size={16} />, 'Attach another chat', '@', p.onChat)}
          {item(<SlashIcon size={16} />, 'Commands', '/', p.onCommands)}
          <div className="plus-sep" />
          {item(<PlugIcon size={16} />, 'Plugins & MCP', '', p.onMcp)}
          {item(<CheckListIcon size={16} />, 'Project setup', '', p.onSetup)}
        </div>
      )}
    </div>
  )
}
