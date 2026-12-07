import { app, shell, BrowserWindow, ipcMain } from 'electron'
import { basename, join } from 'path'
import { homedir } from 'os'
import { readdir } from 'fs/promises'
import { existsSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import type {
  ImageAttachment,
  PermissionDecision,
  PermissionMode,
  ProjectInfo,
  StartTabArgs,
  TabEvent
} from '../shared/types'
import { captureScreenshot } from './screenshot'
import { DASHBOARD_URL, getProxyStatus } from './proxy'
import { SessionManager, history, summaries } from './sessions'
import { installUpdate, startUpdater } from './updater'

// The folder whose subfolders are listed as projects: TEAMDECK_ROOT, else the first
// common projects folder that exists, else the home folder.
const PROJECTS_ROOT =
  process.env.TEAMDECK_ROOT ||
  ['RiderProjects', 'projects', 'Projects', 'source/repos', 'code', 'dev']
    .map((d) => join(homedir(), d))
    .find((d) => existsSync(d)) ||
  homedir()

let mainWindow: BrowserWindow | null = null

const sessions = new SessionManager((tabId: string, event: TabEvent) => {
  mainWindow?.webContents.send('tab:event', tabId, event)
})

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
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))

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

async function listProjects(): Promise<ProjectInfo[]> {
  const entries = await readdir(PROJECTS_ROOT, { withFileTypes: true }).catch(() => [])
  const projects = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => ({ name: e.name, path: join(PROJECTS_ROOT, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return [{ name: basename(PROJECTS_ROOT), path: PROJECTS_ROOT }, ...projects, { name: '~ home', path: homedir() }]
}

function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:install-update', () => installUpdate())
  ipcMain.handle('proxy:status', () => getProxyStatus())
  ipcMain.handle('proxy:dashboard', () => shell.openExternal(DASHBOARD_URL))
  ipcMain.handle('projects:list', () => listProjects())
  ipcMain.handle('sessions:list', (_e, dir: string) => summaries(dir))
  ipcMain.handle('sessions:history', (_e, sessionId: string, dir: string) => history(sessionId, dir))
  ipcMain.handle('tab:start', async (_e, args: StartTabArgs) => {
    // Never start Claude Code outside the pool: without the proxy it would bill elsewhere.
    const status = await getProxyStatus()
    if (!status.online) throw new Error(`teamclaude is not running (${status.error}). Start it with: teamclaude server`)
    return { tabId: sessions.start(args) }
  })
  ipcMain.handle('tab:send', (_e, tabId: string, text: string, images: ImageAttachment[]) => sessions.send(tabId, text, images))
  ipcMain.handle('tab:interrupt', (_e, tabId: string) => sessions.interrupt(tabId))
  ipcMain.handle('tab:close', (_e, tabId: string) => sessions.close(tabId))
  ipcMain.handle('tab:permission', (_e, tabId: string, requestId: string, decision: PermissionDecision) =>
    sessions.respond(tabId, requestId, decision)
  )
  ipcMain.handle('tab:mode', (_e, tabId: string, mode: PermissionMode) => sessions.setMode(tabId, mode))
  ipcMain.handle('screenshot:capture', () => captureScreenshot())
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('dev.teamdeck')
  app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
  registerIpc()
  createWindow()
  startUpdater((state) => mainWindow?.webContents.send('app:update', state))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => sessions.closeAll())

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
