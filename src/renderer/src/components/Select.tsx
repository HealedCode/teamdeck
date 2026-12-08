import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckIcon, ChevronDown } from './Icons'

export interface SelectOption<T extends string | number> {
  value: T
  label: string
  /** A second line under the label. */
  hint?: string
  /** Shown in red, e.g. a risky mode. */
  danger?: boolean
}

interface Props<T extends string | number> {
  value: T
  options: SelectOption<T>[]
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
  /** Shown on the button instead of the chosen label. */
  display?: React.ReactNode
  title?: string
  /** Width of the menu; defaults to the button's width. */
  menuWidth?: number
}

/** A dropdown in the app's own style: a button with a chevron and a rounded menu with a tick on the chosen item. */
export function Select<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  className,
  display,
  title,
  menuWidth
}: Props<T>): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(0)
  const [above, setAbove] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  // Opens upwards when there is no room below, e.g. near the bottom of a dialog.
  // Placed under the button (or above it when there is no room), in window coordinates.
  const [place, setPlace] = useState<{
    left: number
    top?: number
    bottom?: number
    width: number
  } | null>(null)
  useLayoutEffect(() => {
    if (!open || !box.current || !menu.current) return
    const b = box.current.getBoundingClientRect()
    const h = menu.current.offsetHeight
    const width = Math.max(menuWidth ?? 0, b.width)
    const left = Math.min(Math.max(8, b.right - width), window.innerWidth - width - 8)
    const up = b.bottom + h + 8 > window.innerHeight && b.top > h + 8
    setAbove(up)
    setPlace(
      up
        ? { left, bottom: window.innerHeight - b.top + 4, width }
        : { left, top: b.bottom + 4, width }
    )
  }, [open, menuWidth])

  // A scroll or resize elsewhere would leave the menu floating apart from its button: close it.
  useEffect(() => {
    if (!open) return
    const close = (e: Event): void => {
      if (menu.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  const toggle = (): void => {
    if (disabled) return
    setIndex(
      Math.max(
        0,
        options.findIndex((o) => o.value === value)
      )
    )
    setOpen((o) => !o)
  }

  const pick = (v: T): void => {
    setOpen(false)
    if (v !== value) onChange(v)
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        toggle()
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (options[index]) pick(options[index].value)
    }
  }

  return (
    <div
      className={`select ${className ?? ''} ${open ? 'open' : ''}`}
      ref={box}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className={`select-btn ${current?.danger ? 'danger' : ''}`}
        disabled={disabled}
        title={title ?? current?.hint}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="select-value">{display ?? current?.label ?? String(value)}</span>
        <ChevronDown size={14} className="select-chevron" />
      </button>
      {open &&
        createPortal(
          <div
            className={`select-menu floating ${above ? 'above' : ''}`}
            ref={menu}
            role="listbox"
            onKeyDown={onKeyDown}
            style={place ? { ...place } : { visibility: 'hidden', left: 0, top: 0 }}
          >
            {options.map((o, i) => (
              <button
                type="button"
                key={String(o.value)}
                role="option"
                aria-selected={o.value === value}
                className={`select-item ${i === index ? 'active' : ''} ${o.danger ? 'danger' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => pick(o.value)}
              >
                <span className="select-item-text">
                  <span>{o.label}</span>
                  {o.hint && <span className="select-hint">{o.hint}</span>}
                </span>
                {o.value === value && <CheckIcon size={14} className="select-check" />}
              </button>
            ))}
          </div>,
          document.body
        )}
    </div>
  )
}

/** An on/off switch, as Claude's settings use. */
export function Toggle({
  checked,
  onChange,
  disabled,
  label
}: {
  checked: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
  label: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle ${checked ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  )
}
