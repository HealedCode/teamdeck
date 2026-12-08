import { useEffect, useState } from 'react'
import type { ProxyStatus } from '../../../shared/types'

const POLL_MS = 5000

/** The pool's status, asked for every few seconds; null until the first answer. */
export function useProxyStatus(): ProxyStatus | null {
  const [proxy, setProxy] = useState<ProxyStatus | null>(null)
  useEffect(() => {
    let alive = true
    const tick = (): void => {
      window.api.proxyStatus().then((s) => alive && setProxy(s))
    }
    tick()
    const timer = setInterval(tick, POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])
  return proxy
}
