// A round of questions as a poll in the chat (src/renderer/polls/Poll.tsx, worfy-live-blocks ticket 02): the answers, the
// one message they go in, how an answered question folds (ticket 12), and what stands in the poll's place afterwards. The Transcript is the real one, main a bridge.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SnippetRunContext, type SnippetRun } from '../../src/renderer/markdown/snippet-run'
import { markPlatform } from '../../src/renderer/platform'
import { flushPolls, forgetPollsInMemory, usePollDrafts } from '../../src/renderer/polls/poll-store'
import { Poll } from '../../src/renderer/polls/Poll'
import { PollsContext, usePolls, type PollsHere } from '../../src/renderer/polls/polls'
import { pollReader, type PollState } from '../../src/renderer/polls/read-polls'
import { Transcript } from '../../src/renderer/session/Transcript'
import { Dialog } from '../../src/renderer/theme/kit/Dialog'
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
const folded = () => screen.getAllByTestId('poll-question').flatMap((each, at) => (each.dataset.folded === 'true' ? [at + 1] : []))
const given = (n: number) => question(n).queryByTestId('poll-done-answer')?.textContent
const change = (n: number) => fireEvent.click(question(n).getByRole('button', { name: 'Change' }))
const focused = () => document.activeElement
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
    expect(folded()).toEqual([])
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

  it('has «Yes» only where there is advice and no option to press instead, and takes words everywhere', () => {
    render(<Chat events={ASKED} />)
    expect([1, 2, 3, 4].map((n) => question(n).queryByRole('button', { name: 'Yes' }) !== null)).toEqual([true, false, false, true])
    type(3, 'forty')
    expect(status()).toBe('1 of 4 answered')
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
    expect(given(2)).toBe('Yes, as advised')
    change(2)
    expect(chosen(2)).toEqual([])
    expect(question(2).getByTestId('poll-advice').textContent).toBe('Advice, your answerNeither: ask the bank first.')
    expect(focused()).toBe(line(2))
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
    expect(given(2)).toBe('Card')
    change(2)
    expect([chosen(2), own(2).value]).toEqual([[0], 'let me think'])
    type(2, 'half and half')
    expect([chosen(2), own(2).value]).toEqual([[], 'half and half'])
    type(1, 'on the server')
    fireEvent.click(yes(1))
    expect(given(1)).toBe('Yes, as advised')
    expect(status()).toContain('2 of 4 answered')
  })

  it('keeps words typed before a button, says they are left out, folded and open, and takes them back with an edit', async () => {
    render(<Chat events={ASKED} />)
    type(1, 'on the server, in the folder of the shop')
    expect(question(1).queryByTestId('poll-left-out')).toBeNull()
    fireEvent.click(yes(1))
    expect(question(1).getByTestId('poll-left-out').textContent).toBe('Your own words are kept, and are not in the answer')
    change(1)
    expect(own(1).value).toBe('on the server, in the folder of the shop')
    expect(own(1).getAttribute('aria-describedby')).toBe(question(1).getByTestId('poll-left-out').id)
    type(1, `${own(1).value}!`)
    expect([yes(1).getAttribute('aria-pressed'), question(1).queryByTestId('poll-left-out')]).toEqual(['false', null])
    await sendAll()
    expect(sent[0]!.text).toContain('Q1. Storage: «on the server, in the folder of the shop!»')
  })

  it('is taken back by «Clear answer», and the words typed before count again', () => {
    render(<Chat events={ASKED} />)
    expect(screen.queryByRole('button', { name: 'Clear answer' })).toBeNull()
    type(1, 'on the server')
    fireEvent.click(yes(1))
    change(1)
    press('Clear answer')
    expect([yes(1).getAttribute('aria-pressed'), own(1).value, focused() === line(1)]).toEqual(['false', 'on the server', true])
    expect(status()).toContain('1 of 4 answered')
    click(options(2)[2]!)
    change(2)
    press('Clear answer')
    expect([chosen(2), line(2).dataset.answered, folded()]).toEqual([[], 'false', [1]])
  })
})

