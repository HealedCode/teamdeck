import type { AccountView, ProxyStatus } from '../shared/types'
import { getSettings } from './settings'

// teamclaude listens on loopback by default; loopback callers need no key and get operator
// rights. The address can be changed in Settings (O3).
export const proxyUrl = (): string =>
  (getSettings().proxyUrl || 'http://127.0.0.1:3456').replace(/\/+$/, '')
export const dashboardUrl = (): string => `${proxyUrl()}/teamclaude/dashboard`

/* eslint-disable @typescript-eslint/no-explicit-any */
function toAccount(a: any, current: string | null): AccountView {
  const q = a.quota ?? {}
  return {
    name: String(a.name),
    current: a.name === current,
    disabled: !!a.disabled,
    unavailable: a.unavailable ?? null,
    weekly: typeof q.unified7d === 'number' ? q.unified7d : null,
    weeklyReset: typeof q.unified7dReset === 'number' ? q.unified7dReset : null,
    session5h: typeof q.unified5h === 'number' ? q.unified5h : null,
    session5hReset: typeof q.unified5hReset === 'number' ? q.unified5hReset : null,
    requests: a.usage?.totalRequests ?? 0
  }
}

export async function getProxyStatus(): Promise<ProxyStatus> {
  try {
    const res = await fetch(`${proxyUrl()}/teamclaude/status`, {
      signal: AbortSignal.timeout(2500)
    })
    if (!res.ok) return { online: false, error: `teamclaude answered HTTP ${res.status}` }
    const s: any = await res.json()
    const current: string | null = s.currentAccount ?? null
    return {
      online: true,
      version: s.server?.version ?? null,
      currentAccount: current,
      activeSessions: s.sessions?.active ?? 0,
      accounts: Array.isArray(s.accounts) ? s.accounts.map((a: any) => toAccount(a, current)) : []
    }
  } catch (err) {
    return { online: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Environment for a Claude Code process that must bill only through the teamclaude pool.
 * An API key in the environment would make Claude Code use pay-per-token billing, so every
 * credential variable is removed; the proxy puts the subscription token on each request.
 */
export function proxiedEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
  for (const k of [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    // Base-URL mode replaces teamclaude's MITM mode; drop the forward-proxy variables so
    // the two do not stack when the app itself was started from a proxied shell.
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'https_proxy',
    'http_proxy',
    'NODE_EXTRA_CA_CERTS'
  ]) {
    delete env[k]
  }
  env.ANTHROPIC_BASE_URL = proxyUrl()
  return env
}
