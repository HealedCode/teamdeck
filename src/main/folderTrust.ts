import { readFileSync } from 'fs'
import { join, resolve } from 'path'
import { getSettings, setSettings } from './settings'
import { allSessions } from './sessionIndex'

/**
 * A folder's own Claude Code settings can run commands (hooks, a status line, an API key
 * helper), change the environment (even where requests go) and start MCP servers. Claude Code
 * asks before trusting a folder in the terminal; the SDK does not, so TeamDeck asks before the
 * first message in a folder that has such settings (review 2, 11). Folders already used with
 * Claude Code count as trusted.
 */

export interface FolderTrust {
  /** True when the person should be asked before Claude Code starts here. */
  ask: boolean
  /** What the folder's settings would do, in plain words. */
  details: string[]
}

const key = (dir: string): string => resolve(dir).toLowerCase()

/* eslint-disable @typescript-eslint/no-explicit-any */
function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function whatItDoes(dir: string): string[] {
  const details: string[] = []
  for (const name of ['settings.json', 'settings.local.json']) {
    const s = readJson(join(dir, '.claude', name))
    if (!s) continue
    const hooks = Object.values<any[]>(s.hooks ?? {}).reduce(
      (n, groups) => n + (groups ?? []).reduce((m, g) => m + (g?.hooks?.length ?? 0), 0),
      0
    )
    if (hooks)
      details.push(`${hooks} hook${hooks === 1 ? '' : 's'} that run commands (.claude/${name})`)
    const env = Object.keys(s.env ?? {})
    if (env.length)
      details.push(
        `environment variables: ${env.slice(0, 6).join(', ')}${env.length > 6 ? '…' : ''}`
      )
    if (s.statusLine?.command) details.push('a status line command')
    if (s.apiKeyHelper) details.push('an API key helper command')
  }
  const mcp = Object.keys(readJson(join(dir, '.mcp.json'))?.mcpServers ?? {})
  if (mcp.length) details.push(`MCP servers: ${mcp.slice(0, 6).join(', ')}`)
  return details
}

export async function folderTrust(dir: string): Promise<FolderTrust> {
  const details = whatItDoes(dir)
  if (!details.length) return { ask: false, details }
  const k = key(dir)
  if (getSettings().trustedFolders.some((f) => key(f) === k)) return { ask: false, details }
  // Claude Code already ran here before TeamDeck: the person chose this folder then.
  const used = (await allSessions()).some((s) => s.cwd && key(s.cwd) === k)
  if (used) {
    trustFolder(dir)
    return { ask: false, details }
  }
  return { ask: true, details }
}

export function trustFolder(dir: string): void {
  const list = getSettings().trustedFolders
  if (!list.some((f) => key(f) === key(dir))) setSettings({ trustedFolders: [...list, dir] })
}
