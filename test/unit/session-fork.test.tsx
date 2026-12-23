// «Fork from here» (worfy-polish ticket 180) in the window: which events of a transcript name their record
// (src/shared/transcript/parse.ts), how a live event gets its record from the file (src/renderer/session/fork.ts),
// on which rows of which Sessions the item is, and what a press of it does. The panels are rendered against a fake
// bridge: no main process, no ~/.claude.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldTranscript } from '../../src/renderer/session/fold'
import { transcriptRecords, withRecords } from '../../src/renderer/session/fork'
import { agentEvent, type AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { forkableEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'

const line = (uuid: string, type: string, content: unknown, rest: Record<string, unknown> = {}): string =>
  JSON.stringify({ type, uuid, isSidechain: false, message: { id: `msg-${uuid}`, role: type, model: 'claude-opus-5', content }, ...rest })
const text = (value: string) => ({ type: 'text', text: value })
const TOOL = { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }

/** The records the events of a file name, by what each says. */
const named = (lines: readonly string[]) =>
  forkableEvents(parseTranscriptLines(lines)).flatMap((event) => (event.type === 'text' || event.type === 'notice' ? [[event.text, event.recordUuid]] : []))

describe('the record an event of a transcript file names', () => {
  it("is the person's and the agent's message's, an attachment queued during a turn too", () => {
    expect(
      named([
        line('u1', 'user', 'a question'),
        line('u2', 'user', [text('with blocks')]),
        line('a1', 'assistant', [text('an answer')]),
        JSON.stringify({ type: 'attachment', uuid: 'q1', isSidechain: false, attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'and this' } }),
      ]),
    ).toEqual([
      ['a question', 'u1'],
      ['with blocks', 'u2'],
      ['an answer', 'a1'],
      ['and this', 'q1'],
    ])
  })

  it('is none for what no one said in the conversation, nor for a record with a tool call', () => {
    const events = named([
      line('x1', 'user', 'a reminder', { isMeta: true }),
      line('x2', 'user', [text('[Request interrupted by user]')]),
      line('x3', 'user', 'the summary', { isCompactSummary: true }),
      line('x4', 'assistant', [text('I read it'), TOOL]),
      line('x5', 'user', '<local-command-stdout>out</local-command-stdout>'),
      JSON.stringify({ type: 'assistant', uuid: 'x6', isSidechain: false, message: { id: 'm', model: '<synthetic>', content: [text('API Error')] } }),
      JSON.stringify({ type: 'user', isSidechain: false, message: { content: 'no uuid' } }),
    ])
    expect(events).toHaveLength(7)
    expect(events.map(([, uuid]) => uuid)).toEqual(events.map(() => undefined))
  })

  it('passes the schema of an event, so it reaches the window', () => {
    const [event] = forkableEvents(parseTranscriptLines([line('u1', 'user', 'a question')]))
    expect(agentEvent.parse(event)).toMatchObject({ recordUuid: 'u1' })
  })
})

const prompt = (value: string, recordUuid?: string): AgentEvent => ({ type: 'notice', kind: 'user', text: value, ...(recordUuid === undefined ? {} : { recordUuid }) })
const says = (value: string, messageId: string, recordUuid?: string): AgentEvent => ({ type: 'text', text: value, messageId, parentToolUseId: null, synthetic: false, ...(recordUuid === undefined ? {} : { recordUuid }) })
const records = (events: readonly AgentEvent[]) => events.map((event) => ('recordUuid' in event ? event.recordUuid : undefined))

describe('the record of a live event', () => {
  const file = [prompt('go', 'p1'), says('one', 'm1', 'a1'), prompt('go', 'p2'), says('two', 'm2', 'a2'), says('two more', 'm2', 'a3')]

  it('is that of the same block of the same message, and of the same prompt before the same answer', () => {
    const live = [prompt('go'), says('one', 'm1'), prompt('go'), says('two', 'm2'), says('two more', 'm2')]
    expect(records(withRecords(live, transcriptRecords(file)))).toEqual(['p1', 'a1', 'p2', 'a2', 'a3'])
  })

  it('is none while the file has no answer to a prompt, even when the same words stand in it', () => {
    const live = [prompt('go'), says('three', 'm3'), prompt('go')]
    expect(records(withRecords(live, transcriptRecords(file)))).toEqual([undefined, undefined, undefined])
    // Nor when the next event of the conversation is one the file does not have yet.
    expect(records(withRecords([prompt('go'), says('three', 'm3'), says('one', 'm1')], transcriptRecords(file)))).toEqual([undefined, undefined, 'a1'])
  })

  it('two prompts the same words before one answer are told apart by their order', () => {
    const two = [prompt('go', 'p1'), prompt('wait', 'p2'), prompt('go', 'p3'), says('one', 'm1', 'a1')]
    expect(records(withRecords([prompt('go'), prompt('wait'), prompt('go'), says('one', 'm1')], transcriptRecords(two)))).toEqual(['p1', 'p2', 'p3', 'a1'])
    // A prompt that came live and the file does not have takes the record of no other.
    expect(records(withRecords([prompt('go'), prompt('other'), says('one', 'm1')], transcriptRecords(two)))).toEqual(['p3', undefined, 'a1'])
  })

  it('is none where two blocks of one message say the same: which of them it is cannot be told', () => {
    const twice = [prompt('go', 'p1'), says('same', 'm1', 'a1'), says('same', 'm1', 'a2'), says('other', 'm1', 'a3')]
    const live = [prompt('go'), says('same', 'm1'), says('same', 'm1'), says('other', 'm1')]
    expect(records(withRecords(live, transcriptRecords(twice)))).toEqual(['p1', undefined, undefined, 'a3'])
    expect(records(withRecords(live, transcriptRecords([...twice, says('same', 'm1', 'a4')])))).toEqual(['p1', undefined, undefined, 'a3'])
    // Live, or read of the file, only one of them so far: which it is cannot be told either.
    expect(records(withRecords(live.slice(0, 2), transcriptRecords(twice)))).toEqual(['p1', undefined])
    expect(records(withRecords(live, transcriptRecords(twice.slice(0, 2))))).toEqual(['p1', undefined, undefined, undefined])
    expect(records(withRecords([says('same', 'm1', 'a1'), says('same', 'm1')], transcriptRecords(twice.slice(0, 2))))).toEqual(['a1', undefined])
    // The same block read twice is one, and the same words in another message are another.
    expect(records(withRecords([says('same', 'm1')], transcriptRecords([...twice.slice(0, 2), says('same', 'm1', 'a1'), says('same', 'm2', 'a5')])))).toEqual(['a1'])
  })

  it('leaves the events alone when the file names none of them', () => {
    const live = [prompt('go'), says('one', 'm9')]
    expect(withRecords(live, transcriptRecords([]))).toBe(live)
    expect(withRecords(live, transcriptRecords(file))).toBe(live)
  })
})

const PROJECT = 'alpha-0000000a'
const ROOT = '/repo/alpha'
const SESSION = '18018018-0180-4180-8180-180180180180'
const FORK = '18018018-0180-4180-8180-180180180181'
const NODE = 'node-source'
const FILE: AgentEvent[] = [
  prompt('the question', 'u1'),
  { type: 'thinking', text: 'hmm', messageId: 'm1', parentToolUseId: null },
  { type: 'tool_use', id: 't1', name: 'Read', input: {}, parentToolUseId: null },
  { type: 'tool_result', toolUseId: 't1', content: 'ok', isError: false, parentToolUseId: null },
  says('the answer', 'm2', 'a1'),
  { type: 'notice', kind: 'synthetic', text: 'a reminder' },
]

const node = (data: Record<string, unknown>) => ({ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data })
const view = (nodeId: string, sessionId: string, rest: Record<string, unknown> = {}) => ({ projectId: PROJECT, nodeId, vendor: 'claude', sessionId: `pending-${nodeId}`, sdkSessionId: sessionId, state: 'idle', error: null, cwd: ROOT, model: null, version: 1, ...rest })

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []
/** Gives the window an event of a live Session. */
let hear: (payload: unknown) => void
const forks = () => asked.filter((call) => call.channel === 'sessions.fork').map((call) => call.input)

beforeEach(() => {
  vi.resetModules()
  asked.length = 0
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.transcript': () => ({ found: true, events: FILE, reset: false, more: false, cursor: { offset: 9, fileId: 'f' } }),
    'claudeHome.subagentTranscript': () => ({ found: true, events: FILE, reset: false, more: false, cursor: { offset: 9, fileId: 'f' } }),
    'orchestrator.view': () => ({ view: null }),
    'sessions.views': () => ({ views: [] }),
    'sessions.fork': () => view('node-fork', FORK),
  }
  const bridge = {
    invoke: async (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      if (answer === undefined) return { ok: false, error: `no ${channel}` }
      return { ok: true, value: await answer(input) }
    },
    on: (channel: string, listener: (payload: unknown) => void) => {
      if (channel === 'agent.event') hear = listener
      return 1
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  vi.doUnmock('../../src/renderer/projects/useProjects')
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 0)))
const layoutOf = (data: Record<string, unknown>) => {
  answers['layout.get'] = () => ({ projectId: PROJECT, layout: { nodes: [node(data)], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
}
/** A prompt with the line worfy adds for an image, as Codex keeps it; on Claude Code the person's own words. */
const SENT = 'look\n\nAttached images: shot.png'
const WORFY = { origin: 'worfy', vendor: 'claude', sessionId: SESSION }

/** The view of a Session that runs on its Node. */
async function openLive(data: Record<string, unknown> = WORFY, rest: Record<string, unknown> = {}) {
  layoutOf(data)
  const navigation = await import('../../src/renderer/session/navigation')
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  const sessions = await import('../../src/renderer/session/node-sessions')
  navigation.openSession({ nodeId: NODE, projectId: PROJECT })
  sessions.acceptSessionNodeView(view(NODE, SESSION, rest) as never)
  render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
  await vi.waitFor(() => expect(screen.getAllByText('the answer').length).toBeGreaterThan(0))
  return navigation
}

/** The view of a Session that does not run, or of one of its Subagents. */
async function openFile(data: Record<string, unknown> = WORFY, agentId?: string) {
  layoutOf(data)
  const navigation = await import('../../src/renderer/session/navigation')
  const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
  navigation.openSession({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION, agentId } })
  render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} agentId={agentId} />)
  await vi.waitFor(() => expect(screen.getAllByText('the answer').length).toBeGreaterThan(0))
  await settle()
  return navigation
}

const copies = () => screen.queryAllByRole('button', { name: 'Copy' }).map((item) => item.closest('[data-row]')?.getAttribute('data-testid'))
const items = () => screen.queryAllByRole('button', { name: 'Fork from here' })
const rows = () => items().map((item) => item.closest('[data-testid]:not(button)')?.getAttribute('data-testid'))
const press = (at: number) => fireEvent.click(items()[at] as HTMLElement)

describe('«Fork from here» in the Session view', () => {
  it("a Session that runs: on the person's message and the agent's, on no tool call, thinking or notice", async () => {
    await openLive()
    expect(rows()).toEqual(['transcript-prompt', 'transcript-text'])
    expect(copies()).toEqual(['transcript-prompt', 'transcript-text'])
  })

  it('a message that came live has it once the transcript file holds it', async () => {
    await openLive()
    const emit = (event: unknown) => act(() => hear({ sessionId: `pending-${NODE}`, event }))
    emit({ type: 'prompt', text: 'the question' })
    emit(says('the answer', 'm2'))
    emit({ type: 'prompt', text: 'not answered yet' })
    emit(says('not in the file yet', 'm3'))
    expect(screen.getAllByTestId('transcript-text')).toHaveLength(2)
    expect(rows()).toEqual(['transcript-prompt', 'transcript-text'])
    press(0)
    press(1)
    expect(forks()).toEqual([{ projectId: PROJECT, sessionId: SESSION, messageId: 'u1' }])
  })

  it('a message that was streamed has it once its whole block came', () => {
    const delta: AgentEvent = { type: 'delta', kind: 'text', text: 'the ans', parentToolUseId: null }
    expect(foldTranscript([delta])).toMatchObject([{ kind: 'text', streaming: true }])
    expect(foldTranscript([delta])[0]).not.toHaveProperty('recordUuid')
    expect(foldTranscript([delta, says('the answer', 'm2', 'a1')])).toMatchObject([{ kind: 'text', text: 'the answer', streaming: false, recordUuid: 'a1' }])
  })

  it("the Orchestrator's Session offers it, and a press forks the Session its Node keeps", async () => {
    answers['orchestrator.view'] = () => ({ view: { projectId: PROJECT, nodeId: NODE, sessionId: `pending-${NODE}`, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 } })
    answers['layout.get'] = () => ({ projectId: PROJECT, layout: { nodes: [{ ...node({ sessionId: SESSION, costUsd: 0 }), kind: 'orchestrator' }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
    await vi.waitFor(() => expect(rows()).toEqual(['transcript-prompt', 'transcript-text']))
    press(1)
    expect(forks()).toEqual([{ projectId: PROJECT, sessionId: SESSION, messageId: 'a1' }])
  })

  it('the Orchestrator on Codex has no such item: Copy alone (worfy-polish ticket 310)', async () => {
    answers['orchestrator.view'] = () => ({ view: { projectId: PROJECT, nodeId: NODE, sessionId: SESSION, state: 'idle', error: null, vendor: 'codex', model: null, costUsd: 0, statusBlock: null, version: 1 } })
    answers['layout.get'] = () => ({ projectId: PROJECT, layout: { nodes: [{ ...node({ vendor: 'codex', sessionId: SESSION, costUsd: 0 }), kind: 'orchestrator' }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
    await vi.waitFor(() => expect(copies()).toEqual(['transcript-prompt', 'transcript-text']))
    expect(items()).toEqual([])
  })

  it('a worfy Session that does not run offers it too', async () => {
    await openFile()
    expect(rows()).toEqual(['transcript-prompt', 'transcript-text'])
  })

  it.each([
    ['a Session of Codex', () => openLive({ ...WORFY, vendor: 'codex' }, { vendor: 'codex' })],
    ['a Product Session', () => openLive({ ...WORFY, kind: 'product' }, { kind: 'product' })],
    ['a Product Session that does not run', () => openFile({ ...WORFY, kind: 'product' })],
    ['a Session of Codex that does not run', () => openFile({ ...WORFY, vendor: 'codex' })],
    ['a Session started in a terminal', () => openFile({ origin: 'external', source: 'terminal', sessionId: SESSION, cwd: ROOT })],
    ["a Subagent's transcript", () => openFile(WORFY, 'agent-1')],
  ])('%s has no such item: Copy alone', async (_name, open) => {
    await open()
    expect(items()).toEqual([])
    expect(copies()).toEqual(['transcript-prompt', 'transcript-text'])
  })

  // Copy (worfy-polish ticket 206): only the history of Codex keeps the lines that name the attachments in the text.
  it.each([
    ['of Codex', 'look', () => openLive({ ...WORFY, vendor: 'codex' }, { vendor: 'codex' })],
    ['of Codex that does not run', 'look', () => openFile({ ...WORFY, vendor: 'codex' })],
    ['of Codex started in a terminal', 'look', () => openFile({ origin: 'external', source: 'terminal', vendor: 'codex', sessionId: SESSION, cwd: ROOT })],
    ['of Codex on a Node the window reads first', 'look', () => openLive({ ...WORFY, vendor: 'codex' }, { vendor: undefined })],
    ['of Claude Code', SENT, () => openLive()],
    ['of Claude Code that does not run', SENT, () => openFile()],
    ['started in a terminal', SENT, () => openFile({ origin: 'external', source: 'terminal', sessionId: SESSION, cwd: ROOT })],
  ])('Copy of a prompt of a Session %s', async (_name, copied, open) => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const read = { found: true, events: [prompt(SENT), says('the answer', 'm2')], reset: false, more: false, cursor: { offset: 9, fileId: 'f' } }
    answers['claudeHome.transcript'] = () => read
    try {
      await open()
      fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[0] as HTMLElement)
      expect(writeText.mock.calls).toEqual([[copied]])
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it.each([
    ['codex', 'look'],
    ['claude', SENT],
  ])("Copy of a prompt of an Orchestrator on '%s'", async (vendor, copied) => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    answers['claudeHome.transcript'] = () => ({ found: true, events: [prompt(SENT), says('the answer', 'm2')], reset: false, more: false, cursor: { offset: 9, fileId: 'f' } })
    answers['orchestrator.view'] = () => ({ view: { projectId: PROJECT, nodeId: NODE, vendor, sessionId: `pending-${NODE}`, state: 'idle', error: null, model: null, costUsd: 0, statusBlock: null, version: 1 } })
    answers['layout.get'] = () => ({ projectId: PROJECT, layout: { nodes: [{ ...node({ sessionId: SESSION, costUsd: 0 }), kind: 'orchestrator' }], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 })
    try {
      const { SessionPanel } = await import('../../src/renderer/session/SessionView')
      render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
      await vi.waitFor(() => expect(screen.getAllByText('the answer').length).toBeGreaterThan(0))
      await settle()
      fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[0] as HTMLElement)
      expect(writeText.mock.calls).toEqual([[copied]])
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it.each([
    ['runs', () => openLive()],
    ['does not run', () => openFile()],
  ])('a Session that %s on a Linked machine that shares read-only has no such item: Copy alone', async (_name, open) => {
    vi.doMock('../../src/renderer/projects/useProjects', async (original) => ({ ...(await original<object>()), useReadOnly: () => 'Studio' }))
    await open()
    expect(items()).toEqual([])
    expect(copies()).toEqual(['transcript-prompt', 'transcript-text'])
  })

  it.each([
    ['runs', () => openLive()],
    ['does not run', () => openFile()],
  ])('a Session that %s: a press forks it after that message, and the new Session is shown', async (_name, open) => {
    const navigation = await open()
    press(1)
    await settle()
    expect(forks()).toEqual([{ projectId: PROJECT, sessionId: SESSION, messageId: 'a1' }])
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'session', opened: { [PROJECT]: { nodeId: 'node-fork', projectId: PROJECT } } })
  })

  it('a second press while the fork is made makes no second one', async () => {
    let made: (value: unknown) => void = () => undefined
    answers['sessions.fork'] = () => new Promise((done) => (made = done))
    await openFile()
    press(0)
    press(1)
    expect(forks()).toEqual([{ projectId: PROJECT, sessionId: SESSION, messageId: 'u1' }])
    made(view('node-fork', FORK))
    await settle()
    answers['sessions.fork'] = () => view('node-fork', FORK)
    press(1)
    expect(forks()).toHaveLength(2)
  })

  it("main's refusal is a toast in its words, and the view stays", async () => {
    delete answers['sessions.fork']
    const navigation = await openFile()
    const { toasts } = await import('../../src/renderer/toast/toasts')
    press(0)
    await settle()
    expect(toasts.getState().toasts.filter((toast) => toast.id === 'session-fork')).toMatchObject([{ kind: 'error', text: 'Could not fork the Session: no sessions.fork' }])
    expect(navigation.useNavigation.getState().opened[PROJECT]).toMatchObject({ nodeId: NODE })
  })

  it('a user who went to another Session meanwhile stays there', async () => {
    let made: (value: unknown) => void = () => undefined
    answers['sessions.fork'] = () => new Promise((done) => (made = done))
    const navigation = await openFile()
    press(0)
    act(() => navigation.openSession({ nodeId: 'node-other', projectId: PROJECT }))
    made(view('node-fork', FORK))
    await settle()
    expect(navigation.useNavigation.getState().opened[PROJECT]?.nodeId).toBe('node-other')
  })

  it('a user who went to the Canvas meanwhile stays there', async () => {
    let made: (value: unknown) => void = () => undefined
    answers['sessions.fork'] = () => new Promise((done) => (made = done))
    const navigation = await openFile()
    press(0)
    act(() => navigation.setView('canvas'))
    made(view('node-fork', FORK))
    await settle()
    expect(navigation.useNavigation.getState()).toMatchObject({ view: 'canvas', opened: { [PROJECT]: { nodeId: NODE } } })
  })
})
