// The icons under a message of the transcript (worfy-polish ticket 206): which messages have Copy and Fork from here,
// what Copy puts into the clipboard, that one click handler serves the whole list and nothing listens to the hover, and
// the rules of session.css that keep a row's height. Which Sessions can be forked: session-fork.test.tsx.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ROW_ESTIMATE } from '../../src/renderer/session/fold'
import { agentText } from '../../src/renderer/session/quote-comments'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { Transcript } from '../../src/renderer/session/Transcript'
import { messageText, type Attachment, type MessageAttachment } from '../../src/shared/agent/attachments'
import type { AgentEvent } from '../../src/shared/agent/events'

const prompt = (text: string, recordUuid?: string): AgentEvent => ({ type: 'notice', kind: 'user', text, ...(recordUuid === undefined ? {} : { recordUuid }) })
const says = (text: string, recordUuid?: string): AgentEvent => ({ type: 'text', text, messageId: `m-${text}`, parentToolUseId: null, synthetic: false, ...(recordUuid === undefined ? {} : { recordUuid }) })
const delta = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })

const ANSWER = '# Done\n\n- **one**\n- `two`'
const TALK: AgentEvent[] = [
  prompt('fix *the* test', 'u1'),
  { type: 'thinking', text: 'hmm', messageId: 'm1', parentToolUseId: null },
  { type: 'tool_use', id: 't1', name: 'Read', input: {}, parentToolUseId: null },
  { type: 'notice', kind: 'notification', text: 'Compacting' },
  says(ANSWER, 'a1'),
]

const FILE: Attachment = { kind: 'file', path: '/repo/a.txt', name: 'a.txt', size: 1, copied: false }
const IMAGE: Attachment = { kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 1, data: '' }
const OWN_LINES = ['Attached images: shot.png', 'Attached files: /repo/a.txt']

let written: string[]
let write: (text: string) => Promise<void>
beforeEach(() => {
  written = []
  write = (text) => {
    written.push(text)
    return Promise.resolve()
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => write(text) } })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'clipboard')
})

const copies = () => screen.queryAllByRole('button', { name: 'Copy' })
const forks = () => screen.queryAllByRole('button', { name: 'Fork from here' })
const rowsOf = (buttons: HTMLElement[]) => buttons.map((button) => button.closest('[data-row]')?.getAttribute('data-testid'))
const pressCopy = (at: number) => act(async () => void fireEvent.click(copies()[at] as HTMLElement))
const said = () => screen.getByTestId('transcript-copied').textContent
const marked = () => copies().map((button) => button.hasAttribute('data-copied'))
const product = (events: readonly AgentEvent[], onFork?: (recordUuid: string) => void) => (
  <ProductSessionContext value={true}>
    <Transcript events={events} sessionId="s1" projectId="p1" onFork={onFork} />
  </ProductSessionContext>
)

