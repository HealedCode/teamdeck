import { app, shell, BrowserWindow, clipboard, dialog, ipcMain, Menu, Notification } from 'electron'
import { basename, join } from 'path'
import { statSync } from 'fs'
import { homedir } from 'os'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type {
  ChatRef,
  Delivery,
  Effort,
  ImageAttachment,
  PermissionDecision,
  PermissionReply,
  SavedTabs,
  MainSettings,
  PermissionMode,
  StartTabArgs,
  TabEvent
} from '../shared/types'
import { captureScreenshot } from './screenshot'
import { listChats, searchChats, warmChatCache } from './chats'
import { moveChat, renameChat } from './chatFiles'
import { getSettings, setSettings } from './settings'
import {
  autoArchive,
  autoTrash,
  getClaudeCleanup,
  projectChats,
  setClaudeCleanup,
  trash,
  usage
} from './chatStore'
import { markFork, setArchived, setPinned } from './chatMeta'
import { forgetPaths } from './chatStats'
import { projectSetup } from './projectSetup'
import { isSafeExternal } from './safeLinks'
import { folderTrust, trustFolder } from './folderTrust'
import { findFiles } from './projectFiles'
import {
  addNote,
  deleteNote,
  memoryNotes,
  memoryPlaces,
  readClaudeMd,
  saveClaudeMd,
  saveNote
} from './memory'
import { invalidateSessions, onSessionsChanged, watchSessions } from './sessionIndex'
import { captureMainLogs, log, logDir, tailLog } from './log'
import { readJson, writeJson } from './fileStore'
import { addProject, listProjects, removeProject } from './projects'
import { dashboardUrl, getProxyStatus } from './proxy'
import { checkConnection, connectionEnv, hasApiKey, setApiKey } from './connection'
import { SessionManager, claudeExecutable, fork, history } from './sessions'
import { getCatalog, onCatalog, probeCatalog } from './catalog'
import { checkOnFocus, installUpdate, startUpdater } from './updater'

// A dev build runs beside the installed app; separate data keeps their storage locks apart.
// Tests run on a throwaway data folder (TEAMDECK_USER_DATA); dev builds keep their own.
if (process.env.TEAMDECK_USER_DATA) app.setPath('userData', process.env.TEAMDECK_USER_DATA)
else if (is.dev) app.setPath('userData', `${app.getPath('userData')}-dev`)

// One copy per data folder (review 2, 5): two would restore the same tabs and write the same
// chats and settings. A second start brings the first window forward instead.
const firstInstance = app.requestSingleInstanceLock()
if (!firstInstance) app.quit()
app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

let mainWindow: BrowserWindow | null = null
/** Zooms the window; set once it exists. */
let zoomBy: (step: 'in' | 'out' | 'reset') => void = () => {}

const sessions = new SessionManager((tabId: string, event: TabEvent) => {
  mainWindow?.webContents.send('tab:event', tabId, event)
  notifyIfAway(tabId, event)
  // A background agent or command finishing may be what a waiting update install needs.
  if (event.type === 'agent' && event.patch.status && event.patch.status !== 'running')
    afterStatus()
})

/** Tabs that were working, so a later "idle" means a finished turn. */
const working = new Set<string>()

/** Set when the person agreed to stop working chats: the window may close, the update may install. */
let quitting = false
/** "Install when chats finish" was chosen; installs as soon as no tab works. */
let installWhenIdle = false

function installNow(): void {
  quitting = true
  installUpdate()
}

/** Restart to update, but never in the middle of a working chat without asking. */
async function requestInstall(): Promise<void> {
  if (working.size === 0 && !sessions.anyBackground()) return installNow()
  ask('install')
}

/** Questions waiting for the window's answer; a second click does not stack another. */
const asking = new Set<string>()
function ask(kind: 'quit' | 'install'): void {
  if (!mainWindow || asking.has(kind)) return
  asking.add(kind)
  mainWindow.webContents.send('app:ask', { kind, count: working.size })
}

/**
 * O9: after an update, the release notes of the new version, once. A first install only
 * remembers the version.
 */
