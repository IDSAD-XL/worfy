// «Don't ask this again» (src/renderer/session/DontAskAgain.tsx, worfy-habits ticket 07): on a question card of a live
// Session and on the agent's last message when its turn ended with a question and the Session waits for the owner;
// not on a message without a question, not on one that is not the last, never in a Product Session's chat or a window
// of a Linked machine. A press asks main for a draft (habits.propose) and opens the chip's popover (HabitsChip.tsx)
// with the draft in its new Habit's field; nothing is saved until the owner's Enter, and then as a Habit of this
// Project from a question. The chip and the transcript are rendered together; main is replaced by a bridge.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../../src/shared/agent/events'
import { habitText, PROPOSE_CONTEXT_MAX, type Habit } from '../../src/shared/habits'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { habitsPropose } from '../../src/shared/ipc/habits'
import type { SessionNodeView } from '../../src/shared/ipc/sessions'
import { askingKey, beforeQuestion, trailingQuestion } from '../../src/renderer/session/asking'
import { foldTranscript } from '../../src/renderer/session/fold'

const PROJECT = 'p1'
const SESSION = 's'
const MASKED = { vendor: 'claude' as const, id: SESSION }
const QUESTION = 'Port 3000 is busy (pid 4242). Should I kill that process and start the server?'
const DRAFT = 'If the port you need is busy, kill the process on it and go on without asking.'

const asked: { channel: string; input: Record<string, unknown> }[] = []
const handlers = new Map<string, ((payload: unknown) => void)[]>()
let habits: Habit[]
/** The Session's table, as `agent.maskingTable` answers it. */
let table: Record<string, string>
/** What habits.propose answers: a draft, or a refusal of main (its message). */
let proposal: { text: string } | string
/** Set: main holds the answer of habits.propose back until it is called. */
let hold: boolean
let answerProposal: () => void
/** Shows the Session of Project p1, or another Project's; set by mount(). */
let show: (here: boolean) => Promise<void>

const prompt = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string): AgentEvent => ({ type: 'text', text, messageId: `m-${text.length}-${text.slice(0, 8)}`, parentToolUseId: null, synthetic: false })
const result = (over: Partial<Extract<AgentEvent, { type: 'result' }>> = {}): AgentEvent =>
  ({ type: 'result', subtype: 'success', isError: false, text: 'done', error: null, costUsd: 0, durationMs: 1, numTurns: 1, usage: { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }, interrupted: false, terminalReason: null, ...over }) as AgentEvent
const DATABASE = {
  question: 'Which database should the cache use?',
  header: 'Database',
  multiSelect: false,
  options: [
    { label: 'Postgres', description: 'The server the app already runs', preview: null },
    { label: 'SQLite', description: 'A file next to the app', preview: null },
  ],
}
const questionRequest: AgentEvent = { type: 'question_request', requestId: 'q-1', toolUseId: 'toolu_q', questions: [DATABASE] }

beforeEach(() => {
  vi.resetModules()
  vi.doUnmock('../../src/renderer/ipc')
  asked.length = 0
  handlers.clear()
  habits = []
  proposal = { text: DRAFT }
  hold = false
  answerProposal = () => undefined
  table = {}
  const answer = (channel: string, input: Record<string, unknown>): unknown => {
    switch (channel) {
      case 'habits.list':
        return { habits: habits.map((each) => ({ ...each })) }
      case 'habits.add': {
        const added: Habit = { id: `h${habits.length + 1}`, text: habitText(String(input['text'])), enabled: true, scope: input['scope'] as Habit['scope'], source: input['source'] as Habit['source'], createdAt: '2026-12-20T10:00:00Z' }
        habits.push(added)
        return { habit: added }
      }
      case 'habits.propose':
        return typeof proposal === 'string' ? undefined : proposal
      case 'agent.maskingTable':
        return { values: { ...table } }
      case 'agent.answerQuestion':
        return { answered: true }
      default:
        return undefined
    }
  }
  const bridge = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      if (channel.startsWith('habits.')) asked.push({ channel, input })
      let value: unknown
      try {
        value = answer(channel, input)
      } catch (error) {
        return Promise.resolve({ ok: false, error: `${channel} failed: ${(error as Error).message}` })
      }
      if (channel === 'habits.propose' && typeof proposal === 'string') return Promise.resolve({ ok: false, error: proposal })
      // Main checks the input against the channel's schema before its handler: a refusal there is a failed call.
      if (channel === 'habits.propose' && !habitsPropose.input.safeParse(input).success) return Promise.resolve({ ok: false, error: 'habits.propose: bad input' })
      const reply = value === undefined ? { ok: false, error: `no ${channel}` } : { ok: true, value }
      if (channel === 'habits.propose' && hold) return new Promise((resolve) => (answerProposal = () => resolve(reply)))
      return Promise.resolve(reply)
    },
    on: (channel: string, handler: (payload: unknown) => void) => {
      handlers.set(channel, [...(handlers.get(channel) ?? []), handler])
      return handlers.size
    },
    off: () => undefined,
  } as unknown as WorfyBridge
  ;(globalThis as { worfy?: WorfyBridge }).worfy = bridge
  // The pickers log what main, replaced here, does not answer them.
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

