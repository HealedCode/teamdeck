import { clipboard, shell } from 'electron'
import { createHash } from 'crypto'
import type { ImageAttachment } from '../shared/types'

const POLL_MS = 400
const TIMEOUT_MS = 60_000

/** The clipboard's PNG image, if it holds one. */
async function clipboardPng(): Promise<Buffer | null> {
  if (!(await clipboard.has('image/png'))) return null
  for (const item of await clipboard.read()) {
    if (item.types.includes('image/png')) {
      const blob = (await item.getType('image/png')) as Blob
      return Buffer.from(await blob.arrayBuffer())
    }
  }
  return null
}

const digest = (buf: Buffer | null): string | null =>
  buf ? createHash('sha1').update(buf).digest('hex') : null

/**
 * Opens the Windows snipping overlay (the same as Win+Shift+S) and waits for the snip to
 * land on the clipboard. Resolves with the image, or null if nothing new arrives in time
 * (the person pressed Esc). The clipboard is only read, never cleared.
 */
export async function captureScreenshot(): Promise<ImageAttachment | null> {
  if (process.platform !== 'win32') return null
  const before = digest(await clipboardPng())
  await shell.openExternal('ms-screenclip:')
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    const png = await clipboardPng()
    if (png && digest(png) !== before)
      return { mediaType: 'image/png', data: png.toString('base64') }
  }
  return null
}
