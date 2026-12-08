import { useEffect, useState } from 'react'
import type { Catalog, UpdateState } from '../../../shared/types'

export interface MainEvents {
  catalog: Catalog | null
  /** A line about something done on its own, e.g. auto-archive. */
  notice: string | null
  setNotice: (notice: string | null) => void
  /** An update waits for the working chats to finish. */
  installPending: boolean
  update: UpdateState | null
}

/** What the main process tells the window on its own: catalog, notices, updates. */
export function useMainEvents(): MainEvents {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [installPending, setInstallPending] = useState(false)
  const [update, setUpdate] = useState<UpdateState | null>(null)

  useEffect(() => window.api.onNotice(setNotice), [])
  useEffect(() => {
    window.api.getCatalog().then((c) => c && setCatalog(c))
    return window.api.onCatalog(setCatalog)
  }, [])
  useEffect(() => window.api.onInstallPending(setInstallPending), [])
  useEffect(() => window.api.onUpdate(setUpdate), [])

  return { catalog, notice, setNotice, installPending, update }
}
