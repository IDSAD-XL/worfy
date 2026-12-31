// A round of questions as a poll in the chat (src/renderer/polls/Poll.tsx, worfy-live-blocks ticket 02): the answers, the
// one message they go in, how an answered question stays as it is (ticket 13), and what stands in the poll's place afterwards. The Transcript is the real one, main a bridge.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SnippetRunContext, type SnippetRun } from '../../src/renderer/markdown/snippet-run'
import { markPlatform } from '../../src/renderer/platform'
import { flushPolls, forgetPollsInMemory, usePollDrafts } from '../../src/renderer/polls/poll-store'
import { Poll } from '../../src/renderer/polls/Poll'
import { PollsContext, usePolls, type PollsHere } from '../../src/renderer/polls/polls'
import { pollReader, type PollState } from '../../src/renderer/polls/read-polls'
import { Transcript } from '../../src/renderer/session/Transcript'
import { HintTooltips } from '../../src/renderer/theme/kit/Tooltip'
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

interface ChatProps {
  events: AgentEvent[]
  refusal?: string | null
  latest?: () => AgentEvent[]
  queued?: string[] | null
}

function Chat({ events, refusal = null, latest, queued }: ChatProps) {
  const polls = usePolls({ events, whole: true, session: 'p/n/s1', sessionId: 's1', refusal, queued, ...(latest === undefined ? {} : { latest }) })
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
  vi.restoreAllMocks()
  usePollDrafts.setState({}, true)
  flushPolls()
  localStorage.clear()
  delete document.documentElement.dataset.platform
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

const poll = () => screen.getByTestId('poll')
const question = (n: number) => within(screen.getAllByTestId('poll-question')[n - 1]!)
const options = (n: number) => question(n).queryAllByRole('radio')
const chosen = (n: number) => options(n).flatMap((option, at) => (option.getAttribute('aria-checked') === 'true' ? [at] : []))
const yes = (n: number) => question(n).getByRole('button', { name: 'Yes' })
const no = (n: number) => question(n).getByRole('button', { name: 'No' })
/** The field for the person's own words, opened by its link where it is not open yet. */
const own = (n: number) => {
  const link = question(n).queryByRole('button', { name: 'Answer in your own words' })
  if (link !== null) fireEvent.click(link)
  return question(n).getByRole<HTMLTextAreaElement>('textbox', { name: 'In your own words' })
}
const type = (n: number, text: string) => fireEvent.change(own(n), { target: { value: text } })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const status = () => screen.getByTestId('poll-status').textContent
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
/** A click of the mouse: `detail` counts it, as a browser does. */
const click = (element: HTMLElement) => fireEvent.click(element, { detail: 1 })
/** Inactive, and still there for the focus. */
const inactive = (name: string) => !button(name).disabled && button(name).getAttribute('aria-disabled') === 'true'
const line = (n: number) => screen.getAllByTestId('poll-question')[n - 1]!
/** Whether «Yes» is the answer. */
const advised = (n: number) => yes(n).getAttribute('aria-pressed') === 'true'
/** Every text of the agent in the poll, by its place: an answer changes none of them. */
const agentTexts = () => [...poll().querySelectorAll<HTMLElement>('[data-find]')].map((each) => [each.dataset.find, each.textContent])
const focused = () => document.activeElement
const LEFT_OUT = 'These words are not in the answer: another one is chosen'
const sendAll = async () => {
  press('Send answers')
  await act(async () => undefined)
}

describe('a poll in a chat that is no Session', () => {
  const [[anchor, shown]] = [...pollReader()(ASKED, true)] as [[string, ReturnType<ReturnType<typeof pollReader>> extends ReadonlyMap<string, infer Shown> ? Shown : never]]
  const alone = (state: PollState, send?: PollsHere['send']) => {
    const polls = new Map([[anchor, { ...shown, state }]])
    const here: PollsHere = { polls, now: () => polls, session: 'assistant', sessionId: 'chat', refusal: null, queued: null, ...(send === undefined ? {} : { send }) }
    render(<Poll anchor={anchor} shown={polls.get(anchor)!} here={here} row="r" reveal={null} />)
  }

  it('sends its answers the way the chat says, and to no Session', async () => {
    const said: string[] = []
    alone({ kind: 'open' }, (text) => {
      said.push(text)
      return Promise.resolve({ ok: true, value: { text } })
    })
    press('Yes to all advice')
    await sendAll()
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('Storage')
    expect(sent).toEqual([])
    expect(poll().dataset.state).toBe('waiting')
  })

  it('says why they did not go, without «Send as is»: that is a word to a Session', async () => {
    alone({ kind: 'open' }, () => Promise.resolve({ ok: false, error: NOT_MASKED }))
    press('Yes to all advice')
    await sendAll()
    expect(screen.getByTestId('poll-problem').textContent).toBe(NOT_MASKED)
    expect(button('Send answers').disabled).toBe(false)
  })

  it('says that a new chat began below it', () => {
    alone({ kind: 'ended' })
    expect(screen.getByTestId('poll-fold').textContent).toMatch(/^A new chat began below/)
    expect(poll().dataset.state).toBe('ended')
  })
})

describe('a poll', () => {
  it('shows every question at once with nothing chosen, and its options in the place of their lines', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getAllByTestId('poll-question')).toHaveLength(4)
    expect(poll().textContent).not.toMatch(/❓|➡/u)
    expect(options(2).map((option) => option.textContent)).toEqual(['aCard in 3 days', 'bBalance Advice at once', 'cThe buyer chooses'])
    expect(poll().querySelectorAll('.w-md li')).toHaveLength(0)
    expect([1, 2, 3, 4].flatMap(chosen)).toEqual([])
    expect(status()).toBe('0 of 4 answered')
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

  it('has «Yes» and «No» only where there is advice and no option to press instead, and takes words everywhere', () => {
    render(<Chat events={ASKED} />)
    const answersOf = (n: number) => [...line(n).querySelector('.w-poll__answer')!.children].map((each) => each.getAttribute('aria-label') ?? each.textContent)
    const links = ['Answer in your own words', 'Clear answer']
    expect([1, 2, 3, 4].map(answersOf)).toEqual([['Yes', 'No', ...links], links, links, ['Yes', 'No', ...links]])
    type(3, 'forty')
    expect(status()).toBe('1 of 4 answered')
  })

  it('begins the text of a question with a capital letter: in the message it goes on after a colon', () => {
    const body = (text: string) => {
      const { unmount } = render(<Chat events={[SKILL, says(`❓ **Q1** - **Storage**: ${text}\n\n➡️ S3.`)]} />)
      const shown = poll().querySelector('[data-find$="poll:1:body"]')!.textContent
      unmount()
      return shown
    }
    expect(body('where do the photos go?')).toBe('Where do the photos go?')
    expect(body('\u0433\u0434\u0435 \u0444\u043e\u0442\u043e?')).toBe('\u0413\u0434\u0435 \u0444\u043e\u0442\u043e?')
    expect(body('**which** disk is it?')).toBe('Which disk is it?')
    expect(body('**where do they go?**')).toBe('Where do they go?')
    expect(body('e-mail, or a call?')).toBe('E-mail, or a call?')
    // A name keeps its letters, and so does a choice inside the sentence.
    for (const kept of ['Where?', 'iOS first?', 'package.json or a file of its own?', 'src/main or a package?', 'https://example.com or a copy?', 'snake_case or not?', 'e2e or unit?', '1 200 orders?', '(a) a card, (b) a balance?']) expect(body(kept)).toBe(kept)
    expect(body('`npm test` or make?')).toBe('npm test or make?')
    // Tools whose names are small letters to the end, as ordinary words are.
    for (const kept of ['npm or pnpm?', 'git worktree or a copy?', '**pnpm**, or npm?']) expect(body(kept)).toBe(kept.replaceAll('**', ''))
    expect(body('github or a server of ours?')).toBe('Github or a server of ours?')
  })

  it('shows the name of an option as the agent wrote it', () => {
    render(<Chat events={[SKILL, says('❓ **Q1** - **Tool**: Which?\n\n- (a) npm\n- (b) iPhone\n- (c) git worktree\n- (d) src/main\n- (e) `make all`\n- (f) card\n\n➡️ (a).')]} />)
    expect(options(1).map((option) => option.querySelector('[data-find$=":label"]')?.textContent)).toEqual(['npm', 'iPhone', 'git worktree', 'src/main', 'make all', 'card'])
  })

  it('shows the reason under the option the advice names, whole, and nothing else of the advice', () => {
    const reason = `(b), ${'it is instant and stays in the shop, '.repeat(20)}so be it.`
    render(<Chat events={[SKILL, says(ROUND.replace('(b), it is instant.', reason))]} />)
    expect(question(2).queryByTestId('poll-advice')).toBeNull()
    const under = question(2).getByTestId('poll-reason')
    expect(under.textContent).toBe(reason.slice('(b), '.length))
    // Base UI's hidden input stands between.
    expect(under.previousElementSibling?.previousElementSibling).toBe(options(2)[1])
    expect(options(2).map((option) => option.getAttribute('aria-describedby'))).toEqual([null, under.id, null])
    expect(question(1).getByTestId('poll-advice').textContent).toBe('AdviceS3, it survives a move of the server.')
  })

  it.each([
    ['(b): it is instant.', 'it is instant.'],
    ['(b) — it is instant.', 'it is instant.'],
    ['(b)—it is instant.', 'it is instant.'],
    ['b) Balance, it is instant.', 'Balance, it is instant.'],
    ['b: it is instant.', 'it is instant.'],
    ['(b). it is instant.', 'it is instant.'],
    ['(B) - it is instant.', 'it is instant.'],
    ['**(b)**: it is instant.', 'it is instant.'],
    ['**(b):** it is instant.', 'it is instant.'],
    ['**(b) Balance**: it is instant.', 'Balance: it is instant.'],
    ['(b) -5 % on each refund.', '-5 % on each refund.'],
    ['(b):\n\n- it is instant;\n- it is free.', '\nit is instant;\nit is free.\n'],
    // Nothing to read without the letter, or it does not begin with one.
    ['(b).', '(b).'],
    ['(b)...', '(b)...'],
    ['(b)-(d) cost the same.', '(b)-(d) cost the same.'],
    // At the start of a line such a sign is Markdown, not what was said.
    ['(b): > 90 % of them pay so.', '(b): > 90 % of them pay so.'],
    ['(b): + 3 days for each.', '(b): + 3 days for each.'],
    ['(b): 2. is the price.', '(b): 2. is the price.'],
    ['Option (b): it is instant.', 'Option (b): it is instant.'],
    ['Balance, it is instant.', 'Balance, it is instant.'],
  ])('leaves out of the reason the letter of the option it stands under: %s', (advice, reason) => {
    render(<Chat events={[SKILL, says(ROUND.replace('(b), it is instant.', advice))]} />)
    expect(question(2).getByTestId('poll-reason').textContent).toBe(reason)
  })

  it('shows advice that names none of the options on a line of its own, and says when it is the answer', () => {
    render(<Chat events={[SKILL, says(ROUND.replace('(b), it is instant.', 'Neither: ask the bank first.'))]} />)
    expect(question(2).queryByTestId('poll-reason')).toBeNull()
    expect(question(2).getByTestId('poll-advice').textContent).toBe('AdviceNeither: ask the bank first.')
    press('Yes to all advice')
    expect(chosen(2)).toEqual([])
    expect(question(2).getByTestId('poll-advice').textContent).toBe('Advice, your answerNeither: ask the bank first.')
  })

  it('names each question for a screen reader: the group, and its options', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getByRole('group', { name: 'Refund target' })).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Refund target' })).toBeTruthy()
    expect(screen.getByRole('region', { name: '4 questions: Storage, Refund target, Price, Logs' })).toBe(poll())
  })
})

