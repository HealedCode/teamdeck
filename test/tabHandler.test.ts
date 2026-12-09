import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { TabEvent } from '../src/shared/types'

// The log writes to userData; here it only records calls.
const logged = vi.hoisted(() => [] as [string, string, string][])
vi.mock('../src/main/log', () => ({
  log: (level: string, source: string, message: string) => logged.push([level, source, message])
}))

import { TabHandler } from '../src/main/tabHandler'

/** Ids made by uid() differ per run; snapshots show them as <uid>. */
const UID = /^i[0-9a-z]{8,}$/
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === 'id' && typeof v === 'string' && UID.test(v) ? '<uid>' : stable(v)
      ])
    )
  return value
}

type Msg = Record<string, unknown>

interface Run {
  events: unknown
  h: TabHandler
  onInit: Mock
  onTurnEnd: Mock
}

/** Feeds messages 60 ms apart, so batched draft text goes out between them as it would live. */
function run(messages: unknown[], setup?: (h: TabHandler) => void): Run {
  const events: TabEvent[] = []
  const onInit = vi.fn()
  const onTurnEnd = vi.fn()
  const h = new TabHandler(
    (e) => events.push(e),
    { sessionId: null, mode: 'default' },
    {
      onInit,
      onTurnEnd
    }
  )
  setup?.(h)
  for (const m of messages) {
    h.handle(m)
    vi.advanceTimersByTime(60)
  }
  return { events: stable(events), h, onInit, onTurnEnd }
}

const delta = (text: string): Msg => ({
  type: 'stream_event',
  parent_tool_use_id: null,
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }
})
const stream = (type: string): Msg => ({
  type: 'stream_event',
  parent_tool_use_id: null,
  event: { type }
})
const assistant = (content: unknown[], parent: string | null = null, uuid = 'u-a'): Msg => ({
  type: 'assistant',
  uuid,
  session_id: 'sess-1',
  parent_tool_use_id: parent,
  message: { role: 'assistant', model: 'claude-test', content }
})
const toolResult = (toolUseId: string, content: string, parent: string | null = null): Msg => ({
  type: 'user',
  session_id: 'sess-1',
  parent_tool_use_id: parent,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content }] }
})
const task = (subtype: string, fields: Msg): Msg => ({
  type: 'system',
  subtype,
  session_id: 'sess-1',
  uuid: `u-${subtype}`,
  ...fields
})
const result = (fields: Msg): Msg => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 1200,
  num_turns: 1,
  session_id: 'sess-1',
  ...fields
})

