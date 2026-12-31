// A side question in the Session view (worfy-polish ticket 181; src/renderer/session/side-questions.ts,
// SideQuestions.tsx): `/btw <question>` in the input field is asked by agent.sideQuestion, never sent as a message, and
// its answer stands over the field until it is dismissed, outside the transcript.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Attachment } from '../../src/shared/agent/attachments'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { noAnswer } from '../../src/shared/ipc/linked'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'

const READ_ONLY = 'Read only: the other Machine gave no write access'
let readOnly: string | null = null
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => readOnly,
}))

const VIEW: OrchestratorView = { projectId: 'alpha', nodeId: 'orch', sessionId: 'live-1', state: 'idle', error: null, model: 'claude-opus-5-5', costUsd: 0, statusBlock: null, version: 1 }
const FILE: Attachment = { kind: 'file', name: 'notes.txt', path: '/p/notes.txt', size: 3, copied: false }

let view: OrchestratorView
const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, (payload: unknown) => void>()
let sideQuestion: () => unknown
/** What main answers of the Session's Masking; null: it has none, and the field no shield. */
let maskingInput: unknown

beforeEach(() => {
  vi.resetModules()
  view = VIEW
  readOnly = null
  asked.length = 0
  handlers.clear()
  sideQuestion = () => ({ ok: true, value: { refused: null } })
  maskingInput = null
  const answers: Record<string, unknown> = {
    'layout.get': { projectId: 'alpha', revision: 0, layout: { nodes: [], viewport: { x: 0, y: 0, zoom: 1 } } },
    'orchestrator.view': { view },
    'orchestrator.open': view,
    'agent.send': undefined,
    'agent.controls': { settings: { model: null, effort: null, permissionMode: 'bypassPermissions' }, queue: { items: [], paused: false } },
    'agent.models': { models: [] },
    'agent.attachPick': { results: [{ ok: true, attachment: FILE }] },
  }
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: unknown) => {
      asked.push({ channel, input })
      if (channel === 'agent.sideQuestion') return Promise.resolve(sideQuestion())
      if (channel === 'agent.maskingInput' && maskingInput !== null) return Promise.resolve({ ok: true, value: maskingInput })
      return Promise.resolve(channel in answers ? { ok: true, value: answers[channel] } : { ok: false, error: `no ${channel}` })
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      // More than one module hears agent.event.
      const before = handlers.get(channel)
      handlers.set(channel, (payload) => (before?.(payload), handler(payload)))
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
})

afterEach(async () => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
  // Drafts and comments are written a moment late: written now, so none reaches the next test.
  ;(await import('../../src/renderer/session/drafts')).flushDrafts()
  ;(await import('../../src/renderer/session/quote-store')).flushQuotes()
  localStorage.clear()
})

const node = (id: string, archived = false): LayoutNode => ({
  id,
  kind: 'session',
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  hidden: false,
  locked: false,
  pinned: false,
  tags: [],
  data: {},
  ...(archived ? { archived: { at: 1, rule: 'idle' as const, batch: 'b1' } } : {}),
})
const layout = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })

async function mount() {
  const { SessionPanel } = await import('../../src/renderer/session/SessionView')
  render(<SessionPanel projectId="alpha" projectName="alpha" nodeId="orch" blocks={[]} />)
  await waitFor(() => expect(screen.getByTestId('picker-model').title).toContain('claude-opus-5-5'))
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Orchestrator' })
}

const type = async (field: HTMLElement, value: string) => {
  fireEvent.change(field, { target: { value } })
  await act(async () => {
    fireEvent.keyDown(field, { key: 'Enter' })
  })
}
const sides = () => asked.filter((each) => each.channel === 'agent.sideQuestion').map((each) => each.input as { sessionId: string; id: string; question: string })
const sent = () => asked.filter((each) => each.channel === 'agent.send')
/** main's view of the Orchestrator changes: another Session of its, or none. */
const become = (next: Partial<OrchestratorView>) => {
  view = { ...view, ...next, version: view.version + 1 }
  return act(async () => handlers.get('orchestrator.changed')?.(view))
}
const shown = () => screen.queryAllByTestId('side-question').map((each) => [within(each).getByTestId('side-question-text').textContent, within(each).getByTestId('side-question-reply').textContent])
const DISMISS = /^Dismiss side question: /
const answer = (id: string, reply: { answer: string | null; error: string | null }) => act(() => handlers.get('agent.sideAnswer')?.({ sessionId: 'live-1', id, ...reply }))

