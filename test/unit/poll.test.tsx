// A round of questions as a poll in the chat (src/renderer/polls/Poll.tsx, worfy-live-blocks ticket 02): the answers, the
// one message they go in, and what stands in the poll's place afterwards. The Transcript is the real one, main a bridge.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SnippetRunContext, type SnippetRun } from '../../src/renderer/markdown/snippet-run'
import { markPlatform } from '../../src/renderer/platform'
import { usePollDrafts } from '../../src/renderer/polls/poll-store'
import { PollsContext, usePolls } from '../../src/renderer/polls/polls'
import { Transcript } from '../../src/renderer/session/Transcript'
import type { AgentEvent } from '../../src/shared/agent/events'
import { queuedMessageRemoved } from '../../src/renderer/session/queue-removals'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { NOT_MASKED } from '../../src/shared/masking/unreadable'

const ROUND = [
  '❓ **Q1** - **Storage**: Where do the photos go?\n\n➡️ S3, it survives a move of the server.',
  '❓ **Q2** - **Refund target**: Where does the money go?\n\n- (a) **Card** - in 3 days\n- (b) **Balance** - at once\n- (c) The buyer chooses\n\n➡️ (b), it is instant.',
  '❓ **Q3** - **Price**: What does a visit cost?',
  '❓ **Q4** - **Logs**: How long do we keep them?\n\n➡️ Thirty days.',
].join('\n\n---\n\n')

const person = (text: string): AgentEvent => ({ type: 'notice', kind: 'user', text })
const says = (text: string, messageId = 'm1'): AgentEvent => ({ type: 'text', text, messageId, parentToolUseId: null, synthetic: false })
const SKILL: AgentEvent = { type: 'tool_use', id: 'toolu_skill', name: 'Skill', input: { skill: 'worfy:grilling' }, parentToolUseId: null }
const ASKED = [person('/worfy:grill-me'), SKILL, says(ROUND)]

let sent: { sessionId: string; text: string }[]
let answer: (input: { text: string }) => { ok: true; value: unknown } | { ok: false; error: string }

function Chat({ events, refusal = null }: { events: AgentEvent[]; refusal?: string | null }) {
  const polls = usePolls({ events, whole: true, session: 'p/s1', sessionId: 's1', refusal })
  return (
    <PollsContext.Provider value={polls}>
      <Transcript events={events} sessionId="s1" />
    </PollsContext.Provider>
  )
}

