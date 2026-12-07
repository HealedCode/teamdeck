import type { ImageAttachment } from '../../shared/types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One-line description of a tool call for its collapsed card. */
export function toolSummary(name: string, input: any): string {
  if (!input || typeof input !== 'object') return ''
  const pick =
    input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.url ?? input.query ?? input.description ?? input.prompt
  if (typeof pick === 'string') return pick.split('\n')[0].slice(0, 160)
  const first = Object.values(input).find((v) => typeof v === 'string') as string | undefined
  return first ? first.split('\n')[0].slice(0, 160) : name
}

export function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.slice(-2).join('/')
}

export function relativeTime(ms: number, now = Date.now()): string {
  const diff = ms - now
  const abs = Math.abs(diff)
  const min = Math.round(abs / 60000)
  const fmt = min < 60 ? `${min}m` : min < 48 * 60 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`
  return diff >= 0 ? `in ${fmt}` : `${fmt} ago`
}

const SUPPORTED = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const MAX_SIDE = 2000
const MAX_BASE64 = 4_500_000

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

function split(dataUrl: string): ImageAttachment {
  const [head, data] = dataUrl.split(',', 2)
  return { mediaType: head.slice(5, head.indexOf(';')), data }
}

/**
 * Read a pasted or dropped image, shrinking it when it is larger than the API takes
 * comfortably. Unsupported formats (bmp, tiff) are re-encoded as png.
 */
export async function toAttachment(blob: Blob): Promise<ImageAttachment> {
  const bitmap = await createImageBitmap(blob)
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  if (scale === 1 && SUPPORTED.has(blob.type) && blob.size * 1.37 < MAX_BASE64) {
    bitmap.close()
    return split(await readDataUrl(blob))
  }
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  let url = canvas.toDataURL('image/png')
  if (url.length > MAX_BASE64) url = canvas.toDataURL('image/jpeg', 0.85)
  return split(url)
}

export const imageSrc = (img: ImageAttachment): string => `data:${img.mediaType};base64,${img.data}`