async function showWhatsNew(): Promise<void> {
  const version = app.getVersion()
  const seen = getSettings().seenVersion
  if (seen === version || !app.isPackaged) return
  setSettings({ seenVersion: version })
  if (!seen) return
  try {
    const res = await fetch(
      `https://api.github.com/repos/HealedCode/teamdeck/releases/tags/v${version}`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TeamDeck' },
        signal: AbortSignal.timeout(8000)
      }
    )
    if (!res.ok) return
    const notes = String(((await res.json()) as { body?: string }).body ?? '').trim()
    if (notes) mainWindow?.webContents.send('app:whats-new', { version, notes })
  } catch {
    // No network: nothing to show.
  }
}

/** The window's answer to a question asked with "app:ask". */
function onAnswer(kind: string, choice: string): void {
  asking.delete(kind)
  if (kind === 'install') {
    if (choice === 'now') installNow()
    if (choice === 'wait') {
      installWhenIdle = true
      mainWindow?.webContents.send('app:install-pending', true)
    }
  }
  if (kind === 'quit' && choice === 'quit' && mainWindow) {
    quitting = true
    mainWindow.close()
  }
}

function afterStatus(): void {
  // Background agents and commands count as work too (review 2, 10). A short wait lets the
  // window save unsent text before the app restarts.
  if (!installWhenIdle || working.size || sessions.anyBackground()) return
  installWhenIdle = false
  setTimeout(installNow, 1500)
}

/**
 * A desktop notification when Claude finishes or needs a decision while the window is not
 * in front. Clicking it brings the window back on that tab.
 */
