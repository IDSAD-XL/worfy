// The renderer's side of Claude Code's questions with answer options (worfy-ui ticket 17): the card
// in the transcript (session/QuestionCard.tsx through rows/QuestionRequest.tsx), the "Waits for
// answer" badge on a Session Node (canvas/badges/WaitsForAnswer.tsx) and the toast of a question
// whose Session is not on screen (session/question-toast.ts). Against a fake bridge.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'

type Request = Extract<AgentEvent, { type: 'question_request' }>

const screenState = vi.hoisted(() => ({ readOnly: null as string | null }))
vi.mock('../../src/renderer/projects/useProjects', async (original) => ({
  ...(await original<typeof import('../../src/renderer/projects/useProjects')>()),
  useReadOnly: () => screenState.readOnly,
}))
vi.mock('../../src/renderer/projects/read-only-now', () => ({ readOnlyNow: () => screenState.readOnly, answerReadOnly: () => undefined }))

const DATABASE = {
  question: 'Which database should the cache use?',
  header: 'Database',
  multiSelect: false,
  options: [
    { label: 'Postgres', description: 'The server the app already runs', preview: null },
    { label: 'SQLite', description: 'A file next to the app', preview: null },
  ],
}
const LAYOUT = {
  question: 'Which layout should the report use?',
  header: 'Layout',
  multiSelect: false,
  options: [
    { label: 'Table', description: 'Rows and columns', preview: '| Ticket | State |\n| --- | --- |\n| 17 | open |' },
    { label: 'Cards', description: 'One card per ticket', preview: '## 17\n\nState: **open**' },
  ],
}
const CHECKS = {
  question: 'Which checks should run first?',
  header: 'Checks',
  multiSelect: true,
  options: [
    { label: 'Lint', description: 'ESLint', preview: null },
    { label: 'Typecheck', description: 'tsc', preview: null },
    { label: 'Unit tests', description: 'vitest', preview: null },
  ],
}

const MASKED = { vendor: 'claude' as const, id: 's1' }

const request = (questions: Request['questions'] = [DATABASE], requestId = 'q-1'): Request => ({ type: 'question_request', requestId, toolUseId: 'toolu_q', questions })

const nodeView = (overrides: Partial<SessionNodeView> = {}): SessionNodeView => ({
  projectId: 'alpha',
  nodeId: 'node-7',
  vendor: 'claude',
  sessionId: 'sdk-7',
  sdkSessionId: 'sdk-7',
  state: 'needs_permission',
  error: null,
  cwd: '/Users/test/alpha',
  model: null,
  version: 1,
  ...overrides,
})

const asked: { channel: string; input: unknown }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let answers: Record<string, (input: unknown) => unknown>

beforeEach(() => {
  vi.resetModules()
  screenState.readOnly = null
  asked.length = 0
  handlers.clear()
  answers = {
    'agent.answerQuestion': () => ({ answered: true }),
    'sessions.views': () => ({ views: [] }),
  }
  const bridge = {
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
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
})

afterEach(() => {
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const emit = (sessionId: string, event: AgentEvent) =>
  act(() => {
    for (const handler of handlers.get('agent.event') ?? []) handler({ sessionId, event })
  })

const answered = () => asked.filter((each) => each.channel === 'agent.answerQuestion').map((each) => each.input)

/** The live transcript of Session s1, fed by `emit`. */
async function renderLive() {
  const { useSessionLog } = await import('../../src/renderer/session/store')
  const { Transcript } = await import('../../src/renderer/session/Transcript')
  function Live() {
    const log = useSessionLog('s1')
    return <Transcript events={log.events} sessionId="s1" masking={MASKED} />
  }
  return render(<Live />)
}

async function renderCard(events: AgentEvent[]) {
  await renderLive()
  for (const event of events) emit('s1', event)
  return screen.getByTestId('question-card')
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element)
    await Promise.resolve()
  })
}

async function key(element: HTMLElement, name: string) {
  await act(async () => {
    fireEvent.keyDown(element, { key: name })
    await Promise.resolve()
  })
}

const options = (card: HTMLElement) => within(card).getAllByTestId('question-option')

