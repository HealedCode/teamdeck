import { useEffect } from 'react'

/** Errors in the window go to the log file (Q6). */
export function useWindowErrorLog(): void {
  useEffect(() => {
    const onError = (e: ErrorEvent): void =>
      window.api.logError('window', `${e.message} at ${e.filename}:${e.lineno}`)
    const onRejection = (e: PromiseRejectionEvent): void =>
      window.api.logError('window', `unhandled rejection: ${String(e.reason?.stack ?? e.reason)}`)
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])
}
