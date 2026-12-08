import { useEffect, useState } from 'react'
import type { ConnectionCheck, MainSettings } from '../../../shared/types'
import { Select } from './Select'
import { CONNECTIONS } from '../connections'

/** Connection: the way, its details, and a check with a ready fix (O1, O2, O3). */
export function ConnectionSettings({
  settings,
  onChange
}: {
  settings: MainSettings | null
  onChange: (patch: Partial<MainSettings>) => void
}): React.JSX.Element {
  const mode = settings?.connection ?? 'teamclaude'
  const [check, setCheck] = useState<ConnectionCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const [key, setKey] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [address, setAddress] = useState(settings?.proxyUrl ?? '')
  const [copied, setCopied] = useState(false)

  const runCheck = (): void => {
    setChecking(true)
    window.api
      .checkConnection()
      .then(setCheck)
      .catch((err) => setCheck({ ok: false, text: String(err) }))
      .finally(() => setChecking(false))
  }

  useEffect(() => {
    void window.api.hasApiKey().then(setHasKey)
  }, [])

  // Each change of the way is checked at once.
  useEffect(() => {
    let alive = true
    void window.api.checkConnection().then((c) => alive && setCheck(c))
    return () => {
      alive = false
    }
  }, [mode, settings?.proxyUrl, hasKey])

  return (
    <>
      <div className="setting">
        <span>Connect through</span>
        <Select
          value={mode}
          disabled={!settings}
          onChange={(v) => onChange({ connection: v as MainSettings['connection'] })}
          options={CONNECTIONS}
        />
      </div>
      {mode === 'teamclaude' && (
        <div className="setting">
          <span>teamclaude address</span>
          <input
            className="memory-input setting-input"
            placeholder="http://127.0.0.1:3456"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onBlur={() =>
              address.trim() !== (settings?.proxyUrl ?? '') &&
              onChange({ proxyUrl: address.trim() })
            }
          />
        </div>
      )}
      {mode === 'apikey' && (
        <div className="setting">
          <span>{hasKey ? 'API key saved (encrypted on this computer)' : 'API key'}</span>
          <span className="setting-row">
            <input
              className="memory-input setting-input"
              type="password"
              placeholder={hasKey ? 'Paste a new key to replace it' : 'sk-ant-…'}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
            <button
              className="btn"
              disabled={!key.trim()}
              onClick={() =>
                void window.api.setApiKey(key).then(() => {
                  setKey('')
                  setHasKey(true)
                })
              }
            >
              Save
            </button>
            {hasKey && (
              <button
                className="btn"
                onClick={() => void window.api.setApiKey('').then(() => setHasKey(false))}
              >
                Remove
              </button>
            )}
          </span>
        </div>
      )}
      <div className={`connection-check ${check ? (check.ok ? 'ok' : 'bad') : ''}`}>
        <span className={`dot ${check?.ok ? 'ok' : 'bad'}`} />
        <span className="connection-text">
          {checking ? 'Checking…' : (check?.text ?? 'Checking…')}
        </span>
        {check?.command && (
          <button
            className="btn small"
            onClick={() => {
              window.api.copyText(check.command!)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
          >
            {copied ? 'Copied' : `Copy: ${check.command}`}
          </button>
        )}
        <button className="btn small" disabled={checking} onClick={runCheck}>
          Check again
        </button>
      </div>
    </>
  )
}
