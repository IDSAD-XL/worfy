// Where a round of questions is a poll and where it stays text (worfy-live-blocks ticket 02): the chats of the Session
// views, live and read-only, of either Vendor; nowhere else. And what its text can do there: nothing. Rendered against a
// fake bridge: no main process, no ~/.claude.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { LayoutNode } from '../../src/shared/layout/types'
import { mainThreadEvents, parseTranscriptLines } from '../../src/shared/transcript/parse'
import { SKILL_ROUND } from '../poll-samples'
import { ms } from '../time-scale'

const PROJECT = 'alpha-0000000b'
const ROOT = '/repo/alpha'
const SESSION = '86868686-8686-4868-8868-868686868686'
const NODE = 'node-1'
const EMAIL = 'anna.made-up@example.com'
const EMAIL_PH = '‹EMAIL_1›'

const sessionNode = (data: Record<string, unknown>) => ({ id: NODE, kind: 'session', x: 0, y: 0, w: 340, h: 220, hidden: false, locked: false, pinned: false, data })
const nodeView = (more: Record<string, unknown> = {}) => ({ projectId: PROJECT, nodeId: NODE, vendor: 'claude', kind: null, sessionId: SESSION, sdkSessionId: SESSION, state: 'idle', error: null, cwd: ROOT, model: null, version: 1, ...more })
const person = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, more: Partial<Extract<AgentEvent, { type: 'text' }>> = {}): AgentEvent => ({ type: 'text', text, messageId: 'm1', parentToolUseId: null, synthetic: false, ...more })
const SKILL: AgentEvent = { type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
const read = (content: string): AgentEvent[] => [
  { type: 'tool_use', id: 'toolu_read', name: 'Read', input: { file_path: '/repo/alpha/notes.md' }, parentToolUseId: null },
  { type: 'tool_result', toolUseId: 'toolu_read', content, isError: false, parentToolUseId: null },
]

let answers: Record<string, (input: unknown) => unknown>
const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let nodes: unknown[]
let past: AgentEvent[]

// The first load of the whole view takes longer than one test may on a busy computer, and a test cut off there leaves its
// bridge to the next ones.
beforeAll(async () => {
  await import('../../src/renderer/session/SessionView')
  await import('../../src/renderer/session/ExternalSessionPanel')
}, ms(60_000))

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  asked.length = 0
  handlers.clear()
  nodes = [sessionNode({ origin: 'worfy', vendor: 'claude', sessionId: SESSION })]
  past = []
  answers = {
    'projects.list': () => ({ projects: [{ id: PROJECT, name: 'alpha', path: ROOT, branch: 'main' }], activeId: PROJECT, revision: 1 }),
    'linked.state': () => ({ machines: [] }),
    'claudeHome.sessions': () => ({ live: [], history: [{ sessionId: SESSION, title: 'Photos', size: 10, modifiedAt: 0, live: false, cwd: ROOT }] }),
    'claudeHome.live': () => ({ live: [] }),
    'claudeHome.close': () => ({ closed: true }),
    'claudeHome.subagentTranscript': () => ({ found: past.length > 0, events: past, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'claudeHome.transcript': () => ({ found: past.length > 0, events: past, reset: false, more: false, cursor: { offset: 0, fileId: null } }),
    'layout.get': () => ({ projectId: PROJECT, layout: { nodes, viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 }),
    'sessions.views': () => ({ views: [nodeView()] }),
    'orchestrator.view': () => ({ view: null }),
    'agent.controls': () => ({ settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false }, quietSince: null }),
    'agent.maskingTable': () => ({ values: { [EMAIL_PH]: EMAIL } }),
    'agent.send': (input) => ({ text: (input as { text: string }).text }),
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      const answer = answers[channel]
      return Promise.resolve(answer ? { ok: true, value: answer(input) } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, [...(handlers.get(channel) ?? []), handler])
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  cleanup()
  // The write that waits for its delay would come into the storage of the next test.
  ;(await import('../../src/renderer/polls/poll-store')).flushPolls()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const settle = () => act(async () => new Promise((done) => setTimeout(done, 0)))
const polls = () => screen.queryAllByTestId('poll')
const log = () => screen.getByTestId('transcript')
const arrive = (...events: AgentEvent[]) => act(() => events.forEach((event) => handlers.get('agent.event')?.forEach((handler) => handler({ sessionId: SESSION, event }))))

/** The live view of the Session on the Node, with these events come. */
async function live(...events: AgentEvent[]): Promise<void> {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId={NODE} blocks={[]} />)
  await settle()
  arrive(...events)
  await settle()
}

/** The read-only view of the Session, or of a Subagent of it, over these events of its transcript. */
async function stored(events: AgentEvent[], agentId?: string): Promise<void> {
  past = events
  answers['sessions.views'] = () => ({ views: [] })
  const navigation = await import('../../src/renderer/session/navigation')
  const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
  navigation.openSession({ nodeId: NODE, projectId: PROJECT, external: { sessionId: SESSION, agentId } })
  render(<ExternalSessionPanel projectId={PROJECT} nodeId={NODE} sessionId={SESSION} agentId={agentId} />)
  await waitFor(() => expect(screen.getByTestId('transcript').textContent).not.toBe(''))
}

describe('a round of questions is a poll', () => {
  it('in the chat of a Session, once its message is finished, and is answered there', async () => {
    await live(person('/worfy:grill-me'), SKILL, { type: 'delta', kind: 'text', text: SKILL_ROUND, parentToolUseId: null })
    // A delta waits for the next frame.
    await waitFor(() => expect(log().textContent).toContain('Q1 - Storage'))
    expect(polls()).toHaveLength(0)
    arrive(says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Yes to all advice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    const text = 'Answers to your questions (2 of 2):\n\nQ1. Storage: yes, as you advise\nQ2. Retries: yes, as you advise'
    expect(asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => input)).toEqual([{ sessionId: SESSION, text, answerText: true }])
    arrive(person(text))
    expect(polls()[0]!.dataset.state).toBe('answered')
  })

  it('and stays open when worfy itself tells the agent to go on', async () => {
    await live(SKILL, says(SKILL_ROUND), { type: 'prompt', text: 'continue', own: true })
    expect(polls()[0]!.dataset.state).toBe('open')
    arrive({ type: 'prompt', text: 'later' })
    expect(polls()[0]!.dataset.state).toBe('chat')
  })

  it('and is answered by words that waited in the queue of before a restart (worfy-live-blocks ticket 06)', async () => {
    await live(SKILL, says(SKILL_ROUND), { type: 'prompt', text: 'S3, three times', own: true, waited: true })
    expect(polls()[0]!.dataset.state).toBe('chat')
  })

  it('in the chat of a Product Session', async () => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'claude', kind: 'product', sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [nodeView({ kind: 'product' })] })
    await live(SKILL, says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
    expect(within(polls()[0]!).getAllByTestId('poll-question')).toHaveLength(2)
  })

  it('in the history of a Session that does not run, inactive, with where to answer it', async () => {
    await stored([person('/worfy:grill-me'), SKILL, says(SKILL_ROUND)])
    await waitFor(() => expect(screen.getByTestId('poll-status').textContent).toBe('Resume this Session to answer'))
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    expect(screen.getAllByTestId('poll-question').map((each) => each.dataset.answered)).toEqual(['false', 'false'])
  })

  it('in the turns before Resume, folded where the person answered', async () => {
    past = [SKILL, says(SKILL_ROUND), person('1 yes, 2 later')]
    await live()
    expect(polls().map((each) => each.dataset.state)).toEqual(['chat'])
  })
})

describe('a Codex Session (worfy-live-blocks ticket 07)', () => {
  const command = (output: string, more: object = {}): AgentEvent[] => [
    { type: 'tool_use', id: 'exec-1', name: 'commandExecution', input: { command: "/bin/zsh -lc 'cat notes.md'", cwd: ROOT }, parentToolUseId: null, ...more },
    { type: 'tool_result', toolUseId: 'exec-1', content: output, isError: false, parentToolUseId: null },
  ]
  const GRILLING = command('The instructions of the skill.', { skills: ['grilling'] })

  beforeEach(() => {
    nodes = [sessionNode({ origin: 'worfy', vendor: 'codex', sessionId: SESSION })]
    answers['sessions.views'] = () => ({ views: [nodeView({ vendor: 'codex' })] })
  })

  it('has its round as a poll, answered by one message; a round it read with a command is text', async () => {
    await live(person('ask me about the photos'), ...GRILLING, says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
    fireEvent.click(screen.getAllByRole('button', { name: 'No' })[1]!)
    fireEvent.click(screen.getByRole('button', { name: 'Yes to all advice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    const text = 'Answers to your questions (2 of 2):\n\nQ1. Storage: yes, as you advise\nQ2. Retries: no, not as you advise'
    expect(asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => input)).toEqual([{ sessionId: SESSION, text, answerText: true }])
    arrive(person(text))
    expect(polls()[0]!.dataset.state).toBe('answered')
    expect(screen.getAllByTestId('poll-answer').map((each) => each.textContent)).toEqual(['Q1StorageYes, as advised', 'Q2RetriesNo, not as advised'])
    const other = SKILL_ROUND.replace('Storage', 'Price')
    arrive(...command(`Notes\n${other}`), says(other, { messageId: 'm2' }))
    expect(log().textContent).toContain('Q1 - Price')
    expect(polls()).toHaveLength(1)
  })

  it('that never read the skill has it as a poll too', async () => {
    await live(person('ask me about the photos'), ...command('Nothing of it.'), says(SKILL_ROUND))
    expect(polls()).toHaveLength(1)
  })

  it('has it in the history of one that does not run too, inactive, with where to answer it', async () => {
    await stored([{ type: 'notice', kind: 'user', text: '$worfy:grill-me the photos', skills: ['worfy:grill-me'] }, says(SKILL_ROUND)])
    await waitFor(() => expect(polls()).toHaveLength(1))
    expect(polls()[0]!.dataset.state).toBe('open')
    await waitFor(() => expect(screen.getByTestId('poll-status').textContent).toBe('Resume this Session to answer'))
  })
})

describe('a press in Needs you (worfy-live-blocks ticket 06)', () => {
  /** What was scrolled to; jsdom does not scroll. */
  const shownBy = async (...events: AgentEvent[]): Promise<(Element | undefined)[]> => {
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this)
    }
    try {
      // The press comes first, the chat it opens reads its history after it.
      act(() => showPoll(SESSION))
      await live(...events)
      return scrolled
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  }
  const NEXT = SKILL_ROUND.replace('Storage', 'Price').replace('Q1', 'Q3').replace('Q2', 'Q4')

  it('brings the poll that waits into view, once', async () => {
    past = [SKILL, says(SKILL_ROUND), person('S3, three times'), says(NEXT, { messageId: 'm2' })]
    expect(await shownBy()).toEqual([polls()[1]])
    const again = vi.fn()
    polls()[1]!.scrollIntoView = again
    arrive(says('One more word.', { messageId: 'm3' }))
    await settle()
    expect(again).not.toHaveBeenCalled()
  })

  it('brings the later of two rounds, which took the place of the first', async () => {
    past = [SKILL, says(SKILL_ROUND), says(NEXT, { messageId: 'm2' })]
    expect(await shownBy()).toEqual([polls()[1]])
    expect(polls()[0]!.dataset.state).toBe('replaced')
  })

  it('waits for this visit to read the file, and goes to no poll an earlier visit left (worfy-polish ticket 605)', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    expect(polls().map((each) => each.dataset.state)).toEqual(['open'])
    cleanup()
    // Answered from elsewhere, and the agent asked again.
    past = [SKILL, says(SKILL_ROUND), person('S3, three times'), says(NEXT, { messageId: 'm2' })]
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const { invoke } = bridge
    let read: () => void = () => undefined
    const reads = new Promise<void>((done) => (read = done))
    bridge.invoke = (channel, input) => (channel === 'claudeHome.transcript' ? reads.then(() => invoke(channel, input)) : invoke(channel, input))
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this)
    }
    try {
      act(() => showPoll(SESSION))
      await live()
      // What the earlier visit left is on the screen, and the poll in it is over.
      expect(polls()).toHaveLength(1)
      expect(scrolled).toEqual([])
      read()
      await waitFor(() => expect(scrolled).toHaveLength(1), { timeout: ms(10_000) })
      expect(scrolled).toEqual([polls()[1]])
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('goes at once to the poll of a chat that is open already', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    const scrolled = vi.fn()
    polls()[0]!.scrollIntoView = scrolled
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    act(() => showPoll(SESSION))
    await settle()
    expect(scrolled).toHaveBeenCalledTimes(1)
  })

  it('leaves the chat where it opens when the poll is folded, or there is none', async () => {
    past = [SKILL, says(SKILL_ROUND), person('S3, three times')]
    expect(await shownBy()).toEqual([])
    cleanup()
    past = [says('Nothing is open.')]
    expect(await shownBy()).toEqual([])
  })

  // An Orchestrator writes for hours under its questions, and the chat opens on the end of its transcript.
  const reports = Array.from({ length: 3 }, (_, n) => file(wrote(`Report ${n} came.`)))
  const above = file(CALL, wrote(SKILL_ROUND))
  /** Before which offset of the file `input` asks for a window; the read of its end names none. */
  const offsetOf = (input: unknown) => (input as { back?: { before?: { offset: number } } }).back?.before?.offset
  /** The transcript in windows of 1000 bytes, `at` 0 the first of the file: the chat opens on the last. */
  const inWindows = (...windows: AgentEvent[][]) => {
    past = windows.at(-1)!
    answers['claudeHome.transcript'] = (input) => {
      const at = (offsetOf(input) ?? windows.length * 1_000) / 1_000 - 1
      return { found: true, reset: false, more: false, cursor: { offset: 9_000, fileId: 'f1' }, events: windows[at]!, offsets: windows[at]!.map(() => at * 1_000), earlier: at * 1_000 }
    }
  }
  const windowsRead = () => asked.filter(({ channel, input }) => channel === 'claudeHome.transcript' && offsetOf(input) !== undefined).length

  it('reads the earlier messages up to the poll, and no further', async () => {
    inWindows(file(['user', 'Begin']), above, ...reports)
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this)
    }
    try {
      const { showPoll } = await import('../../src/renderer/polls/poll-jump')
      act(() => showPoll(SESSION))
      await live()
      await waitFor(() => expect(scrolled).toHaveLength(1), { timeout: ms(10_000) })
      expect(scrolled).toEqual(polls())
      await settle()
      expect(windowsRead()).toBe(3)
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })

  it('reads up to the poll in a chat that was open before, whose file is opened again', async () => {
    inWindows(file(['user', 'Begin']), above, ...reports)
    await live()
    await settle()
    cleanup()
    expect(windowsRead()).toBe(0)
    expect((await shownBy()).length).toBeLessThan(2)
    await waitFor(() => expect(polls()).toHaveLength(1), { timeout: ms(10_000) })
    await settle()
    expect(windowsRead()).toBe(3)
  })

  it('reads none when the messages it opens on have the poll that took the place of all before', async () => {
    inWindows(above, file(CALL, wrote(SKILL_ROUND), ['user', 'S3, three times']))
    expect(await shownBy()).toEqual([])
    await settle()
    expect(windowsRead()).toBe(0)
  })

  it('reads no further when a read brings nothing, and a new press tries once more', async () => {
    inWindows(above, ...reports)
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    const bridge = (globalThis as unknown as { worfy: { invoke: (channel: string, input: unknown) => Promise<unknown> } }).worfy
    const { invoke } = bridge
    bridge.invoke = (channel, input) => {
      const answer = invoke(channel, input)
      return channel === 'claudeHome.transcript' && offsetOf(input) !== undefined ? Promise.resolve({ ok: false, error: 'EIO' }) : answer
    }
    const button = () => screen.getByTestId('transcript-load-earlier')
    act(() => showPoll(SESSION))
    await live()
    await waitFor(() => expect(windowsRead()).toBeGreaterThan(0), { timeout: ms(10_000) })
    for (let quiet = 0; quiet < 5; quiet += 1) await settle()
    expect(windowsRead()).toBe(1)
    expect(button().textContent).toBe('Load earlier')
    act(() => showPoll(SESSION))
    for (let quiet = 0; quiet < 5; quiet += 1) await settle()
    expect(windowsRead()).toBe(2)
  })

  it('reads none for another Session, nor without a press', async () => {
    inWindows(above, ...reports)
    await live()
    await settle()
    expect(windowsRead()).toBe(0)
    cleanup()
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    act(() => showPoll('another-session'))
    await live()
    await settle()
    expect(windowsRead()).toBe(0)
  })

  it('is of its Session alone', async () => {
    const { showPoll } = await import('../../src/renderer/polls/poll-jump')
    past = [SKILL, says(SKILL_ROUND)]
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    try {
      act(() => showPoll('another-session'))
      await live()
      expect(polls()).toHaveLength(1)
      expect(scrolled).not.toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
})

/** The events of the transcript file Claude Code writes, of these records: `[type, content, more]`. */
const file = (...records: [type: 'user' | 'assistant' | 'system', content: unknown, more?: object][]): AgentEvent[] =>
  mainThreadEvents(
    parseTranscriptLines(
      records.map(([type, content, more = {}], at) =>
        JSON.stringify({ type, uuid: `u${at}`, isSidechain: false, timestamp: `2026-12-29T10:00:${String(at).padStart(2, '0')}.000Z`, ...(type === 'system' ? { content } : { message: { role: type, id: `m${at}`, content } }), ...more }),
      ),
    ),
  )
const wrote = (text: string): ['assistant', unknown] => ['assistant', [{ type: 'text', text }]]
const CALL: ['assistant', unknown] = ['assistant', [{ type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'grilling' } }]]
const COMPACTION: [type: 'user' | 'system', content: unknown, more?: object][] = [
  ['system', 'Conversation compacted', { subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 90_000 } }],
  ['user', `This session is being continued from a previous conversation that ran out of context. The agent asked:\n${SKILL_ROUND}`, { isCompactSummary: true, isVisibleInTranscriptOnly: true }],
]
const ANSWERED = 'Answers to your questions (2 of 2):\n\nQ1. Storage: yes, as you advise\nQ2. Retries: yes, as you advise'
const states = () => polls().map((each) => each.dataset.state)
const changeView = (more: Record<string, unknown>) => act(() => handlers.get('sessions.changed')?.forEach((handler) => handler(nodeView(more))))
const messages = () => asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => input as { sessionId: string; text: string })
const answerAll = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Yes to all advice' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
  await settle()
}

