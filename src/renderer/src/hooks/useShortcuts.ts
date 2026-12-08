import { useEffect, useRef } from 'react'
import type { Action, TabState } from '../state'
import type { OpenTab } from './useTabs'

interface Options {
  tabs: TabState[]
  activeTabId: string | null
  dispatch: React.Dispatch<Action>
  openTab: OpenTab
  closeTab: (tabId: string) => void
  reopenClosed: () => void
}

/** The app's keyboard shortcuts: zoom, tabs, and reopening a closed tab. */
export function useShortcuts({
  tabs,
  activeTabId,
  dispatch,
  openTab,
  closeTab,
  reopenClosed
}: Options): void {
  // Tab shortcuts (U4): Ctrl+T new chat in this project, Ctrl+W close, Ctrl+Tab cycle, Ctrl+1…9.
  const shortcut = (e: KeyboardEvent): boolean => {
    if (!e.ctrlKey || e.altKey) return false
    // Zoom (U7): Ctrl +, Ctrl −, Ctrl 0.
    if (
      e.code === 'Equal' ||
      e.code === 'NumpadAdd' ||
      e.code === 'Minus' ||
      e.code === 'NumpadSubtract' ||
      e.code === 'Digit0' ||
      e.code === 'Numpad0'
    ) {
      window.api.zoom(
        e.code === 'Digit0' || e.code === 'Numpad0'
          ? 'reset'
          : e.code === 'Equal' || e.code === 'NumpadAdd'
            ? 'in'
            : 'out'
      )
      return true
    }
    const at = tabs.findIndex((t) => t.id === activeTabId)
    if (e.code === 'KeyT' && !e.shiftKey) {
      const cwd = tabs[at]?.cwd
      if (cwd) void openTab(cwd, `New · ${cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd}`)
      return true
    }
    if (e.code === 'KeyW' && !e.shiftKey) {
      if (tabs[at]) closeTab(tabs[at].id)
      return true
    }
    if (e.code === 'Tab' && tabs.length > 1) {
      const next = (at + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length
      dispatch({ type: 'activate', tabId: tabs[next].id })
      return true
    }
    const digit = /^Digit([1-9])$/.exec(e.code)
    if (digit && !e.shiftKey) {
      const n = Number(digit[1])
      const target = n === 9 ? tabs[tabs.length - 1] : tabs[n - 1]
      if (target) dispatch({ type: 'activate', tabId: target.id })
      return true
    }
    return false
  }
  const shortcutRef = useRef(shortcut)
  useEffect(() => {
    shortcutRef.current = shortcut
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (shortcutRef.current(e)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const reopenRef = useRef(reopenClosed)
  useEffect(() => {
    reopenRef.current = reopenClosed
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') {
        e.preventDefault()
        reopenRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