describe('an answered question', () => {
  /** Leaves the question as Tab does. */
  const goTo = (element: HTMLElement) => act(() => element.focus())
  const tell = () => [...screen.getByTestId('poll-told').children].map((each) => each.textContent)

  it('folds to its number, its title and the answer, and «Change» opens it with the same answer', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[2]!)
    expect(folded()).toEqual([2])
    expect(line(2).textContent).toBe('Q2Refund targetThe buyer choosesChange')
    expect(screen.getByRole('group', { name: 'Refund target' })).toBe(line(2))
    change(2)
    expect([folded(), chosen(2), focused()]).toEqual([[], [2], options(2)[2]])
    // The same option again is the answer again.
    click(options(2)[2]!)
    expect([folded(), given(2)]).toEqual([[2], 'The buyer chooses'])
  })

  it('stays open while words are typed, and folds when the focus goes to another place, inside the poll or outside', () => {
    render(<><Chat events={ASKED} /><input data-testid="elsewhere" /></>)
    goTo(own(2))
    type(2, 'half and half')
    goTo(options(2)[0]!)
    expect(folded()).toEqual([])
    goTo(yes(4))
    expect([folded(), given(2), focused()]).toEqual([[2], 'half and half', yes(4)])
    change(2)
    expect([focused(), own(2).selectionStart]).toEqual([own(2), 'half and half'.length])
    goTo(screen.getByTestId('elsewhere'))
    expect([folded(), focused()]).toEqual([[2], screen.getByTestId('elsewhere')])
  })

  it('does not fold a field without words, nor take one with words away', () => {
    render(<Chat events={ASKED} />)
    goTo(own(1))
    goTo(yes(4))
    type(1, '  ')
    goTo(own(1))
    goTo(yes(4))
    expect(folded()).toEqual([])
    type(1, 'S3')
    goTo(own(1))
    type(1, '')
    // Emptied again while the person is in it.
    expect(focused()).toBe(own(1))
    goTo(yes(4))
    expect(folded()).toEqual([])
    // The same after «Change», where no link opened the field.
    type(2, 'half')
    goTo(own(1))
    expect(question(2).queryByTestId('poll-left-out')).toBeNull()
    change(2)
    type(2, '')
    expect([question(2).queryByTestId('poll-own'), folded()]).toEqual([focused(), []])
  })

  it('left by a press of the mouse folds after the press, not under it', async () => {
    render(<Chat events={ASKED} />)
    goTo(own(1))
    type(1, 'on the server')
    const target = options(2)[0]!
    fireEvent.pointerDown(target)
    goTo(target)
    expect(folded()).toEqual([])
    fireEvent.pointerUp(target)
    expect(folded()).toEqual([])
    click(target)
    expect(folded()).toContain(2)
    await waitFor(() => expect(folded()).toEqual([1, 2]))
    expect(tell()).toHaveLength(2)
  })

  it('waits for the end of a press of any button, and takes the next Tab for its end when none came', async () => {
    render(<Chat events={ASKED} />)
    type(1, 'on the server')
    fireEvent.pointerDown(line(3), { button: 2 })
    goTo(line(3))
    expect(folded()).toEqual([])
    fireEvent.pointerUp(line(3), { button: 2 })
    await waitFor(() => expect(folded()).toEqual([1]))
    change(1)
    // A menu of the system takes the end of the press.
    fireEvent.pointerDown(line(3), { button: 2 })
    goTo(line(3))
    expect(folded()).toEqual([])
    fireEvent.keyDown(line(3), { key: 'Tab' })
    goTo(yes(4))
    expect(folded()).toEqual([1])
  })

  it.each(['dialog', 'menu'])('stays open under a %s that takes the focus, and the person goes on in the same field', async (kind) => {
    const Page = ({ open }: { open: boolean }) => (
      <>
        <Chat events={ASKED} />
        {kind === 'dialog' ? (
          <Dialog open={open} onClose={() => undefined} className="" label="Commands">
            <button>Run</button>
          </Dialog>
        ) : open ? (
          <div role="menu">
            <button role="menuitem">Run</button>
          </div>
        ) : null}
      </>
    )
    const { rerender } = render(<Page open={false} />)
    const field = own(2)
    goTo(field)
    type(2, 'half and')
    rerender(<Page open />)
    const run = await screen.findByText('Run')
    goTo(run)
    fireEvent.pointerDown(run)
    fireEvent.pointerUp(run)
    await act(() => new Promise((done) => setTimeout(done)))
    expect([folded(), focused()]).toEqual([[], run])
    // What keeps Tab inside the dialog has the focus for a moment.
    const guards = document.querySelectorAll<HTMLElement>('[data-base-ui-focus-guard]')
    expect(guards.length > 0).toBe(kind === 'dialog')
    for (const guard of guards) goTo(guard)
    expect(folded()).toEqual([])
    goTo(run)
    rerender(<Page open={false} />)
    if (kind === 'menu') goTo(field)
    await waitFor(() => expect(focused()).toBe(field))
    expect(field.isConnected).toBe(true)
    goTo(yes(4))
    expect([folded(), given(2)]).toEqual([[2], 'half and'])
  })

  it('folds when it is left inside the dialog the chat itself is in', () => {
    render(
      <div role="dialog">
        <Chat events={ASKED} />
      </div>,
    )
    goTo(own(2))
    type(2, 'Card')
    goTo(yes(4))
    expect(folded()).toEqual([2])
  })

  it('pressed inside, or on something that takes no focus, does not lose the field', async () => {
    render(<Chat events={ASKED} />)
    goTo(own(1))
    type(1, 'on the server')
    for (const place of [line(1), document.body]) {
      fireEvent.pointerDown(place)
      fireEvent.pointerUp(place)
      await act(() => new Promise((done) => setTimeout(done)))
      expect([folded(), focused()]).toEqual([[], own(1)])
    }
  })

  it('gives the focus to the next question without an answer, and after the last one to «Send answers»', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[0]!)
    expect(focused()).toBe(line(3))
    // By a key: the click has no `detail`.
    fireEvent.click(yes(4))
    expect(focused()).toBe(line(1))
    fireEvent.click(yes(1))
    expect(focused()).toBe(line(3))
    type(3, 'forty')
    change(2)
    fireEvent.keyDown(options(2)[1]!, { key: 'Enter' })
    expect([focused(), folded()]).toEqual([button('Send answers'), [1, 2, 3, 4]])
  })

  it('brings the next question into view for the keyboard, and does not move the chat under the pointer', () => {
    const seen: Element[] = []
    const shown = function (this: Element): void { seen.push(this) }
    HTMLElement.prototype.scrollIntoView = shown
    try {
      render(<Chat events={ASKED} />)
      click(options(2)[0]!)
      expect(seen).toEqual([line(2)])
      fireEvent.click(yes(4))
      expect(seen).toEqual([line(2), line(4), line(1)])
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('waits while the arrows, Home and End choose, and folds with Enter, a press, or when the person goes on', async () => {
    render(<Chat events={ASKED} />)
    goTo(options(2)[0]!)
    fireEvent.keyDown(options(2)[0]!, { key: 'ArrowDown' })
    await waitFor(() => expect(chosen(2)).toEqual([1]))
    fireEvent.keyDown(focused()!, { key: 'End' })
    expect([chosen(2), focused()]).toEqual([[2], options(2)[2]])
    fireEvent.keyDown(focused()!, { key: 'Home' })
    expect([chosen(2), focused(), folded(), status()]).toEqual([[0], options(2)[0], [], '1 of 4 answered1 question has no advice'])
    fireEvent.keyDown(focused()!, { key: 'Enter' })
    expect([folded(), given(2), focused()]).toEqual([[2], 'Card', line(3)])
    change(2)
    fireEvent.keyDown(focused()!, { key: 'End' })
    // Space: the browser makes a click of it.
    fireEvent.click(focused()!)
    expect([folded(), given(2)]).toEqual([[2], 'The buyer chooses'])
    change(2)
    fireEvent.keyDown(focused()!, { key: 'Home' })
    goTo(yes(4))
    expect([folded(), given(2)]).toEqual([[2], 'Card'])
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
    expect(question(2).queryByTestId('poll-left-out')).toBeNull()
    // The options still take them.
    goTo(options(2)[0]!)
    fireEvent.keyDown(options(2)[0]!, { key: 'ArrowDown' })
    await waitFor(() => expect(chosen(2)).toEqual([1]))
  })

  it('takes nothing from a key still held, nor from the second press of a double click', () => {
    render(<Chat events={ASKED} />)
    fireEvent.click(options(2)[0]!, { detail: 2 })
    fireEvent.click(yes(1), { detail: 2 })
    expect(folded()).toEqual([])
    expect(fireEvent.keyDown(options(2)[0]!, { key: 'Enter', repeat: true })).toBe(false)
    expect(fireEvent.keyDown(button('Send answers'), { key: ' ', repeat: true })).toBe(false)
    expect(folded()).toEqual([])
    // In the field a held key types.
    expect(fireEvent.keyDown(own(1), { key: 'Enter', repeat: true })).toBe(true)
  })

  it('is told to a screen reader, each time anew', () => {
    render(<Chat events={ASKED} />)
    expect(screen.getByRole('status')).toBe(screen.getByTestId('poll-told'))
    click(options(2)[0]!)
    const first = 'Question 2, Refund target: Card. 1 of 4 answered'
    expect(tell()).toEqual([first])
    change(2)
    click(options(2)[0]!)
    expect(tell()).toEqual([first, first])
    press('Yes to all advice')
    expect(tell()).toEqual([first, first, 'The advice is taken. 3 of 4 answered'])
  })
})

describe('«Yes to all advice»', () => {
  it('fills the questions with no answer, changes no answer and sends nothing', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[0]!)
    type(4, 'a year')
    press('Yes to all advice')
    expect([1, 2, 3, 4].map(given)).toEqual(['Yes, as advised', 'Card', undefined, 'a year'])
    expect(folded()).toEqual([1, 2, 4])
    expect(status()).toBe('3 of 4 answered1 question has no advice')
    expect(sent).toEqual([])
    expect(inactive('Yes to all advice')).toBe(true)
  })

  it('names the option it took', () => {
    render(<Chat events={ASKED} />)
    press('Yes to all advice')
    expect(given(2)).toBe('Balance, as advised')
    change(2)
    expect([chosen(2), focused()]).toEqual([[1], options(2)[1]])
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
    expect([given(2), given(3)]).toEqual(['Card', 'forty\nor less'])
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
    expect([given(1), given(2), given(3)]).toEqual(['Yes, as advised', 'Card', 'forty\nor less'])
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
    change(2)
    fireEvent.click(yes(4))
    expect([folded(), own(1).readOnly, yes(4).getAttribute('aria-pressed')]).toEqual([[2], true, 'false'])
    await act(async () => answered())
    expect(own(1).readOnly).toBe(false)
  })

  it('refused by main says why, keeps the answers and can be pressed again', async () => {
    answer = () => ({ ok: false, error: 'The Session is not running' })
    render(<Chat events={ASKED} />)
    fill()
    await sendAll()
    expect(screen.getByRole('alert').textContent).toBe('The Session is not running')
    expect(given(2)).toBe('Card')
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

  it('is there after a restart: the same buttons, the same words, the same questions open', () => {
    render(<Chat events={ASKED} />)
    click(options(2)[1]!)
    type(3, 'forty, but')
    fireEvent.click(yes(4))
    change(4)
    cleanup()
    forgetPollsInMemory()
    render(<Chat events={ASKED} />)
    expect([folded(), given(2), given(3)]).toEqual([[2, 3], 'Balance', 'forty, but'])
    expect(yes(4).getAttribute('aria-pressed')).toBe('true')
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
