// What a chat shows while its history is read (worfy-polish ticket 621): the outlines of messages, never "No messages yet"
// before it is known; why it was not read, with Retry that reads again; the copy of an earlier visit at once. In the Session
// view of the Orchestrator, in the read-only view of a Session and of a Subagent, and in the Assistant's section.
//
// The views and their stores are real; a fake bridge answers, each read of a transcript when the test says so.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { AssistantView } from '../../src/shared/assistant/window'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { LOADING_LONG_MS, LOADING_SHOWN_MS } from '../../src/renderer/theme/kit/loading'

const ROOT = '/Users/user/projects/demo'
const PROJECT = { id: 'demo-0000000a', name: 'demo', path: ROOT, branch: 'main' }
const S = 'dddddddd-0000-4000-8000-000000000621'
const EMPTY_WORDS = 'No messages yet'

type Reply = { ok: true; value: unknown } | { ok: false; error: string }

/** The reads of a transcript main has not answered yet, oldest first. */
let reads: ((reply: Reply) => void)[]
let answers: Record<string, () => Promise<Reply> | Reply>
let handlers: { channel: string; handler: (payload: unknown) => void }[]

const settle = (): Promise<void> =>
  act(async () => {
    for (let round = 0; round < 20; round += 1) await Promise.resolve()
  })
const later = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const answerRead = async (reply: Reply): Promise<void> => {
  const read = reads.shift()
  if (read === undefined) throw new Error('nothing is read')
  read(reply)
  await settle()
}

const said = (text: string): AgentEvent => ({ type: 'text', text, messageId: text, parentToolUseId: null, synthetic: false })
const file = (...texts: string[]): Reply => ({
  ok: true,
  value: { found: true, events: texts.map(said), offsets: texts.map((_, at) => at * 100), cursor: { offset: texts.length * 100, fileId: 'dev:ino' }, reset: false, more: false, earlier: 0 },
})
const FAILED: Reply = { ok: false, error: 'the folder is gone' }

const outlines = (): HTMLElement | null => screen.queryByTestId('chat-loading')
/** Whether the outlines are to be seen, not only their room. */
const seen = (): boolean => outlines()?.querySelector<HTMLElement>('[aria-hidden="true"]')?.style.visibility === ''
const chat = (): string => screen.queryByTestId('transcript')?.textContent ?? ''

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  reads = []
  handlers = []
  const read = (): Promise<Reply> => new Promise((done) => reads.push(done))
  const node = { id: 'orch', kind: 'orchestrator', position: { x: 0, y: 0 }, data: { sessionId: S } }
  answers = {
    'projects.list': () => ({ ok: true, value: { projects: [PROJECT], activeId: PROJECT.id, revision: 1 } }),
    'layout.get': () => ({ ok: true, value: { projectId: PROJECT.id, layout: { nodes: [node], viewport: { x: 0, y: 0, zoom: 1 } }, revision: 1 } }),
    'sessions.views': () => ({ ok: true, value: { views: [] } }),
    'orchestrator.view': () => ({ ok: true, value: { view: null } }),
    'claudeHome.sessions': () => ({ ok: true, value: { live: [], history: [], codexLoading: false } }),
    'claudeHome.transcript': read,
    'claudeHome.subagentTranscript': read,
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string) => Promise.resolve(answers[channel]?.() ?? { ok: false, error: `no ${channel}` }),
    on: (channel: string, handler: (payload: unknown) => void) => handlers.push({ channel, handler }),
    off: () => undefined,
  } as unknown as WorfyBridge
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const VIEWS = {
  'the Orchestrator': async () => {
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    return render(<SessionPanel projectId={PROJECT.id} projectName="demo" nodeId="orch" blocks={[]} workSections={[]} />)
  },
  'a Session shown read-only': async () => {
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    return render(<ExternalSessionPanel projectId={PROJECT.id} nodeId="claude-session:dddd" sessionId={S} />)
  },
  'a Subagent': async () => {
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    return render(<ExternalSessionPanel projectId={PROJECT.id} nodeId="claude-session:dddd" sessionId={S} agentId="agent-1" />)
  },
}