describe('the question card', () => {
  it('shows the header, the question and the options with their descriptions; Submit waits for an answer', async () => {
    const card = await renderCard([request()])
    expect(within(card).getByTestId('question-header').textContent).toBe('Database')
    expect(within(card).getByTestId('question-text').textContent).toBe('Which database should the cache use?')
    expect(options(card).map((each) => each.textContent)).toEqual(['1PostgresThe server the app already runs', '2SQLiteA file next to the app'])
    expect(options(card).map((each) => each.getAttribute('role'))).toEqual(['radio', 'radio'])
    expect((within(card).getByTestId('question-submit') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId('permission-card')).toBeNull()
  })

  it('keeps the line breaks of the question: a list in it stays a list (worfy-variants ticket 01)', async () => {
    await renderLive()
    const lines = 'Three directions:\nA · Board: columns by state\nB · Table: many short rows\nC · Timeline: one ticket at a time'
    emit('s1', request([{ ...DATABASE, question: lines }]))
    expect(screen.getByTestId('question-text').textContent).toBe(lines)
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'session', 'question-card.css'), 'utf8')
    expect(/\.w-question__text \{([^}]*)\}/.exec(css)?.[1]).toMatch(/^\s*white-space: pre-line;$/m)
  })

  it('one option answers a single-choice question: Submit sends it for this request of this Session', async () => {
    const card = await renderCard([request()])
    await click(options(card)[1]!)
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    // Another option replaces it: one choice only.
    await click(options(card)[0]!)
    await click(options(card)[1]!)
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    await click(within(card).getByTestId('question-submit'))
    expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: [{ selected: ['SQLite'], other: null }] }])
  })

  it('"Other" text answers in place of an option of a single-choice question', async () => {
    const card = await renderCard([request()])
    await click(options(card)[0]!)
    await act(async () => {
      fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'Redis' } })
      await Promise.resolve()
    })
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'false'])
    await click(within(card).getByTestId('question-submit'))
    expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: [{ selected: [], other: 'Redis' }] }])
  })

  it('multiSelect options are switches, the "Other" text adds to them; Back / Next go between questions, Submit sends every answer', async () => {
    const card = await renderCard([request([LAYOUT, CHECKS])])
    const submit = within(card).getByTestId('question-submit') as HTMLButtonElement
    expect(within(card).getByTestId('question-text').textContent).toBe(LAYOUT.question)
    await click(options(card)[1]!)
    expect(submit.disabled).toBe(true)
    await click(within(card).getByTestId('question-next'))
    expect(within(card).getByTestId('question-text').textContent).toBe(CHECKS.question)
    expect(options(card).map((each) => each.getAttribute('role'))).toEqual(['checkbox', 'checkbox', 'checkbox'])
    await click(options(card)[2]!)
    await click(options(card)[0]!)
    await click(options(card)[1]!)
    await click(options(card)[1]!)
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true'])
    await act(async () => {
      fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'Format check' } })
      await Promise.resolve()
    })
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true'])
    expect(submit.disabled).toBe(false)
    // Back keeps what was picked.
    await click(within(card).getByTestId('question-back'))
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    await click(submit)
    expect(answered()).toEqual([
      {
        sessionId: 's1',
        requestId: 'q-1',
        answers: [
          { selected: ['Cards'], other: null },
          { selected: ['Unit tests', 'Lint'], other: 'Format check' },
        ],
      },
    ])
  })

  it('shows the preview of the option pointed at or picked, as markdown', async () => {
    const card = await renderCard([request([LAYOUT])])
    // The card took the focus, nothing else had it: the focused option's preview shows.
    expect(document.activeElement).toBe(options(card)[0])
    expect(within(card).getByTestId('question-preview').querySelector('table')).not.toBeNull()
    act(() => options(card)[0]!.blur())
    // The column stays, empty, so the options do not move under the pointer.
    expect(within(card).getByTestId('question-preview').dataset.empty).toBe('true')
    expect(within(card).getByTestId('question-preview').querySelector('table')).toBeNull()
    fireEvent.mouseEnter(options(card)[0]!)
    expect(within(card).getByTestId('question-preview').querySelector('table')).not.toBeNull()
    fireEvent.mouseLeave(options(card)[0]!)
    expect(within(card).getByTestId('question-preview').dataset.empty).toBe('true')
    await click(options(card)[1]!)
    expect(within(card).getByTestId('question-preview').querySelector('h2')?.textContent).toBe('17')
  })

  describe('with code blocks in a preview', () => {
    const CODE = { ...LAYOUT, options: [{ ...LAYOUT.options[0]!, preview: 'Run:\n\n```sh\npnpm test\n```\n\nthen\n\n```sh\npnpm lint\n```' }, LAYOUT.options[1]!] }
    let written: string[]
    beforeEach(() => {
      written = []
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => (written.push(text), Promise.resolve()) } })
    })
    afterEach(() => void Reflect.deleteProperty(navigator, 'clipboard'))
    const copies = (card: HTMLElement) => within(card).queryAllByRole('button', { name: 'Copy code' })

    it('keeps the preview of the focused option, not chosen, while the focus goes to one Copy in it and on to the next', async () => {
      const card = await renderCard([request([CODE])])
      const preview = within(card).getByTestId('question-preview')
      expect([document.activeElement, options(card)[0]!.dataset.chosen]).toEqual([options(card)[0], 'false'])
      // The focus of a mouse press: it leaves the option, whose preview stood only for that focus, before the click.
      for (const at of [0, 1]) {
        const copy = copies(card)[at]!
        act(() => copy.focus())
        expect([copies(card)[at], document.activeElement]).toEqual([copy, copy])
        await click(copy)
      }
      expect(written).toEqual(['pnpm test', 'pnpm lint'])
      // Out of the preview: it shows what is picked, here nothing.
      act(() => copies(card)[1]!.blur())
      expect(preview.dataset.empty).toBe('true')
    })

    it('Enter on Copy submits nothing, with the question answered too', async () => {
      const card = await renderCard([request([CODE])])
      await click(options(card)[0]!)
      act(() => copies(card)[0]!.focus())
      await key(copies(card)[0]!, 'Enter')
      expect(answered()).toEqual([])
      // The question is answered: Enter on its option does submit.
      await key(options(card)[0]!, 'Enter')
      expect(answered()).toHaveLength(1)
    })
  })

  it('never takes the focus from the field the user types in', async () => {
    const field = document.createElement('textarea')
    document.body.append(field)
    field.focus()
    await renderCard([request()])
    expect(document.activeElement).toBe(field)
    field.remove()
  })

  it('keys: 1–4 pick an option of the question shown, Enter goes on and then submits', async () => {
    const card = await renderCard([request([LAYOUT, CHECKS])])
    const box = card.querySelector('.w-question') as HTMLElement
    await key(box, '2')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    await key(box, '9')
    await key(options(card)[1]!, 'Enter')
    expect(within(card).getByTestId('question-text').textContent).toBe(CHECKS.question)
    await key(box, '1')
    await key(box, '3')
    await key(box, '4')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true'])
    // Digits typed into "Other" are text, not picks.
    const other = within(card).getByTestId('question-other')
    await key(other, '2')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true'])
    // Enter in "Other" goes on too: here every question is answered, so it submits.
    await key(other, 'Enter')
    expect(answered()).toEqual([
      {
        sessionId: 's1',
        requestId: 'q-1',
        answers: [
          { selected: ['Cards'], other: null },
          { selected: ['Lint', 'Unit tests'], other: null },
        ],
      },
    ])
  })

  it('Enter that ends an IME composition in "Other" neither submits nor moves on', async () => {
    const card = await renderCard([request()])
    const other = within(card).getByTestId('question-other')
    await act(async () => {
      fireEvent.change(other, { target: { value: 'にほ' } })
      await Promise.resolve()
    })
    let prevented = false
    await act(async () => {
      prevented = !fireEvent.keyDown(other, { key: 'Enter', isComposing: true })
      await Promise.resolve()
    })
    expect(answered()).toEqual([])
    // The Enter is the input method's: the field keeps it.
    expect(prevented).toBe(false)
    // Once the composition ended, Enter submits.
    await key(other, 'Enter')
    expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: [{ selected: [], other: 'にほ' }] }])
  })

  it('Enter does nothing while the question shown has no answer', async () => {
    const card = await renderCard([request([LAYOUT, CHECKS])])
    await key(options(card)[0]!, 'Enter')
    expect(within(card).getByTestId('question-text').textContent).toBe(LAYOUT.question)
    expect(answered()).toEqual([])
  })

  it('Enter on Decline, Back, Next or a step chip is left to that button: it neither submits nor moves on', async () => {
    const card = await renderCard([request([LAYOUT, CHECKS])])
    const box = card.querySelector('.w-question') as HTMLElement
    await key(box, '1')
    await click(within(card).getByTestId('question-next'))
    await key(box, '1')
    // Every question is answered: Enter on an option would submit now.
    for (const id of ['question-decline', 'question-back', 'question-next', 'question-steps']) {
      const target = id === 'question-steps' ? within(within(card).getByTestId(id)).getAllByRole('button')[0]! : within(card).getByTestId(id)
      let prevented = false
      await act(async () => {
        prevented = !fireEvent.keyDown(target, { key: 'Enter' })
        await Promise.resolve()
      })
      expect(prevented, id).toBe(false)
    }
    expect(within(card).getByTestId('question-text').textContent).toBe(CHECKS.question)
    expect(answered()).toEqual([])
  })

  it('the options of a single choice are one Tab stop; the arrows, Home and End move the choice; arrows in "Other" stay in the field (worfy-ui-kit ticket 14)', async () => {
    const card = await renderCard([request()])
    const group = within(card).getByRole('radiogroup', { name: DATABASE.question })
    const stops = () => [...group.querySelectorAll<HTMLElement>('button, input')].filter((each) => each.tabIndex >= 0)
    expect(stops()).toEqual([options(card)[0]])
    const arrow = async (element: Element, name: string) => {
      await key(element as HTMLElement, name)
      // Base UI moves the focus in a microtask.
      await act(async () => {
        await Promise.resolve()
      })
    }
    await arrow(options(card)[0]!, 'ArrowDown')
    expect(document.activeElement).toBe(options(card)[1])
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    expect(stops()).toEqual([options(card)[1]])
    await arrow(options(card)[1]!, 'Home')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    await arrow(options(card)[0]!, 'End')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true'])
    // The "Other" field is outside the group: an arrow there moves the caret, not the focus.
    const other = within(card).getByTestId('question-other')
    expect(group.contains(other)).toBe(false)
    act(() => other.focus())
    await arrow(other, 'ArrowUp')
    expect(document.activeElement).toBe(other)
  })

  it('answersWithEnter: an option and the "Other" field only', async () => {
    const { answersWithEnter } = await import('../../src/renderer/session/question-keys')
    const card = await renderCard([request([LAYOUT, CHECKS])])
    expect(answersWithEnter(options(card)[0]!)).toBe(true)
    expect(answersWithEnter(within(card).getByTestId('question-other'))).toBe(true)
    for (const id of ['question-decline', 'question-back', 'question-next', 'question-submit']) expect(answersWithEnter(within(card).getByTestId(id)), id).toBe(false)
    expect(answersWithEnter(card)).toBe(false)
    expect(answersWithEnter(null)).toBe(false)
  })

  // worfy-polish ticket 428: a Subagent's window, another view or another Session takes the chat away and brings it back.
  it('the chat taken away and back: the options picked and "Other" are there and are what Submit sends; once the request is resolved nothing is kept', async () => {
    const { useAskDrafts } = await import('../../src/renderer/project-panel/ask-drafts')
    let card = await renderCard([request([DATABASE, CHECKS])])
    fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'Redis' } })
    await click(within(card).getByTestId('question-next'))
    await click(options(card)[1]!)
    cleanup()
    await renderLive()
    card = screen.getByTestId('question-card')
    expect((within(card).getByTestId('question-other') as HTMLInputElement).value).toBe('Redis')
    await click(within(card).getByTestId('question-next'))
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    await click(within(card).getByTestId('question-submit'))
    expect(answered()).toEqual([
      {
        sessionId: 's1',
        requestId: 'q-1',
        answers: [
          { selected: [], other: 'Redis' },
          { selected: ['Typecheck'], other: null },
        ],
      },
    ])
    expect(Object.keys(useAskDrafts.getState().picks)).toEqual(['q-1'])
    emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'cancelled', answers: {} })
    expect(useAskDrafts.getState().picks).toEqual({})
  })

  it.each([
    ['one choice', [DATABASE], 'SQLite'],
    ['switches', [CHECKS], 'Typecheck'],
  ])('a card that comes back with nothing focused puts the focus on what is picked, so Enter sends what it stands on: %s', async (_name, questions, label) => {
    const card = await renderCard([request(questions)])
    // The first time, nothing is picked: the first option.
    expect(document.activeElement).toBe(options(card)[0])
    await click(options(card)[1]!)
    cleanup()
    await renderLive()
    expect(document.activeElement).toBe(options(screen.getByTestId('question-card'))[1])
    await key(document.activeElement as HTMLElement, 'Enter')
    expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: [{ selected: [label], other: null }] }])
  })

  it('a card that comes back with "Other" filled in and no option picked puts the focus there', async () => {
    const card = await renderCard([request()])
    fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'Redis' } })
    cleanup()
    await renderLive()
    expect(document.activeElement).toBe(screen.getByTestId('question-other'))
  })

  it('two cards of one request — the chat and Needs you — show the same; a card of another request shows its own', async () => {
    const { QuestionCard } = await import('../../src/renderer/session/QuestionCard')
    render(
      <>
        <QuestionCard request={request()} sessionId="s1" />
        <QuestionCard request={request()} sessionId="s1" />
        <QuestionCard request={request([DATABASE], 'q-2')} sessionId="s1" />
      </>,
    )
    const cards = screen.getAllByTestId('question-card')
    await click(options(cards[0]!)[1]!)
    expect(cards.map((card) => options(card)[1]!.getAttribute('data-chosen'))).toEqual(['true', 'true', 'false'])
  })

  it('"Decline" sends no answers', async () => {
    const card = await renderCard([request()])
    await click(within(card).getByTestId('question-decline'))
    expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: null }])
  })

  it('an answered card shows each question with its answer and has no controls; declined and cancelled say so', async () => {
    const card = await renderCard([request([LAYOUT, CHECKS])])
    emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [LAYOUT.question]: 'Cards', [CHECKS.question]: 'Lint, Unit tests' } })
    const done = screen.getByTestId('question-card')
    expect(done).toBe(card)
    expect(done.dataset.resolution).toBe('answered')
    expect(within(done).getAllByTestId('question-answer-text').map((each) => each.textContent)).toEqual(['Cards', 'Lint, Unit tests'])
    expect(within(done).getByTestId('question-resolution').textContent).toBe('Answered')
    expect(within(done).queryByTestId('question-submit')).toBeNull()
    expect(within(done).queryByTestId('question-option')).toBeNull()

    emit('s1', request([DATABASE], 'q-2'))
    emit('s1', { type: 'question_resolved', requestId: 'q-2', outcome: 'cancelled', answers: {} })
    const cancelled = screen.getAllByTestId('question-card')[1]!
    expect(within(cancelled).getByTestId('question-resolution').textContent).toBe('Cancelled')
    expect(within(cancelled).getByTestId('question-answer-text').textContent).toBe('—')
  })

  // worfy-polish ticket 290: the question and the answer come with placeholders; this window shows the values.
  describe('with masked values', () => {
    const EMAIL = 'anna.made-up@example.com'
    const HOST = 'db.example.com'
    const ASKED = {
      question: 'Who may read ‹HOST_1›?',
      header: '‹HOST_1›',
      multiSelect: false,
      options: [
        { label: 'All of ‹HOST_1›', description: 'As ‹HOST_1› has it', preview: 'host: ‹HOST_1›' },
        { label: 'Nobody', description: '', preview: null },
      ],
    }
    const values = (card: HTMLElement) => within(card).queryAllByTestId('masked-value').map((each) => [each.textContent, each.title])

    beforeEach(() => {
      answers['agent.maskingTable'] = () => ({ values: { '‹EMAIL_1›': EMAIL, '‹HOST_1›': HOST } })
    })

    it('an answer typed into "Other" shows the person’s own text, with the placeholder in the tooltip', async () => {
      await renderCard([request()])
      expect(asked.filter((each) => each.channel === 'agent.maskingTable')).toEqual([])
      emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [DATABASE.question]: 'ask ‹EMAIL_1›' } })
      const given = await screen.findByText(EMAIL)
      expect(given.title).toBe('‹EMAIL_1›')
      expect(screen.getByTestId('question-answer-text').textContent).toBe(`ask ${EMAIL}`)
      await click(screen.getByRole('button', { name: 'As the model saw it' }))
      expect(screen.getByTestId('question-answer-text').textContent).toBe('ask ‹EMAIL_1›')
    })

    it('an open card shows the values the agent’s placeholders stand for, and sends the label as the agent wrote it', async () => {
      const card = await renderCard([request([ASKED])])
      await screen.findAllByText(HOST)
      expect(within(card).getByTestId('question-text').textContent).toBe(`Who may read ${HOST}?`)
      expect(within(card).getByTestId('question-header').textContent).toBe(HOST)
      expect(within(card).getByRole('radiogroup').getAttribute('aria-label')).toBe(`Who may read ${HOST}?`)
      const [first] = options(card)
      expect(within(first!).getByText('All of', { exact: false }).textContent).toBe(`All of ${HOST}`)
      await click(first!)
      expect(within(card).getByTestId('question-preview').textContent).toContain(`host: ${HOST}`)
      // The question, the header, the label, the description and the preview.
      expect(values(card)).toEqual(Array.from({ length: 5 }, () => [HOST, '‹HOST_1›']))
      await click(within(card).getByTestId('question-submit'))
      expect(answered()).toEqual([{ sessionId: 's1', requestId: 'q-1', answers: [{ selected: ['All of ‹HOST_1›'], other: null }] }])
      emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [ASKED.question]: 'All of ‹HOST_1›' } })
      const done = screen.getByTestId('question-card')
      expect(within(done).getByTestId('question-answer').textContent).toBe(`${HOST}Who may read ${HOST}?All of ${HOST}`)
    })

    it('several questions, one with switches: the chips of the steps and the name of the group show the values too', async () => {
      const card = await renderCard([request([{ ...ASKED, question: 'Which of ‹HOST_1›?', multiSelect: true }, DATABASE])])
      await screen.findAllByText(HOST)
      expect(within(card).getByRole('group').getAttribute('aria-label')).toBe(`Which of ${HOST}?`)
      expect(within(within(card).getByTestId('question-steps')).getAllByRole('button').map((each) => each.textContent)).toEqual([HOST, 'Database'])
    })
  })

  it('a question whose text is a name of an Object property shows its own answer, or "—" without one', async () => {
    const named = (question: string) => ({ ...DATABASE, question })
    await renderCard([request([named('__proto__'), named('constructor')])])
    const { agentEvent } = await import('../../src/shared/agent/events')
    // The event as it comes over IPC: parsed by the schema, the "__proto__" answer an own key.
    const resolved = agentEvent.parse(JSON.parse('{"type":"question_resolved","requestId":"q-1","outcome":"answered","answers":{"__proto__":"SQLite"}}'))
    emit('s1', resolved)
    expect(within(screen.getByTestId('question-card')).getAllByTestId('question-answer-text').map((each) => each.textContent)).toEqual(['SQLite', '—'])
  })

  it('says so when the question is no longer open, and shows main\'s refusal', async () => {
    answers['agent.answerQuestion'] = () => ({ answered: false })
    const card = await renderCard([request()])
    await click(options(card)[0]!)
    await click(within(card).getByTestId('question-submit'))
    expect(screen.getByRole('alert').textContent).toBe('This question is no longer open')
  })

  // worfy-polish ticket 518: what a Linked machine gets of two questions Masking leaves with one text (maskedData).
  it.each([
    ['one text', 'Is ‹EMAIL_1› right?', { 'Is ‹EMAIL_1› right?': 'Postgres', 'Is ‹EMAIL_1› right? (2)': 'SQLite' }],
    ['no text shown', 'Not shown here', { 'Not shown 1': 'Postgres', 'Not shown 2': 'SQLite' }],
  ])('two questions alike once masked (%s): each shows its own answer', async (_name, text, given) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await renderCard([{ ...request(), questions: [{ ...DATABASE, question: text }, { ...DATABASE, question: text }] } as AgentEvent])
    emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: given as unknown as Record<string, string> })
    expect(screen.getAllByTestId('question-answer-text').map((each) => each.textContent)).toEqual(['Postgres', 'SQLite'])
    // React says nothing of two children with one key.
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('a question with no answer among the answers says so, and takes none of another question (worfy-polish ticket 518)', async () => {
    await renderCard([{ ...request(), questions: [DATABASE, { ...DATABASE, question: 'Which port?' }] } as AgentEvent])
    emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { 'Which port?': '5432' } })
    expect(screen.getAllByTestId('question-answer-text').map((each) => each.textContent)).toEqual(['\u2014', '5432'])
  })

  it('an answer the link lost may have gone through, and the card says so without the channel (worfy-polish ticket 518)', async () => {
    const card = await renderCard([request()])
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = () => Promise.resolve({ ok: false, error: 'agent.answerQuestion: Mini did not answer in time' })
    await click(options(card)[0]!)
    await click(within(card).getByTestId('question-submit'))
    expect(screen.getByRole('alert').textContent).toBe('Mini did not answer in time: the answer may have gone through')
  })

  describe('the refusal of settings of Masking that cannot be read (worfy-polish ticket 437)', () => {
    const REFUSED = 'Not sent: worfy could not read the Masking settings of the Project: settings.json was damaged'
    const typed = async (refused: string, address = '/') => {
      ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = ((channel: string, input: unknown) => {
        asked.push({ channel, input })
        return Promise.resolve((input as { asIs?: true }).asIs === true ? { ok: true, value: { answered: true } } : { ok: false, error: refused })
      }) as WorfyBridge['invoke']
      const card = await renderCard([request()])
      // Once the card is there: the events of a Linked machine come another way.
      window.history.replaceState(null, '', address)
      fireEvent.change(within(card).getByTestId('question-other'), { target: { value: 'ask Kestrel' } })
      await click(within(card).getByTestId('question-submit'))
      return card
    }
    const answer = { sessionId: 's1', requestId: 'q-1', answers: [{ selected: [], other: 'ask Kestrel' }] }

    it('shows the reason with «Send as is», which sends the same answer unmasked', async () => {
      const card = await typed(REFUSED)
      expect(within(card).getByRole('alert').textContent).toContain(REFUSED)
      const button = within(card).getByTestId('question-send-as-is')
      expect(button.textContent).toBe('Send as is')
      await click(button)
      expect(answered()).toEqual([answer, { ...answer, asIs: true }])
      expect(within(card).queryByRole('alert')).toBeNull()
    })

    it('sends no answer that is not whole', async () => {
      const card = await typed(REFUSED)
      fireEvent.change(within(card).getByTestId('question-other'), { target: { value: '' } })
      const button = within(card).getByTestId<HTMLButtonElement>('question-send-as-is')
      expect(button.disabled).toBe(true)
      await click(button)
      expect(answered()).toEqual([answer])
    })

    it('has the button for no other refusal', async () => {
      const card = await typed('This Session is closed')
      expect(within(card).getByRole('alert').textContent).toBe('This Session is closed')
      expect(within(card).queryByTestId('question-send-as-is')).toBeNull()
    })

    it('has none in a window on a Linked machine, whose answer main never sends unmasked', async () => {
      try {
        const card = await typed(REFUSED, '/?machine=studio')
        expect(within(card).getByRole('alert').textContent).toBe(REFUSED)
        expect(within(card).queryByTestId('question-send-as-is')).toBeNull()
      } finally {
        window.history.replaceState(null, '', '/')
      }
    })
  })

  it('on a read-only screen shows the question and answers nothing: options, Submit, Decline and keys do nothing', async () => {
    screenState.readOnly = 'Studio gives this Machine read-only access'
    const card = await renderCard([request()])
    expect(options(card).every((each) => each.getAttribute('aria-disabled') === 'true')).toBe(true)
    await click(options(card)[0]!)
    await key(card.querySelector('.w-question') as HTMLElement, '1')
    expect(options(card).map((each) => each.getAttribute('aria-checked'))).toEqual(['false', 'false'])
    expect(within(card).getByTestId('question-decline').getAttribute('data-kit-hint')).toBe('Studio gives this Machine read-only access')
    expect((within(card).getByTestId('question-other') as HTMLInputElement).readOnly).toBe(true)
    await click(within(card).getByTestId('question-decline'))
    await click(within(card).getByTestId('question-submit'))
    expect(answered()).toEqual([])
  })

  it('a screen that turns read-only with an answer picked does not send it', async () => {
    const { QuestionCard } = await import('../../src/renderer/session/QuestionCard')
    const { rerender } = render(<QuestionCard request={request()} sessionId="s1" />)
    await click(screen.getAllByTestId('question-option')[0]!)
    expect((screen.getByTestId('question-submit') as HTMLButtonElement).disabled).toBe(false)
    screenState.readOnly = 'Studio gives this Machine read-only access'
    rerender(<QuestionCard request={request()} sessionId="s1" />)
    expect(screen.getByTestId('question-submit').getAttribute('aria-disabled')).toBe('true')
    await click(screen.getByTestId('question-submit'))
    await key(screen.getByTestId('question-card').querySelector('.w-question') as HTMLElement, 'Enter')
    expect(answered()).toEqual([])
  })

  it('a permission request of another tool still gets the permission card', async () => {
    await renderLive()
    emit('s1', { type: 'permission_request', requestId: 'r-1', toolName: 'Bash', toolUseId: null, input: { command: 'ls' }, title: null, description: null, blockedPath: null, suggestions: [], subject: 'Bash', options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'always_allow', label: 'Always allow', kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }] })
    expect(screen.getByTestId('permission-card')).toBeTruthy()
    expect(screen.queryByTestId('question-card')).toBeNull()
  })
})