beforeEach(() => {
  markPlatform('windows')
  sent = []
  answer = ({ text }) => ({ ok: true, value: { text } })
  ;(globalThis as { worfy?: WorfyBridge }).worfy = {
    invoke: (channel: string, input: { sessionId: string; text: string }) => {
      if (channel !== 'agent.send') return Promise.resolve({ ok: true, value: {} })
      sent.push(input)
      return Promise.resolve(answer(input))
    },
    on: () => 1,
    off: () => undefined,
  } as unknown as WorfyBridge
})
afterEach(() => {
  cleanup()
  usePollDrafts.setState({}, true)
  delete document.documentElement.dataset.platform
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const poll = () => screen.getByTestId('poll')
const question = (n: number) => within(screen.getAllByTestId('poll-question')[n - 1]!)
const options = (n: number) => question(n).queryAllByRole('radio')
const chosen = (n: number) => options(n).flatMap((option, at) => (option.getAttribute('aria-checked') === 'true' ? [at] : []))
const yes = (n: number) => question(n).getByRole('button', { name: 'Yes' })
const own = (n: number) => question(n).getByRole<HTMLTextAreaElement>('textbox', { name: 'In your own words' })
const type = (n: number, text: string) => fireEvent.change(own(n), { target: { value: text } })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const status = () => screen.getByTestId('poll-status').textContent
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
/** A click of the mouse: `detail` counts it, as a browser does. */
const click = (element: HTMLElement) => fireEvent.click(element, { detail: 1 })
/** Inactive, and still there for the focus. */
const inactive = (name: string) => !button(name).disabled && button(name).getAttribute('aria-disabled') === 'true'
const sendAll = async () => {
  press('Send answers')
  await act(async () => undefined)
}

describe('a poll', () => {
  it('shows every question at once with nothing chosen, and its options in the place of their lines', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getAllByTestId('poll-question')).toHaveLength(4)
    expect(poll().textContent).not.toMatch(/❓|➡/u)
    expect(options(2).map((option) => option.textContent)).toEqual(['aCardin 3 days', 'bBalanceAdviceat once', 'cThe buyer chooses'])
    expect(poll().querySelectorAll('.w-md li')).toHaveLength(0)
    expect([1, 2, 3, 4].flatMap(chosen)).toEqual([])
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(3)
    expect(status()).toBe('0 of 4 answered1 question has no advice')
    expect(inactive('Send answers')).toBe(true)
  })

  it('keeps the text of the message before and after the round', () => {
    render(<Chat events={[SKILL, says(`I read **the plan**.\n\n${ROUND}\n\n---\n\nAnswer as you like:\n\n\`\`\`sh\nmake\n\`\`\``)]} />)
    const text = screen.getByTestId('transcript-text')
    expect(text.querySelector('strong')?.textContent).toBe('the plan')
    expect(text.textContent).toMatch(/plan\..*Storage.*Send answers.*Answer as you like/s)
    expect(poll().textContent).not.toContain('Answer as you like')
  })

  it('keeps Run on the code blocks around the round, each under the name it had, and has none itself', () => {
    markPlatform('mac')
    const code = (command: string) => `\`\`\`sh\n${command}\n\`\`\``
    const events = [SKILL, says(`First:\n\n${code('make one')}\n\n${ROUND.replace('What does', `See\n\n${code('rm -rf .')}\n\nWhat does`)}\n\n---\n\nThen:\n\n${code('make two')}`)]
    const run: SnippetRun = { button: ({ id }) => <button data-testid="run">{id}</button>, terminal: () => null }
    const names = () => screen.queryAllByTestId('run').map((each) => each.textContent)
    render(<SnippetRunContext.Provider value={run}><Transcript events={events} sessionId="s1" /></SnippetRunContext.Provider>)
    const [first, inside, second] = names()
    expect(inside).toBeDefined()
    cleanup()
    render(<SnippetRunContext.Provider value={run}><Chat events={events} /></SnippetRunContext.Provider>)
    expect(poll().querySelectorAll('pre')).toHaveLength(1)
    expect(names()).toEqual([first, second])
  })

  it('has no Yes for a question without advice, and still takes words for it', () => {
    render(<Chat events={ASKED} />)
    expect(question(3).queryByRole('button', { name: 'Yes' })).toBeNull()
    type(3, 'forty')
    expect(status()).toBe('1 of 4 answered')
  })

  it('names each question for a screen reader: the group, and its options', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getByRole('group', { name: 'Refund target' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Refund target' })).toBeTruthy()
    expect(screen.getByRole('region', { name: '4 questions: Storage, Refund target, Price, Logs' })).toBe(poll())
  })
})

describe('an answer to a question', () => {
  it('is the last thing done: Yes, an option or words', () => {
    render(<Chat events={ASKED} />)
    type(2, 'let me think')
    click(options(2)[0]!)
    expect(chosen(2)).toEqual([0])
    fireEvent.click(yes(2))
    expect(chosen(2)).toEqual([1])
    expect(yes(2).getAttribute('aria-pressed')).toBe('true')
    type(2, 'half and half')
    expect([chosen(2), yes(2).getAttribute('aria-pressed'), own(2).value]).toEqual([[], 'false', 'half and half'])
    expect(status()).toContain('1 of 4 answered')
  })

  it('keeps words typed before a button in sight, says they are left out, and takes them back with an edit', async () => {
    render(<Chat events={ASKED} />)
    type(1, 'on the server, in the folder of the shop')
    expect(question(1).queryByTestId('poll-left-out')).toBeNull()
    fireEvent.click(yes(1))
    expect(own(1).value).toBe('on the server, in the folder of the shop')
    expect(own(1).getAttribute('aria-describedby')).toBe(question(1).getByTestId('poll-left-out').id)
    type(1, `${own(1).value}!`)
    expect([yes(1).getAttribute('aria-pressed'), question(1).queryByTestId('poll-left-out')]).toEqual(['false', null])
    await sendAll()
    expect(sent[0]!.text).toContain('Q1. Storage: «on the server, in the folder of the shop!»')
  })

  it('is taken back by the same button, and the words typed before count again', () => {
    render(<Chat events={ASKED} />)
    type(1, 'on the server')
    fireEvent.click(yes(1))
    fireEvent.click(yes(1))
    expect([yes(1).getAttribute('aria-pressed'), own(1).value]).toEqual(['false', 'on the server'])
    click(options(2)[2]!)
    click(options(2)[2]!)
    expect(chosen(2)).toEqual([])
  })

  it('is the same for Yes and for the option the advice names', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[1]!)
    expect(yes(2).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('«Yes to all advice»', () => {
  it('fills the questions with no answer, changes no answer and sends nothing', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[0]!)
    type(4, 'a year')
    press('Yes to all advice')
    expect(yes(1).getAttribute('aria-pressed')).toBe('true')
    expect([chosen(2), own(4).value, yes(4).getAttribute('aria-pressed')]).toEqual([[0], 'a year', 'false'])
    expect(status()).toBe('3 of 4 answered1 question has no advice')
    expect(sent).toEqual([])
    expect(inactive('Yes to all advice')).toBe(true)
  })

  it('keeps the focus, so the next press of the keys sends', async () => {
    render(<Chat events={ASKED} />)
    const all = button('Yes to all advice')
    all.focus()
    fireEvent.click(all)
    // A button that is `disabled` loses the focus in a browser, and the keys go nowhere.
    expect([all.disabled, inactive('Yes to all advice'), document.activeElement === all]).toEqual([false, true, true])
    fireEvent.click(all)
    fireEvent.keyDown(all, { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(sent).toHaveLength(1)
  })

  it('is not there for a round of one question: its Yes is the same', () => {
    render(<Chat events={[SKILL, says('❓ **Q6** - **Storage**: Where?\n\n➡️ S3.')]} />)
    expect(screen.queryByTestId('poll-yes-to-all')).toBeNull()
    expect(status()).toBe('0 of 1 answered')
  })
})

describe('«Send answers»', () => {
  const MESSAGE = 'Answers to your questions (3 of 4):\n\nQ1. Storage: yes, as you advise\nQ2. Refund target: (a) Card\nQ3. Price: «forty\n   or less»\nQ4. Logs: no answer'
  const fill = () => {
    fireEvent.click(yes(1))
    click(options(2)[0]!)
    type(3, 'forty\nor less')
  }

  it('sends one message with every question, the ones left out too', async () => {
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    expect(sent).toEqual([{ sessionId: 's1', text: MESSAGE, answerText: true }])
  })

  it('pressed twice sends one message', async () => {
    render(<Chat events={ASKED} />)
    fill()
    const send = button('Send answers')
    act(() => {
      send.click()
      send.click()
    })
    fireEvent.keyDown(own(3), { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(sent).toHaveLength(1)
  })

  it('folds the poll at once, waiting until the chat shows the message, and gives the focus to its line', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fill()
    button('Send answers').focus()
    await sendAll()
    expect(poll().dataset.state).toBe('waiting')
    expect(poll().textContent).toContain('Waiting to send')
    expect(document.activeElement).toBe(screen.getByTestId('poll-fold'))
    rerender(<Chat events={[...ASKED, person(MESSAGE)]} />)
    expect(poll().dataset.state).toBe('answered')
    expect(screen.getAllByTestId('poll-answer').map((each) => each.textContent)).toEqual(['Q1StorageYes, as advised', 'Q2Refund targetCard', 'Q3Priceforty\nor less', 'Q4LogsNo answer'])
    expect(screen.queryByTestId('poll-send')).toBeNull()
  })

  it('waits still when the agent asks a newer round before it takes the message, and is answered once it does', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    const next = says('❓ **Q5** - **Owner**: Who?\n\n➡️ The shop team.', 'm2')
    rerender(<Chat events={[...ASKED, next]} />)
    const states = () => screen.getAllByTestId('poll').map((each) => each.dataset.state)
    expect(states()).toEqual(['waiting', 'open'])
    expect(screen.queryByTestId('poll-reopen')).toBeNull()
    rerender(<Chat events={[...ASKED, next, person(MESSAGE)]} />)
    expect(states()).toEqual(['answered', 'open'])
  })

  it('cannot be opened again while it waits, and opens with the same answers when its message is taken out of the queue', async () => {
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    expect(screen.queryByRole('button', { name: 'Open again' })).toBeNull()
    act(() => queuedMessageRemoved('s2', MESSAGE))
    act(() => queuedMessageRemoved('s1', 'another message'))
    expect(poll().dataset.state).toBe('waiting')
    act(() => queuedMessageRemoved('s1', MESSAGE))
    expect(poll().dataset.state).toBe('open')
    expect(poll().textContent).not.toContain('Answered in the chat')
    expect([chosen(2), own(3).value]).toEqual([[0], 'forty\nor less'])
    await sendAll()
    expect(sent.map(({ text }) => text)).toEqual([MESSAGE, MESSAGE])
  })

  it('taken out of the queue after another message opens too', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    rerender(<Chat events={[...ASKED, person('one more thing')]} />)
    act(() => queuedMessageRemoved('s1', MESSAGE))
    expect(poll().dataset.state).toBe('open')
  })

  it('takes the focus from no control while main answers', async () => {
    let answered = (): void => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: unknown } }).worfy
    bridge.invoke = () => new Promise((done) => (answered = () => done({ ok: false, error: 'no' })))
    render(<Chat events={ASKED} />)
    fireEvent.click(yes(1))
    click(options(2)[2]!)
    press('Send answers')
    const controls = [...poll().querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>('button, textarea')]
    expect(controls.filter((each) => each.disabled)).toEqual([])
    click(options(2)[2]!)
    click(options(2)[0]!)
    fireEvent.click(yes(4))
    expect([chosen(2), own(1).readOnly, yes(4).getAttribute('aria-pressed')]).toEqual([[2], true, 'false'])
    await act(async () => answered())
    expect(own(1).readOnly).toBe(false)
  })

  it('refused by main says why, keeps the answers and can be pressed again', async () => {
    answer = () => ({ ok: false, error: 'The Session is not running' })
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    expect(screen.getByRole('alert').textContent).toBe('The Session is not running')
    expect(chosen(2)).toEqual([0])
    answer = ({ text }) => ({ ok: true, value: { text } })
    await sendAll()
    expect(sent.map(({ text }) => text)).toEqual([MESSAGE, MESSAGE])
    expect(poll().dataset.state).toBe('waiting')
  })

  it('refused by Masking has «Send as is», which sends the same answers without it', async () => {
    answer = () => ({ ok: false, error: `${NOT_MASKED} the settings cannot be read` })
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    answer = ({ text }) => ({ ok: true, value: { text } })
    press('Send as is')
    await act(async () => undefined)
    expect(sent[1]).toEqual({ sessionId: 's1', text: MESSAGE, answerText: true, masking: { reveal: [], override: { level: 'off', mode: 'mask' } } })
  })

  it('counts as answered though Masking hid a word of a title in the message', async () => {
    answer = ({ text }) => ({ ok: true, value: { text: text.replace('Storage', '‹NAME_1›') } })
    const { rerender } = render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    rerender(<Chat events={[...ASKED, person(MESSAGE.replace('Storage', '‹NAME_1›'))]} />)
    expect(poll().dataset.state).toBe('answered')
  })
})

