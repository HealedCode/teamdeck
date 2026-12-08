import type { AccountView, ProxyStatus } from '../../../shared/types'
import { relativeTime } from '../util'

function Bar({
  label,
  value,
  reset
}: {
  label: string
  value: number | null
  reset: number | null
}): React.JSX.Element {
  const pct = value == null ? null : Math.round(value * 100)
  const level = pct == null ? '' : pct >= 90 ? 'hot' : pct >= 60 ? 'warm' : ''
  return (
    <div className="quota-row">
      <div className="quota-head">
        <span>{label}</span>
        <span className="mono">
          {pct == null ? '—' : `${pct}%`}
          {reset ? <span className="muted"> · {relativeTime(reset)}</span> : null}
        </span>
      </div>
      <div className="bar">
        <div className={`bar-fill ${level}`} style={{ width: `${pct ?? 0}%` }} />
      </div>
    </div>
  )
}

function Account({ a }: { a: AccountView }): React.JSX.Element {
  return (
    <div className={`account ${a.current ? 'current' : ''}`}>
      <div className="account-head">
        <span className="account-name" title={a.name}>
          {a.name}
        </span>
        {a.current && <span className="badge accent">current</span>}
        {a.disabled && <span className="badge">disabled</span>}
        {!a.disabled && a.unavailable && <span className="badge danger">{a.unavailable}</span>}
      </div>
      <Bar label="Week" value={a.weekly} reset={a.weeklyReset} />
      {a.session5h != null && <Bar label="5 hours" value={a.session5h} reset={a.session5hReset} />}
      <div className="muted small">{a.requests} requests since proxy start</div>
    </div>
  )
}

interface Props {
  status: ProxyStatus | null
  /** Narrow window: shown over the chat after the Pool button is pressed. */
  floating: boolean
  onClose: () => void
  /** Shown above the pool: the agents at work. */
  children?: React.ReactNode
}

export function QuotaPanel({ status, floating, onClose, children }: Props): React.JSX.Element {
  return (
    <aside className={`quota ${floating ? 'floating' : ''}`}>
      <div className="quota-title">
        <span className={`dot ${status?.online ? 'ok' : 'bad'}`} />
        teamclaude
        <button className="icon-btn quota-close" title="Close" onClick={onClose}>
          ×
        </button>
      </div>
      {children}
      {!status && <div className="muted small">Checking proxy…</div>}
      {status && !status.online && (
        <div className="notice danger">
          Proxy is offline. Chats are blocked so nothing runs outside your subscriptions.
          <code>teamclaude server</code>
        </div>
      )}
      {status?.online && (
        <>
          <div className="muted small">
            {status.version && `v${status.version} · `}
            {status.activeSessions} active sessions in the pool
          </div>
          <div className="accounts">
            {status.accounts.map((a) => (
              <Account key={a.name} a={a} />
            ))}
          </div>
        </>
      )}
      <button className="btn ghost wide" onClick={() => window.api.openDashboard()}>
        Add account / dashboard
      </button>
    </aside>
  )
}