describe('the "Waits for answer" badge', () => {
  const subject = { kind: 'session' as const, projectId: 'alpha', root: '/Users/test/alpha', sessionId: 'sdk-7' }

  async function mountBadges() {
    const { default: WaitsForAnswer } = await import('../../src/renderer/canvas/badges/WaitsForAnswer')
    const { default: NeedsPermission } = await import('../../src/renderer/canvas/badges/NeedsPermission')
    render(
      <>
        <WaitsForAnswer subject={subject} />
        <NeedsPermission subject={subject} />
      </>,
    )
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('stands instead of "Needs permission" while every open request is a question, opens the Session, and goes once answered', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView()] })
    await mountBadges()
    emit('sdk-7', request())
    const badge = await screen.findByTestId('badge-waits-for-answer')
    expect(badge.textContent).toContain('Waits for answer')
    expect(screen.queryByTestId('badge-needs-permission')).toBeNull()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    fireEvent.click(badge)
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'node-7', projectId: 'alpha' } } })

    emit('sdk-7', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: {} })
    expect(screen.queryByTestId('badge-waits-for-answer')).toBeNull()
  })

  it('a permission request open next to a question shows both badges', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView()] })
    await mountBadges()
    emit('sdk-7', request())
    emit('sdk-7', { type: 'permission_request', requestId: 'r-1', toolName: 'Bash', toolUseId: null, input: { command: 'ls' }, title: null, description: null, blockedPath: null, suggestions: [], subject: 'Bash', options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'always_allow', label: 'Always allow', kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }] })
    await screen.findByTestId('badge-waits-for-answer')
    expect(screen.getByTestId('badge-needs-permission')).toBeTruthy()
  })

  it('shows nothing while the Session is busy, and "Needs permission" alone for a permission request', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView()] })
    await mountBadges()
    emit('sdk-7', { type: 'permission_request', requestId: 'r-1', toolName: 'Bash', toolUseId: null, input: { command: 'ls' }, title: null, description: null, blockedPath: null, suggestions: [], subject: 'Bash', options: [{ id: 'allow', label: 'Allow', kind: 'allow' }, { id: 'always_allow', label: 'Always allow', kind: 'allow_always' }, { id: 'deny', label: 'Deny', kind: 'deny' }] })
    await screen.findByTestId('badge-needs-permission')
    expect(screen.queryByTestId('badge-waits-for-answer')).toBeNull()
  })

  it('stands on an idle Session whose background Subagent asks, alone (worfy-polish ticket 408)', async () => {
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'idle' })] })
    await mountBadges()
    emit('sdk-7', request())
    expect(await screen.findByTestId('badge-waits-for-answer')).toBeTruthy()
    expect(screen.queryByTestId('badge-needs-permission')).toBeNull()
  })

  it('is in the badge slot, in the order of "Needs permission"', async () => {
    const { badges } = await import('../../src/renderer/canvas/badges/index')
    const order = (id: string) => badges.find((each) => each.id === id)?.order
    expect(order('WaitsForAnswer')).toBe(order('NeedsPermission'))
  })
})

