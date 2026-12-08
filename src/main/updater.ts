import { app } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdateState } from '../shared/types'
import { getSettings } from './settings'

const { autoUpdater } = electronUpdater
const CHECK_EVERY_MS = 30 * 60 * 1000
/** A focus check is skipped when the last check was this recent. */
const FOCUS_GAP_MS = 5 * 60 * 1000

let started = false
let lastCheck = 0

function check(): void {
  lastCheck = Date.now()
  // The beta channel also takes prereleases (the weekly SDK updates); stable skips them (O4).
  autoUpdater.allowPrerelease = getSettings().updateChannel === 'beta'
  autoUpdater.checkForUpdates().catch((err) => console.error('[updater]', err?.message ?? err))
}

/** Called when the window gets focus: picks up a release without waiting for the timer. */
export function checkOnFocus(): void {
  if (started && Date.now() - lastCheck > FOCUS_GAP_MS) check()
}

/**
 * Checks GitHub Releases in the background and downloads new versions. The update
 * installs when the app quits, or at once if the person presses "Restart" in the UI.
 * Only runs in a packaged build: a dev build has no release to compare against.
 */
export function startUpdater(notify: (state: UpdateState) => void): void {
  // macOS installs updates only into a signed app, and the Mac build is not signed yet.
  if (!app.isPackaged || process.platform === 'darwin') return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('update-available', (info) =>
    notify({ status: 'downloading', version: info.version })
  )
  autoUpdater.on('update-downloaded', (info) => notify({ status: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => console.error('[updater]', err?.message ?? err))
  started = true
  check()
  setInterval(check, CHECK_EVERY_MS)
}

export function installUpdate(): void {
  // isSilent: no installer UI; isForceRunAfter: reopen the app when done.
  autoUpdater.quitAndInstall(true, true)
}
