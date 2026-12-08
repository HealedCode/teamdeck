import { readFileSync } from 'fs'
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