describe('the toast of a question whose Session is not on screen', () => {
  async function start() {
    const { installQuestionToasts } = await import('../../src/renderer/session/question-toast')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    installQuestionToasts()
    return () => toasts.getState().toasts
  }

  it('returns the unsubscribe; a subscribe that fails shows the error toast of any subscription', async () => {
    const { installQuestionToasts } = await import('../../src/renderer/session/question-toast')
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const stop = installQuestionToasts()
    expect(handlers.get('agent.event')).toHaveLength(1)
    expect(stop).toBeTypeOf('function')
    const bridge = (globalThis as { worfy?: { on: unknown } }).worfy!
    bridge.on = () => {
      throw new Error('bridge gone')
    }
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => installQuestionToasts()()).not.toThrow()
    expect(toasts.getState().toasts).toMatchObject([{ kind: 'error', key: 'ipc:agent.event' }])
    errors.mockRestore()
  })

  it('a simple question: its text and options as buttons that answer it through agent.answerQuestion, then "Open"', async () => {
    const shown = await start()
    emit('sdk-7', request())
    const [toast] = shown()
    expect(toast).toMatchObject({ kind: 'action', key: 'question:q-1', text: 'Asks: Which database should the cache use?', testId: 'question-toast' })
    expect(toast?.actions?.map((each) => each.label)).toEqual(['Postgres', 'SQLite', 'Open'])
    await act(async () => {
      toast?.actions?.[1]?.run()
      await Promise.resolve()
    })
    expect(answered()).toEqual([{ sessionId: 'sdk-7', requestId: 'q-1', answers: [{ selected: ['SQLite'], other: null }] }])
  })

  it.each([
    ['agent.answerQuestion: Mini did not answer in time', 'Mini did not answer in time: the answer may have gone through'],
    ['agent.answerQuestion failed: This Session is closed', 'The answer did not go through: This Session is closed'],
  ])('an answer from the toast that failed with "%s" (worfy-polish ticket 518)', async (error, said) => {
    const shown = await start()
    emit('sdk-7', request())
    ;(globalThis as { worfy?: WorfyBridge }).worfy!.invoke = () => Promise.resolve({ ok: false, error })
    await act(async () => {
      shown()[0]?.actions?.[0]?.run()
      await Promise.resolve()
    })
    expect(shown().find((each) => each.key === 'question:q-1:error')).toMatchObject({ kind: 'error', text: said })
  })

  // worfy-polish ticket 299.
  describe('with masked values', () => {
    const HOST = 'db.example.com'
    const MASKED = { ...DATABASE, question: 'Who may read ‹HOST_1›?', options: [{ ...DATABASE.options[0]!, label: 'All of ‹HOST_1›' }, DATABASE.options[1]!] }
    const calls = () => asked.filter((each) => each.channel.startsWith('agent.masking'))
    let answerTable: () => void

    beforeEach(() => {
      answers['agent.maskingInput'] = () => ({ settings: null, values: { '‹HOST_1›': HOST } })
      answerTable = () => undefined
    })
    /** Main holds its answer back until answerTable(). */
    const holdTable = () => {
      const bridge = (globalThis as { worfy?: WorfyBridge }).worfy!
      const invoke = bridge.invoke
      bridge.invoke = (channel, input) => {
        const reply = invoke(channel, input)
        return channel === 'agent.maskingInput' ? new Promise((resolve) => (answerTable = () => resolve(reply))) : reply
      }
    }
    const region = async () => {
      const { ToastRegion } = await import('../../src/renderer/toast/ToastRegion')
      render(<ToastRegion projectId={undefined} />)
    }
    const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

    it('shows them in the text and on the buttons, each with its name in the tooltip, and answers with the label as the agent wrote it', async () => {
      await start()
      await region()
      emit('s-far', request([MASKED]))
      await settle()
      const toast = screen.getByTestId('question-toast')
      expect(toast.querySelector('.w-toast__text')?.textContent).toBe(`Asks: Who may read ${HOST}?`)
      expect(toast.querySelector('.w-toast__text')?.getAttribute('title')).toBe(`Asks: Who may read ${HOST}?`)
      expect(within(toast).getAllByTestId('masked-value').map((each) => [each.textContent, each.title])).toEqual([[HOST, '‹HOST_1›'], [HOST, '‹HOST_1›']])
      // By the live id alone: this window knows no Node of that Session.
      expect(calls()).toEqual([{ channel: 'agent.maskingInput', input: { sessionId: 's-far' } }])
      await click(within(toast).getByRole('button', { name: `All of ${HOST}` }))
      expect(answered()).toEqual([{ sessionId: 's-far', requestId: 'q-1', answers: [{ selected: ['All of ‹HOST_1›'], other: null }] }])
    })

    it('stands with the names until main answers, and does not come back once the question is gone', async () => {
      const shown = await start()
      holdTable()
      emit('s1', request([MASKED]))
      expect(shown().map((each) => [each.text, each.values])).toEqual([['Asks: Who may read ‹HOST_1›?', undefined]])
      emit('s1', { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: {} })
      answerTable()
      await settle()
      expect(calls()).toHaveLength(1)
      expect(shown()).toEqual([])
    })

    it('asks for no table for a question without a placeholder, and keeps the names when main refuses it', async () => {
      const shown = await start()
      emit('s1', request())
      await settle()
      expect(calls()).toEqual([])
      delete answers['agent.maskingInput']
      emit('s1', request([MASKED], 'q-2'))
      await settle()
      expect(calls()).toHaveLength(1)
      expect(shown().map((each) => each.values)).toEqual([undefined, undefined])
    })

    it('in a window of a Linked machine keeps the names and asks for no table', async () => {
      window.history.replaceState(null, '', '/?machine=machine-a')
      try {
        await region()
        const { acceptQuestionEvent } = await import('../../src/renderer/session/question-toast')
        act(() => acceptQuestionEvent({ sessionId: 's1', event: request([MASKED]) }))
        await settle()
        expect(screen.getByTestId('question-toast').querySelector('.w-toast__text')?.textContent).toBe('Asks: Who may read ‹HOST_1›?')
        expect(JSON.stringify(asked)).not.toContain('agent.masking')
      } finally {
        window.history.replaceState(null, '', '/')
      }
    })
  })

  it('goes when the question is resolved, wherever it was answered', async () => {
    const shown = await start()
    emit('sdk-7', request())
    expect(shown()).toHaveLength(1)
    emit('sdk-7', { type: 'question_resolved', requestId: 'q-1', outcome: 'cancelled', answers: {} })
    expect(shown()).toEqual([])
  })

  it('anything but a simple question gets "Open" only; so does a read-only screen', async () => {
    const shown = await start()
    emit('sdk-7', request([CHECKS], 'q-multi'))
    emit('sdk-7', request([LAYOUT], 'q-preview'))
    emit('sdk-7', request([DATABASE, CHECKS], 'q-two'))
    screenState.readOnly = 'Studio gives this Machine read-only access'
    emit('sdk-7', request([DATABASE], 'q-read-only'))
    expect(shown().map((each) => [each.key, each.actions?.map((action) => action.label)])).toEqual([
      ['question:q-multi', ['Open']],
      ['question:q-preview', ['Open']],
      ['question:q-two', ['Open']],
      ['question:q-read-only', ['Open']],
    ])
  })

  const PROJECTS = [
    { id: 'alpha', name: 'alpha', path: '/Users/test/alpha', branch: 'main' },
    { id: 'beta', name: 'beta', path: '/Users/test/beta', branch: 'main' },
  ]
  // The mocked useProjects.ts keeps its store from one test to the next: each list is newer than the last.
  let revision = 0

  /** The window's Projects: `active` is the one it shows; the Session of the question runs in alpha. */
  async function inProjects(active: string) {
    const { acceptProjectsState } = await import('../../src/renderer/projects/useProjects')
    revision += 10
    acceptProjectsState({ projects: PROJECTS, activeId: active, revision })
  }

  async function loadAlphaNode() {
    answers['sessions.views'] = () => ({ views: [nodeView({ state: 'busy' })] })
    const { useSessionNodeViewOf } = await import('../../src/renderer/session/node-sessions')
    function Load() {
      useSessionNodeViewOf('alpha', 'sdk-7')
      return null
    }
    render(<Load />)
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('"Open" shows the Session of the Node that runs it, in the active Project without selecting it again', async () => {
    await loadAlphaNode()
    await inProjects('alpha')
    const shown = await start()
    emit('sdk-7', request())
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    act(() => shown()[0]?.actions?.at(-1)?.run())
    expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'node-7', projectId: 'alpha' } } })
    expect(asked.filter((each) => each.channel === 'projects.select')).toEqual([])
  })

  it('"Open" on a question of a Session in another Project selects that Project, then shows the Session (worfy-polish ticket 127)', async () => {
    await loadAlphaNode()
    await inProjects('beta')
    answers['projects.select'] = (input) => ({ projects: PROJECTS, activeId: (input as { id: string }).id, revision: revision + 1 })
    const shown = await start()
    emit('sdk-7', request())
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { activeProject, useProjects } = await import('../../src/renderer/projects/useProjects')
    function Active() {
      return <span data-testid="active">{activeProject(useProjects())?.id}</span>
    }
    render(<Active />)
    await act(async () => {
      shown()[0]?.actions?.at(-1)?.run()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { alpha: { nodeId: 'node-7', projectId: 'alpha' } } }))
    expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: 'alpha' }])
    expect(screen.getByTestId('active').textContent).toBe('alpha')
  })

  it('"Open" says why when the Session\'s Project cannot be selected, and opens nothing', async () => {
    await loadAlphaNode()
    await inProjects('beta')
    const shown = await start()
    emit('sdk-7', request())
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    await act(async () => {
      shown()[0]?.actions?.at(-1)?.run()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(shown().find((each) => each.kind === 'error')).toMatchObject({ text: 'alpha could not be opened: no projects.select' }))
    expect(useNavigation.getState()).toMatchObject({ view: 'canvas', opened: {} })
  })

  it('"Open" in a window loaded after the Session started asks every Project for its Session Nodes, then selects the Project of the one that runs it (review round 1)', async () => {
    await inProjects('alpha')
    answers['sessions.views'] = (input) => ({
      views: (input as { projectId: string }).projectId === 'beta' ? [nodeView({ projectId: 'beta', nodeId: 'node-9', sessionId: 'sdk-9', sdkSessionId: 'sdk-9', state: 'needs_permission' })] : [],
    })
    answers['projects.select'] = (input) => ({ projects: PROJECTS, activeId: (input as { id: string }).id, revision: revision + 1 })
    const shown = await start()
    emit('sdk-9', request())
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    await act(async () => {
      shown()[0]?.actions?.at(-1)?.run()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { beta: { nodeId: 'node-9', projectId: 'beta' } } }))
    expect(asked.filter((each) => each.channel === 'sessions.views').map((each) => each.input)).toEqual([{ projectId: 'alpha' }, { projectId: 'beta' }])
    expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: 'beta' }])
  })

  it('"Open" in such a window finds the Orchestrator of another Project through its Layout (review round 1)', async () => {
    await inProjects('alpha')
    answers['layout.get'] = (input) => {
      const { projectId } = input as { projectId: string }
      return { projectId, revision: 1, layout: { nodes: projectId === 'beta' ? [{ id: 'orch-b', kind: 'orchestrator', x: 0, y: 0, w: 320, h: 200 }] : [] } }
    }
    answers['orchestrator.view'] = (input) => ({
      view: (input as { nodeId: string }).nodeId === 'orch-b' ? { projectId: 'beta', nodeId: 'orch-b', sessionId: 'sdk-o', state: 'needs_permission', error: null, version: 1 } : null,
    })
    answers['projects.select'] = (input) => ({ projects: PROJECTS, activeId: (input as { id: string }).id, revision: revision + 1 })
    const shown = await start()
    emit('sdk-o', request())
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    await act(async () => {
      shown()[0]?.actions?.at(-1)?.run()
      await Promise.resolve()
    })
    await vi.waitFor(() => expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { beta: { nodeId: 'orch-b', projectId: 'beta' } } }))
    expect(asked.filter((each) => each.channel === 'orchestrator.view').map((each) => each.input)).toEqual([{ nodeId: 'orch-b' }])
    expect(asked.filter((each) => each.channel === 'projects.select').map((each) => each.input)).toEqual([{ id: 'beta' }])
  })

  it('"Open" in a window on a Linked machine shows the Project of the Session there: linked.open, no projects.select (review round 1)', async () => {
    window.history.replaceState(null, '', '/?machine=machine-a&project=beta')
    try {
      const OF_A = [
        { id: 'beta', name: 'beta', path: '/Users/test/beta', branch: 'main' },
        { id: 'gamma', name: 'gamma', path: '/Users/test/gamma', branch: 'main' },
      ]
      answers['linked.open'] = () => ({})
      answers['linked.invoke'] = (input) => {
        const call = input as { channel: string; input: { projectId?: string } }
        if (call.channel === 'sessions.views') {
          const views = call.input.projectId === 'gamma' ? [nodeView({ projectId: 'gamma', nodeId: 'node-g', sessionId: 'sdk-g', sdkSessionId: 'sdk-g', state: 'needs_permission' })] : []
          return { ok: true, value: { views } }
        }
        return { ok: false, error: `no ${call.channel} on machine-a` }
      }
      const { acceptProjectsState, openProject } = await import('../../src/renderer/projects/useProjects')
      revision += 10
      acceptProjectsState({ projects: OF_A, activeId: 'beta', revision })
      await openProject('machine-a', 'beta')
      asked.length = 0
      // The events of a Linked machine come through the Link, not `agent.event` of the preload: the event is handed over directly.
      const { acceptQuestionEvent } = await import('../../src/renderer/session/question-toast')
      const { toasts } = await import('../../src/renderer/toast/toasts')
      const shown = () => toasts.getState().toasts
      act(() => acceptQuestionEvent({ sessionId: 'sdk-g', event: request() }))
      const { useNavigation } = await import('../../src/renderer/session/navigation')
      await act(async () => {
        shown()[0]?.actions?.at(-1)?.run()
        await Promise.resolve()
      })
      await vi.waitFor(() => expect(useNavigation.getState()).toMatchObject({ view: 'session', opened: { gamma: { nodeId: 'node-g', projectId: 'gamma' } } }))
      expect(asked.filter((each) => each.channel === 'linked.open').map((each) => each.input)).toEqual([{ machine: 'machine-a', projectId: 'gamma' }])
      expect(asked.filter((each) => each.channel === 'projects.select')).toEqual([])
      expect(new URL(window.location.href).searchParams.get('project')).toBe('gamma')
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('no toast while the Session view shows that Session', async () => {
    const shown = await start()
    const { useNavigation } = await import('../../src/renderer/session/navigation')
    const { useShowSession } = await import('../../src/renderer/session/shown-session')
    function Shown() {
      useShowSession('sdk-7')
      return null
    }
    const view = render(<Shown />)
    // The Session view keeps that Session, but the Canvas is the view shown: a toast.
    emit('sdk-7', request([DATABASE], 'q-canvas'))
    expect(shown().map((each) => each.key)).toEqual(['question:q-canvas'])
    act(() => useNavigation.setState({ view: 'session' }))
    emit('sdk-7', request())
    expect(shown().map((each) => each.key)).toEqual(['question:q-canvas'])
    emit('sdk-8', request([DATABASE], 'q-other'))
    expect(shown().map((each) => each.key)).toEqual(['question:q-canvas', 'question:q-other'])
    // The panel goes away: the Session is no longer on screen.
    view.unmount()
    emit('sdk-7', request([DATABASE], 'q-after'))
    expect(shown().map((each) => each.key)).toEqual(['question:q-canvas', 'question:q-other', 'question:q-after'])
  })
})