describe('a compaction', () => {
  it('leaves the round before it a poll, and the answer to it goes as always', async () => {
    past = file(['user', '/grill-me'], CALL, wrote(SKILL_ROUND), ...COMPACTION)
    await live()
    expect(states()).toEqual(['open'])
    await answerAll()
    expect(messages().map(({ text }) => text)).toEqual([ANSWERED])
    arrive(person(ANSWERED))
    expect(states()).toEqual(['answered'])
  })

  it('does not hide that the skill was called: a round after it is a poll too', async () => {
    const next = SKILL_ROUND.replaceAll('photos', 'drawings').replace('Do we retry', 'Shall we retry')
    past = file(['user', '/grill-me'], CALL, wrote(SKILL_ROUND), ['user', '1 yes, 2 later'], ...COMPACTION, wrote(next))
    await live()
    expect(states()).toEqual(['chat', 'open'])
  })
})

describe('a Session of the terminal', () => {
  it('has its round as a poll, folded by an answer typed there', async () => {
    const round = [['user', '<command-name>/grill-me</command-name>\n<command-message>grill-me</command-message>\n<command-args></command-args>'], CALL, wrote(SKILL_ROUND)] as Parameters<typeof file>
    await stored(file(...round))
    await waitFor(() => expect(states()).toEqual(['open']))
    cleanup()
    vi.resetModules()
    await stored(file(...round, ['user', '1 yes, 2 only once']))
    await waitFor(() => expect(states()).toEqual(['chat']))
    expect(polls()[0]!.textContent).toContain('Answered in the chat')
  })

  it.each(['in the history', 'in the chat'])('is a poll while the beginning of its history is not loaded, and text once that shows it was copied: %s', async (where) => {
    past = file(wrote(SKILL_ROUND))
    const window = { found: true, reset: false, more: false, cursor: { offset: 9_000, fileId: 'f1' } }
    answers['claudeHome.transcript'] = (input) =>
      (input as { back?: { before?: unknown } }).back?.before === undefined ? { ...window, events: past, offsets: [4_096], earlier: 4_096 } : { ...window, events: file(['user', `Repeat this word for word:\n\n${SKILL_ROUND}`]), offsets: [0], earlier: 0 }
    await (where === 'in the chat' ? live() : stored(past))
    await waitFor(() => expect(states()).toEqual(['open']))
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    await waitFor(() => expect(log().textContent).toContain('Repeat this word for word'))
    expect(states()).toEqual([])
    expect(log().textContent).toContain('Q1 - Storage')
  })
})

