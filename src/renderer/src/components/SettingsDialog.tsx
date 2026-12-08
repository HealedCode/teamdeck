import { useEffect, useState } from 'react'
import type { Catalog, Effort, MainSettings, PermissionMode } from '../../../shared/types'

interface Props {
  catalog: Catalog | null
  modes: { value: PermissionMode; label: string; hint: string }[]
  /** localStorage keys of the defaults for new chats. */
  keys: { model: string; effort: string; mode: string }
  onClose: () => void
}

const EFFORTS: { value: Effort; label: string }[] = [
  { value: '', label: "Model's default" },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

const AGENT_MODELS = [
  { value: '', label: 'Same as the chat' },
  { value: 'sonnet', label: 'Sonnet: cheaper, good for searching and reading' },
  { value: 'haiku', label: 'Haiku: cheapest and fastest' },
  { value: 'opus', label: 'Opus' }
]

/** Defaults for new chats, agents and notifications. */
export function SettingsDialog({ catalog, modes, keys, onClose }: Props): React.JSX.Element {
  const [model, setModel] = useState(() => localStorage.getItem(keys.model) || 'default')
  const [effort, setEffort] = useState(() => (localStorage.getItem(keys.effort) as Effort) || '')
  const [mode, setMode] = useState(
    () => (localStorage.getItem(keys.mode) as PermissionMode) || 'acceptEdits'
  )
  const [main, setMain] = useState<MainSettings | null>(null)

  useEffect(() => {
    void window.api.getSettings().then(setMain)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const saveMain = (patch: Partial<MainSettings>): void => {
    void window.api.setSettings(patch).then(setMain)
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Settings">
        <div className="dialog-head">
          <span>Settings</span>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="dialog-section">New chats start with</div>
        <label className="setting">
          <span>Model</span>
          <select
            value={model}
            onChange={(e) => {
              setModel(e.target.value)
              localStorage.setItem(keys.model, e.target.value)
            }}
          >
            {(
              catalog?.models ?? [{ value: 'default', displayName: 'Default', description: '' }]
            ).map((m) => (
              <option key={m.value} value={m.value}>
                {m.displayName}
                {m.description ? ` · ${m.description.split(' · ')[0]}` : ''}
              </option>
            ))}
            {catalog && !catalog.models.some((m) => m.value === model) && (
              <option value={model}>{model}</option>
            )}
          </select>
        </label>
        <label className="setting">
          <span>Effort</span>
          <select
            value={effort}
            onChange={(e) => {
              setEffort(e.target.value as Effort)
              localStorage.setItem(keys.effort, e.target.value)
            }}
          >
            {EFFORTS.map((e) => (
              <option key={e.value || 'default'} value={e.value}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>Permissions</span>
          <select
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as PermissionMode)
              localStorage.setItem(keys.mode, e.target.value)
            }}
          >
            {modes.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}: {m.hint}
              </option>
            ))}
          </select>
        </label>

        <div className="dialog-section">Agents</div>
        <label className="setting">
          <span>Model for agents</span>
          <select
            value={main?.agentModel ?? ''}
            disabled={!main}
            onChange={(e) => saveMain({ agentModel: e.target.value })}
          >
            {AGENT_MODELS.map((m) => (
              <option key={m.value || 'same'} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <div className="setting-hint">
          Agents often do most of the reading and searching, so a cheaper model saves your limits.
          Applies to chats you open or start after the change.
        </div>

        <div className="dialog-section">Notifications</div>
        <label className="setting toggle">
          <span>
            Notify when Claude finishes or needs your OK while TeamDeck is in the background
          </span>
          <input
            type="checkbox"
            checked={main?.notifications ?? true}
            disabled={!main}
            onChange={(e) => saveMain({ notifications: e.target.checked })}
          />
        </label>
      </div>
    </div>
  )
}