describe('an answer to a question', () => {
  it('is the last thing done: an option, Yes or words', () => {
    render(<Chat events={ASKED} />)
    type(2, 'let me think')
    click(options(2)[0]!)
    expect([chosen(2), own(2).value]).toEqual([[0], 'let me think'])
    type(2, 'half and half')
    expect([chosen(2), own(2).value]).toEqual([[], 'half and half'])
    type(1, 'on the server')
    fireEvent.click(yes(1))
    expect(advised(1)).toBe(true)
    expect(status()).toContain('2 of 4 answered')
  })

  it('is «No» to the advice: chosen, told, sent and read back from the history as such; «Yes to all advice» leaves it', async () => {
    render(<Chat events={ASKED} />)
    fireEvent.click(yes(1))
    fireEvent.click(no(1))
    expect([advised(1), no(1).getAttribute('aria-pressed'), status()]).toEqual([false, 'true', '1 of 4 answered'])
    expect(screen.getByTestId('poll-told').lastElementChild?.textContent).toBe('Question 1, Storage: No, not as advised. 1 of 4 answered')
    press('Yes to all advice')
    expect([advised(1), advised(4), no(4).getAttribute('aria-pressed')]).toEqual([false, true, 'false'])
    await sendAll()
    const text = 'Answers to your questions (3 of 4):\n\nQ1. Storage: no, not as you advise\nQ2. Refund target: yes, as you advise\nQ3. Price: no answer\nQ4. Logs: yes, as you advise'
    expect(sent.map((each) => each.text)).toEqual([text])
    cleanup()
    usePollDrafts.setState({}, true)
    render(<Chat events={[...ASKED, person(text)]} />)
    expect(screen.getAllByTestId('poll-answer').map((each) => each.textContent)).toEqual(['Q1StorageNo, not as advised', 'Q2Refund targetYes, as advised', 'Q3PriceNo answer', 'Q4LogsYes, as advised'])
  })

  it('keeps words typed before a button, says they are left out, and takes them back with an edit', async () => {
    render(<Chat events={ASKED} />)
    type(1, 'on the server, in the folder of the shop')
    const says = () => [own(1).dataset.leftOut, own(1).getAttribute('aria-description')]
    expect(says()).toEqual(['false', null])
    fireEvent.click(yes(1))
    expect(own(1).value).toBe('on the server, in the folder of the shop')
    expect(says()).toEqual(['true', LEFT_OUT])
    type(1, `${own(1).value}!`)
    expect([advised(1), ...says()]).toEqual([false, 'false', null])
    await sendAll()
    expect(sent[0]!.text).toContain('Q1. Storage: «on the server, in the folder of the shop!»')
  })

  it('says why the words are struck through at the focus of the keyboard too, until they are edited', async () => {
    render(<><Chat events={ASKED} /><HintTooltips /></>)
    type(1, 'on the server')
    act(() => yes(1).focus())
    fireEvent.click(yes(1))
    fireEvent.keyDown(yes(1), { key: 'Tab' })
    act(() => own(1).focus())
    expect((await screen.findByRole('tooltip')).textContent).toBe(LEFT_OUT)
    // One reason at a time: the browser's own tooltip would stand over it.
    expect(own(1).hasAttribute('title')).toBe(false)
    fireEvent.input(own(1), { target: { value: 'on the server!' } })
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  })

  it('is taken back by «Clear answer», and the words typed before count again', () => {
    render(<Chat events={ASKED} />)
    // Its room is there before the answer: the link of a narrow poll takes a line of its own beside «Yes».
    expect(screen.queryByRole('button', { name: 'Clear answer' })).toBeNull()
    expect(screen.queryAllByTestId('poll-clear').map((each) => each.style.cssText)).toEqual(Array(4).fill('visibility: hidden;'))
    type(1, 'on the server')
    fireEvent.click(yes(1))
    press('Clear answer')
    // The link is gone with the press: the question has the focus, not a button of it, where one more Enter would answer.
    expect([advised(1), own(1).value, focused() === line(1)]).toEqual([false, 'on the server', true])
    expect(screen.queryByRole('button', { name: 'Clear answer' })).toBeNull()
    expect(status()).toContain('1 of 4 answered')
    click(options(2)[2]!)
    press('Clear answer')
    expect([chosen(2), line(2).dataset.answered]).toEqual([[], 'false'])
  })
})