function notifyIfAway(tabId: string, event: TabEvent): void {
  if (event.type === 'status' && event.status === 'running') working.add(tabId)
  const finished = event.type === 'status' && event.status !== 'running' && working.delete(tabId)
  if (event.type === 'status') afterStatus()
  const asks = event.type === 'permission'
  if (!(finished || asks) || !mainWindow || mainWindow.isFocused() || !Notification.isSupported())
    return
  if (!getSettings().notifications) return
  const project = basename(sessions.cwdOf(tabId) ?? '') || 'TeamDeck'
  const note = new Notification(
    asks
      ? {
          title: `Claude needs your OK · ${project}`,
          body: `Wants to use ${event.request.toolName}`
        }
      : {
          title: `Claude finished · ${project}`,
          body:
            event.type === 'status' && event.status === 'error'
              ? 'The chat stopped with an error.'
              : 'Your chat is ready.'
        }
  )
  note.on('click', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    mainWindow.webContents.send('tab:activate', tabId)
  })
  note.show()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'TeamDeck',
    backgroundColor: '#1f1e1d',
    autoHideMenuBar: true,
    // No system title bar: the app draws its own top row and the window buttons sit on it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#262624', symbolColor: '#9b9994', height: 40 },
    // macOS: centre the traffic lights in the same 40px row.
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 13 } } : {}),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The preload uses only contextBridge, ipcRenderer and webUtils, which work sandboxed (Q10).
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.webContents.once('did-finish-load', () => void showWhatsNew())
  // Zoom (U7): Ctrl +, Ctrl −, Ctrl 0 and Ctrl+wheel; the level survives a restart.
  const setZoom = (factor: number): void => {
    const z = Math.min(1.5, Math.max(0.8, Math.round(factor * 10) / 10))
    mainWindow?.webContents.setZoomFactor(z)
    setSettings({ zoom: z })
  }
  mainWindow.webContents.on('did-finish-load', () => {
    const saved = getSettings().zoom || 1
    mainWindow?.webContents.setZoomFactor(Math.min(1.5, Math.max(0.8, saved)))
    // No pinch zoom either: only the app's own steps.
    void mainWindow?.webContents.setVisualZoomLevelLimits(1, 1)
  })
  // The keys come from the window (its shortcut handler), so they also work in tests.
  zoomBy = (step) => {
    const current = mainWindow?.webContents.getZoomFactor() ?? 1
    setZoom(step === 'reset' ? 1 : current + (step === 'in' ? 0.1 : -0.1))
  }
  mainWindow.webContents.on('zoom-changed', (_e, direction) => {
    const current = mainWindow?.webContents.getZoomFactor() ?? 1
    setZoom(current + (direction === 'in' ? 0.1 : -0.1))
  })
  mainWindow.on('closed', () => (mainWindow = null))
  // Closing the window while chats work asks first: quitting stops them mid-task.
  mainWindow.on('close', (e) => {
    if (quitting || working.size === 0 || !mainWindow) return
    // A window that cannot answer must still close.
    if (mainWindow.webContents.isCrashed()) return
    e.preventDefault()
    ask('quit')
  })
  // A reloaded window has lost any open question; ask again next time.
  mainWindow.webContents.on('did-start-loading', () => asking.clear())
  mainWindow.webContents.on('render-process-gone', (_e, details) =>
    log('error', 'window', `render process gone: ${details.reason}`)
  )
  mainWindow.on('focus', () => checkOnFocus())

  // Links never open inside the app and never open local or network files (review 2, 1–2):
  // only web and mail links go to the system browser or mail app.
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isSafeExternal(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const own = mainWindow?.webContents.getURL() ?? ''
    // The app's own page may reload itself (the dev server does); anything else is a link.
    if (url.split('#')[0] === own.split('#')[0]) return
    event.preventDefault()
    if (isSafeExternal(url)) void shell.openExternal(url)
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:install-update', () => requestInstall())
  ipcMain.handle('proxy:status', () => getProxyStatus())
  ipcMain.handle('proxy:dashboard', () => shell.openExternal(dashboardUrl()))
  ipcMain.handle('connection:check', () => checkConnection())
  ipcMain.handle('folder:trust-state', (_e, dir: string) => folderTrust(String(dir)))
  ipcMain.handle('folder:trust', (_e, dir: string) => trustFolder(String(dir)))
  // O5: one text a friend can send: no chat text, no account names.
  ipcMain.handle('app:diagnostics', async () => {
    const s = getSettings()
    const check = await checkConnection()
    return [
      `TeamDeck ${app.getVersion()} (${s.updateChannel})`,
      `System: ${process.platform} ${process.getSystemVersion()} ${process.arch}, Electron ${process.versions.electron}`,
      `Connection: ${s.connection} — ${check.ok ? 'ok' : 'not ready'}: ${check.text}`,
      '',
      'Last log lines:',
      tailLog(200)
        .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
        // Paths without the user's folder name.
        .split(homedir())
        .join('~')
        .split(homedir().replace(/\\/g, '/'))
        .join('~')
    ].join('\n')
  })
  ipcMain.handle('connection:has-key', () => hasApiKey())
  ipcMain.handle('connection:set-key', (_e, key: string) => setApiKey(String(key ?? '')))
  ipcMain.handle('projects:list', () => listProjects())
  ipcMain.handle('projects:open', async () => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, {
          title: 'Open a project folder',
          properties: ['openDirectory']
        })
      : await dialog.showOpenDialog({
          title: 'Open a project folder',
          properties: ['openDirectory']
        })
    const path = result.canceled ? undefined : result.filePaths[0]
    if (!path) return null
    await addProject(path)
    return path
  })
  ipcMain.handle('projects:remove', (_e, path: string) => removeProject(path))
  ipcMain.handle('sessions:list', (_e, dir: string) => projectChats(dir))
  ipcMain.handle(
    'chats:search',
    (_e, query: string, inMessages: boolean, includeHidden?: boolean) =>
      searchChats(query, inMessages, includeHidden)
  )
  ipcMain.handle('sessions:history', (_e, sessionId: string, dir: string, all?: boolean) =>
    history(sessionId, dir, all)
  )
  ipcMain.handle('chats:all', () => listChats())
  // Opening a tab only shows the chat: Claude Code starts with the first message, so the
  // connection is checked there.
  ipcMain.handle('tab:start', (_e, args: StartTabArgs) => ({ tabId: sessions.start(args) }))
  ipcMain.handle(
    'tab:send',
    async (
      _e,
      tabId: string,
      text: string,
      images: ImageAttachment[],
      refs: ChatRef[],
      delivery?: Delivery
    ) => {
      // Only with a working connection: in teamclaude mode never outside the pool, since
      // without the proxy Claude Code would bill elsewhere.
      const check = await checkConnection()
      if (!check.ok)
        throw new Error(`${check.text}${check.command ? ` Run: ${check.command}` : ''}`)
      // A folder with its own commands or environment runs only once the person allowed it.
      const cwd = sessions.cwdOf(tabId)
      if (cwd && (await folderTrust(cwd)).ask)
        throw new Error('This folder has its own Claude Code settings. Allow them first.')
      return sessions.send(tabId, text, images, refs ?? [], delivery)
    }
  )
  ipcMain.handle('tab:interrupt', (_e, tabId: string) => sessions.interrupt(tabId))
  ipcMain.handle('tab:close', (_e, tabId: string) => {
    working.delete(tabId)
    afterStatus()
    return sessions.close(tabId)
  })
  ipcMain.handle('tab:open-elsewhere', (_e, tabId: string) => sessions.openElsewhere(tabId))
  ipcMain.handle('tabs:load', () => readJson<SavedTabs>(tabsFile()))
  ipcMain.handle('tabs:save', (_e, tabs: SavedTabs) => writeJson(tabsFile(), tabs))
  ipcMain.on('log:error', (_e, source: string, message: string) =>
    log('error', String(source).slice(0, 40), String(message).slice(0, 4000))
  )
  ipcMain.handle('logs:open', () => shell.openPath(logDir()))
  ipcMain.on('app:answer', (_e, kind: string, choice: string) => onAnswer(kind, choice))
  ipcMain.handle(
    'tab:permission',
    (_e, tabId: string, requestId: string, decision: PermissionDecision, reply?: PermissionReply) =>
      sessions.respond(tabId, requestId, decision, reply)
  )
  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<MainSettings>) => setSettings(patch))
  ipcMain.handle('chats:rename', (_e, sessionId: string, dir: string, title: string) =>
    renameChat(sessionId, dir, title)
  )
  ipcMain.handle('chats:trash', (_e, ids: string[], force?: boolean) =>
    trash(ids, (id) => sessions.isOpen(id), {
      ownWrite: (id) => sessions.lastOwnWrite(id),
      // Only for one chat picked by name; a bulk clean-up never forces.
      force: !!force && ids.length === 1
    })
  )
  ipcMain.handle('chats:pin', (_e, sessionId: string, on: boolean) => {
    setPinned(sessionId, on)
    invalidateSessions()
  })
  ipcMain.handle('chats:archive', (_e, ids: string[], on: boolean) => {
    setArchived(ids, on)
    invalidateSessions()
  })
  ipcMain.handle('chats:usage', () => usage())
  ipcMain.handle('claude:cleanup:get', () => getClaudeCleanup())
  ipcMain.handle('claude:cleanup:set', (_e, days: number | null) => setClaudeCleanup(days))
  // Only folders open; anything else is shown in its folder, so a path from the window never runs a program.
  ipcMain.handle('folder:show', async (_e, path: string) => {
    try {
      if (statSync(String(path)).isDirectory()) return void (await shell.openPath(path))
    } catch {
      return
    }
    shell.showItemInFolder(path)
  })
  ipcMain.on('clipboard:write', (_e, text: string) => clipboard.writeText(String(text)))
  // The Windows title-bar buttons are drawn by the system: their colours follow the theme here.
  ipcMain.on('window:theme', (_e, theme: 'dark' | 'light') => {
    if (process.platform === 'darwin' || !mainWindow) return
    mainWindow.setTitleBarOverlay(
      theme === 'light'
        ? { color: '#f3f1ee', symbolColor: '#5b5f66' }
        : { color: '#262624', symbolColor: '#9b9994' }
    )
  })
  ipcMain.handle('chats:move', async (_e, sessionId: string, fromDir: string, toDir: string) => {
    if (sessions.isOpen(sessionId)) throw new Error('Close this chat first.')
    await moveChat(sessionId, fromDir, toDir)
    forgetPaths()
    invalidateSessions()
  })
  ipcMain.handle('folder:pick', async () => {
    const options = {
      title: 'Move the chat to this folder',
      properties: ['openDirectory' as const]
    }
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle('tab:mode', (_e, tabId: string, mode: PermissionMode) =>
    sessions.setMode(tabId, mode)
  )
  ipcMain.handle('tab:stop-agent', (_e, tabId: string, toolUseId: string) =>
    sessions.stopAgent(tabId, toolUseId)
  )
  ipcMain.handle('sessions:fork', async (_e, sessionId: string, dir: string, upToUuid?: string) => {
    const forked = await fork(sessionId, dir, upToUuid)
    sessions.markOwn(forked.sessionId)
    markFork(forked.sessionId)
    invalidateSessions()
    return forked
  })
  ipcMain.handle('tab:model', (_e, tabId: string, model: string) => sessions.setModel(tabId, model))
  ipcMain.handle('tab:effort', (_e, tabId: string, effort: Effort) =>
    sessions.setEffort(tabId, effort)
  )
  ipcMain.handle('catalog:get', () => getCatalog())
  ipcMain.on('window:zoom', (_e, step: 'in' | 'out' | 'reset') => zoomBy(step))
  ipcMain.handle('files:find', (_e, dir: string, query: string) => findFiles(dir, query))
  ipcMain.handle('memory:places', () => memoryPlaces())
  ipcMain.handle('memory:notes', (_e, key: string) => memoryNotes(key))
  ipcMain.handle('memory:save', (_e, key: string, file: string, text: string, openedAt: number) =>
    saveNote(key, file, text, openedAt)
  )
  ipcMain.handle('memory:add', (_e, key: string, note) => addNote(key, note))
  ipcMain.handle('memory:delete', (_e, key: string, file: string) => deleteNote(key, file))
  ipcMain.handle('claudemd:read', (_e, key: string) => readClaudeMd(key))
  ipcMain.handle('claudemd:save', (_e, key: string, text: string, openedAt: number) =>
    saveClaudeMd(key, text, openedAt)
  )
  ipcMain.handle('project:setup', (_e, dir: string, refresh?: boolean) =>
    projectSetup(dir, refresh)
  )
  // Text files open in their app; scripts and the rest are only shown, never run.
  ipcMain.handle('file:open', async (_e, path: string) => {
    if (/\.(md|json|txt|ya?ml|toml)$/i.test(path)) {
      const err = await shell.openPath(path)
      if (!err) return
    }
    shell.showItemInFolder(path)
  })
  ipcMain.handle('mcp:reload', (_e, tabId: string) => sessions.mcpReload(tabId))
  ipcMain.handle('mcp:login', (_e, tabId: string, name: string) =>
    sessions.mcpLogin(tabId, String(name))
  )
  ipcMain.handle('mcp:status', (_e, tabId: string, start?: boolean) =>
    sessions.mcpStatus(tabId, !!start)
  )
  ipcMain.handle('mcp:toggle', (_e, tabId: string, name: string, enabled: boolean) =>
    sessions.mcpToggle(tabId, name, enabled)
  )
  ipcMain.handle('mcp:reconnect', (_e, tabId: string, name: string) =>
    sessions.mcpReconnect(tabId, name)
  )
  ipcMain.handle('screenshot:capture', () => captureScreenshot())
}

const tabsFile = (): string => join(app.getPath('userData'), 'tabs.json')

captureMainLogs()

app.whenReady().then(() => {
  if (!firstInstance) return
  Menu.setApplicationMenu(null)
  // Must match electron-builder's appId: Windows ties notifications to the Start menu shortcut's id.
  electronApp.setAppUserModelId('dev.teamdeck.app')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  registerIpc()
  createWindow()
  startUpdater((state) => mainWindow?.webContents.send('app:update', state))
  watchSessions()
  onSessionsChanged(() => mainWindow?.webContents.send('chats:changed'))
  // Clean-up the person switched on in Settings: at start, then once a day.
  const housekeeping = async (): Promise<void> => {
    const { autoArchiveDays, autoTrashDays } = getSettings()
    const archived = await autoArchive(autoArchiveDays)
    if (archived)
      mainWindow?.webContents.send(
        'app:notice',
        `Archived ${archived} ${archived === 1 ? 'chat' : 'chats'} untouched for ${autoArchiveDays}+ days.`
      )
    const trashed = await autoTrash(autoTrashDays, (id) => sessions.isOpen(id))
    if (trashed?.trashed.length) {
      const mb = Math.round(trashed.freedBytes / 1048576)
      mainWindow?.webContents.send(
        'app:notice',
        `Moved ${trashed.trashed.length} old chats to the recycle bin (${mb} MB).`
      )
    }
  }
  setTimeout(() => void housekeeping().catch((err) => console.error('[housekeeping]', err)), 20_000)
  setInterval(
    () => void housekeeping().catch((err) => console.error('[housekeeping]', err)),
    24 * 60 * 60 * 1000
  )
  onCatalog((catalog) => mainWindow?.webContents.send('catalog', catalog))
  setTimeout(() => void warmChatCache().catch(() => {}), 15_000)
  // Fill the model menu and "/" hints before the first chat; only through the pool.
  void checkConnection().then((c) => {
    if (c.ok) void probeCatalog(connectionEnv(), claudeExecutable())
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => sessions.closeAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
