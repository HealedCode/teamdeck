import { useCallback, useEffect, useRef, useState } from 'react'
import type { Effort, MainSettings, PermissionMode } from '../../../shared/types'
import { EFFORTS, MODES } from '../modes'

/** Where older versions kept chat defaults; read once and handed to the main process. */
const OLD_KEYS = {
  mode: 'teamdeck.permissionMode',
  model: 'teamdeck.model',
  effort: 'teamdeck.effort',
  sidebar: 'teamdeck.sidebar'
}

/** Hands localStorage defaults of older versions to the main process, once. */
export async function loadSettings(): Promise<MainSettings> {
  const settings = await window.api.getSettings()
  if (settings.migrated) return settings
  const mode = localStorage.getItem(OLD_KEYS.mode) as PermissionMode | null
  const effort = localStorage.getItem(OLD_KEYS.effort) as Effort | null
  const next = await window.api.setSettings({
    migrated: true,
    ...(mode && MODES.some((m) => m.value === mode) ? { defaultMode: mode } : {}),
    ...(localStorage.getItem(OLD_KEYS.model)
      ? { defaultModel: localStorage.getItem(OLD_KEYS.model)! }
      : {}),
    ...(effort !== null && EFFORTS.includes(effort) ? { defaultEffort: effort } : {}),
    ...(localStorage.getItem(OLD_KEYS.sidebar)
      ? { sidebarOpen: localStorage.getItem(OLD_KEYS.sidebar) !== 'closed' }
      : {})
  })
  Object.values(OLD_KEYS).forEach((k) => localStorage.removeItem(k))
  return next
}

export interface SettingsApi {
  /** Null until loaded (the tab restore loads them first). */
  settings: MainSettings | null
  /** The same, readable from callbacks without waiting for a render. */
  settingsRef: React.RefObject<MainSettings | null>
  /** Takes freshly loaded settings, in state and in the ref at once. */
  adoptSettings: (loaded: MainSettings) => void
  saveSettings: (patch: Partial<MainSettings>) => void
}

/** The main process's settings, and the theme that follows them. */
export function useSettings(): SettingsApi {
  const [settings, setSettings] = useState<MainSettings | null>(null)
  const settingsRef = useRef<MainSettings | null>(null)
  useEffect(() => {
    settingsRef.current = settings
  })

  const adoptSettings = useCallback((loaded: MainSettings): void => {
    setSettings(loaded)
    settingsRef.current = loaded
  }, [])

  const saveSettings = (patch: Partial<MainSettings>): void => {
    void window.api.setSettings(patch).then(setSettings)
  }

  // Theme (U26): system, dark or light; the window frame follows.
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = (): void => {
      const choice = settings?.theme ?? 'system'
      const theme = choice === 'system' ? (media.matches ? 'light' : 'dark') : choice
      document.documentElement.dataset.theme = theme
      window.api.setWindowTheme(theme)
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings?.theme])

  return { settings, settingsRef, adoptSettings, saveSettings }
}