describe('an answered question', () => {
  /** Leaves the question as Tab does. */
  const goTo = (element: HTMLElement) => act(() => element.focus())
  const tell = () => [...screen.getByTestId('poll-told').children].map((each) => each.textContent)

  /** A press with the pointer or a key: the control has the focus. */
  const at = (element: HTMLElement) => {
    goTo(element)
    click(element)
  }

  it.each<[way: string, n: number, act: () => HTMLElement]>([
    ['an option', 2, () => options(2)[2]!],
    ['«Yes»', 1, () => yes(1)],
    ['«Yes to all advice»', 4, () => button('Yes to all advice')],
  ])('stays as it was after %s, and so do the others; the focus stays on what was pressed', (_, n, control) => {
    render(<Chat events={ASKED} />)
    const before = agentTexts()
    at(control())
    expect(line(n).dataset.answered).toBe('true')
    expect([agentTexts(), focused()]).toEqual([before, control()])
    expect(options(2)).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
  })

  it('stays as it was after words of the person’s own, and their field stays when they go on', () => {
    render(<><Chat events={ASKED} /><input data-testid="elsewhere" /></>)
    const before = agentTexts()
    goTo(own(2))
    type(2, 'half and half')
    expect([agentTexts(), focused()]).toEqual([before, own(2)])
    for (const place of [options(2)[0]!, yes(4), screen.getByTestId('elsewhere')]) {
      goTo(place)
      expect([agentTexts(), own(2).value, focused()]).toEqual([before, 'half and half', place])
    }
    // Emptied while the person is in it, it does not go from under them.
    goTo(own(2))
    type(2, '')
    expect([focused(), line(2).dataset.answered]).toEqual([own(2), 'false'])
  })

  it('takes another option with one press; a press on the chosen one changes nothing', () => {
    render(<Chat events={ASKED} />)
    at(options(2)[2]!)
    at(options(2)[0]!)
    expect([chosen(2), focused(), status()]).toEqual([[0], options(2)[0], '1 of 4 answered'])
    at(options(2)[0]!)
    expect([chosen(2), tell()]).toEqual([[0], ['Question 2, Refund target: The buyer chooses. 1 of 4 answered', 'Question 2, Refund target: Card. 1 of 4 answered']])
    press('Yes to all advice')
    const told = tell()
    at(yes(1))
    at(options(2)[0]!)
    expect([advised(1), chosen(2), tell()]).toEqual([true, [0], told])
  })

  it('moves the chat for no answer', () => {
    const seen: Element[] = []
    HTMLElement.prototype.scrollIntoView = function (this: Element): void { seen.push(this) }
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    vi.stubGlobal('requestAnimationFrame', (done: () => void) => (done(), 0))
    try {
      render(<Chat events={ASKED} />)
      focus.mockClear()
      click(options(2)[0]!)
      fireEvent.click(yes(4))
      press('Yes to all advice')
      expect(focus).not.toHaveBeenCalled()
      fireEvent.click(question(2).getByRole('button', { name: 'Clear answer' }))
      expect(focus.mock.calls).toEqual([[{ preventScroll: true }]])
      expect(seen).toEqual([])
    } finally {
      vi.unstubAllGlobals()
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('is given with the arrows, Home, End, Enter and Space, and the focus stays among the options', async () => {
    render(<Chat events={ASKED} />)
    goTo(options(2)[0]!)
    fireEvent.keyDown(options(2)[0]!, { key: 'Enter' })
    expect([chosen(2), focused()]).toEqual([[0], options(2)[0]])
    fireEvent.keyDown(options(2)[0]!, { key: 'ArrowDown' })
    await waitFor(() => expect(chosen(2)).toEqual([1]))
    expect(focused()).toBe(options(2)[1])
    fireEvent.keyDown(focused()!, { key: 'End' })
    expect([chosen(2), focused()]).toEqual([[2], options(2)[2]])
    fireEvent.keyDown(focused()!, { key: 'Home' })
    expect([chosen(2), focused()]).toEqual([[0], options(2)[0]])
    goTo(options(2)[1]!)
    // Space: the browser makes a click of it.
    fireEvent.click(focused()!)
    expect([chosen(2), focused(), status()]).toEqual([[1], options(2)[1], '1 of 4 answered'])
  })

  // jsdom lays nothing out: what could change the height of the foot is held here, the height itself in test/e2e/poll.spec.ts.
  it('leaves the foot as it was: the same parts, the count alone is another, as wide as before', () => {
    const many = Array.from({ length: 12 }, (_, at) => `❓ **Q${at + 1}** - **Point ${at + 1}**: Which?${at === 2 ? '' : '\n\n➡️ The first.'}`).join('\n\n---\n\n')
    render(<Chat events={[SKILL, says(many)]} />)
    const foot = () => screen.getByTestId('poll-send').parentElement!
    const parts = () => [...foot().querySelectorAll('*')].map((each) => [each.tagName, each.className, each.getAttribute('style')])
    const before = parts()
    expect(foot().textContent).toBe('Send answersYes to all advice0 of 12 answered')
    expect(before).toContainEqual(['SPAN', 'w-poll__done', 'min-width: 2ch;'])
    type(3, 'the third')
    press('Yes to all advice')
    expect([foot().textContent, parts()]).toEqual(['Send answersYes to all advice12 of 12 answered', before])
    // «Send answers» is bold before the first answer too: a wider button could wrap the foot anew.
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'polls', 'poll.css'), 'utf8')
    expect(css).toMatch(/\.w-poll \.w-poll__foot > \.w-button--primary \{\s*font-weight: 600;/u)
  })

  // jsdom lays nothing out: a placeholder of two lines in a narrow chat became one with the first letter (worfy-polish ticket 612).
  it('keeps the field of the person’s own words one line high while it is empty, and names it whole', () => {
    const css = readFileSync(join(import.meta.dirname, '..', '..', 'src', 'renderer', 'polls', 'poll.css'), 'utf8')
    const placeholder = /\.w-poll__own::placeholder \{([^}]*)\}/u.exec(css)?.[1]
    expect(placeholder).toMatch(/white-space: nowrap;/u)
    // Else the field has a scrollbar until the first letter.
    expect(placeholder).toMatch(/overflow: hidden;/u)
    render(<Chat events={ASKED} />)
    expect(own(3).getAttribute('aria-label')).toBe(own(3).placeholder)
  })

  it('chooses nothing by the keys of a link or a code block in the advice: they scroll', async () => {
    render(<Chat events={[SKILL, says(ROUND.replace('it is instant.', 'see [the price list](https://example.com/prices).'))]} />)
    type(2, 'my own words')
    const link = question(2).getByRole('link', { name: 'the price list' })
    const reached: string[] = []
    const seen = (event: KeyboardEvent) => void reached.push(event.key)
    window.addEventListener('keydown', seen, true)
    for (const way of ['Tab', 'click']) {
      goTo(link)
      if (way === 'click') fireEvent.click(link, { detail: 1 })
      for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
        // Not prevented: the browser scrolls.
        expect(fireEvent.keyDown(link, { key })).toBe(true)
        await act(() => new Promise((done) => setTimeout(done)))
        expect([way, key, chosen(2), focused()]).toEqual([way, key, [], link])
      }
    }
    window.removeEventListener('keydown', seen, true)
    expect(reached).toHaveLength(12)
    expect(own(2).dataset.leftOut).toBe('false')
    // The options still take them.
    goTo(options(2)[0]!)
    fireEvent.keyDown(options(2)[0]!, { key: 'ArrowDown' })
    await waitFor(() => expect(chosen(2)).toEqual([1]))
  })

  it('is told to a screen reader, each time anew', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getByRole('status')).toBe(screen.getByTestId('poll-told'))
    click(options(2)[0]!)
    const first = 'Question 2, Refund target: Card. 1 of 4 answered'
    expect(tell()).toEqual([first])
    press('Clear answer')
    click(options(2)[0]!)
    expect(tell()).toEqual([first, first])
    press('Yes to all advice')
    expect(tell()).toEqual([first, first, 'The advice is taken. 3 of 4 answered'])
  })

  it('in words is told once, as the person leaves the field, and only when they typed', () => {
    render(<Chat events={ASKED} />)
    goTo(own(3))
    goTo(yes(4))
    expect(tell()).toEqual([])
    goTo(own(3))
    type(3, 'for')
    type(3, 'forty')
    expect(tell()).toEqual([])
    goTo(yes(4))
    const told = ['Question 3, Price: forty. 1 of 4 answered']
    expect(tell()).toEqual(told)
    goTo(own(3))
    goTo(yes(4))
    goTo(own(3))
    type(3, ' ')
    goTo(yes(4))
    expect(tell()).toEqual(told)
  })
})

