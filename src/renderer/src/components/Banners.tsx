import type { UpdateState } from '../../../shared/types'

interface Props {
  update: UpdateState | null
  notice: string | null
  onDismissNotice: () => void
  installPending: boolean
  /** An error to show over the chat. */
  banner: string | null
  onDismissBanner: () => void
}

/** The lines under the tabs: update, notice, pending install, error. */
export function Banners({
  update,
  notice,
  onDismissNotice,
  installPending,
  banner,
  onDismissBanner
}: Props): React.JSX.Element {
  return (
    <>
      {update && (
        <div className="notice update banner">
          {update.status === 'ready'
            ? `Version ${update.version} is ready.`
            : `Downloading version ${update.version}…`}
          {update.status === 'ready' && (
            <button className="btn primary" onClick={() => window.api.installUpdate()}>
              Restart to update
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="notice update banner">
          {notice}
          <button className="icon-btn" onClick={onDismissNotice}>
            ×
          </button>
        </div>
      )}
      {installPending && (
        <div className="notice update banner">
          The update installs as soon as the working chats finish.
        </div>
      )}
      {banner && (
        <div className="notice danger banner">
          {banner}
          <button className="icon-btn" onClick={onDismissBanner}>
            ×
          </button>
        </div>
      )}
    </>
  )
}