/** Lets main's answers and Base UI's own effects and frames finish. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)))

const emit = (event: AgentEvent) =>
  act(() => {
    for (const handler of handlers.get('agent.event') ?? []) handler({ sessionId: SESSION, event })
  })

/**
 * The live transcript of Session `s` of Project p1, and — unless `chip` is false — the pickers with the chip of p1 under
 * it, as the Session view draws them. `product`: in a Product Session's chat; `machine`: a window of that Linked machine.
 */
async function mount(events: readonly AgentEvent[], { chip = true, product = false, machine = null as string | null } = {}) {
  if (machine !== null) {
    vi.doMock('../../src/renderer/ipc', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../src/renderer/ipc')>()), windowMachine: () => machine }))
  }
  const { acceptSessionNodeView } = await import('../../src/renderer/session/node-sessions')
  acceptSessionNodeView({ projectId: PROJECT, nodeId: 'n1', vendor: 'claude', sessionId: SESSION, sdkSessionId: SESSION, state: 'idle', error: null, cwd: '/repos/p1', model: null, version: 1 } as SessionNodeView)
  const { useSessionLog } = await import('../../src/renderer/session/store')
  const { Transcript } = await import('../../src/renderer/session/Transcript')
  const { ProductSessionContext } = await import('../../src/renderer/session/product-session')
  const { default: Pickers } = await import('../../src/renderer/session/composer/Pickers')
  function Live() {
    const log = useSessionLog(SESSION)
    return (
      <ProductSessionContext value={product}>
        <Transcript events={log.events} sessionId={SESSION} projectId={PROJECT} masking={MASKED} />
      </ProductSessionContext>
    )
  }
  const page = (withSession: boolean, withChip: boolean) => (
    <>
      {withSession ? <Live /> : null}
      {withChip ? <Pickers sessionId={SESSION} busy={false} text="" setText={() => undefined} /> : null}
    </>
  )
  const { rerender } = render(page(true, chip))
  /** The owner opens a Session of another Project (`false`: neither the transcript nor the chip is on the page), or comes back. */
  show = async (here) => {
    rerender(page(here, here))
    await settle()
    await settle()
  }
  for (const event of events) emit(event)
  await settle()
}

const actions = (): HTMLElement[] => screen.queryAllByTestId('dont-ask-again')
/** The test id of the row each action stands in. */
const rowsOfActions = (): (string | undefined)[] => actions().map((button) => button.closest('[data-testid^="transcript-"], [data-testid="question-card"]')?.getAttribute('data-testid') ?? undefined)
const popover = (): HTMLElement | null => screen.queryByTestId('habits-popover')
const newField = (): HTMLInputElement => screen.getByTestId<HTMLInputElement>('habit-new')
const writes = () => asked.filter((each) => each.channel === 'habits.add' || each.channel === 'habits.update' || each.channel === 'habits.remove')

async function press(button: HTMLElement) {
  fireEvent.click(button)
  await settle()
  await settle()
}

describe('which message asks', () => {
  it('reads the question from the last paragraph, past emphasis and quotes', () => {
    expect(trailingQuestion(`I found the cause.\n\n${QUESTION}`)).toBe(QUESTION)
    expect(trailingQuestion('Shall I go on with **the migration?**')).toBe('Shall I go on with **the migration?**')
    expect(trailingQuestion('Is that fine?\n\nDone.')).toBeNull()
    expect(trailingQuestion('What does `a?b` match')).toBeNull()
    expect(trailingQuestion('')).toBeNull()
    expect(beforeQuestion(`I found the cause.\n\nIt is pid 4242.\n\n${QUESTION}`)).toBe('I found the cause.\n\nIt is pid 4242.')
  })

  // worfy-polish 254: the question is the last paragraph of prose. A fenced block or a quote at the end is skipped, and a
  // «?» inside the address of a link is no question mark.
  it('skips a fenced code block at the end: its last line is code, not a question', () => {
    const query = 'Here is the query:\n\n```sql\nSELECT * FROM users\nWHERE id = ?\n```'
    expect(trailingQuestion(query)).toBeNull()
    expect(trailingQuestion('Here is the query:\n```sql\nWHERE id = ?\n```\n')).toBeNull()
    expect(trailingQuestion('Here is the query:\n\n~~~\nWHERE id = ?\n~~~')).toBeNull()
    // A shorter fence does not close the block: three backticks inside a block opened with four are code.
    expect(trailingQuestion('Here is the template:\n\n````md\n```\nShall I go on?\n````')).toBeNull()
    // Not closed: the block runs to the end of the message.
    expect(trailingQuestion('Here is the query:\n\n```sql\nWHERE id = ?')).toBeNull()
    // A blank line inside the block does not make its last line a paragraph of its own.
    expect(trailingQuestion('Run it:\n\n```sh\necho start\n\nread -p "Go on?"\n```')).toBeNull()
    // A question above the block still asks, and the code is neither the question nor the text before it.
    const asks = `I found the cause.\n\n${QUESTION}\n\n\`\`\`sh\nkill 4242 && npm start?\n\`\`\``
    expect(trailingQuestion(asks)).toBe(QUESTION)
    expect(beforeQuestion(asks)).toBe('I found the cause.')
  })

  it('skips a quote at the end', () => {
    expect(trailingQuestion('The log says:\n\n> Why does it crash?')).toBeNull()
    expect(trailingQuestion('The log says:\n> Why does it crash?')).toBeNull()
    expect(trailingQuestion('The log says:\n\n> Why does it\ncrash?')).toBeNull()
    expect(trailingQuestion(`${QUESTION}\n\n> Error: listen EADDRINUSE :::3000?`)).toBe(QUESTION)
  })

  it('counts no «?» inside the address of a link', () => {
    expect(trailingQuestion('See [the search page](https://example.com/search?)')).toBeNull()
    expect(trailingQuestion('See <https://example.com/search?>')).toBeNull()
    expect(trailingQuestion('Did you mean [the search page](https://example.com/search?q=1)?')).toBe('Did you mean [the search page](https://example.com/search?q=1)?')
  })

  // worfy-polish 254, round 2: what the first round's reading of Markdown lost or still missed.
  it('ends a quote at a list item or a heading: only a plain line continues it', () => {
    expect(trailingQuestion('> quoted\n- Shall I pick B?')).toBe('- Shall I pick B?')
    expect(trailingQuestion('> quoted\n* Shall I pick B?')).toBe('* Shall I pick B?')
    expect(trailingQuestion('> quoted\n1. Shall I pick B?')).toBe('1. Shall I pick B?')
    expect(trailingQuestion('> quoted\n# Shall I go on?')).toBe('# Shall I go on?')
    expect(trailingQuestion('> Why does it\ncrash?')).toBeNull()
  })

  it('finds a fenced block inside a list item, at the indentation of the item', () => {
    expect(trailingQuestion('10. Run:\n    ```sh\n    read -p "Go on?"\n    ```')).toBeNull()
    expect(trailingQuestion('1. Steps:\n   - Run:\n     ```sh\n     read -p "Go on?"\n     ```')).toBeNull()
    // Tildes: no inline code either, so only the fence hides the code's «?».
    expect(trailingQuestion('10. Run:\n    ~~~sh\n    read -p "Go on?"\n    ~~~')).toBeNull()
    expect(trailingQuestion('1. Steps:\n   - Run:\n     ~~~sh\n     read -p "Go on?"\n     ~~~')).toBeNull()
    expect(trailingQuestion('10. Run:\n    ~~~sh\n    read -p "Go on?"')).toBeNull()
    expect(trailingQuestion('1. Steps:\n   - Run:\n     ~~~sh\n     read -p "Go on?"')).toBeNull()
    // Outside a list, four spaces are no fence (an indented code block, which is not read here).
    expect(trailingQuestion('Run:\n\n    ~~~\n\nShall I go on?')).toBe('Shall I go on?')
    expect(trailingQuestion('- Shall I run this?\n\n  ```sh\n  rm -rf build?\n  ```')).toBe('- Shall I run this?')
  })

  it('takes three backticks with another backtick on the line for inline code, not a fence', () => {
    expect(trailingQuestion('```npm test``` passes. Shall I merge?')).toBe('```npm test``` passes. Shall I merge?')
    expect(trailingQuestion('Done.\n\n```npm test``` passes. Shall I merge?')).toBe('```npm test``` passes. Shall I merge?')
  })

  it('counts no «?» inside inline code at the end of a paragraph', () => {
    expect(trailingQuestion('Run this:\n\n`SELECT * FROM users WHERE id = ?`')).toBeNull()
    expect(trailingQuestion('The query is `WHERE id = ?`')).toBeNull()
    expect(trailingQuestion('The query is ``WHERE name = `a` AND id = ?``.')).toBeNull()
    expect(trailingQuestion('Shall I run `npm test`?')).toBe('Shall I run `npm test`?')
  })

  it('still reads an ordinary question in the last paragraph of prose', () => {
    expect(trailingQuestion(`I found the cause.\n\n\`\`\`\nEADDRINUSE\n\`\`\`\n\n${QUESTION}`)).toBe(QUESTION)
    expect(beforeQuestion(`I found the cause.\n\n\`\`\`\nEADDRINUSE\n\n:::3000\n\`\`\`\n\n${QUESTION}`)).toBe('I found the cause.\n\n```\nEADDRINUSE\n\n:::3000\n```')
    expect(trailingQuestion('Shall I restart the server (it hangs)?')).toBe('Shall I restart the server (it hangs)?')
  })

  it('is the last message, only once its turn ended without an error or an interrupt and nothing came after it', () => {
    const key = (events: AgentEvent[]) => {
      const items = foldTranscript(events, new Set(), 0)
      const found = askingKey(items)
      return found === null ? null : items.find((item) => item.key === found)?.kind
    }
    expect(key([prompt('start the server'), says(QUESTION), result()])).toBe('text')
    expect(key([prompt('start the server'), says(QUESTION)])).toBeNull()
    expect(key([prompt('start the server'), says(QUESTION), result({ interrupted: true })])).toBeNull()
    expect(key([prompt('start the server'), says(QUESTION), result({ isError: true, error: 'boom' })])).toBeNull()
    expect(key([prompt('start the server'), says('The server runs on 3000.'), result()])).toBeNull()
    expect(key([prompt('start the server'), says(QUESTION), result(), prompt('yes')])).toBeNull()
  })
})

describe('«Don\'t ask this again» on a message', () => {
  it('is on the last message when the turn ended with a question, and on no other message', async () => {
    await mount([prompt('start the server'), says('Is it the dev server?'), result(), prompt('yes'), says(`Port 3000 is taken.\n\n${QUESTION}`), result()])
    expect(rowsOfActions()).toEqual(['transcript-text'])
    expect(within(actions()[0]!.closest('[data-testid="transcript-text"]') as HTMLElement).getByText(QUESTION)).toBeTruthy()
    expect(actions()[0]!.textContent).toBe("Don't ask this again")
  })

  it('is not on a last message without a question', async () => {
    await mount([prompt('start the server'), says('The server runs on 3000.'), result()])
    expect(actions()).toEqual([])
  })

  it('is not on a last message that ends with a fenced code block whose last line ends with «?»', async () => {
    await mount([prompt('show me the query'), says('Here is the query:\n\n```sql\nSELECT * FROM users\nWHERE id = ?\n```'), result()])
    expect(actions()).toEqual([])
  })

  it('is not there while the turn runs, and goes once the owner answers', async () => {
    await mount([prompt('start the server'), says(QUESTION)])
    expect(actions()).toEqual([])
    emit(result())
    await settle()
    expect(actions()).toHaveLength(1)
    emit(prompt('yes, kill it'))
    await settle()
    expect(actions()).toEqual([])
  })

  it('is not there in a Product Session\'s chat, even with a chip of its Project on the page', async () => {
    await mount([prompt('plan it'), says(QUESTION), result()], { product: true })
    expect(screen.getByTestId('habits-chip')).toBeTruthy()
    expect(actions()).toEqual([])
  })

  it('is not there in a window of a Linked machine', async () => {
    await mount([prompt('start the server'), says(QUESTION), result()], { machine: 'mini' })
    expect(actions()).toEqual([])
  })

  it('is not there without the chip of the Project to draft into', async () => {
    await mount([prompt('start the server'), says(QUESTION), result()], { chip: false })
    expect(actions()).toEqual([])
  })
})

describe('«Don\'t ask this again» on a question card', () => {
  it('is on an open card, and on an answered one with its answer; not on a declined one', async () => {
    await mount([prompt('add a cache'), questionRequest])
    expect(rowsOfActions()).toEqual(['question-card'])
    emit({ type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [DATABASE.question]: 'SQLite' } })
    await settle()
    expect(rowsOfActions()).toEqual(['question-card'])
    await press(actions()[0]!)
    expect(asked.filter((each) => each.channel === 'habits.propose').map((each) => each.input)).toEqual([{ question: DATABASE.question, answer: 'SQLite' }])
  })

  it('is not on a declined card', async () => {
    await mount([prompt('add a cache'), questionRequest, { type: 'question_resolved', requestId: 'q-1', outcome: 'declined', answers: {} }])
    expect(screen.getByTestId('question-card').dataset['resolution']).toBe('declined')
    expect(actions()).toEqual([])
  })
})

