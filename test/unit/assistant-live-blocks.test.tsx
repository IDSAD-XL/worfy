// The tasks and the questions in an answer of the Assistant (worfy-live-blocks ticket 08): a `worfy-ui` block draws the
// tasks it names by the cards of the tab Waits, and a round of questions is the poll of a Session's chat. The panel, its
// store and the Transcript of a Session are real; main is a small one here, which keeps the view the clicks change.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TasksContext } from '../../src/renderer/live-blocks/tasks-context'
import { AssistantPanel } from '../../src/renderer/assistant/AssistantPanel'
import { AssistantWords } from '../../src/renderer/assistant/parts'
import { CHAT_POLLS } from '../../src/renderer/assistant/chat-polls'
import { useAssistant } from '../../src/renderer/assistant/useAssistant'
import { flushPolls, usePollDrafts } from '../../src/renderer/polls/poll-store'
import { PollsContext, usePolls } from '../../src/renderer/polls/polls'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { AssistantView, ConversationMessage, WindowItem } from '../../src/shared/assistant/window'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { listOf, REF, ROUND, said, taskItem, taskView } from './assistant-live-view'

const { a: A, b: B, c: C, unknown: UNKNOWN } = REF

/** Main as the chat needs it: what a click makes of the view. */
let calls: { channel: string; input: Record<string, unknown> }[]
let refusal: string | null
/** The view with what was sent is still on the way. */
let late: boolean
const setView = (change: Partial<AssistantView> | ((view: AssistantView) => Partial<AssistantView>)): void =>
  useAssistant.setState(({ view }) => ({ view: { ...view!, ...(typeof change === 'function' ? change(view!) : change) } }))

function answerOf(channel: string, input: Record<string, unknown>): unknown {
  const id = input?.itemId
  if (channel === 'assistant.snooze') {
    setView(({ items, snoozed }) => ({
      items: items.filter((item) => item.id !== id),
      snoozed: [...snoozed, ...items.filter((item) => item.id === id).map((item): WindowItem => ({ ...item, state: 'snoozed', snoozedUntil: null }))],
    }))
  }
  if (channel === 'assistant.item' && input.op !== 'open') {
    setView(({ items, snoozed, past = [] }) => {
      const item = [...items, ...snoozed].find((each) => each.id === id)!
      const rest = { items: items.filter((each) => each !== item), snoozed: snoozed.filter((each) => each !== item) }
      return input.op === 'wake' ? { ...rest, items: [...rest.items, { ...item, state: 'new' }] } : { ...rest, past: [...past, { ref: item.ref!, title: item.title }] }
    })
  }
  if (channel === 'assistant.send' && !late) setView(({ conversation }) => ({ conversation: [...conversation, said(`you-${conversation.length}`, 'you', input.text as string)] }))
  if (channel === 'assistantChanges.open') return { cards: [] }
  if (channel === 'assistant.rate') return { rule: { id: 'r-1', text: 'none like it' } }
  return {}
}

