import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import type { ChatMeta } from '../src/main/chatMeta'
import { chatPaths, junkReason, type ChatStats } from '../src/main/chatStats'

// chatStats reaches Electron and the Claude Agent SDK through its imports; neither is needed here.
const meta = vi.hoisted((): ChatMeta => ({ pinned: {}, archived: {}, forks: {} }))
vi.mock('electron', () => ({ app: { getPath: () => '/nonexistent' } }))
vi.mock('../src/main/chatMeta', () => ({ getMeta: () => meta }))
vi.mock('../src/main/sessionIndex', () => ({
  claudeDir: () => '/home/dev/.claude',
  projectsRoot: () => '/home/dev/.claude/projects'
}))

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY

function session(extra: Partial<SDKSessionInfo> = {}): SDKSessionInfo {
  return {
    sessionId: 'sess-1',
    summary: 'Add dark mode to my-app',
    lastModified: NOW - DAY,
    firstPrompt: 'Add dark mode',
    ...extra
  }
}

const stats = (humans: number, answers: number): ChatStats => ({
  mtime: 0,
  size: 1000,
  humans,
  answers
})

describe('junkReason', () => {
  beforeEach(() => {
    meta.pinned = {}
    meta.forks = {}
  })

  it('keeps an ordinary chat', () => {
    expect(junkReason(session(), stats(5, 5), NOW)).toBeNull()
    expect(junkReason(session(), null, NOW)).toBeNull()
  })

  it('calls a chat with no title, or titled by its id, a service chat', () => {
    expect(junkReason(session({ summary: '', firstPrompt: undefined }), null, NOW)).toBe('service')
    expect(junkReason(session({ summary: 'sess-1', firstPrompt: undefined }), null, NOW)).toBe(
      'service'
    )
  })

  it('calls a chat started by injected text a service chat unless renamed', () => {
    const injected = { firstPrompt: '<command-name>/clear</command-name>' }
    expect(junkReason(session(injected), null, NOW)).toBe('service')
    expect(junkReason(session({ ...injected, customTitle: 'Kept' }), null, NOW)).toBeNull()
  })

  it('flags a fork left untouched right after it was made', () => {
    meta.forks['sess-1'] = NOW - DAY - 5_000
    expect(junkReason(session(), stats(3, 3), NOW)).toBe('fork')
    meta.forks['sess-1'] = NOW - DAY - 60_000
    expect(junkReason(session(), stats(3, 3), NOW)).toBeNull()
  })

  it('flags a chat Claude never answered', () => {
    expect(junkReason(session(), stats(1, 0), NOW)).toBe('empty')
  })

  it('flags a short chat only once it is a week old', () => {
    expect(junkReason(session({ lastModified: NOW - 8 * DAY }), stats(2, 2), NOW)).toBe('short')
    expect(junkReason(session({ lastModified: NOW - 6 * DAY }), stats(2, 2), NOW)).toBeNull()
    expect(junkReason(session({ lastModified: NOW - 8 * DAY }), stats(3, 3), NOW)).toBeNull()
  })

  it('never hides a pinned chat', () => {
    meta.pinned['sess-1'] = 1
    expect(
      junkReason(session({ summary: '', firstPrompt: undefined }), stats(0, 0), NOW)
    ).toBeNull()
  })
})

describe('chatPaths', () => {
  it('lists the transcript, its folder, file history and session env', () => {
    const paths = chatPaths('sess-1', '/home/dev/.claude/projects/my-app/sess-1.jsonl').map((p) =>
      p.replace(/\\/g, '/')
    )
    expect(paths).toEqual([
      '/home/dev/.claude/projects/my-app/sess-1.jsonl',
      '/home/dev/.claude/projects/my-app/sess-1',
      '/home/dev/.claude/file-history/sess-1',
      '/home/dev/.claude/session-env/sess-1'
    ])
  })
})
