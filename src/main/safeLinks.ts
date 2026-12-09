/**
 * Which links may leave the app (review 2, items 1–2). Text in chats comes from Claude, web
 * pages and old transcripts, so a link there must never open a local or network file or run a
 * program: only web and mail links go to the system, everything else is dropped.
 */
export function isSafeExternal(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:'
  } catch {
    return false
  }
}
