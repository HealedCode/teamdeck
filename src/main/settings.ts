import { app } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { MainSettings } from '../shared/types'

/** Settings the main process needs; chat defaults (model, mode) live in the renderer. */
const DEFAULTS: MainSettings = { notifications: true, agentModel: '' }

const file = (): string => join(app.getPath('userData'), 'settings.json')

let cache: MainSettings | null = null

export function getSettings(): MainSettings {
  if (cache) return cache
  try {
    cache = { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache!
}

export function setSettings(patch: Partial<MainSettings>): MainSettings {
  cache = { ...getSettings(), ...patch }
  writeFileSync(file(), JSON.stringify(cache, null, 2))
  return cache
}