describe('what is filled in and not sent', () => {
  const answeredIn = () => screen.getAllByTestId('poll-question').map((each) => each.dataset.answered)
  const inactive = () => screen.getByRole('button', { name: 'Send answers' }).getAttribute('aria-disabled')

  it('is there after Close and after Resume, under the same Session', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    changeView({ state: 'closed', version: 2 })
    await settle()
    expect([answeredIn(), inactive(), screen.getByTestId('poll-status').textContent]).toEqual([['true', 'false'], 'true', 'Resume this Session to answer'])
    // A resumed Session has a temporary id until its first turn.
    changeView({ sessionId: 'pending-1', state: 'idle', version: 3 })
    await settle()
    expect([answeredIn(), inactive()]).toEqual([['true', 'false'], null])
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    expect(messages().map(({ sessionId }) => sessionId)).toEqual(['pending-1'])
    expect(states()).toEqual(['waiting'])
  })

  /** The live Session has these messages in its queue. */
  const queue = (...texts: string[]) =>
    void (answers['agent.controls'] = () => ({
      settings: { model: null, effort: null, permissionMode: 'bypassPermissions' },
      queue: { items: texts.map((text, at) => ({ id: `q${at}`, text })), paused: false },
      quietSince: null,
    }))
  const restart = async () => {
    cleanup()
    ;(await import('../../src/renderer/polls/poll-store')).flushPolls()
    vi.resetModules()
    handlers.clear()
  }

  it('is answered once worfy itself sends it after a restart, and cannot go again', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    queue(ANSWERED)
    await answerAll()
    expect(states()).toEqual(['waiting'])
    await restart()
    // Continue delivers what the queue held as worfy's own message, beside «continue».
    queue()
    await live({ type: 'prompt', text: 'continue', own: true }, { type: 'prompt', text: ANSWERED, own: true })
    expect(states()).toEqual(['answered'])
    expect(screen.queryByTestId('poll-back')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send answers' })).toBeNull()
    expect(messages()).toHaveLength(1)
  })

  describe('and waits in a queue', () => {
    const back = () => screen.queryByTestId('poll-back')
    /** Sent while the agent worked: the message is in the queue of the live Session. */
    const queuedAnswer = async () => {
      past = [SKILL, says(SKILL_ROUND)]
      await live()
      queue(ANSWERED)
      await answerAll()
      await restart()
    }

    it('has a way back only once the queue of the live Session is known not to hold it', async () => {
      await queuedAnswer()
      await live()
      expect([states(), back()]).toEqual([['waiting'], null])
      await restart()
      queue()
      await live()
      expect(states()).toEqual(['waiting'])
      fireEvent.click(back()!)
      expect(states()).toEqual(['open'])
      expect(answeredIn()).toEqual(['true', 'true'])
    })

    it('has none while the queue is not known', async () => {
      await queuedAnswer()
      delete answers['agent.controls']
      await live()
      expect([states(), back()]).toEqual([['waiting'], null])
    })

    it('has none in the Node that waits for Continue, which sends it', async () => {
      await queuedAnswer()
      queue()
      answers['sessions.views'] = () => ({ views: [nodeView({ state: 'closed', restart: { at: 1, reason: 'It was waiting for your answer.' } })] })
      await live()
      expect([states(), back()]).toEqual([['waiting'], null])
    })

    it('has none in the view of the history, whose Session may run', async () => {
      await queuedAnswer()
      await stored(past)
      await waitFor(() => expect(states()).toEqual(['waiting']))
      expect(back()).toBeNull()
    })
  })

  it('is there in the view of the history, with the reason it cannot go', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    fireEvent.click(screen.getAllByTestId('poll-yes')[1]!)
    cleanup()
    await stored(past)
    await waitFor(() => expect(answeredIn()).toEqual(['false', 'true']))
    // The Session runs, on its Node: there it is answered.
    expect([inactive(), screen.getByTestId('poll-status').textContent]).toEqual(['true', 'Open this Session to answer'])
  })

  it('is there on the new Node that Resume of an older conversation makes', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    cleanup()
    // The Node went on with another Session; the older one is resumed from the history on a Node of its own.
    answers['sessions.views'] = () => ({ views: [nodeView({ nodeId: 'node-2', version: 2 })] })
    changeView({ nodeId: 'node-2', version: 2 })
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT} projectName="alpha" nodeId="node-2" blocks={[]} />)
    await settle()
    expect([answeredIn(), inactive()]).toEqual([['true', 'false'], null])
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    arrive(person(messages()[0]!.text))
    await settle()
    ;(await import('../../src/renderer/polls/poll-store')).flushPolls()
    expect([states(), Object.keys(localStorage).filter((name) => name.startsWith('worfy.polls:'))]).toEqual([['answered'], []])
  })

  it('stays in an archived Node, whose buttons are inactive with the reason', async () => {
    past = [SKILL, says(SKILL_ROUND)]
    await live()
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    cleanup()
    nodes = [{ ...sessionNode({ origin: 'worfy', vendor: 'claude', sessionId: SESSION }), archived: { at: 1, rule: 'idle', batch: 'b1' } }]
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    act(() => acceptLayoutState({ projectId: PROJECT, layout: { nodes: nodes as LayoutNode[], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 2 }))
    await live()
    expect([answeredIn(), inactive(), screen.getByTestId('poll-status').textContent]).toEqual([['true', 'false'], 'true', 'Resume this Session to answer'])
  })

  it('goes with the Session to its new id', async () => {
    await live(SKILL, says(SKILL_ROUND))
    fireEvent.click(screen.getAllByTestId('poll-yes')[0]!)
    const next = '97979797-9797-4979-8979-979797979797'
    act(() => handlers.get('agent.event')?.forEach((handler) => handler({ sessionId: next, event: { type: 'renamed', from: SESSION, newConversation: false } })))
    changeView({ sessionId: next, sdkSessionId: next, version: 2 })
    await settle()
    expect(answeredIn()).toEqual(['true', 'false'])
  })
})