describe.each(Object.entries(VIEWS))('the chat of %s', (_name, open) => {
  it('shows outlines while its history is read, and the rows in their place', async () => {
    await open()
    await settle()
    expect(chat()).not.toContain(EMPTY_WORDS)
    expect([outlines() !== null, seen()]).toEqual([true, false])
    later(LOADING_SHOWN_MS)
    expect(seen()).toBe(true)
    expect(chat()).not.toContain(EMPTY_WORDS)
    later(LOADING_LONG_MS)
    expect(screen.getByTestId('loading-long').textContent).toBe('Still loading\u2026')
    await answerRead(file('first answer', 'last answer'))
    expect(outlines()).toBeNull()
    expect(chat()).toContain('last answer')
  })

  it('says that there are no messages once the history is read and holds none', async () => {
    await open()
    await settle()
    await answerRead(file())
    expect(outlines()).toBeNull()
    expect(chat()).toContain(EMPTY_WORDS)
  })

  it('says why the history was not read, and Retry reads it again', async () => {
    await open()
    await settle()
    await answerRead(FAILED)
    expect(outlines()).toBeNull()
    expect(document.body.textContent).not.toContain(EMPTY_WORDS)
    expect(screen.getByTestId('load-failed').textContent).toContain('the folder is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(screen.queryByTestId('load-failed')).toBeNull()
    expect(outlines()).not.toBeNull()
    await answerRead(file('it is back'))
    expect(chat()).toContain('it is back')
  })
})

// A chat opened on a turn, from Run history for one (worfy-polish ticket 622): its Sequence view waits for the same history.
describe.each([
  ['the Orchestrator', async (turn: { at: number; seq: number }) => {
    const { SessionPanel } = await import('../../src/renderer/session/SessionView')
    render(<SessionPanel projectId={PROJECT.id} projectName="demo" nodeId="orch" blocks={[]} workSections={[]} turn={turn} />)
  }],
  ['a Session shown read-only', async (turn: { at: number; seq: number }) => {
    const { ExternalSessionPanel } = await import('../../src/renderer/session/ExternalSessionPanel')
    render(<ExternalSessionPanel projectId={PROJECT.id} nodeId="claude-session:dddd" sessionId={S} turn={turn} />)
  }],
])('the Sequence view of %s opened on a turn', (_name, open) => {
  const NONE = 'No message of yours in this Session yet'
  const sequence = (): HTMLElement => screen.getByTestId('sequence-view')

  it('shows outlines while the history is read, and the words once it is read and has none', async () => {
    await open({ at: 1, seq: 1 })
    await settle()
    expect(sequence().textContent).not.toContain(NONE)
    expect(within(sequence()).queryByTestId('sequence-reading')).not.toBeNull()
    await answerRead(file())
    expect(within(sequence()).queryByTestId('sequence-reading')).toBeNull()
    expect(sequence().textContent).toContain(NONE)
  })

  it('says why the history was not read, with Retry', async () => {
    await open({ at: 1, seq: 1 })
    await settle()
    await answerRead(FAILED)
    // The read-only view says it in place of both its views.
    const place = screen.queryByTestId('sequence-view') ?? document.body
    expect(place.textContent).not.toContain(NONE)
    expect(within(place).getByTestId('load-failed').textContent).toContain('the folder is gone')
    fireEvent.click(within(place).getByRole('button', { name: 'Retry' }))
    await settle()
    expect(within(sequence()).queryByTestId('sequence-reading')).not.toBeNull()
  })
})

describe('the chat of a Session', () => {
  it('shows the copy of the last visit at once, with no outlines, while it is read again', async () => {
    const first = await VIEWS['a Session shown read-only']()
    await settle()
    await answerRead(file('from the last visit'))
    first.unmount()
    await VIEWS['a Session shown read-only']()
    expect(outlines()).toBeNull()
    expect(chat()).toContain('from the last visit')
  })

  it('is not told empty before the Canvas says which Session the Orchestrator had', async () => {
    answers['layout.get'] = () => new Promise<Reply>(() => undefined)
    await VIEWS['the Orchestrator']()
    await settle()
    later(LOADING_SHOWN_MS)
    expect(seen()).toBe(true)
    expect(chat()).not.toContain(EMPTY_WORDS)
  })

  it('says why the Canvas did not say it, and Retry asks again', async () => {
    const layout = answers['layout.get']!
    answers['layout.get'] = () => FAILED
    await VIEWS['the Orchestrator']()
    await settle()
    expect(screen.getByTestId('load-failed').textContent).toContain('the folder is gone')
    expect(chat()).not.toContain(EMPTY_WORDS)
    answers['layout.get'] = layout
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(outlines()).not.toBeNull()
    await answerRead(file('the last answer'))
    expect(chat()).toContain('the last answer')
  })

  it('Retry of a file that holds no message and did not change says again that there are none', async () => {
    // The file of a Subagent is read again every few seconds, from the end of the last read: the second one fails.
    await VIEWS['a Subagent']()
    await settle()
    await answerRead(file())
    for (let second = 0; second < 60 && reads.length === 0; second += 1) later(1000)
    await answerRead(FAILED)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(outlines()).not.toBeNull()
    await answerRead({ ok: true, value: { found: true, events: [], offsets: [], cursor: { offset: 0, fileId: 'dev:ino' }, reset: false, more: false } })
    expect([outlines(), chat().includes(EMPTY_WORDS)]).toEqual([null, true])
  })
})

/** The Orchestrator of a Linked machine that shares its Projects read-only: its Node comes with the Layout. */
async function openReadOnly(): Promise<void> {
  vi.doMock('../../src/renderer/projects/useProjects', async (original) => ({ ...(await original<object>()), useReadOnly: () => 'Studio gives this Machine read-only access' }))
  const { SessionView } = await import('../../src/renderer/session/SessionView')
  render(<SessionView projectId={PROJECT.id} projectName="demo" />)
  await settle()
}

describe.each([
  ['the Orchestrator', async () => void (await VIEWS['the Orchestrator']())],
  ['the Orchestrator on a read-only screen', openReadOnly],
])('the Canvas and then the history of %s are one wait', (_name, open) => {
  let layouts: ((reply: Reply) => void)[]
  let layout: Reply
  const answerLayout = async (reply: Reply): Promise<void> => {
    layouts.shift()!(reply)
    // Of more than one part that asked, each has its answer.
    for (const rest of layouts.splice(0)) rest(reply)
    await settle()
  }
  beforeEach(async () => {
    layout = await answers['layout.get']!()
    layouts = []
    answers['layout.get'] = () => new Promise((done) => layouts.push(done))
  })
  afterEach(() => void vi.doUnmock('../../src/renderer/projects/useProjects'))

  it('the outlines stay as the Canvas answers, and the words come five seconds after the first moment', async () => {
    await open()
    later(1000)
    expect(seen()).toBe(true)
    await answerLayout(layout)
    expect(seen()).toBe(true)
    later(LOADING_LONG_MS - 1001)
    expect(screen.queryByTestId('loading-long')).toBeNull()
    later(1)
    expect(screen.queryByTestId('loading-long')).not.toBeNull()
  })

  it('Retry of a Canvas that was not read shows the outlines, a second refusal is seen, and its wait is a new one', async () => {
    await open()
    later(LOADING_LONG_MS)
    await answerLayout(FAILED)
    expect([outlines(), screen.queryAllByTestId('load-failed').length]).toEqual([null, 1])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect([seen(), screen.queryByTestId('load-failed')]).toEqual([false, null])
    later(LOADING_SHOWN_MS)
    expect([seen(), screen.queryByTestId('loading-long')]).toEqual([true, null])
    await answerLayout({ ok: false, error: 'still no folder' })
    expect(outlines()).toBeNull()
    expect(screen.getByTestId('load-failed').textContent).toContain('still no folder')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    await answerLayout(layout)
    await answerRead(file('the last answer'))
    expect(chat()).toContain('the last answer')
  })
})

describe('the Transcript', () => {
  const rows = [said('said now')]

  it('over the messages of now says that the ones before them are read, or were not, with Retry', async () => {
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    const { rerender } = render(<Transcript events={rows} read={{ state: 'reading' }} />)
    const line = () => screen.getByTestId('transcript-reading')
    expect([screen.queryByTestId('transcript-reading'), chat().includes('said now'), outlines()]).toEqual([null, true, null])
    later(LOADING_SHOWN_MS)
    expect([line().textContent, line().querySelector('.w-spinner') !== null]).toEqual(['Loading earlier\u2026', true])
    later(LOADING_LONG_MS)
    expect(line().textContent).toBe('Still loading\u2026')
    const retry = vi.fn()
    rerender(<Transcript events={rows} read={{ state: 'failed', reason: 'the folder is gone', retry }} />)
    expect(screen.queryByTestId('transcript-reading')).toBeNull()
    expect(screen.getByTestId('load-failed').textContent).toContain('Earlier messages were not read: the folder is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
    rerender(<Transcript events={rows} />)
    expect(screen.queryByTestId('load-failed')).toBeNull()
  })

  it('offers "Load earlier", and does not say that there are no messages, when the part read last has none', async () => {
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    const load = vi.fn()
    const { rerender } = render(<Transcript events={[]} earlier={{ load, loading: false }} />)
    expect(chat()).toBe('Load earlier')
    fireEvent.click(screen.getByTestId('transcript-load-earlier'))
    expect(load).toHaveBeenCalledTimes(1)
    rerender(<Transcript events={rows} firstIndex={-1} earlier={{ load, loading: false }} />)
    expect(chat()).toContain('said now')
    rerender(<Transcript events={[]} />)
    expect(chat()).toBe(EMPTY_WORDS)
  })

  it('"Load earlier" turns a Spinner while it reads', async () => {
    const { Transcript } = await import('../../src/renderer/session/Transcript')
    const { rerender } = render(<Transcript events={rows} earlier={{ load: () => undefined, loading: false }} />)
    const button = () => screen.getByTestId('transcript-load-earlier')
    expect(button().querySelector('.w-spinner')).toBeNull()
    rerender(<Transcript events={rows} earlier={{ load: () => undefined, loading: true }} />)
    expect([button().querySelector('.w-spinner') !== null, button().textContent]).toEqual([true, 'Loading earlier\u2026'])
  })
})

describe("the Assistant's section", () => {
  const VIEW: AssistantView = {
    on: true,
    projects: 1,
    items: [],
    snoozed: [],
    hidden: [],
    proposals: [],
    journal: [],
    conversation: [],
    summary: { since: 0, came: 0, done: 0, stopped: 0, waiting: 0, projects: [], first: [], text: { shown: null, writing: false, problem: null, rating: null } },
    usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
    workHours: true,
    linked: [],
    offer: { owed: false, notice: false },
  }

  it('shows outlines until main answers, says why it did not, and Retry asks again', async () => {
    const asked: ((reply: Reply) => void)[] = []
    answers['assistant.open'] = () => new Promise((done) => asked.push(done))
    const { default: AssistantSection } = await import('../../src/renderer/shell/sidebar/AssistantSection')
    render(<AssistantSection />)
    await settle()
    later(LOADING_SHOWN_MS)
    expect(seen()).toBe(true)
    asked.shift()!(FAILED)
    await settle()
    expect(outlines()).toBeNull()
    expect(screen.getByTestId('load-failed').textContent).toContain('the folder is gone')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(outlines()).not.toBeNull()
    asked.shift()!({ ok: true, value: { view: VIEW, reveal: false } })
    await settle()
    expect([outlines(), screen.queryByTestId('load-failed'), screen.getAllByRole('tab').length > 0]).toEqual([null, null, true])
  })
})
