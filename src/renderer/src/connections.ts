import type { MainSettings } from '../../shared/types'

/** The ways TeamDeck can reach Claude (O1). */
export const CONNECTIONS: { value: MainSettings['connection']; label: string; hint: string }[] = [
  {
    value: 'teamclaude',
    label: 'teamclaude pool',
    hint: 'Several subscriptions through the local teamclaude proxy'
  },
  {
    value: 'login',
    label: 'Claude Code login',
    hint: 'The account Claude Code is signed in with on this computer'
  },
  { value: 'apikey', label: 'API key', hint: 'Billed per token to an Anthropic API key' }
]
