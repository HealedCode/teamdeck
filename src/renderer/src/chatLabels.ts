import type { JunkReason } from '../../shared/types'

/** Drag-and-drop type of a chat row: { sessionId, dir, pinned, open }. */
export const CHAT_DRAG = 'application/x-teamdeck-chat'

/** Short words for why a chat counts as clutter. */
export const JUNK_LABEL: Record<JunkReason, string> = {
  empty: 'no answer',
  short: 'short, old',
  service: 'no title',
  fork: 'unused fork'
}