describe('/btw in the input field of the Session view', () => {
  it('asks aside and sends no message; the answer stands over the field, outside the transcript, until dismissed', async () => {
    const field = await mount()
    await type(field, '/btw What broke?')
    expect(sides()).toEqual([{ sessionId: 'live-1', id: expect.any(String) as string, question: 'What broke?' }])
    expect(sent()).toEqual([])
    expect(field.value).toBe('')
    expect(screen.getByTestId('side-question-text').textContent).toBe('What broke?')
    expect(screen.getByTestId('side-question-reply').textContent).toBe('Answering…')
    answer('another window', { answer: 'not ours', error: null })
    expect(screen.getByTestId('side-question-reply').textContent).toBe('Answering…')
    answer(sides()[0]!.id, { answer: 'It is the **parser**.', error: null })
    expect(within(screen.getByTestId('side-question-reply')).getByText('parser').tagName).toBe('STRONG')
    expect(screen.queryByTestId('transcript-prompt')).toBeNull()
    expect(screen.queryByTestId('transcript-text')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: DISMISS }))
    expect(screen.queryByTestId('side-question')).toBeNull()
  })

  it("carries the shield's choice for the message, and gives it back with a refused question (worfy-polish ticket 309)", async () => {
    maskingInput = { settings: { level: 'secrets', mode: 'mask' }, values: {} }
    const field = await mount()
    await act(async () => {
      fireEvent.click(await screen.findByTestId('masking-shield'))
    })
    const menu = await screen.findByTestId('masking-menu')
    await act(async () => {
      fireEvent.change(within(menu).getByRole('slider', { name: 'Masking level' }), { target: { value: '2' } })
    })
    const masking = { override: { level: 'secretsContacts', mode: 'mask' }, reveal: [] }
    sideQuestion = () => ({ ok: true, value: { refused: 'no' } })
    await type(field, '/btw who is anna.made-up@example.com')
    expect(sides()).toEqual([expect.objectContaining({ question: 'who is anna.made-up@example.com', masking })])
    expect(field.value).toBe('/btw who is anna.made-up@example.com')
    sideQuestion = () => ({ ok: true, value: { refused: null } })
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sides()[1]).toMatchObject({ masking })
    // The next question goes by the Project's settings.
    await type(field, '/btw and who else')
    expect(sides()[2]).not.toHaveProperty('masking')
  })

  it('a draft and its choice from before a restart go to the Session resumed under a temporary id (worfy-polish ticket 309)', async () => {
    maskingInput = { settings: { level: 'secrets', mode: 'mask' }, values: {} }
    const masking = { override: { level: 'secretsContacts', mode: 'mask' }, reveal: ['‹API_KEY_1›'] }
    localStorage.setItem('worfy.draft:chat:alpha/orch', '/btw is ‹API_KEY_1› of anna.made-up@example.com')
    localStorage.setItem('worfy.draftMasking:chat:alpha/orch', JSON.stringify({ sessionId: 'live-1', conversation: 'live-1', ...masking }))
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    const orch = { ...node('orch'), kind: 'orchestrator', data: { sessionId: 'live-1' } } as LayoutNode
    act(() => acceptLayoutState({ projectId: 'alpha', layout: layout(orch), revision: 1 }))
    const field = await mount()
    await become({ sessionId: 'pending-9' })
    await screen.findByTestId('masking-shield')
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter' })
    })
    expect(sides()).toEqual([expect.objectContaining({ sessionId: 'pending-9', masking })])
  })

  it('a refusal of main brings the text back into the field, its draft too, and leaves no question over it', async () => {
    const field = await mount()
    sideQuestion = () => ({ ok: true, value: { refused: 'The agent of this Session takes no side questions (/btw)' } })
    await type(field, '/btw one')
    expect(screen.getByTestId('input-error').textContent).toBe('The agent of this Session takes no side questions (/btw)')
    expect(field.value).toBe('/btw one')
    expect(shown()).toEqual([])
    const { draftKey, readDraft } = await import('../../src/renderer/session/drafts')
    expect(readDraft(draftKey('chat', 'alpha', 'orch'))).toBe('/btw one')
  })

  it('a call main failed, or never got, brings the text back with the reason', async () => {
    const field = await mount()
    sideQuestion = () => ({ ok: false, error: 'agent.sideQuestion: Mini is unreachable' })
    await type(field, '/btw one')
    expect(screen.getByTestId('input-error').textContent).toBe('Mini is unreachable')
    expect(field.value).toBe('/btw one')
    expect(shown()).toEqual([])
  })

  it.each([
    ['refuses', { ok: true, value: { refused: 'no side questions here' } }, 'no side questions here'],
    ['fails', { ok: false, error: 'agent.sideQuestion: Mini is unreachable' }, 'Mini is unreachable'],
  ])('a call main %s once the next message is typed leaves that text alone: the question stays over the field with the reason', async (_name, result, reason) => {
    const field = await mount()
    let settle: (result: unknown) => void = () => undefined
    sideQuestion = () => new Promise((resolve) => (settle = resolve))
    await type(field, '/btw one')
    fireEvent.change(field, { target: { value: 'the next message' } })
    await act(async () => settle(result))
    expect(field.value).toBe('the next message')
    expect(shown()).toEqual([['one', reason]])
    expect(screen.queryByTestId('input-error')).toBeNull()
  })

  it('a refusal that comes late to an empty field gives the text back, with no question over it', async () => {
    const field = await mount()
    let settle: (result: unknown) => void = () => undefined
    sideQuestion = () => new Promise((resolve) => (settle = resolve))
    await type(field, '/btw one')
    expect(shown()).toEqual([['one', 'Answering…']])
    await act(async () => settle({ ok: true, value: { refused: 'no' } }))
    expect(field.value).toBe('/btw one')
    expect(shown()).toEqual([])
    expect(screen.getByTestId('input-error').textContent).toBe('no')
  })

  it('a call the link timed out on keeps the question, which may have arrived: a late answer still finds it', async () => {
    const field = await mount()
    sideQuestion = () => ({ ok: false, error: noAnswer('agent.sideQuestion', 'Mini') })
    await type(field, '/btw one')
    expect(shown()).toEqual([['one', 'Mini did not answer in time']])
    expect(field.value).toBe('')
    answer(sides()[0]!.id, { answer: 'late', error: null })
    expect(shown()).toEqual([['one', 'late']])
  })

  it('a refusal takes its own question away, not the one before it', async () => {
    const field = await mount()
    await type(field, '/btw one')
    sideQuestion = () => ({ ok: true, value: { refused: 'no' } })
    await type(field, '/btw two')
    expect(shown()).toEqual([['one', 'Answering…']])
  })

  it('an answer that comes before main took the call is shown', async () => {
    const field = await mount()
    sideQuestion = () => {
      handlers.get('agent.sideAnswer')?.({ sessionId: 'live-1', id: sides()[0]!.id, answer: 'soon', error: null })
      return { ok: true, value: { refused: null } }
    }
    await type(field, '/btw one')
    expect(shown()).toEqual([['one', 'soon']])
  })

  it('shows why there is no answer in words, read out with the answers, not as an alert of its own', async () => {
    const field = await mount()
    await type(field, '/btw two')
    answer(sides()[0]!.id, { answer: null, error: 'Query closed before response received' })
    expect(shown()).toEqual([['two', 'Query closed before response received']])
    expect(screen.getByTestId('side-question-reply').getAttribute('aria-live')).toBe('polite')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('each of two questions waiting gets its own answer, in whatever order they come', async () => {
    const field = await mount()
    await type(field, '/btw one')
    await type(field, '/btw two')
    answer(sides()[1]!.id, { answer: 'second', error: null })
    expect(shown()).toEqual([
      ['one', 'Answering…'],
      ['two', 'second'],
    ])
    answer(sides()[0]!.id, { answer: 'first', error: null })
    expect(shown()).toEqual([
      ['one', 'first'],
      ['two', 'second'],
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss side question: one' }))
    expect(shown()).toEqual([['two', 'second']])
  })

  it('a round of comments on quotes stays for the next message', async () => {
    const field = await mount()
    const { addDraft, quoteKey, readQuotes } = await import('../../src/renderer/session/quote-store')
    const key = quoteKey('alpha', 'orch', 'live-1')
    act(() => void addDraft(key, { id: 'c1', anchor: 'msg_1#0', start: 4, end: 12, quote: 'the step', text: 'keep it', images: [], messageAt: 1_000, at: 2_000 }))
    await type(field, '/btw one')
    expect(sides().map((each) => each.question)).toEqual(['one'])
    expect(sent()).toEqual([])
    expect(readQuotes(key).drafts.map((each) => each.id)).toEqual(['c1'])
    expect(readQuotes(key).pending).toEqual([])
  })

  it('an answer that comes after Dismiss is dropped', async () => {
    const field = await mount()
    await type(field, '/btw one')
    fireEvent.click(screen.getByRole('button', { name: DISMISS }))
    answer(sides()[0]!.id, { answer: 'late', error: null })
    expect(screen.queryByTestId('side-question')).toBeNull()
  })

  it('an empty question is refused, and the field keeps its text', async () => {
    const field = await mount()
    await type(field, '/btw ')
    expect(screen.getByTestId('input-error').textContent).toBe('Type the question after /btw')
    expect(field.value).toBe('/btw ')
    expect(sides()).toEqual([])
    expect(sent()).toEqual([])
  })

  it('a question with files is refused, and the files stay', async () => {
    const field = await mount()
    await act(async () => {
      fireEvent.click(screen.getByTestId('input-attach'))
    })
    await screen.findByTestId('attachment-chip')
    await type(field, '/btw what is in it?')
    expect(screen.getByTestId('input-error').textContent).toBe('A side question (/btw) takes no files: remove them, or send a message')
    expect(screen.getByTestId('attachment-chip')).toBeTruthy()
    expect(sides()).toEqual([])
  })

  it('on a read-only screen of a Linked machine nothing is asked: the field is off and says why', async () => {
    readOnly = READ_ONLY
    const field = await mount()
    expect(field.disabled).toBe(true)
    expect(field.placeholder).toBe(READ_ONLY)
    await type(field, '/btw one')
    expect(sides()).toEqual([])
  })

  it('any other message goes to the agent as before', async () => {
    const field = await mount()
    await type(field, 'see /btw later')
    expect(sent().map((each) => each.input)).toEqual([{ sessionId: 'live-1', text: 'see /btw later' }])
    expect(sides()).toEqual([])
  })
})

describe('a side question belongs to the conversation it was asked in', () => {
  it('another conversation on the same Node shows neither the question nor its late answer; the first one, shown again, does', async () => {
    const field = await mount()
    await type(field, '/btw one')
    await become({ sessionId: 'live-2' })
    expect(shown()).toEqual([])
    answer(sides()[0]!.id, { answer: 'late', error: null })
    expect(shown()).toEqual([])
    await type(field, '/btw two')
    expect(shown()).toEqual([['two', 'Answering…']])
    await become({ sessionId: 'live-1' })
    expect(shown()).toEqual([['one', 'late']])
  })

  it('a resumed Session keeps its questions as its temporary id becomes the one of its conversation', async () => {
    const field = await mount()
    await become({ sessionId: 'pending-1' })
    await type(field, '/btw one')
    expect(shown()).toEqual([['one', 'Answering…']])
    act(() => handlers.get('agent.event')?.({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } }))
    await become({ sessionId: 'sdk-1' })
    expect(shown()).toEqual([['one', 'Answering…']])
    answer(sides()[0]!.id, { answer: 'here', error: null })
    expect(shown()).toEqual([['one', 'here']])
    // Another Session's rename is none of this question's.
    act(() => handlers.get('agent.event')?.({ sessionId: 'sdk-2', event: { type: 'renamed', from: 'pending-2' } }))
    await become({ sessionId: 'sdk-2' })
    expect(shown()).toEqual([])
  })

  it('a Session that goes on under another conversation (a new id that was not a temporary one) shows none of them', async () => {
    const field = await mount()
    await type(field, '/btw one')
    act(() => handlers.get('agent.event')?.({ sessionId: 'sdk-2', event: { type: 'renamed', from: 'live-1' } }))
    await become({ sessionId: 'sdk-2' })
    answer(sides()[0]!.id, { answer: 'late', error: null })
    expect(shown()).toEqual([])
    await become({ sessionId: 'live-1' })
    expect(shown()).toEqual([['one', 'late']])
  })

  it('a conversation resumed under another temporary id shows its questions', async () => {
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    const orch = { ...node('orch'), kind: 'orchestrator', data: { sessionId: 'live-1' } } as LayoutNode
    act(() => acceptLayoutState({ projectId: 'alpha', layout: layout(orch), revision: 1 }))
    const field = await mount()
    await type(field, '/btw one')
    await become({ sessionId: 'pending-9' })
    expect(shown()).toEqual([['one', 'Answering…']])
    // Asked before the first init, and resumed once more without one.
    await type(field, '/btw two')
    await become({ sessionId: 'pending-10' })
    expect(shown().map(([question]) => question)).toEqual(['one', 'two'])
  })

  it('a question asked while the conversation has no id of its own stays as the Session gets one', async () => {
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    const field = await mount()
    await become({ sessionId: 'pending-1' })
    await type(field, '/btw one')
    act(() => handlers.get('agent.event')?.({ sessionId: 'sdk-1', event: { type: 'renamed', from: 'pending-1' } }))
    const orch = { ...node('orch'), kind: 'orchestrator', data: { sessionId: 'sdk-1' } } as LayoutNode
    act(() => acceptLayoutState({ projectId: 'alpha', layout: layout(orch), revision: 1 }))
    // Resumed again: another temporary id, the same conversation.
    await become({ sessionId: 'pending-2' })
    expect(shown()).toEqual([['one', 'Answering…']])
  })

  it('two Nodes of one Project keep their questions apart, even in one conversation', async () => {
    const { askAside, sideQuestionKey, useSideQuestions } = await import('../../src/renderer/session/side-questions')
    const of = { sessionId: 'live-1', conversation: 'live-1' }
    expect(await askAside(sideQuestionKey('alpha', 'one'), of, 'first', 0, () => true)).toBeNull()
    expect(await askAside(sideQuestionKey('alpha', 'two'), of, 'second', 0, () => true)).toBeNull()
    expect(sideQuestionKey('alpha', 'one')).not.toBe(sideQuestionKey('beta', 'one'))
    const { SideQuestions } = await import('../../src/renderer/session/SideQuestions')
    render(<SideQuestions id={sideQuestionKey('alpha', 'two')} projectId="alpha" {...of} />)
    expect(shown()).toEqual([['second', 'Answering…']])
    expect(Object.keys(useSideQuestions.getState().asked)).toHaveLength(2)
  })
})

describe('the side questions of a Node that is gone', () => {
  it('a Node deleted or archived takes its questions along (canvas/useLayout.ts); any other keeps them', async () => {
    const { askAside, sideQuestionKey, useSideQuestions } = await import('../../src/renderer/session/side-questions')
    const { acceptLayoutState } = await import('../../src/renderer/canvas/useLayout')
    for (const [project, id] of [['p1', 'gone'], ['p1', 'archived'], ['p1', 'kept'], ['p1', 'unseen'], ['p2', 'gone']] as const)
      await askAside(sideQuestionKey(project, id), { sessionId: 's', conversation: 's' }, 'q', 0, () => true)
    const keys = () => Object.keys(useSideQuestions.getState().asked)
    acceptLayoutState({ projectId: 'p1', layout: layout(node('gone'), node('archived'), node('kept')), revision: 1 })
    expect(keys()).toHaveLength(5)
    acceptLayoutState({ projectId: 'p1', layout: layout(node('archived', true), node('kept')), revision: 2 })
    expect(keys()).toEqual(['p1/kept', 'p1/unseen', 'p2/gone'])
  })
})
