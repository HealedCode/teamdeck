import { diffLines } from 'diff'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A path relative to the project folder when it is inside it. */
export function relPath(path: string, cwd?: string): string {
  if (!cwd || !path) return path
  const p = path.replace(/\\/g, '/')
  const c = cwd.replace(/\\/g, '/').replace(/\/$/, '')
  return p.toLowerCase().startsWith(c.toLowerCase() + '/') ? p.slice(c.length + 1) : path
}

const CONTEXT = 3
export const MAX_LINES = 600

export interface DiffLine {
  kind: 'add' | 'del' | 'same' | 'gap'
  text: string
}

/** Line diff with a few unchanged lines around each change; long unchanged runs fold. */
export function diffRows(
  before: string,
  after: string
): { rows: DiffLine[]; added: number; removed: number } {
  const rows: DiffLine[] = []
  let added = 0
  let removed = 0
  for (const part of diffLines(before, after)) {
    const lines = part.value.replace(/\n$/, '').split('\n')
    if (part.added) {
      added += lines.length
      rows.push(...lines.map((text) => ({ kind: 'add' as const, text })))
    } else if (part.removed) {
      removed += lines.length
      rows.push(...lines.map((text) => ({ kind: 'del' as const, text })))
    } else {
      rows.push(...lines.map((text) => ({ kind: 'same' as const, text })))
    }
  }
  // Keep CONTEXT unchanged lines next to a change; replace the rest of each run with a gap.
  const keep = rows.map(
    (r, i) =>
      r.kind !== 'same' ||
      rows.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((x) => x.kind !== 'same')
  )
  const out: DiffLine[] = []
  rows.forEach((r, i) => {
    if (keep[i]) out.push(r)
    else if (out[out.length - 1]?.kind !== 'gap') out.push({ kind: 'gap', text: '' })
  })
  return { rows: out, added, removed }
}

/** The changes an Edit, MultiEdit or Write makes: pairs of before/after text. */
export function edits(name: string, input: any): { before: string; after: string }[] | null {
  if (!input || typeof input.file_path !== 'string') return null
  if (name === 'Edit' && typeof input.old_string === 'string')
    return [{ before: input.old_string, after: input.new_string ?? '' }]
  if (name === 'MultiEdit' && Array.isArray(input.edits))
    return input.edits.map((e: any) => ({
      before: String(e.old_string ?? ''),
      after: String(e.new_string ?? '')
    }))
  if (name === 'Write' && typeof input.content === 'string')
    return [{ before: '', after: input.content }]
  return null
}

/** +added −removed over every change of an edit. */
export function editCounts(name: string, input: any): { added: number; removed: number } | null {
  const list = edits(name, input)
  if (!list) return null
  return list.reduce(
    (acc, e) => {
      const d = diffRows(e.before, e.after)
      return { added: acc.added + d.added, removed: acc.removed + d.removed }
    },
    { added: 0, removed: 0 }
  )
}
