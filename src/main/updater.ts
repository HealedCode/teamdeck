import { app } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdateState } from '../shared/types'

const { autoUpdater } = electronUpdater
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

/**
 * Checks GitHub Releases in the background and downloads new versions. The update
 * installs when the app quits, or at once if the person presses "Restart" in the UI.
 * Only runs in a packaged build: a dev build has no release to compare against.
 */
export function startUpdater(notify: (state: UpdateState) => void): void {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('update-available', (info) => notify({ status: 'downloading', version: info.version }))
  autoUpdater.on('update-downloaded', (info) => notify({ status: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => console.error('[updater]', err?.message ?? err))
  const check = (): void => {
    autoUpdater.checkForUpdates().catch((err) => console.error('[updater]', err?.message ?? err))
  }
  check()
  setInterval(check, CHECK_EVERY_MS)
}

export function installUpdate(): void {
  // isSilent: no installer UI; isForceRunAfter: reopen the app when done.
  autoUpdater.quitAndInstall(true, true)
}
