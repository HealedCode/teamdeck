import { app } from 'electron'
import { join } from 'path'
import type { MainSettings, PermissionMode } from '../shared/types'
import { readOwnJson, writeJson } from './fileStore'

/**
 * All app settings in one file, userData/settings.json, with a format version. The renderer
 * used to keep chat defaults in localStorage; it hands them over once (see migrated).
 */

const DEFAULTS: MainSettings = {
  version: 1,
  migrated: false,
  notifications: true,
  agentModel: '',
  defaultModel: 'default',
  defaultEffort: '',
  defaultMode: 'acceptEdits',
  sidebarOpen: true,
  autoArchiveDays: 0,
  autoTrashDays: 0,
  sidebarView: 'projects',
  poolPanelOpen: true,
  theme: 'system',
  zoom: 1,
  sidebarWidth: 260,
  askBeforeAgents: false,
  agentLimit: 0,
  idleSleepMinutes: 30,
  chatTools: 'on',
  updateChannel: 'stable',
  promptSuggestions: true,
  trustedFolders: [],
  connection: 'teamclaude',
  proxyUrl: '',
  onboarded: false,
  seenVersion: '',
  projectsRoot: ''
}

/** Bypass never becomes the default for new chats: one slip would run every new chat unchecked. */
const safeMode = (mode: PermissionMode): PermissionMode =>
  mode === 'bypassPermissions' ? 'acceptEdits' : mode

const file = (): string => join(app.getPath('userData'), 'settings.json')

let cache: MainSettings | null = null

export function getSettings(): MainSettings {
  if (!cache) {
    const saved = readOwnJson<Partial<MainSettings>>(file()) ?? {}
    cache = { ...DEFAULTS, ...saved, version: 1 }
    // Someone who already used the app does not need the first-run guide (O2).
    if (Object.keys(saved).length && saved.onboarded === undefined) cache.onboarded = true
    cache.defaultMode = safeMode(cache.defaultMode)
  }
  return cache
}

export function setSettings(patch: Partial<MainSettings>): MainSettings {
  const next = { ...getSettings(), ...patch, version: 1 }
  next.defaultMode = safeMode(next.defaultMode)
  cache = next
  void writeJson(file(), next)
  return next
}