beforeEach(() => {
  vi.useFakeTimers()
  logged.length = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TabHandler', () => {
  it('marks a turn busy from live output once, and idle again at its result', () => {
    const { events, h } = run([
      delta('Hel'),
      delta('lo'),
      { type: 'result', subtype: 'success', is_error: false, num_turns: 1, duration_ms: 5 }
    ])
    expect(
      (events as TabEvent[])
        .filter((e) => e.type === 'status')
        .map((e) => (e as { status: string }).status)
    ).toEqual(['running', 'idle'])
    expect(h.busy).toBe(false)
  })

  it('stops working agent cards when the process ends', () => {
    const { h } = run([
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          model: 'm',
          content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'x' } }]
        }
      }
    ])
    expect(h.running.has('toolu_a')).toBe(true)
    const after: TabEvent[] = []
    ;(h as unknown as { emit: (e: TabEvent) => void }).emit = (e) => after.push(e)
    h.processEnded()
    expect(h.running.size).toBe(0)
    expect(h.busy).toBe(false)
    expect(after).toEqual([{ type: 'agent', toolUseId: 'toolu_a', patch: { status: 'stopped' } }])
  })

  it('passes a prompt suggestion on, and ignores an empty one', () => {
    const { events } = run([
      { type: 'prompt_suggestion', suggestion: '  merge #42  ', uuid: 'x', session_id: 's' },
      { type: 'prompt_suggestion', suggestion: '   ', uuid: 'y', session_id: 's' }
    ])
    expect(events).toEqual([{ type: 'suggestion', text: 'merge #42' }])
  })

  it('an ordinary turn: session, streamed draft, text, a tool call and the result', () => {
    const { events, h, onInit, onTurnEnd } = run([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-1',
        model: 'claude-test',
        cwd: '/home/me/my-app'
      },
      stream('message_start'),
      stream('content_block_start'),
      delta('Let me look'),
      delta(' at the README.'),
      stream('content_block_stop'),
      assistant([{ type: 'text', text: 'Let me look at the README.' }], null, 'u-1'),
      assistant(
        [
          {
            type: 'tool_use',
            id: 'toolu_read1',
            name: 'Read',
            input: { file_path: '/home/me/my-app/README.md' }
          }
        ],
        null,
        'u-2'
      ),
      toolResult('toolu_read1', '# my-app'),
      assistant([{ type: 'text', text: 'It is a small demo app.' }], null, 'u-3'),
      result({ num_turns: 2, duration_ms: 3400 })
    ])
    expect(h.sessionId).toBe('sess-1')
    expect(onInit).toHaveBeenCalledTimes(1)
    expect(onTurnEnd).toHaveBeenCalledTimes(1)
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "model": "claude-test",
          "sessionId": "sess-1",
          "type": "session",
        },
        {
          "status": "running",
          "type": "status",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "text": "Let me look",
          "type": "draft",
        },
        {
          "text": "Let me look at the README.",
          "type": "draft",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "id": "<uid>",
              "kind": "text",
              "text": "Let me look at the README.",
              "uuid": "u-1",
            },
          ],
          "type": "items",
        },
        {
          "text": null,
          "type": "activity",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "id": "toolu_read1",
              "input": {
                "file_path": "/home/me/my-app/README.md",
              },
              "kind": "tool",
              "name": "Read",
            },
          ],
          "type": "items",
        },
        {
          "text": "Read: /home/me/my-app/README.md",
          "type": "activity",
        },
        {
          "items": [
            {
              "id": "toolu_read1",
              "input": undefined,
              "isError": false,
              "kind": "tool",
              "name": "",
              "result": "# my-app",
            },
          ],
          "type": "items",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "id": "<uid>",
              "kind": "text",
              "text": "It is a small demo app.",
              "uuid": "u-3",
            },
          ],
          "type": "items",
        },
        {
          "text": null,
          "type": "activity",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "durationMs": 3400,
              "id": "<uid>",
              "kind": "result",
              "ok": true,
              "text": undefined,
              "turns": 2,
            },
          ],
          "type": "items",
        },
        {
          "status": "idle",
          "type": "status",
        },
        {
          "text": null,
          "type": "activity",
        },
      ]
    `)
  })

  it('a subagent: one card that gathers its steps, nested agents included, and task events', () => {
    const { events, h, onTurnEnd } = run([
      assistant([
        {
          type: 'tool_use',
          id: 'toolu_agent1',
          name: 'Agent',
          input: { description: 'Find TODOs', subagent_type: 'Explore', prompt: 'Find TODOs' }
        }
      ]),
      task('task_started', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent1',
        description: 'Find TODOs',
        subagent_type: 'Explore',
        spawn_depth: 1
      }),
      assistant(
        [
          { type: 'text', text: 'Looking for **TODO** comments.' },
          { type: 'tool_use', id: 'toolu_grep1', name: 'Grep', input: { pattern: 'TODO' } }
        ],
        'toolu_agent1'
      ),
      toolResult('toolu_grep1', 'src/a.ts:3: TODO', 'toolu_agent1'),
      // The agent starts an agent of its own: its steps land on the same card.
      assistant(
        [
          {
            type: 'tool_use',
            id: 'toolu_agent2',
            name: 'Agent',
            input: { description: 'Check tests', subagent_type: 'general-purpose' }
          }
        ],
        'toolu_agent1'
      ),
      task('task_started', {
        task_id: 'task-2',
        tool_use_id: 'toolu_agent2',
        parent_task_id: 'task-1',
        description: 'Check tests',
        subagent_type: 'general-purpose',
        spawn_depth: 2
      }),
      assistant([{ type: 'text', text: 'Tests have no TODOs.' }], 'toolu_agent2'),
      task('task_progress', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent1',
        description: 'Find TODOs',
        usage: { total_tokens: 1500, tool_uses: 2, duration_ms: 4000 },
        last_tool_name: 'Grep'
      }),
      // A task-tracked agent ends with its task event, not with its tool result.
      toolResult('toolu_agent1', 'Found 1 TODO.'),
      task('task_notification', {
        task_id: 'task-1',
        tool_use_id: 'toolu_agent1',
        status: 'completed',
        summary: '## Found **1** TODO',
        output_file: '',
        usage: { total_tokens: 2100, tool_uses: 3, duration_ms: 6000 }
      }),
      result({ num_turns: 2 })
    ])
    expect(h.running.size).toBe(0)
    expect(h.tasksOf('toolu_agent1')).toEqual(['task-1'])
    expect(onTurnEnd).toHaveBeenCalledTimes(1)
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "text": "",
          "type": "draft",
        },
        {
          "patch": {
            "activity": "Starting…",
            "agentType": "Explore",
            "description": "Find TODOs",
            "status": "running",
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "items": [
            {
              "id": "toolu_agent1",
              "input": {
                "description": "Find TODOs",
                "prompt": "Find TODOs",
                "subagent_type": "Explore",
              },
              "kind": "tool",
              "name": "Agent",
            },
          ],
          "type": "items",
        },
        {
          "text": "Agent: Find TODOs",
          "type": "activity",
        },
        {
          "patch": {
            "agentType": "Explore",
            "description": "Find TODOs",
            "status": "running",
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "patch": {
            "activity": "Grep: TODO",
            "steps": [
              {
                "id": "<uid>",
                "kind": "text",
                "text": "Looking for **TODO** comments.",
              },
              {
                "id": "toolu_grep1",
                "kind": "tool",
                "name": "Grep",
                "state": "running",
                "summary": "TODO",
              },
            ],
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "patch": {
            "stepDone": {
              "id": "toolu_grep1",
              "isError": false,
            },
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "patch": {
            "activity": "Agent: Check tests",
            "steps": [
              {
                "id": "toolu_agent2",
                "kind": "tool",
                "name": "Agent",
                "state": "running",
                "summary": "Check tests",
              },
            ],
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "patch": {
            "activity": "Tests have no TODOs.",
            "steps": [
              {
                "id": "<uid>",
                "kind": "text",
                "text": "Tests have no TODOs.",
              },
            ],
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "patch": {
            "activity": "Using Grep",
            "durationMs": 4000,
            "tokens": 1500,
            "toolUses": 2,
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "items": [
            {
              "id": "toolu_agent1",
              "input": undefined,
              "isError": false,
              "kind": "tool",
              "name": "",
              "result": "Found 1 TODO.",
            },
          ],
          "type": "items",
        },
        {
          "patch": {
            "activity": "Found 1 TODO",
            "durationMs": 6000,
            "status": "done",
            "tokens": 2100,
            "toolUses": 3,
          },
          "toolUseId": "toolu_agent1",
          "type": "agent",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "durationMs": 1200,
              "id": "<uid>",
              "kind": "result",
              "ok": true,
              "text": undefined,
              "turns": 2,
            },
          ],
          "type": "items",
        },
        {
          "status": "idle",
          "type": "status",
        },
        {
          "text": null,
          "type": "activity",
        },
      ]
    `)
  })

  it('a background shell command: a task without subagent_type becomes a shell card', () => {
    const { events, h } = run([
      assistant([
        {
          type: 'tool_use',
          id: 'toolu_bash1',
          name: 'Bash',
          input: { command: 'npm run dev', run_in_background: true }
        }
      ]),
      task('task_started', {
        task_id: 'bash-1',
        tool_use_id: 'toolu_bash1',
        description: 'npm run dev',
        task_type: 'local_bash'
      }),
      toolResult('toolu_bash1', 'Command running in background with ID: bash-1'),
      result({ num_turns: 1 })
    ])
    expect(h.running.has('task:bash-1')).toBe(true)
    expect(h.tasksOf('task:bash-1')).toEqual(['bash-1'])
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "id": "toolu_bash1",
              "input": {
                "command": "npm run dev",
                "run_in_background": true,
              },
              "kind": "tool",
              "name": "Bash",
            },
          ],
          "type": "items",
        },
        {
          "text": "Bash: npm run dev",
          "type": "activity",
        },
        {
          "patch": {
            "activity": null,
            "agentType": "background",
            "description": "npm run dev",
            "kind": "shell",
            "status": "running",
          },
          "toolUseId": "task:bash-1",
          "type": "agent",
        },
        {
          "items": [
            {
              "id": "toolu_bash1",
              "input": undefined,
              "isError": false,
              "kind": "tool",
              "name": "",
              "result": "Command running in background with ID: bash-1",
            },
          ],
          "type": "items",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "durationMs": 1200,
              "id": "<uid>",
              "kind": "result",
              "ok": true,
              "text": undefined,
              "turns": 1,
            },
          ],
          "type": "items",
        },
        {
          "status": "idle",
          "type": "status",
        },
        {
          "text": null,
          "type": "activity",
        },
      ]
    `)

    // Long after the turn the command ends.
    const later: TabEvent[] = []
    const h2 = new TabHandler((e) => later.push(e), { sessionId: 'sess-1', mode: 'default' })
    h2.handle(
      task('task_started', { task_id: 'bash-2', tool_use_id: 'toolu_bash2', description: '' })
    )
    h2.handle(
      task('task_notification', {
        task_id: 'bash-2',
        tool_use_id: 'toolu_bash2',
        status: 'failed',
        summary: 'Background command "npm test" failed with exit code 1',
        output_file: ''
      })
    )
    expect(h2.running.size).toBe(0)
    expect(stable(later)).toMatchInlineSnapshot(`
      [
        {
          "patch": {
            "activity": null,
            "agentType": "background",
            "description": "",
            "kind": "shell",
            "status": "running",
          },
          "toolUseId": "task:bash-2",
          "type": "agent",
        },
        {
          "patch": {
            "activity": "Background command "npm test" failed with exit code 1",
            "status": "failed",
          },
          "toolUseId": "task:bash-2",
          "type": "agent",
        },
      ]
    `)
  })

  it('compaction: a notice per compact_boundary; status messages only pass on a new mode', () => {
    const { events, h } = run([
      task('status', { status: 'compacting' }),
      task('compact_boundary', {
        compact_metadata: { trigger: 'auto', pre_tokens: 154321, post_tokens: 12400 }
      }),
      task('status', { status: null }),
      task('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 80000 } }),
      task('compact_boundary', {}),
      task('status', { status: null, permissionMode: 'plan' }),
      task('status', { status: null, permissionMode: 'plan' })
    ])
    expect(h.mode).toBe('plan')
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "items": [
            {
              "id": "<uid>",
              "kind": "notice",
              "text": "Conversation compacted automatically (154k → 12k tokens). Claude keeps a summary of the earlier part.",
              "title": undefined,
              "tone": "info",
            },
          ],
          "type": "items",
        },
        {
          "items": [
            {
              "id": "<uid>",
              "kind": "notice",
              "text": "Conversation compacted (80k → summary tokens). Claude keeps a summary of the earlier part.",
              "title": undefined,
              "tone": "info",
            },
          ],
          "type": "items",
        },
        {
          "items": [
            {
              "id": "<uid>",
              "kind": "notice",
              "text": "Conversation compacted. Claude keeps a summary of the earlier part.",
              "title": undefined,
              "tone": "info",
            },
          ],
          "type": "items",
        },
        {
          "mode": "plan",
          "type": "mode",
        },
      ]
    `)
  })

  it('an error result: the errors as text, then idle', () => {
    const { events, onTurnEnd } = run([
      stream('content_block_start'),
      delta('Half an ans'),
      result({
        subtype: 'error_during_execution',
        is_error: true,
        num_turns: 1,
        duration_ms: 900,
        errors: ['API Error: 500 overloaded', 'Try again later']
      }),
      result({ subtype: 'error_max_turns', is_error: true, num_turns: 30, duration_ms: 50000 })
    ])
    expect(onTurnEnd).toHaveBeenCalledTimes(2)
    expect(events).toMatchInlineSnapshot(`
      [
        {
          "status": "running",
          "type": "status",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "text": "Half an ans",
          "type": "draft",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "durationMs": 900,
              "id": "<uid>",
              "kind": "result",
              "ok": false,
              "text": "API Error: 500 overloaded
      Try again later",
              "turns": 1,
            },
          ],
          "type": "items",
        },
        {
          "status": "idle",
          "type": "status",
        },
        {
          "text": null,
          "type": "activity",
        },
        {
          "text": "",
          "type": "draft",
        },
        {
          "items": [
            {
              "durationMs": 50000,
              "id": "<uid>",
              "kind": "result",
              "ok": false,
              "text": "error_max_turns",
              "turns": 30,
            },
          ],
          "type": "items",
        },
        {
          "status": "idle",
          "type": "status",
        },
        {
          "text": null,
          "type": "activity",
        },
      ]
    `)
  })

  it('a replayed result (success, no turns) only sets idle; an error with no turns still shows', () => {
    const replay = run([result({ num_turns: 0 })])
    expect(replay.onTurnEnd).not.toHaveBeenCalled()
    expect(replay.events).toEqual([
      { type: 'draft', text: '' },
      { type: 'status', status: 'idle' }
    ])
    const failed = run([result({ is_error: true, num_turns: 0 })])
    expect(failed.onTurnEnd).toHaveBeenCalledTimes(1)
    expect(failed.events).toContainEqual({
      type: 'items',
      items: [
        { kind: 'result', id: '<uid>', ok: false, durationMs: 1200, turns: 0, text: 'success' }
      ]
    })
  })

  it('a <synthetic> answer to a slash command becomes a titled notice', () => {
    const synthetic = {
      ...assistant([{ type: 'text', text: '\x1b[1mTotal cost:\x1b[0m $0.00' }]),
      message: { model: '<synthetic>', content: [{ type: 'text', text: 'Total cost: $0.00' }] }
    }
    const { events, h } = run([synthetic, synthetic], (h) => (h.lastCommand = '/cost'))
    expect(h.lastCommand).toBeNull()
    expect(events).toEqual([
      { type: 'draft', text: '' },
      {
        type: 'items',
        items: [
          {
            kind: 'notice',
            id: '<uid>',
            text: 'Total cost: $0.00',
            tone: 'command',
            title: 'Output of /cost'
          }
        ]
      },
      { type: 'draft', text: '' },
      {
        type: 'items',
        items: [
          { kind: 'notice', id: '<uid>', text: 'Total cost: $0.00', tone: 'info', title: undefined }
        ]
      }
    ])
  })

  it('skips unknown and garbled messages without throwing or emitting, and logs them', () => {
    const garbled: unknown[] = [
      null,
      42,
      'not a message',
      {},
      { type: 7 },
      { type: 'assistant', message: 'garbled' },
      { type: 'system', subtype: 'init' },
      { type: 'system' },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 5 } }
      },
      { type: 'result', subtype: 'success', num_turns: 'two' },
      { type: 'system', subtype: 'task_started', task_id: 12 },
      { type: 'teamdeck_test_unknown' },
      { type: 'teamdeck_test_unknown', more: true }
    ]
    let out: Run | undefined
    expect(() => (out = run(garbled))).not.toThrow()
    expect(out!.events).toEqual([])
    const warns = logged.filter(([level, source]) => level === 'warn' && source === 'sdk')
    expect(warns).toHaveLength(garbled.length - 2)
    const unknown = logged.filter(([, , message]) => message.includes('teamdeck_test_unknown'))
    expect(unknown).toEqual([['info', 'sdk', 'skipping messages of type "teamdeck_test_unknown"']])
  })

  it('keeps going after a skipped message', () => {
    const { events } = run([{ type: 'assistant', message: 'garbled' }, result({ num_turns: 0 })])
    expect(events).toEqual([
      { type: 'draft', text: '' },
      { type: 'status', status: 'idle' }
    ])
  })
})