// worfy-polish ticket 290: a Habit is kept on this computer, and holds the owner's real words; the model that writes the
// draft gets the placeholders of the answer.
describe('the draft of an answer with masked values', () => {
  const EMAIL = 'anna.made-up@example.com'
  const TARGET = { question: 'Who gets the report?', header: 'Report', multiSelect: false, options: [{ label: 'The holder of ‹API_KEY_1›', description: '', preview: null }] }
  const CHANNEL = { ...DATABASE, question: 'Where is ‹HOST_1› written down?' }
  const answered: AgentEvent[] = [
    prompt('send the report'),
    { type: 'question_request', requestId: 'q-1', toolUseId: 'toolu_q', questions: [TARGET, CHANNEL] },
    { type: 'question_resolved', requestId: 'q-1', outcome: 'answered', answers: { [TARGET.question]: 'The holder of ‹API_KEY_1›', [CHANNEL.question]: 'mail ‹EMAIL_1›' } },
  ]

  beforeEach(() => {
    table = { '‹EMAIL_1›': EMAIL, '‹API_KEY_1›': 'made-up-key', '‹HOST_1›': 'db.example.com' }
  })

  it.each([false, true])('puts back what the owner typed, not what the agent wrote; «As the model saw it»: %s', async (modelView) => {
    proposal = { text: 'Mail ‹EMAIL_1› with ‹API_KEY_1› about ‹HOST_1›.' }
    await mount(answered)
    if (modelView) fireEvent.click(screen.getByRole('button', { name: 'As the model saw it' }))
    await press(actions()[0]!)
    expect(newField().value).toBe(`Mail ${EMAIL} with ‹API_KEY_1› about ‹HOST_1›.`)
    expect(asked.filter((each) => each.channel === 'habits.propose').map((each) => each.input)).toEqual([
      { question: `${TARGET.question}\n${CHANNEL.question}`, answer: 'The holder of ‹API_KEY_1›\nmail ‹EMAIL_1›' },
    ])
  })

  // worfy-polish ticket 299.
  it('a draft that waits for a chip: its toast shows what the owner typed too', async () => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    proposal = { text: 'Mail ‹EMAIL_1› about ‹HOST_1›.' }
    hold = true
    await mount(answered)
    await press(actions()[0]!)
    await show(false)
    answerProposal()
    await settle()
    expect(toasts.getState().toasts.map((each) => each.text)).toEqual([expect.stringContaining(`“Mail ${EMAIL} about ‹HOST_1›.”`)])
  })
})

