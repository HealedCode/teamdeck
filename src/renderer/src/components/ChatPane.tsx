import { useEffect, useRef } from 'react'
import type { Catalog } from '../../../shared/types'
import type { ForkChat } from '../hooks/useTabs'
import type { Action, TabState } from '../state'
import { ChatView } from './ChatView'
import { Composer } from './Composer'
import { ErrorBoundary } from './ErrorBoundary'

interface Props {
  active: TabState
  catalog: Catalog | null
  dispatch: React.Dispatch<Action>
  offline: boolean
  forkChat: ForkChat
  onSetup: (setup: { dir: string; name: string }) => void
  onOpenMcp: () => void
}

/** The open chat with the composer docked over its bottom. */
export function ChatPane({
  active,
  catalog,
  dispatch,
  offline,
  forkChat,
  onSetup,
  onOpenMcp
}: Props): React.JSX.Element {
  // The composer's height, as a CSS variable: the chat keeps that much room at its bottom.
  const chatArea = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const activeId = active.id
  useEffect(() => {
    const area = chatArea.current
    const el = dock.current
    if (!area || !el) return
    const observer = new ResizeObserver(() =>
      area.style.setProperty('--dock-h', `${el.offsetHeight}px`)
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [activeId])

  return (
    // The chat scrolls the full height; the composer floats over its bottom, as in Claude.
    <div className="chat-area" ref={chatArea}>
      <ErrorBoundary key={`boundary-${active.id}`} where="chat">
        <ChatView
          key={`chat-${active.id}`}
          tab={active}
          onFork={(uuid) => void forkChat(active, uuid)}
          onMode={(mode) => dispatch({ type: 'mode', tabId: active.id, mode })}
          onLoadEarlier={() => {
            const { id, sessionId, cwd } = active
            if (!sessionId) return
            void window.api
              .history(sessionId, cwd, true)
              .then((items) => dispatch({ type: 'replaceItems', tabId: id, items }))
          }}
        />
      </ErrorBoundary>
      <div className="composer-dock" ref={dock}>
        <Composer
          key={active.id}
          tabId={active.id}
          cwd={active.cwd}
          suggestion={active.suggestion}
          sessionId={active.sessionId}
          commands={catalog?.commands ?? []}
          running={active.status === 'running'}
          disabled={offline}
          disabledReason="teamclaude is not running. Start it with: teamclaude server (Settings → Connection)"
          stopped={active.status === 'closed' || active.status === 'error'}
          draft={active.composer}
          onDraft={(draft) => dispatch({ type: 'composer', tabId: active.id, draft })}
          onOpenMcp={onOpenMcp}
          onOpenSetup={() =>
            onSetup({
              dir: active.cwd,
              name: active.cwd.split(/[\\/]/).pop() || active.cwd
            })
          }
          onCopyInstead={(draft) =>
            void forkChat(active).then(
              (tabId) => tabId && dispatch({ type: 'composer', tabId, draft })
            )
          }
        />
      </div>
    </div>
  )
}