describe('«Yes to all advice»', () => {
  it('fills the questions with no answer, changes no answer and sends nothing', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[0]!)
    type(4, 'a year')
    press('Yes to all advice')
    expect([advised(1), chosen(2), line(3).dataset.answered, advised(4), own(4).value]).toEqual([true, [0], 'false', false, 'a year'])
    expect(status()).toBe('3 of 4 answered')
    expect(sent).toEqual([])
    expect(inactive('Yes to all advice')).toBe(true)
  })

  it('chooses the option the advice names', () => {
    render(<Chat events={ASKED} />)
    press('Yes to all advice')
    expect(chosen(2)).toEqual([1])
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

  it('taken out of the queue after another message, it is open; answered in words after that, it folds', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    act(() => queuedMessageRemoved('s1', MESSAGE))
    expect(poll().dataset.state).toBe('open')
    rerender(<Chat events={[...ASKED, person('forget it, do as you like')]} />)
    expect(poll().dataset.state).toBe('chat')
  })

  it('has a way back to the answers when the queue does not hold the message, and none while it does', async () => {
    const { rerender } = render(<Chat events={ASKED} queued={['another one', MESSAGE]} />)
    fill()
    await sendAll()
    expect(poll().dataset.state).toBe('waiting')
    expect(screen.queryByTestId('poll-back')).toBeNull()
    // Not known: it may still go.
    rerender(<Chat events={ASKED} queued={null} />)
    expect(screen.queryByTestId('poll-back')).toBeNull()
    // Close, or another window, emptied the queue.
    rerender(<Chat events={ASKED} queued={['another one']} />)
    // Without the word Session: the chat of the Assistant, which has the same button, is none.
    expect(screen.getByTestId('poll-back').title).toBe('This answer no longer waits to be sent: open the poll to send it again')
    press('Back to the answers')
    expect(poll().dataset.state).toBe('open')
    expect([advised(1), chosen(2), own(3).value]).toEqual([true, [0], 'forty\nor less'])
    await sendAll()
    expect(sent.map(({ text }) => text)).toEqual([MESSAGE, MESSAGE])
  })

  it('says why its message does not go once the Session is closed, whose queue nobody knows (worfy-live-blocks ticket 06)', async () => {
    const { rerender } = render(<Chat events={ASKED} queued={[MESSAGE]} />)
    fill()
    await sendAll()
    expect(screen.queryByTestId('poll-waits')).toBeNull()
    rerender(<Chat events={ASKED} queued={null} refusal="Resume this Session to answer" />)
    expect(poll().dataset.state).toBe('waiting')
    expect(screen.getByTestId('poll-waits').textContent).toBe('Resume this Session to answer')
    // It came all the same: nothing waits.
    rerender(<Chat events={[...ASKED, person(MESSAGE)]} queued={null} refusal="Resume this Session to answer" />)
    expect(screen.queryByTestId('poll-waits')).toBeNull()
  })

  it('waits still after a restart, and is answered when the chat shows the message', async () => {
    render(<Chat events={ASKED} queued={[MESSAGE]} />)
    fill()
    await sendAll()
    cleanup()
    forgetPollsInMemory()
    const { rerender } = render(<Chat events={ASKED} queued={[MESSAGE]} />)
    expect(poll().dataset.state).toBe('waiting')
    rerender(<Chat events={[...ASKED, person(MESSAGE)]} />)
    expect(poll().dataset.state).toBe('answered')
    flushPolls()
    expect(Object.keys(localStorage).filter((name) => name.startsWith('worfy.polls:'))).toEqual([])
  })

  it('shows nothing as not sent while its message waits in the queue, though another answer came first; the queue gone, the words are in sight', async () => {
    const { rerender } = render(<Chat events={ASKED} queued={[MESSAGE]} />)
    fill()
    await sendAll()
    const events = [...ASKED, person(MESSAGE.replace('(3 of 4)', '(2 of 4)').replace('(a) Card', 'no answer'))]
    rerender(<Chat events={events} queued={[MESSAGE]} />)
    expect(poll().dataset.state).toBe('answered')
    expect(screen.queryByTestId('poll-unsent')).toBeNull()
    for (const queued of [[], null]) {
      rerender(<Chat events={events} queued={queued} />)
      expect(screen.getAllByTestId('poll-unsent-answer').map((each) => each.textContent)).toEqual(['Q2Refund targetCard'])
    }
  })

  it('looks for an answer from elsewhere once more: it is there, so the poll folds and nothing goes', async () => {
    const elsewhere = person(MESSAGE.replace('(a) Card', '(b) Balance'))
    let now: AgentEvent[] = ASKED
    const { rerender } = render(<Chat events={ASKED} latest={() => now} />)
    fill()
    now = [...ASKED, elsewhere]
    await sendAll()
    expect(sent).toEqual([])
    rerender(<Chat events={now} latest={() => now} />)
    expect(poll().dataset.state).toBe('answered')
    expect(screen.getAllByTestId('poll-unsent-answer').map((each) => each.textContent)).toEqual(['Q2Refund targetCard'])
  })

  it('takes the focus from no control while main answers', async () => {
    let answered = (): void => undefined
    const bridge = (globalThis as unknown as { worfy: { invoke: unknown } }).worfy
    bridge.invoke = () => new Promise((done) => (answered = () => done({ ok: false, error: 'no' })))
    render(<Chat events={ASKED} />)
    click(options(2)[2]!)
    type(1, 'on S3')
    press('Send answers')
    const controls = [...poll().querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>('button, textarea')]
    expect(controls.filter((each) => each.disabled)).toEqual([])
    click(options(2)[0]!)
    press('Clear answer')
    fireEvent.click(yes(4))
    expect([chosen(2), own(1).readOnly, advised(4)]).toEqual([[2], true, false])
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

  it('shows no words as not sent once the chat has its message, though Masking hid them there', async () => {
    const masked = MESSAGE.replace('forty', '‹SUM_1›')
    answer = () => ({ ok: true, value: { text: masked } })
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    cleanup()
    // The first render with the message, before the store lets the answers go.
    const events = [...ASKED, person(masked)]
    const polls = pollReader()(events, true)
    render(
      <PollsContext.Provider value={{ polls, now: () => polls, session: 'p/n/s1', sessionId: 's1', refusal: null, queued: [] }}>
        <Transcript events={events} sessionId="s1" />
      </PollsContext.Provider>,
    )
    expect(poll().dataset.state).toBe('answered')
    expect(screen.queryByTestId('poll-unsent')).toBeNull()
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
    fireEvent.keyDown(options(2)[0]!, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(options(2)[0]!, { key: 'Enter', metaKey: true })
    await act(async () => undefined)
    expect(sent).toHaveLength(1)
  })

  it('sends once for a press that is held while main refuses, and types nothing into the field the same press opened', async () => {
    answer = () => ({ ok: false, error: 'The Session is not running' })
    render(<Chat events={ASKED} />)
    fireEvent.click(yes(1))
    const send = button('Send answers')
    // The browser clicks a button at each Enter that nothing prevented.
    const enter = (element: HTMLElement, held: object) => fireEvent.keyDown(element, { key: 'Enter', repeat: true, ...held })
    for (const [element, held] of [[send, {}], [send, { ctrlKey: true }], [own(3), { ctrlKey: true }], [own(3), {}]] as const) {
      expect(enter(element, held)).toBe(false)
      await act(async () => undefined)
    }
    expect(sent).toEqual([])
    expect(fireEvent.keyDown(send, { key: 'Enter' })).toBe(true)
    // Any other key held writes on.
    expect(fireEvent.keyDown(own(3), { key: 'a', repeat: true })).toBe(true)
  })

  // worfy-polish ticket 612: the press that sent the answers goes on over the line that took the focus.
  it('neither opens nor closes the folded poll with the rest of the press that sent it', async () => {
    render(<Chat events={ASKED} />)
    fireEvent.click(yes(1))
    button('Send answers').focus()
    await sendAll()
    const line = screen.getByTestId('poll-fold')
    expect(focused()).toBe(line)
    // The browser clicks a button at each Enter that nothing prevented.
    expect(fireEvent.keyDown(line, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(line, { key: 'Enter' })).toBe(true)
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

  it('says in a tooltip the whole of its line, which a narrow chat cuts', () => {
    render(<Chat events={[...ASKED, person('1 yes, the rest later')]} />)
    const whole = '4 questions: Storage, Refund target, Price, Logs'
    expect(within(poll()).getByText(whole).title).toBe(whole)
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

  it('opened again with a double click answers, sends and folds nothing: its questions came under the pointer', async () => {
    const { rerender } = render(<Chat events={ASKED} />)
    fireEvent.click(yes(4))
    rerender(<Chat events={[...ASKED, person('What is S3?')]} />)
    click(button('Open again'))
    for (const under of [button('Fold'), options(2)[0]!, yes(1), button('Yes to all advice'), button('Send answers')]) fireEvent.click(under, { detail: 2 })
    await act(async () => undefined)
    expect([poll().dataset.state, status(), sent]).toEqual(['open', '1 of 4 answered', []])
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
    fireEvent.click(question(1).getByRole('button', { name: 'Answer in your own words' }))
    fireEvent.keyDown(options(2)[0]!, { key: 'Enter' })
    fireEvent.keyDown(options(2)[0]!, { key: 'End' })
    fireEvent.keyDown(yes(1), { key: 'Enter', ctrlKey: true })
    await act(async () => undefined)
    expect(chosen(2)).toEqual([])
    expect(screen.queryAllByTestId('poll-own')).toEqual([])
    expect(yes(1).getAttribute('aria-disabled')).toBe('true')
    expect(usePollDrafts.getState()).toEqual({})
    expect(sent).toEqual([])
  })
})

describe('what is filled in and not sent', () => {
  const ELSEWHERE = person('Answers to your questions (1 of 4):\n\nQ1. Storage: yes, as you advise\nQ2. Refund target: no answer\nQ3. Price: no answer\nQ4. Logs: no answer')

  it('is there after a restart: the same buttons, the same words', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[1]!)
    type(3, 'forty, but')
    fireEvent.click(yes(4))
    cleanup()
    forgetPollsInMemory()
    render(<Chat events={ASKED} />)
    expect([chosen(2), question(3).getByRole<HTMLTextAreaElement>('textbox').value, advised(4)]).toEqual([[1], 'forty, but', true])
    expect(status()).toContain('3 of 4 answered')
  })

  it('while an answer came from elsewhere stays in sight, also after a restart', () => {
    const { rerender } = render(<Chat events={ASKED} />)
    type(3, 'forty, and less for a second visit')
    rerender(<Chat events={[...ASKED, ELSEWHERE]} />)
    expect(poll().dataset.state).toBe('answered')
    cleanup()
    forgetPollsInMemory()
    render(<Chat events={[...ASKED, ELSEWHERE]} />)
    expect(screen.getByTestId('poll-unsent-answer').textContent).toBe('Q3Priceforty, and less for a second visit')
  })

  it('is told of when the storage does not take it, open, waiting and folded, and no more once it does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    const { rerender } = render(<Chat events={ASKED} />)
    expect(screen.queryByTestId('poll-unsaved')).toBeNull()
    type(3, 'forty')
    act(() => flushPolls())
    expect(screen.getByTestId('poll-unsaved').textContent).toBe('These answers could not be saved. They stay in this window until it closes: a restart loses them.')
    rerender(<Chat events={[...ASKED, ELSEWHERE]} />)
    expect(screen.getByTestId('poll-unsaved')).toBeTruthy()
    rerender(<Chat events={ASKED} />)
    await sendAll()
    expect(poll().dataset.state).toBe('waiting')
    expect(screen.getByTestId('poll-unsaved')).toBeTruthy()
    refuse.mockRestore()
    act(() => flushPolls())
    expect(screen.queryByTestId('poll-unsaved')).toBeNull()
  })
})