describe('Copy under the message', () => {
  it('gives the text of the agent as it is', async () => {
    const copied: string[] = []
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as object, { clipboard: { writeText: async (text: string) => void copied.push(text) } }))
    try {
      const text = `I read the plan.\n\n${SKILL_ROUND}`
      await live(SKILL, says(text))
      expect(polls()).toHaveLength(1)
      fireEvent.click(screen.getByRole('button', { name: /^Copy/ }))
      await settle()
      expect(copied).toEqual([text])
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

// worfy-polish ticket 625.
it('a round the agent asks by itself is a poll, though no skill was called', async () => {
  await live(person('What is new there?'), says(SKILL_ROUND))
  expect(polls()).toHaveLength(1)
})

describe('the same text stays text', () => {
  const text = (): void => {
    expect(log().textContent).toContain('Q1 - Storage')
    expect(polls()).toHaveLength(0)
  }

  it('in a message of the person', async () => {
    await live(SKILL, person(SKILL_ROUND.replaceAll('**', '')))
    text()
  })

  it('in the result of a tool, and in the answer that repeats it', async () => {
    await live(SKILL, ...read(`Notes\n${SKILL_ROUND}`), says(SKILL_ROUND))
    text()
  })

  it('of a Subagent', async () => {
    await stored([SKILL, says(SKILL_ROUND)], 'a1')
    text()
  })

  // A Ticket, an ADR, a PR and the preview of a file draw their text with Markdown itself.
  it('wherever else Markdown is drawn: only the rows of the Transcript and the answers of the Assistant ask for polls', async () => {
    const { Markdown } = await import('../../src/renderer/markdown/Markdown')
    const { PollsContext, usePolls } = await import('../../src/renderer/polls/polls')
    const Page = () => (
      <PollsContext.Provider value={usePolls({ events: [SKILL, says(SKILL_ROUND)], session: 's', sessionId: 's', refusal: null })}>
        <Markdown text={SKILL_ROUND} />
      </PollsContext.Provider>
    )
    render(<Page />)
    expect(document.body.textContent).toContain('❓ Q1 - Storage')
    expect(polls()).toHaveLength(0)
    const src = join(import.meta.dirname, '../../src/renderer')
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && /from '[./]*polls\/Poll'/.test(readFileSync(join(src, file), 'utf8')))
    expect(users.map((file) => file.replaceAll('\\', '/')).sort()).toEqual(['assistant/Answer.tsx', 'session/Transcript.tsx'])
  })
})

describe('the text of a poll', () => {
  const HOSTILE = [
    'Look: <img src=x onerror="globalThis.hit=1">',
    '❓ **Q1** - **Pick <img src=x onerror="globalThis.hit=2">**: Which <script>globalThis.hit=3</script> one, by [the plan](https://example.com/plan)?',
    '- (a) **<img src=x onerror="globalThis.hit=4">** - <b>bold</b>\n- (b) `rm -rf .`',
    '```sh\nrm -rf .\n```',
    '➡️ (b), [here](javascript:alert(1)).',
  ].join('\n\n')

  it('is drawn as text: no element of it, no command, and a link names its host', async () => {
    await live(SKILL, says(HOSTILE))
    const poll = polls()[0]!
    expect(log().querySelectorAll('img, script, iframe')).toHaveLength(0)
    expect((globalThis as { hit?: number }).hit).toBeUndefined()
    expect(within(poll).getAllByTestId('poll-option').map((each) => each.textContent)).toEqual(['a<img src=x onerror="globalThis.hit=4"> <b>bold</b>', 'brm -rf . Advice'])
    expect(poll.textContent).toContain('Pick <img src=x onerror="globalThis.hit=2">')
    expect(poll.querySelector('pre')).not.toBeNull()
    expect(within(poll).queryByRole('button', { name: /^Run/ })).toBeNull()
    expect(within(poll).getByRole('link', { name: 'the plan' }).parentElement!.textContent).toContain('example.com')
    expect(poll.querySelector('[href^="javascript"]')).toBeNull()
  })
})

describe('Masking', () => {
  const ROUND = `❓ **Q1** - **Mail to ${EMAIL_PH}**: Who gets it?\n\n- (a) ${EMAIL_PH}\n- (b) nobody\n\n➡️ (a), ${EMAIL_PH} asked for it.`

  it('shows the real value in every label and sends the placeholder', async () => {
    await live(SKILL, says(ROUND))
    await waitFor(() => expect(screen.getAllByTestId('masked-value').map((value) => [value.textContent, value.title])).toEqual([1, 2, 3].map(() => [EMAIL, EMAIL_PH])))
    expect(polls()[0]!.textContent).not.toContain(EMAIL_PH)
    expect(polls()[0]!.getAttribute('aria-label')).toBe(`1 question: Mail to ${EMAIL}`)
    fireEvent.click(screen.getAllByTestId('poll-option')[0]!, { detail: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'Send answers' }))
    await settle()
    const text = `Answers to your questions (1 of 1):\n\nQ1. Mail to ${EMAIL_PH}: (a) ${EMAIL_PH}`
    expect(asked.filter(({ channel }) => channel === 'agent.send').map(({ input }) => (input as { text: string }).text)).toEqual([text])
    arrive(person(text))
    expect(screen.getByTestId('poll-answer').textContent).toBe(`Q1Mail to ${EMAIL}${EMAIL}`)
  })
})