describe('the icons under a message', () => {
  it('are Copy and Fork from here, on a prompt and a text alone', () => {
    render(<Transcript events={TALK} onFork={() => undefined} />)
    expect(rowsOf(copies())).toEqual(['transcript-prompt', 'transcript-text'])
    expect(rowsOf(forks())).toEqual(['transcript-prompt', 'transcript-text'])
    for (const row of document.querySelectorAll('.w-tr__actions')) expect(within(row as HTMLElement).getAllByRole('button')).toHaveLength(2)
    expect(document.querySelectorAll('.w-tr__actions')).toHaveLength(2)
  })

  it('stand under the message, and have a tooltip, a name and a place in the Tab order', () => {
    render(<Transcript events={TALK} onFork={() => undefined} />)
    for (const row of [screen.getByTestId('transcript-prompt'), screen.getByTestId('transcript-text')]) {
      const body = row.querySelector('.w-tr__body')!
      expect(body.lastElementChild?.className).toBe('w-tr__actions')
      expect(body.childElementCount).toBe(2)
    }
    expect(copies()[0]!.title).toBe('Copy')
    expect(forks()[0]!.title).toContain('Fork from here')
    for (const button of [...copies(), ...forks()]) {
      expect(button.tabIndex).toBe(0)
      expect(button.textContent).toBe('')
      for (const icon of button.querySelectorAll('svg')) expect(icon.getAttribute('aria-hidden')).toBe('true')
    }
  })

  it('without a Session to fork, or on a message with no record yet: Copy alone', () => {
    const { rerender } = render(<Transcript events={TALK} />)
    expect([copies().length, forks().length]).toEqual([2, 0])
    rerender(<Transcript events={[prompt('go'), says('yes', 'a1')]} onFork={() => undefined} />)
    expect(rowsOf(copies())).toEqual(['transcript-prompt', 'transcript-text'])
    expect(rowsOf(forks())).toEqual(['transcript-text'])
  })

  it("in a Product Session's chat: Copy alone, under the bubble", async () => {
    const onFork = vi.fn()
    render(product(TALK, onFork))
    expect(rowsOf(copies())).toEqual(['transcript-prompt', 'transcript-text'])
    expect(forks()).toEqual([])
    expect(screen.getByTestId('transcript-text').lastElementChild?.className).toBe('w-tr__actions')
    await pressCopy(1)
    expect(written).toEqual([ANSWER])
  })

  it('a prompt with no words of its own has no Copy, and keeps the room of its icons', () => {
    render(<Transcript events={[{ type: 'notice', kind: 'user', text: '', attachments: [{ kind: 'file', name: 'a.txt', ext: 'txt' }], recordUuid: 'u1' }]} onFork={() => undefined} />)
    expect(copies()).toEqual([])
    expect(forks()).toHaveLength(1)
    cleanup()
    render(<Transcript events={[prompt(messageText('', [FILE, IMAGE]))]} attachmentLines />)
    expect(copies()).toEqual([])
    expect(document.querySelectorAll('.w-tr__actions')).toHaveLength(1)
  })

  it('Fork from here hands over the record of its message', () => {
    const onFork = vi.fn()
    render(<Transcript events={TALK} onFork={onFork} />)
    fireEvent.click(forks()[1]!.querySelector('svg')!)
    fireEvent.click(forks()[0]!)
    expect(onFork.mock.calls).toEqual([['a1'], ['u1']])
    expect(written).toEqual([])
  })
})

