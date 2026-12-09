import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialState, reducer, type DeckState, type TabState } from '../src/renderer/src/state'
import type { AgentInfo, AgentPatch, PermissionRequest, TabEvent } from '../src/shared/types'

function makeTab(id: string, extra: Partial<TabState> = {}): TabState {
  return {
    id,
    title: `Chat ${id}`,
    cwd: '/home/dev/my-app',
    sessionId: null,
    model: null,
    items: [],
    draft: '',
    status: 'idle',
    permissions: [],
    mode: 'default',
    modelChoice: '',
    effortChoice: '',
    agents: {},
    composer: { text: '', images: [], refs: [] },
    runningSince: null,
    activity: null,
    suggestion: null,
    context: null,
    ...extra
  }
}

function deck(...tabs: TabState[]): DeckState {
  return { tabs, activeTabId: tabs[0]?.id ?? null }
}

const send = (state: DeckState, tabId: string, event: TabEvent): DeckState =>
  reducer(state, { type: 'event', tabId, event })

const tab = (state: DeckState, id: string): TabState => state.tabs.find((t) => t.id === id)!

describe('reducer: tabs', () => {
  it('starts empty', () => {
    expect(initialState).toEqual({ tabs: [], activeTabId: null })
  })

  it('opens a tab and makes it active', () => {
    const s = reducer(deck(makeTab('a')), { type: 'open', tab: makeTab('b') })
    expect(s.tabs.map((t) => t.id)).toEqual(['a', 'b'])
    expect(s.activeTabId).toBe('b')
  })

  it('activates a tab', () => {
    expect(
      reducer(deck(makeTab('a'), makeTab('b')), { type: 'activate', tabId: 'b' }).activeTabId
    ).toBe('b')
  })

  describe('close', () => {
    const three = (): DeckState => ({
      tabs: [makeTab('a'), makeTab('b'), makeTab('c')],
      activeTabId: 'b'
    })

    it('activates the tab that takes the closed one’s place', () => {
      const s = reducer(three(), { type: 'close', tabId: 'b' })
      expect(s.tabs.map((t) => t.id)).toEqual(['a', 'c'])
      expect(s.activeTabId).toBe('c')
    })

    it('activates the new last tab when the last one closes', () => {
      const s = reducer({ ...three(), activeTabId: 'c' }, { type: 'close', tabId: 'c' })
      expect(s.activeTabId).toBe('b')
    })

    it('keeps the active tab when another one closes', () => {
      const s = reducer(three(), { type: 'close', tabId: 'a' })
      expect(s.activeTabId).toBe('b')
    })

    it('has no active tab after the only one closes', () => {
      expect(reducer(deck(makeTab('a')), { type: 'close', tabId: 'a' })).toEqual({
        tabs: [],
        activeTabId: null
      })
    })
  })

  it('changes only the named tab', () => {
    let s = deck(makeTab('a'), makeTab('b'))
    s = reducer(s, { type: 'rename', tabId: 'b', title: 'Renamed' })
    s = reducer(s, { type: 'mode', tabId: 'b', mode: 'plan' })
    s = reducer(s, { type: 'model', tabId: 'b', model: 'opus' })
    s = reducer(s, { type: 'effort', tabId: 'b', effort: 'high' })
    s = reducer(s, {
      type: 'composer',
      tabId: 'b',
      draft: { text: 'half-written', images: [], refs: [] }
    })
    s = reducer(s, {
      type: 'replaceItems',
      tabId: 'b',
      items: [{ kind: 'text', id: 'x', text: 'loaded' }]
    })
    expect(tab(s, 'b')).toMatchObject({
      title: 'Renamed',
      mode: 'plan',
      modelChoice: 'opus',
      effortChoice: 'high',
      composer: { text: 'half-written' },
      items: [{ kind: 'text', id: 'x', text: 'loaded' }]
    })
    expect(tab(s, 'a')).toEqual(makeTab('a'))
  })

  it('ignores an event for an unknown tab', () => {
    const s = deck(makeTab('a'))
    expect(send(s, 'missing', { type: 'draft', text: 'x' }).tabs).toEqual(s.tabs)
  })
})

