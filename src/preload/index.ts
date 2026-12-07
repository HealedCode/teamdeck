import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { DeckApi, TabEvent, UpdateState } from '../shared/types'

const api: DeckApi = {
  appVersion: () => ipcRenderer.invoke('app:version'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
  onUpdate: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, state: UpdateState): void => listener(state)
    ipcRenderer.on('app:update', handler)
    return () => ipcRenderer.removeListener('app:update', handler)
  },
  proxyStatus: () => ipcRenderer.invoke('proxy:status'),
  openDashboard: () => ipcRenderer.invoke('proxy:dashboard'),
  listProjects: () => ipcRenderer.invoke('projects:list'),
  listSessions: (dir) => ipcRenderer.invoke('sessions:list', dir),
  history: (sessionId, dir) => ipcRenderer.invoke('sessions:history', sessionId, dir),
  startTab: (args) => ipcRenderer.invoke('tab:start', args),
  send: (tabId, text, images) => ipcRenderer.invoke('tab:send', tabId, text, images),
  interrupt: (tabId) => ipcRenderer.invoke('tab:interrupt', tabId),
  closeTab: (tabId) => ipcRenderer.invoke('tab:close', tabId),
  respondPermission: (tabId, requestId, decision) => ipcRenderer.invoke('tab:permission', tabId, requestId, decision),
  setMode: (tabId, mode) => ipcRenderer.invoke('tab:mode', tabId, mode),
  captureScreenshot: () => ipcRenderer.invoke('screenshot:capture'),
  onTabEvent: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, tabId: string, event: TabEvent): void => listener(tabId, event)
    ipcRenderer.on('tab:event', handler)
    return () => ipcRenderer.removeListener('tab:event', handler)
  },
  pathForFile: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('api', api)
