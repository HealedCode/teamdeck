import { useEffect, useRef, useState } from 'react'
import type { Catalog, Effort, EffortLevel } from '../../../shared/types'
import { ChevronDown } from './Icons'

const ALL_LEVELS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']

const EFFORT_HINT: Record<Effort, string> = {
  '': "The model's own default",
  low: 'Fastest and lightest on limits; for simple tasks',
  medium: 'Balanced speed and depth',
  high: 'Thinks more; for complex work',
  xhigh: 'Thinks a lot; for hard problems',
  max: 'Deepest thinking, slowest, uses the most of your limits'
}

const LABEL: Record<Effort, string> = {
  '': 'Default',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max'
}
const label = (e: Effort): string => LABEL[e]

/** "Opus 5.5 · Best for everyday…" → "Opus 5.5" */
const version = (description: string): string => description.split(' · ')[0]

interface Props {
  catalog: Catalog | null
  model: string
  effort: Effort
  /** What Claude Code reported at start, e.g. claude-opus-5-5. */
  running: string | null
  onModel: (model: string) => void
  onEffort: (effort: Effort) => void
}

/** Model and effort picker for the chat header, like Claude Code's /model. */
export function ModelMenu({
  catalog,
  model,
  effort,
  running,
  onModel,
  onEffort
}: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const models = catalog?.models ?? []
  const current = models.find((m) => m.value === model)
  const name = current
    ? current.value === 'default'
      ? `Default · ${version(current.description)}`
      : version(current.description)
    : model
  // A typed model id is unknown to the list; offer every level and let Claude Code cap it.
  const levels = current ? current.effortLevels : ALL_LEVELS

  const applyCustom = (): void => {
    const id = custom.trim()
    if (!id) return
    onModel(id)
    setCustom('')
  }

  return (
    <div className={`select model-menu mode-menu ${open ? 'open' : ''}`} ref={box}>
      <button
        type="button"
        className="select-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        title={running ? `Started on ${running}` : 'Model and effort'}
      >
        <span className="select-value">
          {name}
          {levels.length > 0 && <span className="muted"> · {label(effort)}</span>}
        </span>
        <ChevronDown size={14} className="select-chevron" />
      </button>
      {open && (
        <div className="model-pop">
          <div className="model-section">Model</div>
          {models.map((m) => (
            <button
              key={m.value}
              className={`model-item ${m.value === model ? 'selected' : ''}`}
              onClick={() => onModel(m.value)}
            >
              <span className="model-check">{m.value === model ? '✓' : ''}</span>
              <span className="model-text">
                <span className="model-name">
                  {m.displayName}
                  <span className="model-version">{version(m.description)}</span>
                </span>
                <span className="model-desc">
                  {m.description.split(' · ').slice(1).join(' · ') || m.description}
                </span>
              </span>
            </button>
          ))}
          {models.length === 0 && <div className="muted small pad">Loading models…</div>}
          <div className="model-custom">
            <input
              value={custom}
              placeholder="Other model id, e.g. claude-sonnet-5-5"
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && applyCustom()}
            />
            <button className="btn" disabled={!custom.trim()} onClick={applyCustom}>
              Use
            </button>
          </div>
          {!current && model && (
            <div className="muted small pad">Using a model id from outside the list: {model}</div>
          )}

          <div className="model-section">Effort</div>
          {levels.length === 0 ? (
            <div className="muted small pad">This model has no effort setting.</div>
          ) : (
            <>
              <div className="effort-row">
                {(['', ...levels] as Effort[]).map((e) => (
                  <button
                    key={e || 'default'}
                    className={`effort ${e === effort ? 'selected' : ''}`}
                    title={EFFORT_HINT[e]}
                    onClick={() => onEffort(e)}
                  >
                    {label(e)}
                  </button>
                ))}
              </div>
              <div className="muted small pad">{EFFORT_HINT[effort]}</div>
            </>
          )}
          <div className="model-foot muted small">
            Changes apply to this chat from the next message. Defaults for new chats are in
            Settings.
          </div>
        </div>
      )}
    </div>
  )
}