describe('Copy', () => {
  it("puts the message's Markdown into the clipboard", async () => {
    const onFork = vi.fn()
    render(<Transcript events={TALK} onFork={onFork} />)
    await act(async () => void fireEvent.click(copies()[1]!.querySelector('svg')!))
    await pressCopy(0)
    expect(written).toEqual([ANSWER, 'fix *the* test'])
    expect(onFork).not.toHaveBeenCalled()
  })

  it.each(OWN_LINES)("keeps the person's own last paragraph %j: main and the reader of the file have cut worfy's lines already", async (own) => {
    const shot: MessageAttachment = { kind: 'image', name: 'shot.png', mediaType: 'image/png', ref: null }
    const notes: MessageAttachment = { kind: 'file', name: 'a.txt', ext: 'txt' }
    const said = [own, `look\n\n${own}`]
    render(<Transcript events={[...said.map((text) => prompt(text)), ...said.map((text): AgentEvent => ({ type: 'notice', kind: 'user', text, attachments: [shot, notes] }))]} />)
    for (const at of [0, 1, 2, 3]) await pressCopy(at)
    expect(written).toEqual([...said, ...said])
  })

  it("drops worfy's lines of a history that keeps them in the text (Codex)", async () => {
    render(<Transcript events={[[FILE], [IMAGE], [FILE, IMAGE]].map((sent) => prompt(messageText('look\n\nhere', sent)))} attachmentLines />)
    for (const at of [0, 1, 2]) await pressCopy(at)
    expect(written).toEqual(['look\n\nhere', 'look\n\nhere', 'look\n\nhere'])
  })

  it.each(OWN_LINES)('a live prompt of such a Session that shows its attachments keeps the own last paragraph %j', async (own) => {
    render(<Transcript events={[{ type: 'notice', kind: 'user', text: own, attachments: [{ kind: 'file', name: 'a.txt', ext: 'txt' }] }]} attachmentLines />)
    await pressCopy(0)
    expect(written).toEqual([own])
  })

  it('draws no row of the list again', async () => {
    const drawn = vi.fn()
    render(
      <Profiler id="transcript" onRender={drawn}>
        <Transcript events={TALK} />
      </Profiler>,
    )
    drawn.mockClear()
    await pressCopy(1)
    act(() => vi.advanceTimersByTime(1500))
    expect(written).toEqual([ANSWER])
    expect(drawn).not.toHaveBeenCalled()
  })

  it('of a message with comments on quotes keeps the quotes and the comments', async () => {
    const message = agentText([{ quote: 'the answer', time: null, text: 'why?', images: 0 }], 'and go on')
    render(<Transcript events={[prompt(message)]} />)
    expect(screen.getByTestId('quoted-prompt')).toBeTruthy()
    await pressCopy(0)
    expect(written).toEqual([message])
  })

  it('of a message still streaming copies what it says at the press', async () => {
    const { rerender } = render(<Transcript events={[delta('the ')]} />)
    const button = copies()[0]!
    rerender(<Transcript events={[delta('the '), delta('answer')]} />)
    expect(copies()[0]).toBe(button)
    await pressCopy(0)
    rerender(<Transcript events={[delta('the '), delta('answer'), delta(' grows')]} />)
    await pressCopy(0)
    expect(written).toEqual(['the answer', 'the answer grows'])
  })

  it('shows a check and says «Copied» for 1.5 s', async () => {
    render(<Transcript events={TALK} />)
    expect([said(), marked()]).toEqual(['', [false, false]])
    await pressCopy(0)
    expect([said(), marked()]).toEqual(['Copied', [true, false]])
    expect(screen.getByTestId('transcript-copied').getAttribute('aria-live')).toBe('polite')
    expect(screen.getByTestId('transcript').contains(screen.getByTestId('transcript-copied'))).toBe(false)
    act(() => vi.advanceTimersByTime(1499))
    expect([said(), marked()]).toEqual(['Copied', [true, false]])
    act(() => vi.advanceTimersByTime(1))
    expect([said(), marked()]).toEqual(['', [false, false]])
  })

  it('of another message meanwhile takes the check over, for 1.5 s of its own', async () => {
    const { rerender } = render(<Transcript events={TALK} />)
    await pressCopy(0)
    act(() => vi.advanceTimersByTime(1000))
    await pressCopy(1)
    expect(marked()).toEqual([false, true])
    // The check stays through a render of the list.
    rerender(<Transcript events={[...TALK, delta('next')]} />)
    act(() => vi.advanceTimersByTime(1000))
    expect([said(), marked()]).toEqual(['Copied', [false, true, false]])
    act(() => vi.advanceTimersByTime(500))
    expect([said(), marked()]).toEqual(['', [false, false, false]])
  })

  it('a clipboard that refuses, or that is not there, shows no check', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    write = () => Promise.reject(new Error('no'))
    render(<Transcript events={TALK} />)
    await pressCopy(0)
    expect([said(), marked()]).toEqual(['', [false, false]])
    expect(quiet).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(navigator, 'clipboard')
    await pressCopy(0)
    expect([said(), marked()]).toEqual(['', [false, false]])
  })

  it('a transcript that goes while the check shows, or while the clipboard writes, leaves no timer', async () => {
    const { unmount } = render(<Transcript events={TALK} />)
    // The day's timer of the rows' times (row-time.ts).
    const before = vi.getTimerCount()
    await pressCopy(0)
    expect(vi.getTimerCount()).toBe(before + 1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let done = (): void => undefined
    write = () => new Promise((resolve) => (done = resolve))
    const again = render(<Transcript events={TALK} />)
    await pressCopy(0)
    again.unmount()
    await act(async () => done())
    expect(vi.getTimerCount()).toBe(0)
    expect(quiet).not.toHaveBeenCalled()
  })
})

