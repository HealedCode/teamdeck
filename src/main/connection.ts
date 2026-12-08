import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { ConnectionCheck } from '../shared/types'
import { getProxyStatus, proxiedEnv } from './proxy'
import { getSettings } from './settings'

/**
 * How Claude Code reaches Claude (O1): through the teamclaude pool, with the Claude Code
 * login already on this computer, or with an API key. The key is kept encrypted by the
 * system (safeStorage) in its own file, never in settings.json and never sent to the window.
 */

const CREDENTIAL_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'ANTHROPIC_BASE_URL'
]

const keyFile = (): string => join(app.getPath('userData'), 'api-key.bin')

function cleanEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  for (const k of CREDENTIAL_VARS) delete env[k]
  return env
}

export function hasApiKey(): boolean {
  return existsSync(keyFile())
}

/** Saves the key encrypted; an empty key removes it. */
export function setApiKey(key: string): void {
  const k = key.trim()
  if (!k) {
    rmSync(keyFile(), { force: true })
    return
  }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot encrypt the key.')
  writeFileSync(keyFile(), safeStorage.encryptString(k))
}

function apiKey(): string | null {
  try {
    return safeStorage.decryptString(readFileSync(keyFile()))
  } catch {
    return null
  }
}

/** Environment for a Claude Code process, by the chosen connection. */
export function connectionEnv(): Record<string, string> {
  const mode = getSettings().connection
  if (mode === 'teamclaude') return proxiedEnv()
  const env = cleanEnv()
  if (mode === 'apikey') {
    const key = apiKey()
    if (key) env.ANTHROPIC_API_KEY = key
  }
  return env
}

/** Whether chats can start now, and what to do if not. */
export async function checkConnection(): Promise<ConnectionCheck> {
  const mode = getSettings().connection
  if (mode === 'teamclaude') {
    const s = await getProxyStatus()
    return s.online
      ? { ok: true, text: `teamclaude is running with ${s.accounts.length} accounts.` }
      : {
          ok: false,
          text: `teamclaude is not running (${s.error}).`,
          command: 'teamclaude server'
        }
  }
  if (mode === 'apikey')
    return hasApiKey() && apiKey()
      ? { ok: true, text: 'An API key is saved. Usage is billed to that key.' }
      : { ok: false, text: 'No API key yet. Paste one in Settings.' }
  // Claude Code keeps its login in a file on Windows and Linux, in the keychain on macOS.
  const credentials = join(homedir(), '.claude', '.credentials.json')
  if (process.platform === 'darwin' || existsSync(credentials))
    return { ok: true, text: 'Using the Claude Code login on this computer.' }
  return {
    ok: false,
    text: 'Claude Code is not signed in on this computer. Sign in once in a terminal, then come back.',
    command: 'claude login'
  }
}