describe('reducer: tab events', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('merges incoming items, folding tool results', () => {
    let s = deck(makeTab('a'))
    s = send(s, 'a', {
      type: 'items',
      items: [{ kind: 'tool', id: 't1', name: 'Bash', input: { command: 'ls' } }]
    })
    s = send(s, 'a', {
      type: 'items',
      items: [{ kind: 'tool', id: 't1', name: '', input: undefined, result: 'ok', isError: false }]
    })
    expect(tab(s, 'a').items).toEqual([
      {
        kind: 'tool',
        id: 't1',
        name: 'Bash',
        input: { command: 'ls' },
        result: 'ok',
        isError: false
      }
    ])
  })

  it('sets the streaming draft', () => {
    expect(tab(send(deck(makeTab('a')), 'a', { type: 'draft', text: 'Thin' }), 'a').draft).toBe(
      'Thin'
    )
  })

  it('records when a turn starts and keeps that time while it runs', () => {
    let s = send(deck(makeTab('a')), 'a', { type: 'status', status: 'running' })
    expect(tab(s, 'a')).toMatchObject({ status: 'running', runningSince: 1_000_000 })
    vi.setSystemTime(2_000_000)
    s = send(s, 'a', { type: 'status', status: 'running' })
    expect(tab(s, 'a').runningSince).toBe(1_000_000)
  })

  it('clears draft, timer and activity when a turn ends', () => {
    const s = send(
      deck(
        makeTab('a', { status: 'running', draft: 'partial', runningSince: 5, activity: 'Bash' })
      ),
      'a',
      { type: 'status', status: 'idle' }
    )
    expect(tab(s, 'a')).toMatchObject({
      status: 'idle',
      draft: '',
      runningSince: null,
      activity: null
    })
  })

  it('keeps draft and activity while running', () => {
    const s = send(deck(makeTab('a', { draft: 'partial', activity: 'Read' })), 'a', {
      type: 'status',
      status: 'running'
    })
    expect(tab(s, 'a')).toMatchObject({ draft: 'partial', activity: 'Read' })
  })

  it('stores the session and keeps the old model when none is sent', () => {
    let s = send(deck(makeTab('a')), 'a', { type: 'session', sessionId: 's1', model: 'sonnet' })
    s = send(s, 'a', { type: 'session', sessionId: 's2' })
    expect(tab(s, 'a')).toMatchObject({ sessionId: 's2', model: 'sonnet' })
  })

  it('queues and resolves permission requests', () => {
    const req = (requestId: string): PermissionRequest => ({
      requestId,
      toolName: 'Bash',
      input: { command: 'rm -rf build' },
      canAlwaysAllow: false
    })
    let s = send(deck(makeTab('a')), 'a', { type: 'permission', request: req('r1') })
    s = send(s, 'a', { type: 'permission', request: req('r2') })
    s = send(s, 'a', { type: 'permission-resolved', requestId: 'r1' })
    expect(tab(s, 'a').permissions.map((p) => p.requestId)).toEqual(['r2'])
  })

  it('applies mode, context and activity events', () => {
    let s = send(deck(makeTab('a')), 'a', { type: 'mode', mode: 'acceptEdits' })
    s = send(s, 'a', { type: 'context', percentage: 42, used: 84_000, max: 200_000 })
    s = send(s, 'a', { type: 'activity', text: 'Editing App.tsx' })
    expect(tab(s, 'a')).toMatchObject({
      mode: 'acceptEdits',
      context: { percentage: 42, used: 84_000, max: 200_000 },
      activity: 'Editing App.tsx'
    })
  })
})

describe('reducer: subagents', () => {
  const agent = (state: DeckState, id = 'toolu_agent'): AgentInfo => tab(state, 'a').agents[id]
  const patch = (state: DeckState, p: AgentPatch, id = 'toolu_agent'): DeckState =>
    send(state, 'a', { type: 'agent', toolUseId: id, patch: p })

  it('creates a running agent from the first patch', () => {
    const s = patch(deck(makeTab('a')), { description: 'Find usages', agentType: 'Explore' })
    expect(agent(s)).toEqual({
      startedAt: expect.any(Number),
      status: 'running',
      description: 'Find usages',
      agentType: 'Explore',
      toolUses: 0,
      tokens: 0,
      durationMs: 0,
      activity: null,
      error: null,
      steps: []
    })
  })

  it('appends steps, counts tool steps, and marks a step done or failed', () => {
    let s = patch(deck(makeTab('a')), {
      steps: [
        { kind: 'tool', id: 's1', name: 'Grep', summary: 'TODO', state: 'running' },
        { kind: 'text', id: 's2', text: 'Looking around' }
      ]
    })
    s = patch(s, {
      steps: [{ kind: 'tool', id: 's3', name: 'Read', summary: 'a.ts', state: 'running' }]
    })
    expect(agent(s).toolUses).toBe(2)
    s = patch(s, { stepDone: { id: 's1', isError: false } })
    s = patch(s, { stepDone: { id: 's3', isError: true } })
    expect(agent(s).steps.map((st) => (st.kind === 'tool' ? st.state : st.kind))).toEqual([
      'done',
      'text',
      'error'
    ])
  })

  it('prefers the tool count Claude Code reports, and never counts down', () => {
    let s = patch(deck(makeTab('a')), {
      steps: [{ kind: 'tool', id: 's1', name: 'Grep', summary: '', state: 'running' }]
    })
    s = patch(s, { toolUses: 7 })
    expect(agent(s).toolUses).toBe(7)
    s = patch(s, {
      steps: [{ kind: 'tool', id: 's2', name: 'Read', summary: '', state: 'running' }]
    })
    expect(agent(s).toolUses).toBe(7)
  })

  it('keeps only the last 300 steps', () => {
    const steps = Array.from({ length: 310 }, (_, i) => ({
      kind: 'text' as const,
      id: `s${i}`,
      text: `step ${i}`
    }))
    const s = patch(deck(makeTab('a')), { steps })
    expect(agent(s).steps).toHaveLength(300)
    expect(agent(s).steps[0].id).toBe('s10')
  })

  it('updates fields and keeps agents apart', () => {
    let s = patch(deck(makeTab('a')), { description: 'one' }, 'x')
    s = patch(s, { description: 'two' }, 'y')
    s = patch(s, { status: 'done', activity: 'Found 3 files', tokens: 1200 }, 'x')
    expect(agent(s, 'x')).toMatchObject({ status: 'done', description: 'one', tokens: 1200 })
    expect(agent(s, 'y')).toMatchObject({ status: 'running', description: 'two' })
  })
})
