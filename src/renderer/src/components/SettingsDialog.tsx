import { useEffect, useState } from 'react'
import { ConnectionSettings } from './ConnectionSettings'
import { Select, Toggle } from './Select'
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
  { value: '', label: 'Same as the chat', hint: undefined },
  { value: 'sonnet', label: 'Sonnet', hint: 'Cheaper, good for searching and reading' },
  { value: 'haiku', label: 'Haiku', hint: 'Cheapest and fastest' },
  { value: 'opus', label: 'Opus', hint: undefined }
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
  const [copied, setCopied] = useState(false)

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Settings">
        <div className="dialog-head">
          <span>Settings</span>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="dialog-section">Connection</div>
        <ConnectionSettings settings={settings} onChange={onChange} />

        <div className="dialog-section">New chats start with</div>
        <div className="setting">
          <span>Model</span>
          <Select
            value={model}
            disabled={!settings}
            onChange={(v) => onChange({ defaultModel: v })}
            options={[
              ...(
                catalog?.models ?? [{ value: 'default', displayName: 'Default', description: '' }]
              ).map((m) => ({
                value: m.value,
                label: m.displayName,
                hint: m.description || undefined
              })),
              ...(catalog && !catalog.models.some((m) => m.value === model)
                ? [{ value: model, label: model }]
                : [])
            ]}
          />
        </div>
        <div className="setting">
          <span>Effort</span>
          <Select
            value={settings?.defaultEffort ?? ''}
            disabled={!settings}
            onChange={(v) => onChange({ defaultEffort: v as Effort })}
            options={EFFORTS.map((e) => ({ value: e.value, label: e.label }))}
          />
        </div>
        <div className="setting">
          <span>Permissions</span>
          {/* Bypass is chosen per chat only, never for every new chat. */}
          <Select
            value={settings?.defaultMode ?? 'acceptEdits'}
            disabled={!settings}
            onChange={(v) => onChange({ defaultMode: v as PermissionMode })}
            options={modes
              .filter((m) => m.value !== 'bypassPermissions')
              .map((m) => ({ value: m.value, label: m.label, hint: m.hint }))}
          />
        </div>
        <div className="setting-hint">
          The menus in a chat change only that chat. Bypass can be turned on per chat, never for all
          new chats.
        </div>

        <div className="setting">
          <span>Suggest the next message after each answer (Tab takes it)</span>
          <Toggle
            label="Suggest the next message"
            checked={settings?.promptSuggestions ?? true}
            disabled={!settings}
            onChange={(on) => onChange({ promptSuggestions: on })}
          />
        </div>

        <div className="dialog-section">Agents</div>
        <div className="setting">
          <span>Model for agents</span>
          <Select
            value={settings?.agentModel ?? ''}
            disabled={!settings}
            onChange={(v) => onChange({ agentModel: v })}
            options={AGENT_MODELS.map((m) => ({ value: m.value, label: m.label, hint: m.hint }))}
          />
        </div>
        <div className="setting-hint">
          Agents often do most of the reading and searching, so a cheaper model saves your limits.
          Applies to chats you open or start after the change.
        </div>
        <div className="setting">
          <span>Ask before each subagent starts</span>
          <Toggle
            label="Ask before each subagent starts"
            checked={!!settings?.askBeforeAgents}
            disabled={!settings}
            onChange={(on) => onChange({ askBeforeAgents: on })}
          />
        </div>
        <div className="setting">
          <span>Agents one chat runs at once before asking</span>
          <Select
            value={String(settings?.agentLimit ?? 0)}
            disabled={!settings}
            onChange={(v) => onChange({ agentLimit: Number(v) })}
            options={[
              { value: '0', label: 'No limit' },
              { value: '1', label: '1' },
              { value: '2', label: '2' },
              { value: '3', label: '3' },
              { value: '5', label: '5' }
            ]}
          />
        </div>

        <div className="dialog-section">Other chats</div>
        <div className="setting">
          <span>Claude may read your other chats</span>
          <Select
            value={settings?.chatTools ?? 'on'}
            disabled={!settings}
            onChange={(v) => onChange({ chatTools: v as MainSettings['chatTools'] })}
            options={[
              {
                value: 'on',
                label: 'Yes',
                hint: 'When you mention another chat, Claude finds and reads it'
              },
              { value: 'ask', label: 'Ask each time', hint: 'A permission card before each read' },
              { value: 'off', label: 'No', hint: 'Claude does not get the tools at all' }
            ]}
          />
        </div>
        <div className="setting-hint">
          Old chats can hold text from web pages or files; reading them brings that text into this
          chat. Applies to chats you open or start after the change.
        </div>

        <div className="dialog-section">Updates</div>
        <div className="setting">
          <span>Update channel</span>
          <Select
            value={settings?.updateChannel ?? 'stable'}
            disabled={!settings}
            onChange={(v) => onChange({ updateChannel: v as MainSettings['updateChannel'] })}
            options={[
              { value: 'stable', label: 'Stable', hint: 'Tested releases only' },
              {
                value: 'beta',
                label: 'Beta',
                hint: 'Also the weekly Claude Code updates, a little earlier'
              }
            ]}
          />
        </div>

        <div className="dialog-section">Idle chats</div>
        <div className="setting">
          <span>Free memory of an idle chat after</span>
          <Select
            value={String(settings?.idleSleepMinutes ?? 30)}
            disabled={!settings}
            onChange={(v) => onChange({ idleSleepMinutes: Number(v) })}
            options={[
              { value: '0', label: 'Never' },
              { value: '10', label: '10 minutes' },
              { value: '30', label: '30 minutes' },
              { value: '60', label: '1 hour' }
            ]}
          />
        </div>
        <div className="setting-hint">
          Each open chat keeps a Claude Code process. An idle one lets it go; the next message
          brings it back where it was.
        </div>

        <div className="dialog-section">Projects</div>
        <div className="setting">
          <span>
            Folder with all your projects
            {settings?.projectsRoot && <span className="setting-sub">{settings.projectsRoot}</span>}
          </span>
          <span className="setting-row">
            <button
              className="btn"
              onClick={() =>
                void window.api.pickFolder().then((p) => p && onChange({ projectsRoot: p }))
              }
            >
              Choose…
            </button>
            {settings?.projectsRoot && (
              <button className="btn" onClick={() => onChange({ projectsRoot: '' })}>
                Clear
              </button>
            )}
          </span>
        </div>
        <div className="setting-hint">Every subfolder shows up in the sidebar as a project.</div>

        <div className="dialog-section">Look</div>
        <div className="setting">
          <span>Theme</span>
          <Select
            value={settings?.theme ?? 'system'}
            disabled={!settings}
            onChange={(v) => onChange({ theme: v as MainSettings['theme'] })}
            options={[
              { value: 'system', label: 'Same as Windows' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' }
            ]}
          />
        </div>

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
            ['Ctrl + / Ctrl − / Ctrl 0', 'Zoom in, out, reset'],
            ['Esc', 'Stop Claude']
          ].map(([k, label]) => (
            <span key={k} className="shortcut">
              <kbd>{k}</kbd> {label}
            </span>
          ))}
        </div>

        <div className="dialog-section">Notifications</div>
        <div className="setting">
          <span>
            Notify when Claude finishes or needs your OK while TeamDeck is in the background
          </span>
          <Toggle
            label="Notifications"
            checked={settings?.notifications ?? true}
            disabled={!settings}
            onChange={(on) => onChange({ notifications: on })}
          />
        </div>

        <div className="dialog-section">Troubleshooting</div>
        <div className="setting">
          <span>Errors are written to a log file, without chat text.</span>
          <span className="setting-row">
            <button className="btn" onClick={() => void window.api.openLogs()}>
              Open logs
            </button>
            <button
              className="btn"
              title="Version, system, connection and the last log lines, without chat text"
              onClick={() =>
                void window.api.diagnostics().then((text) => {
                  window.api.copyText(text)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                })
              }
            >
              {copied ? 'Copied' : 'Copy report'}
            </button>
          </span>
        </div>
      </div>
    </div>
  )
}