/** The React handlers of an element, by name. */
const handlers = (element: Element): string[] => {
  const key = Object.keys(element).find((each) => each.startsWith('__reactProps$'))
  if (key === undefined) return []
  const props = (element as unknown as Record<string, Record<string, unknown>>)[key]!
  return Object.keys(props).filter((name) => typeof props[name] === 'function')
}

describe('a long list', () => {
  it.each([
    ['a Session', () => render(<Transcript events={TALK} onFork={() => undefined} />)],
    ['a Product Session', () => render(product(TALK))],
  ])('of %s has one click handler, and none for the hover', (_name, open) => {
    open()
    const log = screen.getByTestId('transcript')
    expect(handlers(log)).toContain('onClick')
    for (const button of copies()) expect(handlers(button)).toEqual([])
    for (const button of forks()) expect(handlers(button)).toEqual([])
    for (const element of [log, ...log.querySelectorAll('*')]) expect(handlers(element).filter((name) => /Mouse|Pointer|Focus|Blur/u.test(name))).toEqual([])
  })

  it('changes nothing in the document while the pointer or the focus goes over it', () => {
    render(<Transcript events={TALK} onFork={() => undefined} />)
    const log = screen.getByTestId('transcript')
    const before = log.innerHTML
    for (const element of [screen.getByTestId('transcript-text'), copies()[1]!]) {
      fireEvent.mouseEnter(element)
      fireEvent.mouseOver(element)
      fireEvent.pointerEnter(element)
      fireEvent.focus(element)
      expect(log.innerHTML).toBe(before)
    }
  })

  it('draws the icons of the rows in sight alone, and a press finds its message among all', async () => {
    render(<Transcript events={Array.from({ length: 2000 }, (_, at) => says(`message ${at}`))} />)
    expect(copies().length).toBeGreaterThan(0)
    expect(copies().length).toBeLessThan(100)
    await pressCopy(copies().length - 1)
    expect(written).toEqual(['message 1999'])
  })

  it('a click elsewhere in a message does nothing', () => {
    const onFork = vi.fn()
    render(<Transcript events={TALK} onFork={onFork} />)
    fireEvent.click(screen.getByTestId('transcript-text'))
    fireEvent.click(screen.getByText('fix *the* test'))
    expect([written, onFork.mock.calls]).toEqual([[], []])
  })

  it('a click in it goes on to the window, a press of an icon too', async () => {
    const heard = vi.fn()
    document.addEventListener('click', heard)
    try {
      render(<Transcript events={TALK} onFork={() => undefined} />)
      // false where a handler called preventDefault.
      const went: boolean[] = []
      await act(async () => {
        for (const element of [screen.getByText('fix *the* test'), copies()[0]!, forks()[0]!]) went.push(fireEvent.click(element))
      })
      expect(went).toEqual([true, true, true])
      expect(heard).toHaveBeenCalledTimes(3)
    } finally {
      document.removeEventListener('click', heard)
    }
  })
})

