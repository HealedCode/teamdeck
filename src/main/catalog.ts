import { query } from '@anthropic-ai/claude-agent-sdk'
import type { Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { homedir } from 'os'
import type { Catalog } from '../shared/types'

/**
 * The models and slash commands Claude Code offers, for the model menu and the "/" hints.
 * Claude Code knows them, so the list is asked from it: from the first chat that starts,
 * or, at app start, from a Claude Code process that is started and closed without sending
 * anything (no message means no request to Anthropic).
 */

let current: Catalog | null = null
let listener: ((catalog: Catalog) => void) | null = null
let refreshing = false

export const getCatalog = (): Catalog | null => current

export function onCatalog(fn: (catalog: Catalog) => void): void {
  listener = fn
}

export async function refreshCatalog(q: Query): Promise<void> {
  if (refreshing) return
  refreshing = true
  try {
    const [models, commands] = await Promise.all([q.supportedModels(), q.supportedCommands()])
    current = {
      models: models.map((m) => ({
        value: m.value,
        displayName: m.displayName,
        description: m.description,
        effortLevels: m.supportsEffort ? (m.supportedEffortLevels ?? []) : []
      })),
      commands: commands
        .filter((c) => !c.name.startsWith('_'))
        .map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint }))
        .sort((a, b) => a.name.localeCompare(b.name))
    }
    listener?.(current)
  } catch {
    // Keep the previous list; the next chat that starts tries again.
  } finally {
    refreshing = false
  }
}

/** Asks a short-lived Claude Code process for the lists. */
export async function probeCatalog(
  env: Record<string, string>,
  executable: string | undefined
): Promise<void> {
  let release: () => void = () => {}
  const idle = new Promise<void>((resolve) => (release = resolve))
  // Streaming input that never sends a message: it only keeps the process open for the questions.
  // eslint-disable-next-line require-yield
  async function* nothing(): AsyncGenerator<SDKUserMessage> {
    await idle
  }
  const q = query({
    prompt: nothing(),
    options: {
      cwd: homedir(),
      env,
      pathToClaudeCodeExecutable: executable,
      settingSources: ['user']
    }
  })
  const timer = setTimeout(() => q.close(), 30_000)
  try {
    await refreshCatalog(q)
  } finally {
    clearTimeout(timer)
    release()
    q.close()
  }
}