describe('the draft', () => {
  it('opens the chip\'s popover with the draft in the new Habit\'s field, and saves nothing without the owner\'s Enter', async () => {
    await mount([prompt('start the server'), says(`Port 3000 is taken.\n\n${QUESTION}`), result()])
    expect(popover()).toBeNull()
    await press(actions()[0]!)
    expect(asked.filter((each) => each.channel === 'habits.propose').map((each) => each.input)).toEqual([{ question: QUESTION, answer: null, context: 'Port 3000 is taken.' }])
    expect(popover()).not.toBeNull()
    expect(newField().value).toBe(DRAFT)
    expect(document.activeElement).toBe(newField())
    // Nothing is written until the owner presses Enter, nor when the popover closes.
    expect(writes()).toEqual([])
    fireEvent.keyDown(newField(), { key: 'Escape' })
    await settle()
    expect(writes()).toEqual([])
  })

  // worfy-habits ticket 11: the schema of habits.propose takes at most PROPOSE_CONTEXT_MAX characters of context; a
  // longer message is cut to its end before the call, so the draft still comes from the model.
  it('cuts the text before the question of a very long message to its end, and the draft comes from the model', async () => {
    const before = `${'x'.repeat(PROPOSE_CONTEXT_MAX + 5000)}\n\nPort 3000 is taken.`
    await mount([prompt('start the server'), says(`${before}\n\n${QUESTION}`), result()])
    await press(actions()[0]!)
    const [call] = asked.filter((each) => each.channel === 'habits.propose')
    const context = String(call?.input['context'])
    expect(context).toHaveLength(PROPOSE_CONTEXT_MAX)
    expect(before.endsWith(context)).toBe(true)
    expect(call?.input['question']).toBe(QUESTION)
    expect(newField().value).toBe(DRAFT)
  })

  it('is saved with Enter as a Habit of this Project, from a question; the next typed one is typed', async () => {
    await mount([prompt('start the server'), says(QUESTION), result()])
    await press(actions()[0]!)
    fireEvent.change(newField(), { target: { value: `${DRAFT.slice(0, -1)}!` } })
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.add', input: { projectId: PROJECT, text: `${DRAFT.slice(0, -1)}!`, scope: 'project', source: 'question' } }])
    fireEvent.change(newField(), { target: { value: 'Restart the dev server when it hangs.' } })
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()[1]).toEqual({ channel: 'habits.add', input: { projectId: PROJECT, text: 'Restart the dev server when it hangs.', scope: 'project', source: 'typed' } })
  })

  // worfy-polish 292: such a draft was dropped without a word.
  it('waits when no chip of the Project is on the page any more: a toast says so, and the next chip of it opens with the draft', async () => {
    const { toasts } = await import('../../src/renderer/toast/toasts')
    const { useNavigation, setView } = await import('../../src/renderer/session/navigation')
    hold = true
    await mount([prompt('start the server'), says(QUESTION), result()])
    await press(actions()[0]!)
    expect(actions()[0]!.textContent).toBe('Drafting…')
    await show(false)
    act(() => setView('canvas'))
    answerProposal()
    await settle()
    expect(popover()).toBeNull()
    expect(useNavigation.getState().view).toBe('canvas')
    const [toast, ...more] = toasts.getState().toasts
    expect(more).toEqual([])
    // It stays until the owner closes it, and holds the draft itself.
    expect(toast?.kind).toBe('action')
    expect(toast?.text).toContain(DRAFT)
    expect(toast?.text).toContain('not saved')

    // The chip is back, but under the Canvas: nothing opens over it.
    await show(true)
    expect(popover()).toBeNull()
    act(() => setView('session'))
    await settle()
    await settle()
    expect(popover()).not.toBeNull()
    expect(newField().value).toBe(DRAFT)
    expect(toasts.getState().toasts).toEqual([])
    expect(writes()).toEqual([])
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.add', input: { projectId: PROJECT, text: DRAFT, scope: 'project', source: 'question' } }])
  })

  it('that waits beside another one does not replace it: the older fills the field, the newer stands under it', async () => {
    const { openHabitDraft } = await import('../../src/renderer/session/habits-asks')
    expect(openHabitDraft(PROJECT, 'The first draft.').opens).toBe(false)
    openHabitDraft('p2', 'A draft of another Project.')
    openHabitDraft(PROJECT, 'The second draft.')
    const { setView } = await import('../../src/renderer/session/navigation')
    setView('session')
    await mount([])
    await settle()
    expect(newField().value).toBe('The first draft.')
    expect(screen.getByTestId('habit-draft').textContent).toContain('The second draft.')
  })

  it('that waits goes with «Discard draft» of its toast', async () => {
    const { toasts, pressToastAction } = await import('../../src/renderer/toast/toasts')
    hold = true
    await mount([prompt('start the server'), says(QUESTION), result()])
    await press(actions()[0]!)
    await show(false)
    answerProposal()
    await settle()
    act(() => pressToastAction(toasts.getState().toasts[0]!.id, 0))
    expect(toasts.getState().toasts).toEqual([])
    // In the Session view, where a draft that still waited would open.
    const { setView } = await import('../../src/renderer/session/navigation')
    act(() => setView('session'))
    await show(true)
    expect(screen.getByTestId('habits-chip')).toBeTruthy()
    expect(popover()).toBeNull()
  })

  it('that stands under the field opens the popover once, not at each return to the Session view', async () => {
    const { setView } = await import('../../src/renderer/session/navigation')
    await mount([prompt('start the server'), says(QUESTION), result()])
    fireEvent.click(screen.getByTestId('habits-chip'))
    await settle()
    fireEvent.change(newField(), { target: { value: 'Restart the dev server when it' } })
    await press(actions()[0]!)
    expect(screen.getByTestId('habit-draft')).toBeTruthy()
    fireEvent.keyDown(newField(), { key: 'Escape' })
    await settle()
    expect(popover()).toBeNull()
    act(() => setView('canvas'))
    await settle()
    act(() => setView('session'))
    await settle()
    expect(popover()).toBeNull()
    // The draft still stands there when the owner opens it.
    fireEvent.click(screen.getByTestId('habits-chip'))
    await settle()
    expect(screen.getByTestId('habit-draft').textContent).toContain(DRAFT)
  })

  // worfy-polish 292: the draft replaced what was typed.
  it('never replaces a text typed in the field: it stands under it until the owner takes or discards it', async () => {
    const TYPED = 'Restart the dev server when it'
    await mount([prompt('start the server'), says(QUESTION), result()])
    fireEvent.click(screen.getByTestId('habits-chip'))
    await settle()
    fireEvent.change(newField(), { target: { value: TYPED } })
    await press(actions()[0]!)
    expect(newField().value).toBe(TYPED)
    expect(screen.getByTestId('habit-draft').textContent).toContain(DRAFT)

    fireEvent.click(screen.getByTestId('habit-draft-discard'))
    expect(newField().value).toBe(TYPED)
    expect(screen.queryByTestId('habit-draft')).toBeNull()
    expect(document.activeElement).toBe(newField())

    await press(actions()[0]!)
    // The typed one is saved as typed, and the draft waits on.
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([{ channel: 'habits.add', input: { projectId: PROJECT, text: TYPED, scope: 'project', source: 'typed' } }])
    fireEvent.click(screen.getByTestId('habit-draft-use'))
    expect(newField().value).toBe(DRAFT)
    expect(screen.queryByTestId('habit-draft')).toBeNull()
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(writes()[1]).toEqual({ channel: 'habits.add', input: { projectId: PROJECT, text: DRAFT, scope: 'project', source: 'question' } })
  })

  // worfy-polish 292: the store's own check runs in main; here main's answer is that check's.
  it('with a placeholder of Masking is not saved while it stands there, and the popover says why', async () => {
    proposal = { text: 'Write to ‹EMAIL_1› without asking.' }
    await mount([prompt('send the notes'), says('Shall I write to ‹EMAIL_1›?'), result()])
    await press(actions()[0]!)
    expect(newField().value).toBe('Write to ‹EMAIL_1› without asking.')
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(habits).toEqual([])
    expect(screen.getByTestId('habits-error').textContent).toMatch(/^‹EMAIL_1› is a name Masking gave/)
    expect(newField().value).toBe('Write to ‹EMAIL_1› without asking.')
    fireEvent.change(newField(), { target: { value: 'Write to the release list without asking.' } })
    fireEvent.keyDown(newField(), { key: 'Enter' })
    await settle()
    expect(habits.map((each) => each.text)).toEqual(['Write to the release list without asking.'])
    expect(screen.queryByTestId('habits-error')).toBeNull()
  })

  it('is the question itself when main gives none, and a long one takes edits that shorten it', async () => {
    proposal = 'habits.propose failed: no Claude Code'
    const long = `Port 3000 is held by the process ${'x'.repeat(120)} — should I\nkill it?`
    await mount([prompt('start the server'), says(long), result()])
    await press(actions()[0]!)
    expect(newField().value).toBe(long.replace(/\s+/g, ' '))
    // Longer still is refused, shorter is taken.
    fireEvent.change(newField(), { target: { value: `${newField().value}!` } })
    expect(newField().value).toBe(long.replace(/\s+/g, ' '))
    fireEvent.change(newField(), { target: { value: 'Kill whatever holds port 3000.' } })
    expect(newField().value).toBe('Kill whatever holds port 3000.')
    expect(writes()).toEqual([])
  })
})
