import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'fs'
import { join } from 'path'

/**
 * A log file in userData/logs: errors and warnings from the main process and the window. A
 * packaged app has no console, so without this a failure leaves no trace. Chat text is never
 * logged.
 */

const MAX_BYTES = 2 * 1024 * 1024

export const logDir = (): string => join(app.getPath('userData'), 'logs')
const logFile = (): string => join(logDir(), 'teamdeck.log')

export function log(level: 'error' | 'warn' | 'info', source: string, message: string): void {
  try {
    if (!existsSync(logDir())) mkdirSync(logDir(), { recursive: true })
    const path = logFile()
    // One previous file is kept; the log never grows past twice the limit.
    if (existsSync(path) && statSync(path).size > MAX_BYTES) renameSync(path, `${path}.1`)
    appendFileSync(
      path,
      `${new Date().toISOString()} ${level.toUpperCase()} [${source}] ${message.replace(/\s+$/, '')}\n`
    )
  } catch {
    // Logging must never take the app down.
  }
}

const text = (args: unknown[]): string =>
  args
    .map((a) =>
      a instanceof Error ? (a.stack ?? a.message) : typeof a === 'string' ? a : JSON.stringify(a)
    )
    .join(' ')

/** Copies console errors and warnings of the main process, and its crashes, into the log. */
export function captureMainLogs(): void {
  const error = console.error.bind(console)
  const warn = console.warn.bind(console)
  console.error = (...args: unknown[]) => {
    log('error', 'main', text(args))
    error(...args)
  }
  console.warn = (...args: unknown[]) => {
    log('warn', 'main', text(args))
    warn(...args)
  }
  process.on('uncaughtException', (err) =>
    log('error', 'main', `uncaught: ${err.stack ?? err.message}`)
  )
  process.on('unhandledRejection', (reason) =>
    log('error', 'main', `unhandled rejection: ${text([reason])}`)
  )
}

/** The last lines of the log, for a diagnostics report. */
export function tailLog(lines = 200): string {
  try {
    return readFileSync(logFile(), 'utf8').split('\n').slice(-lines).join('\n')
  } catch {
    return ''
  }
}
