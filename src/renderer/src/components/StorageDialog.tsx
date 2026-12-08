import { useEffect, useMemo, useState } from 'react'
import type { ChatUsage, MainSettings } from '../../../shared/types'
import { relativeTime } from '../util'
import { JUNK_LABEL } from '../chatLabels'

interface Props {
  settings: MainSettings | null
  onSettings: (patch: Partial<MainSettings>) => void
  /** Chats open in a tab; they cannot be moved to the recycle bin. */
  openIds: string[]
  onClose: () => void
  /** Chats were removed or marked; the sidebar reloads. */
  onChanged: () => void
}

type Filter = 'all' | 'old' | 'clutter' | 'big' | 'archived'

const DAY = 24 * 60 * 60 * 1000

const size = (bytes: number): string =>
  bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : bytes >= 1e6
      ? `${Math.round(bytes / 1e6)} MB`
      : `${Math.max(1, Math.round(bytes / 1e3))} KB`

const AGES = [30, 90, 180, 365]

/** Every chat with its size on disk; pick by age, clutter or size and move them to the recycle bin. */
export function StorageDialog({
  settings,
  onSettings,
  openIds,
  onClose,
  onChanged
}: Props): React.JSX.Element {
  const [rows, setRows] = useState<ChatUsage[] | null>(null)
  /** When the rows were read; ages are measured from then. */
  const [readAt, setReadAt] = useState(0)
  const [filter, setFilter] = useState<Filter>('old')
  const [days, setDays] = useState(90)
  const [bigMb, setBigMb] = useState(50)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [cleanup, setCleanup] = useState<number | null | undefined>(undefined)

  const load = (): Promise<void> =>
    window.api.chatUsage().then((list) => {
      setRows(list)
      setReadAt(Date.now())
    })
  const reload = (): void => {
    setRows(null)
    void load()
  }
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    void window.api.getClaudeCleanup().then(setCleanup)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const shown = useMemo(() => {
    const now = readAt
    return (rows ?? [])
      .filter((r) => {
        if (filter === 'old') return now - r.lastModified > days * DAY
        if (filter === 'clutter') return !!r.hidden
        if (filter === 'big') return r.bytes > bigMb * 1e6
        if (filter === 'archived') return !!r.archived
        return true
      })
      .sort((a, b) => b.bytes - a.bytes)
  }, [rows, filter, days, bigMb, readAt])

  const total = (rows ?? []).reduce((n, r) => n + r.bytes, 0)
  const selectable = (r: ChatUsage): boolean => !r.pinned && !openIds.includes(r.sessionId)
  const chosen = shown.filter((r) => picked.has(r.sessionId) && selectable(r))
  const chosenBytes = chosen.reduce((n, r) => n + r.bytes, 0)

  const toggleAll = (): void => {
    const all = shown.filter(selectable)
    setPicked(chosen.length === all.length ? new Set() : new Set(all.map((r) => r.sessionId)))
  }

  const trash = async (): Promise<void> => {
    if (!confirm) return setConfirm(true)
    setConfirm(false)
    const result = await window.api.trashChats(chosen.map((r) => r.sessionId))
    const kept = result.kept.length
      ? ` ${result.kept.length} kept (${[...new Set(result.kept.map((k) => k.reason))].join(', ')}).`
      : ''
    setMessage(
      `Moved ${result.trashed.length} chats to the recycle bin, ${size(result.freedBytes)} freed.${kept}`
    )
    setPicked(new Set())
    onChanged()
    reload()
  }

  const archive = async (on: boolean): Promise<void> => {
    await window.api.setArchived(
      chosen.map((r) => r.sessionId),
      on
    )
    setMessage(`${on ? 'Archived' : 'Brought back'} ${chosen.length} chats.`)
    setPicked(new Set())
    onChanged()
    reload()
  }

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog storage" role="dialog" aria-label="Storage and clean-up">
        <div className="dialog-head">
          <span>Storage and clean-up</span>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="storage-summary">
          {rows === null ? 'Counting…' : `${rows.length} chats take ${size(total)} on disk.`} Moved
          chats go to the recycle bin and can be restored from there. Pinned and open chats are
          never moved.
        </div>

        <div className="storage-filters">
          <div className="segmented">
            {(
              [
                ['old', 'Older than'],
                ['clutter', 'Clutter'],
                ['big', 'Larger than'],
                ['archived', 'Archived'],
                ['all', 'All']
              ] as [Filter, string][]
            ).map(([f, label]) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                {label}
              </button>
            ))}
          </div>
          {filter === 'old' && (
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {AGES.map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          )}
          {filter === 'big' && (
            <select value={bigMb} onChange={(e) => setBigMb(Number(e.target.value))}>
              {[10, 50, 100, 500].map((mb) => (
                <option key={mb} value={mb}>
                  {mb} MB
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="storage-table">
          <div className="storage-row head">
            <input
              type="checkbox"
              checked={chosen.length > 0 && chosen.length === shown.filter(selectable).length}
              onChange={toggleAll}
              aria-label="Select all"
            />
            <span>Chat</span>
            <span>Project</span>
            <span>Last used</span>
            <span>Typed</span>
            <span>Size</span>
          </div>
          {rows === null && <div className="muted small pad">Reading chat sizes…</div>}
          {rows !== null && shown.length === 0 && (
            <div className="muted small pad">Nothing matches.</div>
          )}
          {shown.map((r) => (
            <label key={r.sessionId} className={`storage-row ${selectable(r) ? '' : 'locked'}`}>
              <input
                type="checkbox"
                disabled={!selectable(r)}
                checked={picked.has(r.sessionId) && selectable(r)}
                onChange={() =>
                  setPicked((prev) => {
                    const next = new Set(prev)
                    if (next.has(r.sessionId)) next.delete(r.sessionId)
                    else next.add(r.sessionId)
                    return next
                  })
                }
              />
              <span className="storage-title" title={r.title}>
                {r.title}
                {r.pinned && <em> · pinned</em>}
                {openIds.includes(r.sessionId) && <em> · open</em>}
                {r.hidden && <em> · {JUNK_LABEL[r.hidden]}</em>}
              </span>
              <span className="muted">{r.project}</span>
              <span className="muted">{relativeTime(r.lastModified)}</span>
              <span className="muted">{r.humans >= 99 ? 'many' : r.humans}</span>
              <span>{size(r.bytes)}</span>
            </label>
          ))}
        </div>

        <div className="storage-actions">
          <span className="muted small">
            {chosen.length
              ? `${chosen.length} selected · ${size(chosenBytes)} will be freed`
              : 'Select chats to act on them'}
          </span>
          <button
            className="btn"
            disabled={!chosen.length}
            onClick={() => void archive(filter !== 'archived')}
          >
            {filter === 'archived' ? 'Bring back' : 'Archive'}
          </button>
          <button
            className={`btn ${confirm ? 'danger' : ''}`}
            disabled={!chosen.length}
            onClick={() => void trash()}
          >
            {confirm
              ? `Click again: move ${chosen.length} to the recycle bin`
              : 'Move to recycle bin'}
          </button>
        </div>
        {message && <div className="storage-message">{message}</div>}

        <div className="dialog-section">Automatic</div>
        <label className="setting">
          <span>Archive chats untouched for</span>
          <select
            value={settings?.autoArchiveDays ?? 0}
            disabled={!settings}
            onChange={(e) => onSettings({ autoArchiveDays: Number(e.target.value) })}
          >
            <option value={0}>Off</option>
            {[30, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <span>Move chats untouched for this long to the recycle bin, once a day</span>
          <select
            value={settings?.autoTrashDays ?? 0}
            disabled={!settings}
            onChange={(e) => onSettings({ autoTrashDays: Number(e.target.value) })}
          >
            <option value={0}>Off</option>
            {[90, 180, 365].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
        <div className="setting-hint">
          Pinned chats are never archived or moved. Both run at start and then once a day.
        </div>

        <div className="dialog-section">Claude Code&apos;s own clean-up</div>
        <label className="setting">
          <span>
            cleanupPeriodDays in ~/.claude/settings.json:{' '}
            {cleanup === undefined
              ? '…'
              : cleanup === null
                ? 'not set (Claude Code default)'
                : `${cleanup} days`}
          </span>
          <select
            value={cleanup ?? ''}
            disabled={cleanup === undefined}
            onChange={(e) => {
              const value = e.target.value === '' ? null : Number(e.target.value)
              void window.api.setClaudeCleanup(value).then(() => setCleanup(value))
            }}
          >
            <option value="">Not set</option>
            {[30, 90, 180, 365, 3650].map((d) => (
              <option key={d} value={d}>
                {d === 3650 ? '10 years' : `${d} days`}
              </option>
            ))}
          </select>
        </label>
        <div className="setting-hint">
          Claude Code can delete chats older than this when it starts, pinned in TeamDeck or not.
          Set a long period to be sure old chats stay.
        </div>
      </div>
    </div>
  )
}
