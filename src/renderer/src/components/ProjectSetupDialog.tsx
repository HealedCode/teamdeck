import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectSetup, SetupItem, SetupSection } from '../../../shared/types'

const tokens = (n: number): string =>
  n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)

const CONTEXT_COLOR: Record<string, string> = {
  system_prompt: '#8a8781',
  system_tools: '#6f8fb8',
  system_tools_deferred: '#4f6684',
  mcp_tools: '#9a7fc0',
  mcp_tools_deferred: '#6d5a8a',
  mcp_instructions: '#b49ad6',
  custom_agents: '#c9a35a',
  memory_files: '#d97757',
  skills: '#6fae8a',
  autocompact_buffer: '#3d3c39',
  compact_buffer: '#3d3c39'
}

function Row({ item }: { item: SetupItem }): React.JSX.Element {
  return (
    <div className={`setup-row ${item.state}`}>
      <span className={`setup-dot ${item.state}`} />
      <div className="setup-main">
        <div className="setup-line">
          <span className="setup-name">{item.name}</span>
          {item.source && <span className="setup-chip">{item.source}</span>}
          {item.tokens !== undefined && item.tokens > 0 && (
            <span className="setup-tokens">{tokens(item.tokens)} tokens</span>
          )}
        </div>
        {item.detail && (
          <div className="setup-detail" title={item.detail}>
            {item.detail}
          </div>
        )}
        {item.note && <div className="setup-note">{item.note}</div>}
      </div>
      {item.path && (
        <button className="btn small" onClick={() => void window.api.openFile(item.path!)}>
          Open
        </button>
      )}
    </div>
  )
}

function Section({
  section,
  open,
  onToggle
}: {
  section: SetupSection
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const problems = section.items.filter((i) => i.state === 'error' || i.state === 'warn').length
  return (
    <div className="setup-section">
      <button className="setup-section-head" onClick={onToggle} aria-expanded={open}>
        <span className="chevron">{open ? '▾' : '▸'}</span>
        <span className="setup-section-title">{section.title}</span>
        <span className="setup-section-summary">{section.summary}</span>
        {problems > 0 && <span className="setup-badge">{problems}</span>}
      </button>
      {open && (
        <div className="setup-rows">
          {section.items.length ? (
            section.items.map((item, i) => <Row key={`${item.name}-${i}`} item={item} />)
          ) : (
            <div className="setup-empty">Nothing here.</div>
          )}
        </div>
      )}
    </div>
  )
}

/** What Claude Code loads in a project, next to what lies on disk. */
export function ProjectSetupDialog({
  dir,
  name,
  onClose
}: {
  dir: string
  name: string
  onClose: () => void
}): React.JSX.Element {
  const [setup, setSetup] = useState<ProjectSetup | null>(null)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<Set<string>>(new Set(['instructions']))
  const latest = useRef(0)

  // Loading starts true, so the first check need not set it.
  const fetchSetup = useCallback(
    (refresh: boolean): void => {
      // Only the newest check may fill the dialog; an older one can finish later.
      const ticket = ++latest.current
      const show = (s: ProjectSetup): void => {
        if (ticket === latest.current && s.dir === dir) setSetup(s)
      }
      window.api
        .projectSetup(dir, refresh)
        .then(show)
        .catch((err) =>
          show({
            dir,
            checkedAt: Date.now(),
            error: String(err),
            issues: [],
            sections: [],
            context: []
          })
        )
        .finally(() => ticket === latest.current && setLoading(false))
    },
    [dir]
  )

  useEffect(() => fetchSetup(false), [fetchSetup])

  const load = (refresh: boolean): void => {
    setLoading(true)
    fetchSetup(refresh)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const toggle = (id: string): void =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const total = setup?.context.reduce((n, c) => n + c.tokens, 0) ?? 0

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog setup-dialog" role="dialog" aria-label="Project setup">
        <div className="dialog-head">
          <span>Project setup · {name}</span>
          <span className="setup-head-actions">
            <button className="btn small" disabled={loading} onClick={() => load(true)}>
              {loading ? 'Checking…' : 'Check again'}
            </button>
            <button className="icon-btn" title="Close" onClick={onClose}>
              ×
            </button>
          </span>
        </div>
        <div className="setting-hint">
          What Claude Code reads in <code>{dir}</code>, checked against the files on disk.
          {setup?.version && ` Claude Code ${setup.version}.`}
        </div>

        {!setup && loading && (
          <div className="setup-empty">Asking Claude Code what it loads here…</div>
        )}

        {setup?.error && (
          <div className="setup-issues error">
            <div className="setup-issues-title">Claude Code could not be asked</div>
            <div className="setup-note">{setup.error}. Only the files on disk were checked.</div>
          </div>
        )}

        {setup && !setup.error && (
          <div className={`setup-issues ${setup.issues.length ? 'warn' : 'ok'}`}>
            <div className="setup-issues-title">
              {setup.issues.length
                ? `${setup.issues.length} ${setup.issues.length === 1 ? 'thing' : 'things'} to look at`
                : 'Everything on disk is loaded'}
            </div>
            {setup.issues.map((item, i) => (
              <Row key={i} item={item} />
            ))}
          </div>
        )}

        {setup && total > 0 && (
          <div className="setup-context">
            <div className="setup-context-title">
              Before your first message: <b>{tokens(total)} tokens</b>
            </div>
            <div className="setup-bar">
              {setup.context.map((c) => (
                <span
                  key={c.id}
                  title={`${c.label}: ${tokens(c.tokens)} tokens`}
                  style={{ flexGrow: c.tokens, background: CONTEXT_COLOR[c.id] ?? '#5b5a56' }}
                />
              ))}
            </div>
            <div className="setup-legend">
              {setup.context.map((c) => (
                <span key={c.id}>
                  <i style={{ background: CONTEXT_COLOR[c.id] ?? '#5b5a56' }} />
                  {c.label} {tokens(c.tokens)}
                </span>
              ))}
            </div>
          </div>
        )}

        {setup?.sections.map((s) => (
          <Section key={s.id} section={s} open={open.has(s.id)} onToggle={() => toggle(s.id)} />
        ))}
      </div>
    </div>
  )
}
