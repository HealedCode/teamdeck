import type { ChatItem, ImageAttachment } from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** One-line description of a tool call for its collapsed card. */
export function toolSummary(name: string, input: any): string {
  if (!input || typeof input !== 'object') return ''
  const pick =
    input.command ??
    input.file_path ??
    input.notebook_path ??
    input.pattern ??
    input.url ??
    input.query ??
    input.description ??
    input.prompt
  if (typeof pick === 'string') return pick.split('\n')[0].slice(0, 160)
  const first = Object.values(input).find((v) => typeof v === 'string') as string | undefined
  return first ? first.split('\n')[0].slice(0, 160) : name
}

let counter = 0
export const uid = (): string => `i${Date.now().toString(36)}${(counter++).toString(36)}`

const MAX_RESULT_CHARS = 20000

function resultText(content: any): string {
  let text: string
  if (typeof content === 'string') text = content
  else if (Array.isArray(content))
    text = content
      .map((b: any) => (b?.type === 'text' ? b.text : b?.type === 'image' ? '[image]' : ''))
      .join('\n')
  else text = content == null ? '' : JSON.stringify(content)
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n… (truncated)` : text
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

/** Terminal colour codes out, for showing command output as plain text. */
export const stripAnsi = (text: string): string => text.replace(ANSI, '')

/** What a transcript keeps of a slash command: the command the person typed, or its output. */
function slashCommand(text: string): ChatItem | null {
  const t = text.trimStart()
  const out = /^<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/.exec(t)
  if (out) {
    const body = stripAnsi(out[2]).trim()
    return body
      ? { kind: 'notice', id: uid(), text: body, tone: out[1] === 'stderr' ? 'warning' : 'command' }
      : null
  }
  const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(t)
  if (name) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(t)?.[1]?.trim()
    const cmd = name[1].trim()
    return {
      kind: 'user',
      id: uid(),
      text: `${cmd.startsWith('/') ? cmd : `/${cmd}`}${args ? ` ${args}` : ''}`,
      images: []
    }
  }
  return null
}

/** Tag of the text block that carries a chat attached with the @ picker. */
export const CHAT_REF_TAG = 'teamdeck-chat'

/** The title of an attached-chat block, or null when the text is not one. */
function chatRefTitle(text: string): string | null {
  if (!text.startsWith(`<${CHAT_REF_TAG} `)) return null
  const m = /title="([^"]*)"/.exec(text)
  return (m ? m[1] : 'chat')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
}

/** Text Claude Code injects into user turns that the person did not type. */
export function isInjected(text: string): boolean {
  const t = text.trimStart()
  return (
    t.startsWith('<system-reminder>') ||
    t.startsWith('<local-command-') ||
    t.startsWith('<command-') ||
    t.startsWith('<task-notification>') ||
    t.startsWith('<user-prompt-submit-hook>') ||
    t.startsWith('Caveat: The messages below')
  )
}

/**
 * Turn one API message (role + content) into chat rows. A tool_result becomes a
 * `tool` row carrying only the result; mergeItems folds it into its tool_use row.
 */
export function contentToItems(
  role: 'user' | 'assistant',
  content: any,
  uuid?: string
): ChatItem[] {
  const blocks: any[] =
    typeof content === 'string'
      ? [{ type: 'text', text: content }]
      : Array.isArray(content)
        ? content
        : []
  const out: ChatItem[] = []
  if (role === 'assistant') {
    for (const b of blocks) {
      if (b.type === 'text' && b.text?.trim())
        out.push({ kind: 'text', id: uid(), text: b.text, uuid })
      else if (b.type === 'tool_use')
        out.push({ kind: 'tool', id: b.id, name: b.name, input: b.input })
      // Thinking with text; models that keep it private send an empty block with a signature.
      else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim())
        out.push({ kind: 'thinking', id: uid(), text: b.thinking })
    }
    return out
  }
  const texts: string[] = []
  const images: ImageAttachment[] = []
  const refs: string[] = []
  for (const b of blocks) {
    const refTitle = b.type === 'text' && b.text ? chatRefTitle(b.text) : null
    const command = b.type === 'text' && b.text ? slashCommand(b.text) : null
    if (command) {
      out.push(command)
    } else if (refTitle !== null) {
      refs.push(refTitle)
    } else if (b.type === 'tool_result') {
      out.push({
        kind: 'tool',
        id: b.tool_use_id,
        name: '',
        input: undefined,
        result: resultText(b.content),
        isError: !!b.is_error
      })
    } else if (b.type === 'text' && b.text && !isInjected(b.text)) {
      texts.push(b.text)
    } else if (b.type === 'image' && b.source?.type === 'base64') {
      images.push({ mediaType: b.source.media_type, data: b.source.data })
    }
  }
  if (texts.length || images.length || refs.length)
    out.unshift({ kind: 'user', id: uid(), text: texts.join('\n'), images, refs })
  return out
}

/** Append rows, folding a result-only tool row into the tool_use row it answers. */
/**
 * A whole transcript's rows in one pass (review 2, 9). Same result as merging message by message
 * with mergeItems, but a tool result finds its call through a map instead of a scan, and the
 * list is not copied for every message, so a long chat opens quickly.
 */
export function buildItems(batches: ChatItem[][]): ChatItem[] {
  const out: ChatItem[] = []
  const toolAt = new Map<string, number>()
  for (const batch of batches) {
    for (const item of batch) {
      if (item.kind === 'tool') {
        const i = toolAt.get(item.id)
        if (i !== undefined) {
          const prev = out[i] as Extract<ChatItem, { kind: 'tool' }>
          out[i] = {
            ...prev,
            name: item.name || prev.name,
            input: item.input ?? prev.input,
            result: item.result ?? prev.result,
            isError: item.isError ?? prev.isError
          }
          continue
        }
        toolAt.set(item.id, out.length)
      }
      out.push(item)
    }
  }
  return out
}

export function mergeItems(existing: ChatItem[], incoming: ChatItem[]): ChatItem[] {
  const next = existing.slice()
  for (const item of incoming) {
    if (item.kind === 'tool') {
      const i = next.findIndex((x) => x.kind === 'tool' && x.id === item.id)
      if (i >= 0) {
        const prev = next[i] as Extract<ChatItem, { kind: 'tool' }>
        next[i] = {
          ...prev,
          name: item.name || prev.name,
          input: item.input ?? prev.input,
          result: item.result ?? prev.result,
          isError: item.isError ?? prev.isError
        }
        continue
      }
    }
    next.push(item)
  }
  return next
}
