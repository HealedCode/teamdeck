import { app, shell, BrowserWindow, dialog, ipcMain, Notification } from 'electron'
import { basename, join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type {
  ChatRef,
  Effort,
  ImageAttachment,
  PermissionDecision,
  PermissionReply,
  MainSettings,
  PermissionMode,
  StartTabArgs,
  TabEvent
} from '../shared/types'
import { captureScreenshot } from './screenshot'
import { listChats, searchChats, warmChatCache } from './chats'
import { deleteChat, moveChat, renameChat } from './chatFiles'
import { getSettings, setSettings } from './settings'
import { addProject, listProjects, removeProject } from './projects'
import { DASHBOARD_URL, getProxyStatus, proxiedEnv } from './proxy'
import { SessionManager, claudeExecutable, fork, history, summaries } from './sessions'
import { getCatalog, onCatalog, probeCatalog } from './catalog'
import { checkOnFocus, installUpdate, startUpdater } from './updater'

// A dev build runs beside the installed app; separate data keeps their storage locks apart.
if (is.dev) app.setPath('userData', `${app.getPath('userData')}-dev`)

let mainWindow: BrowserWindow | null = null

const sessions = new SessionManager((tabId: string, event: TabEvent) => {
  mainWindow?.webContents.send('tab:event', tabId, event)
  notifyIfAway(tabId, event)
})

/** Tabs that were working, so a later "idle" means a finished turn. */
const working = new Set<string>()

/**
 * A desktop notification when Claude finishes or needs a decision while the window is not
 * in front. Clicking it brings the window back on that tab.
 */
function notifyIfAway(tabId: string, event: TabEvent): void {
  if (event.type === 'status' && event.status === 'running') working.add(tabId)
  const finished = event.type === 'status' && event.status !== 'running' && working.delete(tabId)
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
    backgroundColor: '#14161a',
    autoHideMenuBar: true,
    // No system title bar: the app draws its own top row and the window buttons sit on it.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1a1d22', symbolColor: '#8b929c', height: 40 },
    // macOS: centre the traffic lights in the same 40px row.
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 13 } } : {}),
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))
  mainWindow.on('focus', () => checkOnFocus())

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:install-update', () => installUpdate())
  ipcMain.handle('proxy:status', () => getProxyStatus())
  ipcMain.handle('proxy:dashboard', () => shell.openExternal(DASHBOARD_URL))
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
  ipcMain.handle('sessions:list', (_e, dir: string, all?: boolean) => summaries(dir, all))
  ipcMain.handle('chats:search', (_e, query: string, inMessages: boolean) =>
    searchChats(query, inMessages)
  )
  ipcMain.handle('sessions:history', (_e, sessionId: string, dir: string) =>
    history(sessionId, dir)
  )
  ipcMain.handle('chats:all', () => listChats())
  ipcMain.handle('tab:start', async (_e, args: StartTabArgs) => {
    // Never start Claude Code outside the pool: without the proxy it would bill elsewhere.
    const status = await getProxyStatus()
    if (!status.online)
      throw new Error(
        `teamclaude is not running (${status.error}). Start it with: teamclaude server`
      )
    return { tabId: sessions.start(args) }
  })
  ipcMain.handle(
    'tab:send',
    (_e, tabId: string, text: string, images: ImageAttachment[], refs: ChatRef[]) =>
      sessions.send(tabId, text, images, refs ?? [])
  )
  ipcMain.handle('tab:interrupt', (_e, tabId: string) => sessions.interrupt(tabId))
  ipcMain.handle('tab:close', (_e, tabId: string) => sessions.close(tabId))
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
  ipcMain.handle('chats:delete', (_e, sessionId: string, dir: string) => {
    if (sessions.isOpen(sessionId)) throw new Error('Close this chat first.')
    return deleteChat(sessionId, dir)
  })
  ipcMain.handle('chats:move', (_e, sessionId: string, fromDir: string, toDir: string) => {
    if (sessions.isOpen(sessionId)) throw new Error('Close this chat first.')
    return moveChat(sessionId, fromDir, toDir)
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
  ipcMain.handle('sessions:fork', (_e, sessionId: string, dir: string, upToUuid?: string) =>
    fork(sessionId, dir, upToUuid)
  )
  ipcMain.handle('tab:model', (_e, tabId: string, model: string) => sessions.setModel(tabId, model))
  ipcMain.handle('tab:effort', (_e, tabId: string, effort: Effort) =>
    sessions.setEffort(tabId, effort)
  )
  ipcMain.handle('catalog:get', () => getCatalog())
  ipcMain.handle('screenshot:capture', () => captureScreenshot())
}

app.whenReady().then(() => {
  // Must match electron-builder's appId: Windows ties notifications to the Start menu shortcut's id.
  electronApp.setAppUserModelId('dev.teamdeck.app')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  registerIpc()
  createWindow()
  startUpdater((state) => mainWindow?.webContents.send('app:update', state))
  onCatalog((catalog) => mainWindow?.webContents.send('catalog', catalog))
  setTimeout(() => void warmChatCache().catch(() => {}), 15_000)
  // Fill the model menu and "/" hints before the first chat; only through the pool.
  void getProxyStatus().then((s) => {
    if (s.online) void probeCatalog(proxiedEnv(), claudeExecutable())
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => sessions.closeAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
