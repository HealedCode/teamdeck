/**
 * Links in chat text may point anywhere (Claude, web pages, old transcripts). Only web, mail and
 * in-page links stay links; anything else (file:, UNC paths, relative paths) becomes plain text.
 */
export function safeHref(url: string | undefined | null): string | undefined {
  if (!url) return undefined
  if (url.startsWith('#')) return url
  return /^(https?:|mailto:)/i.test(url.trim()) ? url : undefined
}
