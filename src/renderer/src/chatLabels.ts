import type { JunkReason } from '../../shared/types'

/** Short words for why a chat counts as clutter. */
export const JUNK_LABEL: Record<JunkReason, string> = {
  empty: 'no answer',
  short: 'short, old',
  service: 'no title',
  fork: 'unused fork'
}
