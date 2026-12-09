import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppQuestion, Catalog, DeckApi, TabEvent, UpdateState } from '../shared/types'

const api: DeckApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onUpdate: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, state: UpdateState): void => listener(state)
    ipcRenderer.on('app:update', handler)
    return () => ipcRenderer.removeListener('app:update', handler)
  },
  proxyStatus: () => ipcRenderer.invoke('proxy:status'),
  checkConnection: () => ipcRenderer.invoke('connection:check'),
  folderTrust: (dir) => ipcRenderer.invoke('folder:trust-state', dir),
  trustFolder: (dir) => ipcRenderer.invoke('folder:trust', dir),
  diagnostics: () => ipcRenderer.invoke('app:diagnostics'),
  onWhatsNew: (listener) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      info: { version: string; notes: string }
    ): void => listener(info)
    ipcRenderer.on('app:whats-new', handler)
    return () => ipcRenderer.removeListener('app:whats-new', handler)
  },
  hasApiKey: () => ipcRenderer.invoke('connection:has-key'),
  setApiKey: (key) => ipcRenderer.invoke('connection:set-key', key),
  openDashboard: () => ipcRenderer.invoke('proxy:dashboard'),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  openProject: () => ipcRenderer.invoke('projects:open'),
  removeProject: (path) => ipcRenderer.invoke('projects:remove', path),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  searchChats: (query, inMessages, includeHidden) =>
    ipcRenderer.invoke('chats:search', query, inMessages, includeHidden),
  history: (sessionId, dir, all) => ipcRenderer.invoke('sessions:history', sessionId, dir, all),
  listAllChats: () => ipcRenderer.invoke('chats:all'),
  startTab: (args) => ipcRenderer.invoke('tab:start', args),
  send: (tabId, text, images, refs, delivery) =>
    ipcRenderer.invoke('tab:send', tabId, text, images, refs, delivery),
  interrupt: (tabId) => ipcRenderer.invoke('tab:interrupt', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tab:close', tabId),
  respondPermission: (tabId, requestId, decision, reply) =>
    ipcRenderer.invoke('tab:permission', tabId, requestId, decision, reply),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  loadTabs: () => ipcRenderer.invoke('tabs:load'),
  saveTabs: (tabs) => ipcRenderer.invoke('tabs:save', tabs),
  logError: (source, message) => ipcRenderer.send('log:error', source, message),
  openLogs: () => ipcRenderer.invoke('logs:open'),
  chatOpenElsewhere: (tabId) => ipcRenderer.invoke('tab:open-elsewhere', tabId),
  onInstallPending: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, pending: boolean): void => listener(pending)
    ipcRenderer.on('app:install-pending', handler)
    return () => ipcRenderer.removeListener('app:install-pending', handler)
  },
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  renameChat: (sessionId, dir, title) => ipcRenderer.invoke('chats:rename', sessionId, dir, title),
  trashChats: (sessionIds, force) => ipcRenderer.invoke('chats:trash', sessionIds, force),
  setPinned: (sessionId, pinned) => ipcRenderer.invoke('chats:pin', sessionId, pinned),
  setArchived: (sessionIds, archived) => ipcRenderer.invoke('chats:archive', sessionIds, archived),
  chatUsage: () => ipcRenderer.invoke('chats:usage'),
  getClaudeCleanup: () => ipcRenderer.invoke('claude:cleanup:get'),
  setClaudeCleanup: (days) => ipcRenderer.invoke('claude:cleanup:set', days),
  showFolder: (path) => ipcRenderer.invoke('folder:show', path),
  setWindowTheme: (theme) => ipcRenderer.send('window:theme', theme),
  zoom: (step) => ipcRenderer.send('window:zoom', step),
  onAsk: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, q: AppQuestion): void => listener(q)
    ipcRenderer.on('app:ask', handler)
    return () => ipcRenderer.removeListener('app:ask', handler)
  },
  answer: (kind, choice) => ipcRenderer.send('app:answer', kind, choice),
  copyText: (text) => ipcRenderer.send('clipboard:write', text),
  onChatsChanged: (listener) => {
    const handler = (): void => listener()
    ipcRenderer.on('chats:changed', handler)
    return () => ipcRenderer.removeListener('chats:changed', handler)
  },
  onNotice: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, text: string): void => listener(text)
    ipcRenderer.on('app:notice', handler)
    return () => ipcRenderer.removeListener('app:notice', handler)
  },
  moveChat: (sessionId, fromDir, toDir) =>
    ipcRenderer.invoke('chats:move', sessionId, fromDir, toDir),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  setMode: (tabId, mode) => ipcRenderer.invoke('tab:mode', tabId, mode),
  stopAgent: (tabId, toolUseId) => ipcRenderer.invoke('tab:stop-agent', tabId, toolUseId),
  forkChat: (sessionId, dir, upToUuid) =>
    ipcRenderer.invoke('sessions:fork', sessionId, dir, upToUuid),
  onActivateTab: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, tabId: string): void => listener(tabId)
    ipcRenderer.on('tab:activate', handler)
    return () => ipcRenderer.removeListener('tab:activate', handler)
  },
  platform: process.platform,
  setModel: (tabId, model) => ipcRenderer.invoke('tab:model', tabId, model),
  setEffort: (tabId, effort) => ipcRenderer.invoke('tab:effort', tabId, effort),
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  mcpStatus: (tabId, start) => ipcRenderer.invoke('mcp:status', tabId, start),
  mcpToggle: (tabId, name, enabled) => ipcRenderer.invoke('mcp:toggle', tabId, name, enabled),
  mcpReconnect: (tabId, name) => ipcRenderer.invoke('mcp:reconnect', tabId, name),
  mcpReload: (tabId) => ipcRenderer.invoke('mcp:reload', tabId),
  mcpLogin: (tabId, name) => ipcRenderer.invoke('mcp:login', tabId, name),
  findFiles: (dir, query) => ipcRenderer.invoke('files:find', dir, query),
  memoryPlaces: () => ipcRenderer.invoke('memory:places'),
  memoryNotes: (key) => ipcRenderer.invoke('memory:notes', key),
  memorySave: (key, file, text, openedAt) =>
    ipcRenderer.invoke('memory:save', key, file, text, openedAt),
  memoryAdd: (key, note) => ipcRenderer.invoke('memory:add', key, note),
  memoryDelete: (key, file) => ipcRenderer.invoke('memory:delete', key, file),
  claudeMdRead: (key) => ipcRenderer.invoke('claudemd:read', key),
  claudeMdSave: (key, text, openedAt) => ipcRenderer.invoke('claudemd:save', key, text, openedAt),
  projectSetup: (dir, refresh) => ipcRenderer.invoke('project:setup', dir, refresh),
  openFile: (path) => ipcRenderer.invoke('file:open', path),
  onCatalog: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, catalog: Catalog): void => listener(catalog)
    ipcRenderer.on('catalog', handler)
    return () => ipcRenderer.removeListener('catalog', handler)
  },
  captureScreenshot: () => ipcRenderer.invoke('screenshot:capture'),
  onTabEvent: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, tabId: string, event: TabEvent): void =>
      listener(tabId, event)
    ipcRenderer.on('tab:event', handler)
    return () => ipcRenderer.removeListener('tab:event', handler)
  },
  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('api', api)
