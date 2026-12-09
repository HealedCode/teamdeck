import { useEffect, useState } from 'react'
import type { McpServer } from '../../../shared/types'
import { ipcErrorText } from '../ipcError'
import { Toggle } from './Select'

const STATUS: Record<McpServer['status'], string> = {
  connected: 'Connected',
  pending: 'Connecting…',
  failed: 'Failed',
  'needs-auth': 'Needs sign-in',
  disabled: 'Off'
}

const SOURCE: Record<string, string> = {
  sdk: 'TeamDeck',
  plugin: 'Plugin',
  user: 'Your settings',
  project: 'This project',
  local: 'This project (local)',
  claudeai: 'claude.ai',
  managed: 'Managed',
  enterprise: 'Managed',
  dynamic: 'Added in chat'
}

/** "plugin:github:github" reads as "github", "claude.ai Slack" as "Slack": the source says the rest. */
function displayName(s: McpServer): string {
  if (s.source === 'sdk' && s.name === 'teamdeck') return 'TeamDeck chats'
  const plugin = /^plugin:[^:]+:(.+)$/.exec(s.name)
  if (plugin) return plugin[1]
  return s.name.replace(/^claude\.ai /, '')
}

/** MCP servers and plugin servers of one chat, with on/off and reconnect (F9). */
export function McpDialog({
  tabId,
  onClose
}: {
  tabId: string
  onClose: () => void
}): React.JSX.Element {
  const [servers, setServers] = useState<McpServer[] | null | undefined>(undefined)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Servers connect in the background; keep the list fresh while the dialog is open.
  useEffect(() => {
    let alive = true
    const load = (): void => {
      window.api
        .mcpStatus(tabId)
        .then((list) => alive && setServers(list))
        .catch((err) => alive && setError(String(err)))
    }
    load()
    const timer = setInterval(load, 2000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [tabId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const act = async (name: string, run: () => Promise<void>): Promise<void> => {
    setBusy(name)
    setError(null)
    try {
      await run()
      setServers(await window.api.mcpStatus(tabId))
    } catch (err) {
      setError(ipcErrorText(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog mcp-dialog" role="dialog" aria-label="Plugins and MCP">
        <div className="dialog-head">
          <span>Plugins &amp; MCP</span>
          <span className="setup-head-actions">
            <button
              className="btn small"
              disabled={busy !== null || !servers}
              title="Start Claude Code again for this chat, so it sees servers you added or signed in to since the chat started. The chat continues where it was."
              onClick={() => void act('*', () => window.api.mcpReload(tabId))}
            >
              {busy === '*' ? 'Reloading…' : 'Reload servers'}
            </button>
            <button className="icon-btn" title="Close" onClick={onClose}>
              ×
            </button>
          </span>
        </div>
        <div className="setting-hint">
          Tool servers this chat can use, from your Claude Code settings, the project and installed
          plugins. A server turned off here stays off in this project.
        </div>
        {servers === undefined && <div className="mcp-empty">Checking…</div>}
        {servers === null && (
          <div className="mcp-empty">
            This chat starts Claude Code with its next message; the servers show up then.
            <div>
              <button
                className="btn"
                disabled={busy !== null}
                onClick={() =>
                  void act('*', async () => void (await window.api.mcpStatus(tabId, true)))
                }
              >
                Show them now
              </button>
            </div>
          </div>
        )}
        {servers && servers.length === 0 && <div className="mcp-empty">No servers configured.</div>}
        {servers && servers.length > 0 && (
          <div className="mcp-list">
            {servers.map((s) => (
              <div key={s.name} className="mcp-row">
                <span className={`mcp-dot ${s.status}`} />
                <div className="mcp-main">
                  <div className="mcp-name" title={s.name}>
                    {displayName(s)}
                  </div>
                  <div className="mcp-meta">
                    {STATUS[s.status]}
                    {s.status === 'connected' &&
                      ` · ${s.tools} ${s.tools === 1 ? 'tool' : 'tools'}`}
                    {s.source && ` · ${SOURCE[s.source] ?? s.source}`}
                  </div>
                  {s.error && <div className="mcp-error">{s.error}</div>}
                </div>
                {s.source !== 'sdk' && (
                  <>
                    {s.status === 'needs-auth' && (
                      <button
                        className="btn primary"
                        disabled={busy !== null}
                        title="Opens your browser to sign in to this server"
                        onClick={() => void act(s.name, () => window.api.mcpLogin(tabId, s.name))}
                      >
                        {busy === s.name ? 'Finish in the browser…' : 'Sign in'}
                      </button>
                    )}
                    {s.status === 'failed' && (
                      <button
                        className="btn"
                        disabled={busy !== null}
                        onClick={() =>
                          void act(s.name, () => window.api.mcpReconnect(tabId, s.name))
                        }
                      >
                        Reconnect
                      </button>
                    )}
                    <Toggle
                      label={`Use ${s.name}`}
                      checked={s.status !== 'disabled'}
                      disabled={busy === s.name}
                      onChange={(on) =>
                        void act(s.name, () => window.api.mcpToggle(tabId, s.name, on))
                      }
                    />
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        {error && <div className="composer-error">{error}</div>}
      </div>
    </div>
  )
}
