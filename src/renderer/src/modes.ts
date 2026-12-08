import type { Effort, PermissionMode } from '../../shared/types'

export const MODES: { value: PermissionMode; label: string; hint: string }[] = [
  { value: 'default', label: 'Ask', hint: 'Ask before edits and commands' },
  { value: 'acceptEdits', label: 'Accept edits', hint: 'Edit files freely, ask before commands' },
  { value: 'auto', label: 'Auto', hint: 'Claude Code decides what is safe to run' },
  { value: 'plan', label: 'Plan', hint: 'Read and plan only, no changes' },
  { value: 'bypassPermissions', label: 'Bypass', hint: 'Never ask. Anything runs.' }
]

export const EFFORTS: Effort[] = ['', 'low', 'medium', 'high', 'xhigh', 'max']