beforeEach(() => {
  calls = []
  refusal = null
  late = false
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: Record<string, unknown>) => {
      calls.push({ channel, input })
      return Promise.resolve(refusal !== null ? { ok: false, error: refusal } : { ok: true, value: answerOf(channel, input) })
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
  useAssistant.setState({ view: taskView(), tab: 'chat', focus: null, closed: [], gone: [], prepare: null, busy: [] })
})
afterEach(() => {
  cleanup()
  usePollDrafts.setState({}, true)
  flushPolls()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

function Shown() {
  const view = useAssistant((state) => state.view)
  return <AssistantPanel view={view!} />
}
const chat = (...conversation: ConversationMessage[]) => {
  setView({ conversation })
  return render(<Shown />)
}
const cards = () => screen.queryAllByTestId('assistant-item').map((card) => card.getAttribute('data-item-id'))
const card = (title: string) => within(screen.getByRole('article', { name: title }))
const press = (button: HTMLElement) => act(async () => void fireEvent.click(button))
const tab = (name: RegExp) => press(screen.getByRole('tab', { name }))
const codeBlocks = () => [...document.querySelectorAll('.w-md pre')]
const sent = () => calls.filter(({ channel }) => channel === 'assistant.send').map(({ input }) => input.text)

describe('the tasks of an answer', () => {
  it('are the cards of the section, in the order of the answer: the title, the state and the buttons are of the view, whatever the text says', () => {
    chat(said('m1', 'you', 'What waits?'), said('m2', 'assistant', `**Pay the invoice** is done already, snoozed until Monday:\n\n${listOf(B, A)}\n\nThat is all.`))
    expect(cards()).toEqual(['core-b', 'core-a'])
    const one = card('Review the pull request')
    expect(one.getByText('Session')).toBeTruthy()
    expect(one.queryByText(/until/)).toBeNull()
    expect(one.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual(['Open', 'Prepare', 'Snooze', 'Dismiss', 'Like', 'Dislike'])
    expect(screen.queryByText(/worfy-ui|Blocks\(/)).toBeNull()
    expect(screen.getByText('That is all.')).toBeTruthy()
  })

  it('a block with a title and a state in it draws nothing of them', () => {
    chat(said('m2', 'assistant', `\`\`\`worfy-ui\nroot = Blocks([t])\nt = Tasks(["${A}"], "Pay the invoice", "done")\n\`\`\``))
    expect(cards()).toEqual([])
    expect(screen.getByTestId('live-block-broken').textContent).toBe('worfy could not draw this')
    expect(codeBlocks()[0]!.textContent).toContain('Pay the invoice')
  })

  it('Snooze in the chat is in the tab Waits, and Wake now there is in the chat', async () => {
    chat(said('m2', 'assistant', listOf(A, B)))
    await press(card('Review the pull request').getByRole('button', { name: 'Snooze' }))
    await press(await screen.findByTestId('assistant-snooze-change'))
    expect(calls.filter(({ channel }) => channel === 'assistant.snooze')).toEqual([{ channel: 'assistant.snooze', input: { itemId: 'core-a', choice: 'change' } }])
    expect(card('Review the pull request').getByText('until it changes')).toBeTruthy()
    await tab(/^Waits/)
    expect(card('Review the pull request').getByText('until it changes')).toBeTruthy()
    await press(card('Review the pull request').getByRole('button', { name: 'Wake now' }))
    await tab(/^Chat/)
    expect(card('Review the pull request').queryByText('until it changes')).toBeNull()
    expect(card('Review the pull request').getByRole('button', { name: 'Snooze' })).toBeTruthy()
  })

  it('a task that waits no longer is a line with its title; one nobody knows has none', async () => {
    chat(said('m2', 'assistant', listOf(A, UNKNOWN, B)))
    expect(cards()).toEqual(['core-a', 'core-b'])
    await press(card('Review the pull request').getByRole('button', { name: 'Dismiss' }))
    expect(cards()).toEqual(['core-b'])
    expect(screen.getAllByTestId('live-task-gone').map((line) => line.textContent)).toEqual(['Review the pull request This no longer waits'])
    expect(screen.queryByTestId('live-tasks-unknown')).toBeNull()
  })

  it('says so when none of them is known', () => {
    chat(said('m2', 'assistant', listOf(UNKNOWN)))
    expect(screen.getByTestId('live-tasks').textContent).toBe('These tasks are not here any more')
  })

  it('a dislike leaves the card with its rule and Undo, as in Waits', async () => {
    chat(said('m2', 'assistant', listOf(A)))
    const [item] = taskView().items
    await press(card('Review the pull request').getByRole('button', { name: 'Dislike' }))
    act(() => setView({ items: [], hidden: [{ item: item!, rule: { id: 'r-1', text: 'none like it' } }], past: [{ ref: A, title: item!.title }] }))
    expect(within(screen.getByTestId('assistant-gone')).getByRole('button', { name: 'Undo' })).toBeTruthy()
    expect(screen.queryByTestId('live-task-gone')).toBeNull()
  })

  it('a task of the other Machine of a pair says that it cannot be asked, as in Waits', () => {
    const home = { here: true, machine: { id: 'pc', name: 'Studio' }, online: false, access: 'all' as const, knownAt: Date.now() }
    setView({ home, items: [taskItem({ id: 'pc/one', ref: C, title: 'Answer the question', unavailable: true })] })
    chat(said('m2', 'assistant', listOf(C)))
    expect(screen.getByTestId('assistant-machine').textContent).toBe('Studio')
    expect(screen.getByTestId('assistant-item-note').textContent).toContain('Studio is offline')
  })

  it.each([
    ['in a quote', `> \`\`\`worfy-ui\n> root = Blocks([t])\n> t = Tasks(["${A}"])\n> \`\`\``],
    ['in a list', `- one:\n\n  \`\`\`worfy-ui\n  root = Blocks([t])\n  t = Tasks(["${A}"])\n  \`\`\``],
    ['shown as text', listOf(A).replace('worfy-ui', 'text')],
  ])('a block %s is a code block', (_, text) => {
    chat(said('m2', 'assistant', text))
    expect(cards()).toEqual([])
    expect(codeBlocks()[0]!.textContent).toContain('Tasks(')
    expect(screen.queryByTestId('live-block-broken')).toBeNull()
  })

  it('what the Assistant wrote by itself holds no cards and no poll', () => {
    chat(said('m1', 'assistant', listOf(A), { reason: 'morning' }), said('m2', 'assistant', ROUND, { reason: 'batch' }))
    expect(cards()).toEqual([])
    expect(screen.queryByTestId('poll')).toBeNull()
  })

  it('the same block in the chat of a Session, or in other words of the Assistant, is a code block', () => {
    const events: AgentEvent[] = [{ type: 'text', text: listOf(A), messageId: 'm1', parentToolUseId: null, synthetic: false }]
    function Session() {
      const polls = usePolls({ events, whole: true, session: 'p/n/s', sessionId: 's', refusal: null })
      return (
        <TasksContext.Provider value={taskView()}>
          <PollsContext.Provider value={polls}>
            <Transcript events={events} sessionId="s" />
          </PollsContext.Provider>
          <AssistantWords text={listOf(A)} />
        </TasksContext.Provider>
      )
    }
    render(<Session />)
    expect(codeBlocks()).toHaveLength(2)
    expect(cards()).toEqual([])
  })
})

describe('the questions of an answer', () => {
  const polls = () => screen.getAllByTestId('poll')
  const button = (name: string) => screen.getByRole('button', { name })

  it('are a poll between the words around it, answered in one message', async () => {
    chat(said('m1', 'you', 'Set up the morning report'), said('m2', 'assistant', `Two things first.\n\n${ROUND}`))
    expect(screen.getByText('Two things first.')).toBeTruthy()
    expect(polls().map((poll) => poll.getAttribute('data-state'))).toEqual(['open'])
    await press(screen.getByRole('radio', { name: /after the first push/ }))
    await press(button('Yes to all advice'))
    expect(sent()).toEqual([])
    await press(button('Send answers'))
    expect(sent()).toEqual(['Answers to your questions (2 of 2):\n\nQ1. Time: (b) after the first push\nQ2. Place: yes, as you advise'])
    expect(polls().map((poll) => poll.getAttribute('data-state'))).toEqual(['answered'])
    // The history has it: nothing is kept any more.
    await waitFor(() => expect(usePollDrafts.getState()).toEqual({}))
  })

  it('say why main did not take the answer, and stay open', async () => {
    chat(said('m2', 'assistant', ROUND))
    await press(button('Yes to all advice'))
    refusal = 'the disk is full'
    await press(button('Send answers'))
    expect(screen.getByTestId('poll-problem').textContent).toBe('the disk is full')
    expect(polls().map((poll) => poll.getAttribute('data-state'))).toEqual(['open'])
  })

  it('wait with the message while another answer is under way, and are open again once it is taken back', async () => {
    chat(said('m2', 'assistant', ROUND))
    await press(button('Yes to all advice'))
    // Main took it, and its view is still on the way: nobody is offered to send it twice.
    late = true
    const { conversation } = useAssistant.getState().view!
    await press(button('Send answers'))
    const [text] = sent()
    expect(polls()[0]!.getAttribute('data-state')).toBe('waiting')
    expect(screen.queryByTestId('poll-back')).toBeNull()
    act(() => setView({ conversation: [...conversation, said('m3', 'you', text as string, { waiting: true })] }))
    expect(polls()[0]!.getAttribute('data-state')).toBe('waiting')
    expect(screen.queryByTestId('poll-back')).toBeNull()
    act(() => setView({ conversation }))
    expect(polls()[0]!.getAttribute('data-state')).toBe('open')
    expect(screen.getAllByTestId('poll-done-answer')).toHaveLength(2)
  })

  it('above a line of New chat are folded, answered or not, with what was filled in; one below it is open', async () => {
    const answer = 'Answers to your questions (2 of 2):\n\nQ1. Time: yes, as you advise\nQ2. Place: yes, as you advise'
    const line = said('l1', 'assistant', 'New chat', { line: 'new-chat' })
    chat(said('m1', 'assistant', ROUND), said('m2', 'you', answer), said('m3', 'assistant', `Again.\n\n${ROUND}`))
    await press(button('Yes to all advice'))
    act(() => setView(({ conversation }) => ({ conversation: [...conversation, line, said('m4', 'you', 'Hi'), said('m5', 'assistant', `Anew.\n\n${ROUND}`)] })))
    expect(polls().map((poll) => poll.getAttribute('data-state'))).toEqual(['answered', 'ended', 'open'])
    expect(polls()[1]!.textContent).toContain('A new chat began below')
    expect(within(polls()[1]!).getAllByTestId('poll-unsent-answer')).toHaveLength(2)
    expect(within(polls()[1]!).queryByTestId('poll-reopen')).toBeNull()
  })

  it('answered by the message that found the conversation lost are answered, though the line stands between', () => {
    const answer = 'Answers to your questions (1 of 2):\n\nQ1. Time: yes, as you advise\nQ2. Place: no answer'
    chat(said('m1', 'assistant', ROUND), said('l1', 'assistant', 'lost', { line: 'not-continued' }), said('m2', 'you', answer), said('m3', 'assistant', 'Good.'))
    expect(polls().map((poll) => poll.getAttribute('data-state'))).toEqual(['answered'])
  })

  it.each([
    ['the Assistant is off', { on: false }, 'Assistant is off on this machine'],
    ['its Machine lets this one only look', { home: { here: false, machine: { id: 'mac', name: 'Studio' }, online: true, access: 'read' as const } }, 'Studio gives this Machine read-only access'],
  ])('%s: their buttons do nothing, and say why', async (_, over, why) => {
    setView(over)
    chat(said('m2', 'assistant', ROUND))
    expect(screen.getByTestId('poll-status').textContent).toBe(why)
    for (const name of ['Yes to all advice', 'Send answers']) {
      expect(button(name).getAttribute('aria-disabled')).toBe('true')
      await press(button(name))
    }
    expect([sent(), usePollDrafts.getState()]).toEqual([[], {}])
  })

  it('that somebody else asked stay text: marked by main as read, or standing in what the person wrote', () => {
    chat(said('m1', 'assistant', ROUND, { copied: true }), said('m2', 'you', `They ask me:\n\n${ROUND}`), said('m3', 'assistant', `They ask:\n\n${ROUND}`))
    expect(screen.queryByTestId('poll')).toBeNull()
    expect(screen.getAllByText(/When should it run/)).toHaveLength(3)
  })

  it('and the tasks before them are both drawn; a block inside a question is code', () => {
    chat(said('m2', 'assistant', `${listOf(A)}\n\n${ROUND.replace('Where does it go?', `Where does it go?\n\n${listOf(B)}`)}`))
    expect(cards()).toEqual(['core-a'])
    expect(polls()).toHaveLength(1)
  })

  it('are known in the chat of the other Machine, where a secret in the answer comes hidden', async () => {
    const token = ['ghp', 'R8kT'.repeat(9)].join('_')
    setView({ home: { here: false, machine: { id: 'mac', name: 'Studio' }, online: true, access: 'all' } })
    chat(said('m2', 'assistant', ROUND))
    await press(screen.getAllByRole('button', { name: 'Answer in your own words' })[0]!)
    fireEvent.change(screen.getByRole('textbox', { name: /Q?1|own words|Time/ }), { target: { value: `with ${token}` } })
    late = true
    const { conversation } = useAssistant.getState().view!
    await press(button('Send answers'))
    act(() => setView({ conversation: [...conversation, said('m3', 'you', (sent()[0] as string).replace(token, '[redacted]'))] }))
    expect(polls()[0]!.getAttribute('data-state')).toBe('answered')
    expect(Object.keys(usePollDrafts.getState()).filter((key) => key.startsWith(CHAT_POLLS))).toEqual([])
  })
})
