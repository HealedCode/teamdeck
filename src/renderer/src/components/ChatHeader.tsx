import type { Catalog } from '../../../shared/types'
import { confirmAsk } from '../dialogs'
import type { ForkChat } from '../hooks/useTabs'
import { MODES } from '../modes'
import type { Action, TabState } from '../state'
import { ChatTitle } from './ChatTitle'
import { HeaderMenu } from './HeaderMenu'
import { ModelMenu } from './ModelMenu'
import { Select } from './Select'

interface Props {
  active: TabState
  catalog: Catalog | null
  dispatch: React.Dispatch<Action>
  setBanner: (banner: string | null) => void
  /** The chat was renamed on disk; the lists reload. */
  onRenamed: () => void
  forkChat: ForkChat
  onSetup: (setup: { dir: string; name: string }) => void
  onOpenMcp: () => void
  onOpenAgents: () => void
}

/** The bar over the open chat: title, context, model, mode and the ⋯ menu. */
export function ChatHeader({
  active,
  catalog,
  dispatch,
  setBanner,
  onRenamed,
  forkChat,
  onSetup,
  onOpenMcp,
  onOpenAgents
}: Props): React.JSX.Element {
  const busy = Object.values(active.agents).filter(
    (a) => a.status === 'running' && a.kind !== 'shell'
  ).length
  return (
    <div className="chat-header">
      <ChatTitle
        title={active.title}
        project={active.cwd.split(/[\\/]/).filter(Boolean).pop() ?? active.cwd}
        canRename={!!active.sessionId}
        onRename={async (title) => {
          if (!active.sessionId) return
          try {
            await window.api.renameChat(active.sessionId, active.cwd, title)
            dispatch({ type: 'rename', tabId: active.id, title })
            onRenamed()
          } catch (err) {
            setBanner(String(err))
          }
        }}
      />
      {active.context && (
        <span
          className={`badge context-badge ${active.context.percentage >= 80 ? 'warn' : ''}`}
          title={`${Math.round(active.context.used / 1000)}k of ${Math.round(active.context.max / 1000)}k tokens. Claude Code compacts on its own near the limit.`}
        >
          {active.context.percentage}% context
        </span>
      )}
      {active.context && active.context.percentage >= 80 && active.status !== 'running' && (
        <button
          className="btn small"
          title="Summarize the earlier part to free context"
          onClick={() => void window.api.send(active.id, '/compact', [], [])}
        >
          Compact
        </button>
      )}
      {busy > 0 ? (
        <button
          className="badge agents-badge"
          title="Show what the agents are doing"
          onClick={onOpenAgents}
        >
          <span className="tool-dot running" /> {busy} {busy === 1 ? 'agent' : 'agents'} working
        </button>
      ) : null}
      <ModelMenu
        catalog={catalog}
        model={active.modelChoice}
        effort={active.effortChoice}
        running={active.model}
        onModel={(model) => {
          dispatch({ type: 'model', tabId: active.id, model })
          window.api.setModel(active.id, model).catch((err) => setBanner(String(err)))
        }}
        onEffort={(effort) => {
          dispatch({ type: 'effort', tabId: active.id, effort })
          window.api.setEffort(active.id, effort).catch((err) => setBanner(String(err)))
        }}
      />
      <Select
        className="mode-menu"
        value={active.mode}
        menuWidth={300}
        options={MODES.map((m) => ({
          value: m.value,
          label: m.label,
          hint: m.hint,
          danger: m.value === 'bypassPermissions'
        }))}
        onChange={(mode) => {
          const apply = (): void => {
            dispatch({ type: 'mode', tabId: active.id, mode })
            window.api.setMode(active.id, mode).catch((err) => setBanner(String(err)))
          }
          if (mode !== 'bypassPermissions') return apply()
          void confirmAsk(
            'Turn on Bypass for this chat?',
            'Bypass runs every tool without asking, including shell commands that change or delete files.',
            'Turn on Bypass',
            true
          ).then((yes) => yes && apply())
        }}
      />
      <HeaderMenu
        actions={[
          {
            label: 'Fork into a new tab',
            hint: active.sessionId
              ? 'Copy this chat and continue in a new tab'
              : 'Send a message first',
            disabled: !active.sessionId,
            run: () => void forkChat(active)
          },
          {
            label: 'Project setup',
            run: () =>
              onSetup({
                dir: active.cwd,
                name: active.cwd.split(/[\\/]/).filter(Boolean).pop() ?? active.cwd
              })
          },
          { label: 'Agents', run: onOpenAgents },
          { label: 'Plugins & MCP', run: onOpenMcp },
          {
            label: 'Open project folder',
            run: () => void window.api.showFolder(active.cwd)
          }
        ]}
      />
    </div>
  )
}