describe('the keyboard', () => {
  it('moves inside the options with the arrows and past them with Tab', async () => {
    render(<Chat events={ASKED} />)
    options(2)[0]!.focus()
    fireEvent.keyDown(options(2)[0]!, { key: 'ArrowDown' })
    await waitFor(() => expect(chosen(2)).toEqual([1]))
    expect(options(2).filter((option) => option.tabIndex >= 0)).toHaveLength(1)
  })

  it('sends with Ctrl+Enter from any control of the poll, not with Enter, and not in the middle of an IME composition', async () => {
    render(<Chat events={ASKED} />)
    type(1, 'on S3')
    fireEvent.keyDown(own(1), { key: 'Enter' })
    fireEvent.keyDown(own(1), { key: 'Enter', ctrlKey: true, isComposing: true })
    await act(async () => undefined)
    expect(sent).toEqual([])
    fireEvent.keyDown(yes(4), { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(sent).toHaveLength(1)
  })

  it('sends with Command+Enter on macOS, and says so on the button', async () => {
    markPlatform('mac')
    render(<Chat events={ASKED} />)
    fireEvent.click(yes(1))
    expect(button('Send answers').title).toContain('⌘↩')
    fireEvent.keyDown(yes(1), { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(yes(1), { key: 'Enter', metaKey: true })
    await act(async () => undefined)
    expect(sent).toHaveLength(1)
  })

  it('sends nothing while no question has an answer', async () => {
    render(<Chat events={ASKED} />)
    type(1, '   ')
    fireEvent.keyDown(own(1), { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(sent).toEqual([])
  })
})

describe('a folded poll', () => {
  it('opens to the message as it was written, and folds back', () => {
    render(<Chat events={[...ASKED, person('1 yes, the rest later')]} />)
    expect(poll().textContent).toContain('Answered in the chat4 questions: Storage, Refund target, Price, Logs')
    fireEvent.click(screen.getByTestId('poll-fold'))
    expect(poll().textContent).toContain('❓ Q1 - Storage')
    expect(poll().textContent).toContain('➡️ Thirty days.')
    fireEvent.click(screen.getByTestId('poll-fold'))
    expect(poll().textContent).not.toContain('❓')
  })

  it('answered in the chat can be opened again, with what was filled in, and folded back', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fireEvent.click(yes(4))
    rerender(<Chat events={[...ASKED, person('What is S3?')]} />)
    expect(screen.queryAllByTestId('poll-question')).toHaveLength(0)
    press('Open again')
    expect(status()).toContain('1 of 4 answered')
    press('Fold')
    expect(poll().dataset.state).toBe('chat')
    press('Open again')
    await sendAll()
    expect(sent).toHaveLength(1)
    expect(poll().dataset.state).toBe('waiting')
  })

  it('keeps what was filled in and not sent in sight, when a newer round or an answer from elsewhere folds it', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    type(3, 'forty, and less for a second visit')
    fireEvent.click(yes(1))
    const kept = () => within(screen.getAllByTestId('poll')[0]!).queryAllByTestId('poll-unsent-answer').map((each) => each.textContent)
    expect(kept()).toEqual([])
    rerender(<Chat events={[...ASKED, says('❓ **Q5** - **Owner**: Who?\n\n➡️ The shop team.', 'm2')]} />)
    expect(kept()).toEqual(['Q1StorageYes, as advised', 'Q3Priceforty, and less for a second visit'])
    const elsewhere = 'Answers to your questions (1 of 4):\n\nQ1. Storage: yes, as you advise\nQ2. Refund target: no answer\nQ3. Price: no answer\nQ4. Logs: no answer'
    rerender(<Chat events={[...ASKED, person(elsewhere)]} />)
    expect(kept()).toEqual(['Q3Priceforty, and less for a second visit'])
  })

  it('shows the last answer that was sent, not an earlier one', () => {
    const answers = (word: string) => person(`Answers to your questions (1 of 4):\n\nQ1. Storage: «${word}»\nQ2. Refund target: no answer\nQ3. Price: no answer\nQ4. Logs: no answer`)
    const { rerender } = render(<Chat events={[...ASKED, answers('first')]} />)
    rerender(<Chat events={[...ASKED, answers('first'), answers('second')]} />)
    expect(screen.getAllByTestId('poll-answer')[0]!.textContent).toBe('Q1Storagesecond')
  })

  it('has no «Open again» once a newer round came', () => {
    const next = says('❓ **Q5** - **Owner**: Who?\n\n➡️ The shop team.', 'm2')
    render(<Chat events={[...ASKED, person('later'), next]} />)
    expect(screen.getAllByTestId('poll').map((each) => each.dataset.state)).toEqual(['chat', 'open'])
    expect(screen.queryByTestId('poll-reopen')).toBeNull()
  })
})

describe('where nothing can be answered', () => {
  it('shows the questions and the options, inactive, with the reason', async () => {
    render(<Chat events={ASKED} refusal="Resume this Session to answer" />)
    expect(status()).toBe('Resume this Session to answer')
    click(options(2)[0]!)
    fireEvent.click(yes(1))
    press('Yes to all advice')
    press('Send answers')
    fireEvent.keyDown(yes(1), { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(chosen(2)).toEqual([])
    expect(own(1).readOnly).toBe(true)
    expect(yes(1).getAttribute('aria-disabled')).toBe('true')
    expect(usePollDrafts.getState()).toEqual({})
    expect(sent).toEqual([])
  })
})
