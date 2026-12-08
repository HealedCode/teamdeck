import { useEffect } from 'react'
import type { Catalog, Effort, MainSettings, PermissionMode } from '../../../shared/types'

interface Props {
  catalog: Catalog | null
  modes: { value: PermissionMode; label: string; hint: string }[]
  settings: MainSettings | null
  onChange: (patch: Partial<MainSettings>) => void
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

/** Defaults for new chats, agents, notifications and the log. */
export function SettingsDialog({
  catalog,
  modes,
  settings,
  onChange,
  onClose
}: Props): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const model = settings?.defaultModel ?? 'default'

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
            disabled={!settings}
            onChange={(e) => onChange({ defaultModel: e.target.value })}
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
            value={settings?.defaultEffort ?? ''}
            disabled={!settings}
            onChange={(e) => onChange({ defaultEffort: e.target.value as Effort })}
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
            value={settings?.defaultMode ?? 'acceptEdits'}
            disabled={!settings}
            onChange={(e) => onChange({ defaultMode: e.target.value as PermissionMode })}
          >
            {/* Bypass is chosen per chat only, never for every new chat. */}
            {modes
              .filter((m) => m.value !== 'bypassPermissions')
              .map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}: {m.hint}
                </option>
              ))}
          </select>
        </label>
        <div className="setting-hint">
          The menus in a chat change only that chat. Bypass can be turned on per chat, never for all
          new chats.
        </div>

        <div className="dialog-section">Agents</div>
        <label className="setting">
          <span>Model for agents</span>
          <select
            value={settings?.agentModel ?? ''}
            disabled={!settings}
            onChange={(e) => onChange({ agentModel: e.target.value })}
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

        <div className="dialog-section">Look</div>
        <label className="setting">
          <span>Theme</span>
          <select
            value={settings?.theme ?? 'system'}
            disabled={!settings}
            onChange={(e) => onChange({ theme: e.target.value as MainSettings['theme'] })}
          >
            <option value="system">Same as Windows</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>

        <div className="dialog-section">Keyboard</div>
        <div className="shortcuts">
          {[
            ['Ctrl K', 'Search chats'],
            ['Ctrl T', 'New chat in this project'],
            ['Ctrl W', 'Close the tab'],
            ['Ctrl Tab', 'Next tab (Shift: previous)'],
            ['Ctrl 1…9', 'Go to tab'],
            ['Ctrl Shift T', 'Reopen the closed tab'],
            ['Ctrl Shift S', 'Snip the screen into the message'],
            ['Esc', 'Stop Claude']
          ].map(([k, label]) => (
            <span key={k} className="shortcut">
              <kbd>{k}</kbd> {label}
            </span>
          ))}
        </div>

        <div className="dialog-section">Notifications</div>
        <label className="setting toggle">
          <span>
            Notify when Claude finishes or needs your OK while TeamDeck is in the background
          </span>
          <input
            type="checkbox"
            checked={settings?.notifications ?? true}
            disabled={!settings}
            onChange={(e) => onChange({ notifications: e.target.checked })}
          />
        </label>

        <div className="dialog-section">Troubleshooting</div>
        <div className="setting">
          <span>Errors are written to a log file, without chat text.</span>
          <button className="btn" onClick={() => void window.api.openLogs()}>
            Open logs
          </button>
        </div>
      </div>
    </div>
  )
}
