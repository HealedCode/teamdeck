import { z } from 'zod'
import { log } from './log'

/**
 * Shapes of the Claude Agent SDK messages a tab reads. Only the fields the tab uses are listed;
 * everything else passes through untouched. Fields are optional where the old code coped with
 * them missing, so a valid message is never turned away.
 */

const str = z.string().nullish()
const num = z.number().nullish()

/** Any SDK message: only the type is required. */
export const AnyMessage = z.looseObject({ type: z.string() })

export const SystemMessage = z.looseObject({ type: z.literal('system'), subtype: z.string() })

export const InitMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('init'),
  session_id: z.string(),
  model: str
})

export const LocalCommandOutputMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('local_command_output'),
  content: str
})

export const CompactBoundaryMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  compact_metadata: z.looseObject({ trigger: str, pre_tokens: num, post_tokens: num }).nullish()
})

export const StatusMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('status'),
  // A plain string: a mode newer than this app still gets passed on.
  permissionMode: str
})

export const InformationalMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.literal('informational'),
  level: str,
  content: str
})

/** task_started, task_progress, task_updated, task_notification and any later task_* kind. */
export const TaskMessage = z.looseObject({
  type: z.literal('system'),
  subtype: z.string(),
  task_id: str,
  tool_use_id: str,
  parent_task_id: str,
  spawn_depth: num,
  subagent_type: str,
  description: str,
  summary: str,
  last_tool_name: str,
  status: str,
  usage: z.looseObject({ tool_uses: num, total_tokens: num, duration_ms: num }).nullish(),
  patch: z.looseObject({ status: str, error: str }).nullish()
})
export type TaskMessage = z.infer<typeof TaskMessage>

export const ConversationResetMessage = z.looseObject({
  type: z.literal('conversation_reset'),
  new_conversation_id: str
})

export const StreamEventMessage = z.looseObject({
  type: z.literal('stream_event'),
  parent_tool_use_id: str,
  event: z
    .looseObject({
      type: str,
      delta: z.looseObject({ type: str, text: z.string().optional() }).nullish()
    })
    .nullish()
})

/** Content stays unknown here: contentToItems reads it, and contentBlocks picks typed blocks. */
export const AssistantMessage = z.looseObject({
  type: z.literal('assistant'),
  parent_tool_use_id: str,
  uuid: z.string().optional(),
  message: z.looseObject({ model: str, content: z.unknown().optional() }).nullish()
})

export const UserMessage = z.looseObject({
  type: z.literal('user'),
  parent_tool_use_id: str,
  message: z.looseObject({ content: z.unknown().optional() }).nullish()
})

/** The next message Claude Code predicts after a turn. */
export const PromptSuggestionMessage = z.looseObject({
  type: z.literal('prompt_suggestion'),
  suggestion: z.string()
})

/** Kept loose on purpose: a result that is turned away would leave the tab "running". */
export const ResultMessage = z.looseObject({
  type: z.literal('result'),
  subtype: str,
  is_error: z.boolean().nullish(),
  num_turns: num,
  duration_ms: num,
  errors: z.unknown().optional()
})

const ToolUseBlock = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.unknown().optional()
})
const TextBlock = z.looseObject({ type: z.literal('text'), text: z.string() })
const ToolResultBlock = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  is_error: z.boolean().nullish()
})
const Block = z.discriminatedUnion('type', [ToolUseBlock, TextBlock, ToolResultBlock])
export type Block = z.infer<typeof Block>

/** The tool_use, text and tool_result blocks of a message's content; other blocks are left out. */
export function contentBlocks(content: unknown): Block[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((b) => {
    const r = Block.safeParse(b)
    return r.success ? [r.data] : []
  })
}

/** One field of a tool input, or undefined when the input is not an object. */
export function inputField(input: unknown, key: string): unknown {
  return input && typeof input === 'object' ? (input as Record<string, unknown>)[key] : undefined
}

/**
 * The message read with this schema, or null when it does not match. A mismatch goes to the
 * log with field paths only (never the message text) and the message is skipped.
 */
export function parseAs<T>(schema: z.ZodType<T>, raw: unknown, what: string): T | null {
  const r = schema.safeParse(raw)
  if (r.success) return r.data
  const issues = r.error.issues
    .slice(0, 5)
    .map((i) => `${i.path.join('.') || '(message)'}: ${i.message}`)
    .join('; ')
  log('warn', 'sdk', `skipped a ${what} message that does not match: ${issues}`)
  return null
}

const unknownTypes = new Set<string>()

/** Message types a tab does not use are skipped; each is logged once per run. */
export function noteUnknownType(type: string): void {
  if (unknownTypes.has(type)) return
  unknownTypes.add(type)
  log('info', 'sdk', `skipping messages of type "${type.slice(0, 60)}"`)
}
