import { execFile } from 'child_process'
import { readdir, stat } from 'fs/promises'
import { join, relative } from 'path'

/**
 * Files of a project for the "@" picker (U25). git's own list when the folder is a repository
 * (it skips ignored files); otherwise a bounded walk that skips build and dependency folders.
 */

const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  'build',
  'bin',
  'obj',
  '.next',
  '.venv',
  '__pycache__',
  '.idea',
  '.vs'
])
const MAX_FILES = 20_000
const TTL = 60_000

const cache = new Map<string, { at: number; files: Promise<string[]> }>()

function gitFiles(dir: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      // No fsmonitor: in an untrusted repository it could run a command of its config.
      [
        '-c',
        'core.fsmonitor=false',
        '-C',
        dir,
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard'
      ],
      { maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 10_000 },
      (err, stdout) => resolve(err ? null : stdout.split('\n').filter(Boolean).slice(0, MAX_FILES))
    )
  })
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  const queue = [dir]
  while (queue.length && out.length < MAX_FILES) {
    const current = queue.shift()!
    let entries: import('fs').Dirent[]
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.github') continue
      const path = join(current, e.name)
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) queue.push(path)
      } else if (e.isFile()) out.push(relative(dir, path).replace(/\\/g, '/'))
    }
  }
  return out
}

function filesOf(dir: string): Promise<string[]> {
  const hit = cache.get(dir)
  if (hit && Date.now() - hit.at < TTL) return hit.files
  const files = (async () => (await gitFiles(dir)) ?? (await walk(dir)))()
  cache.set(dir, { at: Date.now(), files })
  return files
}

/** Up to 30 paths, relative with "/", that contain every word of the query; names first. */
export async function findFiles(dir: string, query: string): Promise<string[]> {
  try {
    if (!(await stat(dir)).isDirectory()) return []
  } catch {
    return []
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const files = await filesOf(dir)
  if (!words.length) return files.slice(0, 30)
  const scored: [number, string][] = []
  for (const f of files) {
    const lower = f.toLowerCase()
    if (!words.every((w) => lower.includes(w))) continue
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    const last = words[words.length - 1]
    const score = (name.startsWith(last) ? 0 : name.includes(last) ? 1 : 2) * 1000 + f.length
    scored.push([score, f])
  }
  return scored
    .sort((a, b) => a[0] - b[0])
    .slice(0, 30)
    .map(([, f]) => f)
}
