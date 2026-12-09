import { copyFileSync, existsSync, readFileSync } from 'fs'
import { rename, writeFile } from 'fs/promises'

/**
 * JSON files the app owns (settings, projects, tabs). Writes go to a temporary file that then
 * replaces the real one, so a crash mid-write never leaves broken JSON; writes to one file run
 * one after another.
 */

const queues = new Map<string, Promise<void>>()

export function writeJson(path: string, data: unknown): Promise<void> {
  const previous = queues.get(path) ?? Promise.resolve()
  const next = previous
    .catch(() => {})
    .then(async () => {
      const temp = `${path}.${process.pid}.tmp`
      await writeFile(temp, JSON.stringify(data, null, 2))
      await rename(temp, path)
    })
  queues.set(path, next)
  return next
}

/** The parsed file, or null when it is missing or unreadable. */
export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

/**
 * Like readJson, for a file the app will write back: a moment's lock (an antivirus scan, a
 * sync tool) is waited out, and a file that still cannot be read is copied aside before the
 * app starts over with defaults, so nothing is silently lost (review 2, 14).
 */
export function readOwnJson<T>(path: string): T | null {
  if (!existsSync(path)) return null
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as T
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') break
      const until = Date.now() + 100
      while (Date.now() < until) {
        // A short wait in a start-up path; only when the file is locked.
      }
    }
  }
  try {
    copyFileSync(path, `${path}.unreadable-${Date.now()}`)
  } catch {
    // Nothing more to keep.
  }
  return null
}