describe('the stylesheet', () => {
  // The row under a message is in session.css; the icons, shared with a code block (ticket 207), in markdown.css.
  const css = ['session/session.css', 'markdown/markdown.css'].map((file) => readFileSync(join(process.cwd(), 'src/renderer', file), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')).join('\n')
  /** The rules that name the icons: selector and declarations by property; `media` of those in a media query. */
  const rules = [...css.matchAll(/(?:(@media[^{]*)\{\s*)?([^{}@]*\.(?:w-tr__actions|w-icon-action)[^{}]*)\{([^}]*)\}/gu)].map(([, media, selector, body]) => ({
    media: media?.trim(),
    selector: (selector ?? '').trim().replace(/\s+/gu, ' '),
    body: Object.fromEntries((body ?? '').split(';').flatMap((line) => (line.includes(':') ? [line.split(/:(.*)/su).slice(0, 2).map((part) => part.trim())] : []))) as Record<string, string>,
  }))
  const rule = (selector: string, media?: string) => rules.find((each) => each.selector === selector && each.media === media)?.body

  it('keeps the room of the icons at all times, and takes the gap under the message for it', () => {
    expect(rule('.w-tr__actions')).toEqual({ display: 'flex', height: '20px', 'margin-bottom': 'calc(-1 * var(--space-2))', 'margin-inline': '-5px', opacity: '0', 'user-select': 'none' })
    expect(rule('.w-icon-action')).toMatchObject({ width: '24px', height: '20px', 'box-sizing': 'border-box', padding: '0' })
    // What they add to a message is in the height of a row not measured yet: 20 px less the 8 px of the gap.
    expect(ROW_ESTIMATE).toBe(60 + 20 - 8)
  })

  it('leaves them in the Tab order and under the pointer: no rule of theirs takes them away', () => {
    const own = rules.filter(({ selector }) => !/\.w-icon-action__/u.test(selector))
    expect(own.map(({ media, selector }) => [media, selector])).toEqual([
      [undefined, '.w-tr__actions'],
      [undefined, '.w-tr__item:hover .w-tr__actions, .w-tr__item:focus-within .w-tr__actions'],
      ['@media (hover: none)', '.w-tr__actions'],
      [undefined, '.w-icon-action'],
      [undefined, '.w-icon-action:hover'],
      [undefined, '.w-icon-action:focus-visible'],
    ])
    for (const { selector, body } of own) {
      expect(Object.keys(body).filter((property) => /^(?:visibility|pointer-events|content-visibility|clip|clip-path|position|transform)$/u.test(property)), selector).toEqual([])
      expect(body['display'], selector).not.toBe('none')
    }
  })

  it('swaps the icon of Copy for the check, and back', () => {
    expect(rule('.w-icon-action__done, .w-icon-action[data-copied] > .w-icon-action__idle')).toEqual({ display: 'none' })
    expect(rule('.w-icon-action[data-copied] > .w-icon-action__done')).toEqual({ display: 'inline' })
    expect(rules.filter(({ selector }) => /\.w-icon-action__/u.test(selector))).toHaveLength(2)
    render(<Transcript events={TALK} onFork={() => undefined} />)
    for (const button of copies()) expect([...button.children].map((icon) => icon.getAttribute('class'))).toEqual(['w-icon-action__idle', 'w-icon-action__done'])
    for (const button of forks()) expect([...button.children].map((icon) => icon.getAttribute('class'))).toEqual([null])
  })

  it('shows them by opacity alone, under the pointer and with the keyboard focus in the message', () => {
    expect(rule('.w-tr__item:hover .w-tr__actions, .w-tr__item:focus-within .w-tr__actions')).toEqual({ opacity: '1' })
  })

  it('shows them always where nothing hovers', () => {
    expect(rule('.w-tr__actions', '@media (hover: none)')).toEqual({ opacity: '1' })
  })

  it('no rule of a state moves anything: only paint, and the swap of the icon for the check in a button of a fixed size', () => {
    const states = rules.filter(({ selector }) => /:hover|:focus|data-copied/u.test(selector))
    expect(states.length).toBeGreaterThan(3)
    for (const { selector, body } of states) {
      const allowed = selector.includes('data-copied') ? ['display'] : ['opacity', 'color', 'background', 'outline', 'outline-offset']
      expect(Object.keys(body).filter((property) => !allowed.includes(property)), selector).toEqual([])
    }
  })

  it("the chips of a Product Session's message stand clear of its icons", () => {
    expect(/\.w-pmsg \+ \.w-chips \{\s*margin-top: calc\(5px \+ var\(--space-2\)\);\s*\}/u.test(css)).toBe(true)
  })

  it('the text button is gone', () => {
    expect(css.includes('w-tr__fork')).toBe(false)
    render(<Transcript events={TALK} onFork={() => undefined} />)
    expect(document.body.textContent).not.toContain('Fork from here')
  })
})
