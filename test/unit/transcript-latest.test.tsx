// The «Jump to latest» button of the Transcript (worfy-polish ticket 191): shown while the reader is
// away from the bottom, marked once new rows came below, and the way back to following them. jsdom
// lays nothing out, so the log's geometry is given here; frames and time are vitest's fake ones.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showMessage, useMindMapFocus } from '../../src/renderer/product/node-chips'
import { ProductSessionContext } from '../../src/renderer/session/product-session'
import { Transcript } from '../../src/renderer/session/Transcript'
import { partId } from '../../src/renderer/session/transcript-find'
import type { AgentEvent } from '../../src/shared/agent/events'

let row = 100
const VIEW = 300
/** Longer than the way down takes. */
const LANDED = 1000

const answer = (n: number): AgentEvent => ({ type: 'text', text: `answer ${n}`, messageId: `m${n}`, parentToolUseId: null, synthetic: false })
const answers = (from: number, to: number): AgentEvent[] => Array.from({ length: to - from }, (_, at) => answer(from + at))

let log: HTMLElement
let top = 0
let hidden = false

const children = (): HTMLElement[] => Array.from(log.children) as HTMLElement[]
const tall = (child: HTMLElement): number => (child.hasAttribute('data-item') ? row : Number.parseFloat(child.style.height) || 0)
const total = (): number => children().reduce((sum, child) => sum + tall(child), 0)
/** The log is VIEW px tall, each row `row` px, a space as tall as its style says; scrollTop is held within the log, as a browser does. */
function rectOf(element: Element): DOMRect {
  if (log === undefined || hidden) return new DOMRect(0, 0, 0, 0)
  if (element === log) return new DOMRect(0, 0, 800, VIEW)
  let y = 0
  for (const child of children()) {
    if (child.contains(element)) return new DOMRect(0, y - top, 800, tall(child))
    y += tall(child)
  }
  return new DOMRect(0, 0, 0, 0)
}

type Props = Parameters<typeof Transcript>[0]

/** Gives the rendered log the geometry above. */
function lay(): void {
  log = screen.getByTestId('transcript')
  top = 0
  Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => (hidden ? 0 : Math.max(total(), VIEW)) })
  Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => (hidden ? 0 : VIEW) })
  Object.defineProperty(log, 'scrollTop', {
    configurable: true,
    get: () => (hidden ? 0 : top),
    set: (value: number) => {
      if (!hidden) top = Math.max(0, Math.min(value, Math.max(0, total() - VIEW)))
    },
  })
}

/** Renders the Transcript with that geometry, the reader at its bottom. */
function open(events: AgentEvent[], props: Partial<Props> = {}) {
  const view = render(<Transcript events={[]} {...props} />)
  lay()
  const show = (next: AgentEvent[], more: Partial<Props> = {}) => view.rerender(<Transcript events={next} {...props} {...more} />)
  show(events)
  return { show, unmount: view.unmount }
}

const scrollTo = (y: number): void => {
  log.scrollTop = y
  fireEvent.scroll(log)
}
const bottom = (): number => total() - VIEW
const button = (): HTMLElement | null => screen.queryByTestId('transcript-latest')
const marked = (): boolean => screen.queryByTestId('transcript-latest-new') !== null
/** Plays frames for `time` ms, the browser's scroll events included. */
const frames = (time: number): void => {
  for (let at = 0; at < time; at += 16) {
    act(() => vi.advanceTimersByTime(16))
    fireEvent.scroll(log)
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  hidden = false
  row = 100
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rectOf(this)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// worfy-polish ticket 621.
describe('the end of the chat while its history is read', () => {
  it('is where the outlines stood when the rows take their place', () => {
    const { show } = open([], { read: { state: 'reading' } })
    expect(screen.getByTestId('chat-loading')).toBeTruthy()
    show(answers(0, 20), { read: undefined })
    expect(screen.queryByTestId('chat-loading')).toBeNull()
    expect(top).toBe(bottom())
    // The outlines stand at the bottom of the log, as the last messages do.
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/session/session.css'), 'utf8')
    expect(/\.w-tr__loading \{([^}]*)\}/.exec(css)?.[1]).toMatch(/margin-top: auto;/)
  })

  it('stays when the earlier messages come over those of now', () => {
    const { show } = open(answers(20, 40), { firstIndex: 20, read: { state: 'reading' } })
    expect(top).toBe(bottom())
    show(answers(0, 40), { firstIndex: 0, read: undefined })
    expect(top).toBe(bottom())
  })

  it('leaves the row somebody reads in its place when the earlier messages come', () => {
    const { show } = open(answers(20, 40), { firstIndex: 20, read: { state: 'reading' } })
    scrollTo(500)
    const where = () => screen.getByText('answer 25').closest('[data-item]')!.getBoundingClientRect().top
    const before = where()
    show(answers(0, 40), { firstIndex: 0, read: undefined })
    expect(where()).toBe(before)
  })
})

describe('the «Jump to latest» button', () => {
  it('is hidden at the bottom, shown once the reader scrolled up, and hidden again when they scroll back', () => {
    open(answers(0, 20))
    expect(top).toBe(bottom())
    expect(button()).toBeNull()
    scrollTo(500)
    expect(button()).not.toBeNull()
    // Within the 24 px that count as the bottom.
    scrollTo(bottom() - 20)
    expect(button()).toBeNull()
  })

  it('is a button of the Tab order outside the log, with its tooltip and its name', () => {
    open(answers(0, 20))
    scrollTo(500)
    const shown = screen.getByRole('button', { name: 'Jump to latest' })
    expect(shown.title).toBe('Jump to latest')
    expect(shown.tabIndex).toBe(0)
    expect(log.contains(shown)).toBe(false)
    expect(log.compareDocumentPosition(shown) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('goes down over some frames, then follows new rows again', () => {
    const { show } = open(answers(0, 20))
    scrollTo(bottom() - 400)
    fireEvent.click(button()!)
    frames(48)
    // On the way: neither where it was nor there yet.
    expect(top).toBeGreaterThan(bottom() - 400)
    expect(top).toBeLessThan(bottom())
    frames(LANDED)
    expect(top).toBe(bottom())
    expect(button()).toBeNull()
    show(answers(0, 25))
    expect(top).toBe(2200)
    expect(button()).toBeNull()
  })

  it('lands on the row that came while it went down', () => {
    const { show } = open(answers(0, 20))
    scrollTo(500)
    fireEvent.click(button()!)
    frames(48)
    show(answers(0, 24))
    expect(top).toBeLessThan(bottom())
    frames(LANDED)
    expect(top).toBe(2100)
    expect(button()).toBeNull()
  })

  it('reaches the last row of a long transcript drawn in parts', () => {
    open(answers(0, 400))
    scrollTo(1000)
    expect(log.textContent).not.toContain('answer 399')
    fireEvent.click(button()!)
    // Only the last two screens are gone through: the first frame is within them.
    expect(top).toBeGreaterThanOrEqual(bottom() - 2 * VIEW)
    expect(top).toBeLessThan(bottom())
    frames(LANDED)
    expect(log.textContent).toContain('answer 399')
    expect(top).toBe(bottom())
    expect(button()).toBeNull()
  })

  it('goes at once under Reduce motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }))
    open(answers(0, 20))
    scrollTo(500)
    fireEvent.click(button()!)
    expect(top).toBe(bottom())
    expect(button()).toBeNull()
  })

  it('lands when the log is hidden on the way, and no frame runs after the log is gone', () => {
    const { show, unmount } = open(answers(0, 20))
    scrollTo(500)
    fireEvent.click(button()!)
    hidden = true
    frames(LANDED)
    hidden = false
    // Shown again: what came meanwhile is followed.
    show(answers(0, 22))
    expect(top).toBe(bottom())
    expect(button()).toBeNull()
    scrollTo(500)
    fireEvent.click(button()!)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is not shown when everything fits the log', () => {
    const { show } = open(answers(0, 6))
    scrollTo(0)
    expect(button()).not.toBeNull()
    show(answers(0, 2))
    expect(button()).toBeNull()
    // A row grew by itself (a line opened in it, no new rows): there is something below again.
    row = 400
    scrollTo(0)
    expect(button()).not.toBeNull()
  })
})

describe('the mark of new messages on it', () => {
  it('appears with a new row below, the view stays, and goes once the reader is back', () => {
    const { show } = open(answers(0, 20))
    scrollTo(500)
    expect(marked()).toBe(false)
    show(answers(0, 21))
    expect(marked()).toBe(true)
    expect(screen.getByRole('button', { name: 'Jump to latest, new messages' }).title).toBe('Jump to latest')
    expect(top).toBe(500)
    fireEvent.click(button()!)
    frames(LANDED)
    // Up again: what was read at the bottom is not new.
    scrollTo(500)
    expect(button()).not.toBeNull()
    expect(marked()).toBe(false)
  })

  it('counts from where the reader left the bottom, not from where they scrolled next', () => {
    const { show } = open(answers(0, 20))
    scrollTo(500)
    show(answers(0, 21))
    scrollTo(300)
    expect(marked()).toBe(true)
  })

  it('does not appear for earlier rows or for more text of the last answer', () => {
    const { show } = open(answers(10, 30), { firstIndex: 10 })
    scrollTo(500)
    show(answers(0, 30), { firstIndex: 0 })
    expect(button()).not.toBeNull()
    expect(marked()).toBe(false)
    const delta = (text: string): AgentEvent => ({ type: 'delta', kind: 'text', text, parentToolUseId: null })
    scrollTo(bottom())
    show([...answers(0, 30), delta('a ')], { firstIndex: 0 })
    scrollTo(500)
    show([...answers(0, 30), delta('a '), delta('longer one')], { firstIndex: 0 })
    expect(marked()).toBe(false)
  })
})

describe('find and the button', () => {
  const part = partId('e3', 'text')
  const find = { needle: 'answer 3', parts: new Set([part]), current: { row: 'e3', part, occurrence: 0, reveal: null }, seq: 1 }

  it('shows the button where find went, and a press of it is not undone by find', () => {
    const { show } = open(answers(0, 400))
    show(answers(0, 400), { find })
    expect(log.textContent).toContain('answer 3')
    expect(top).toBeLessThan(1000)
    expect(button()).not.toBeNull()
    fireEvent.click(button()!)
    frames(LANDED)
    expect(top).toBe(bottom())
    show(answers(0, 401), { find })
    expect(top).toBe(bottom())
  })

  it('a step of find on the way down stops it: the match stays in sight', () => {
    row = 60
    const { show } = open(answers(0, 400))
    scrollTo(1000)
    fireEvent.click(button()!)
    frames(32)
    show(answers(0, 400), { find })
    // Where find puts a match not drawn before, a third of the way down, not its middle.
    expect(top).toBe(3 * 60 - 100)
    frames(LANDED)
    expect(top).toBe(3 * 60 - 100)
    expect(button()).not.toBeNull()
  })

  it('a step of find to a match already drawn stops it too', () => {
    const { show } = open(answers(0, 20))
    scrollTo(500)
    fireEvent.click(button()!)
    frames(32)
    show(answers(0, 20), { find })
    const found = top
    frames(LANDED)
    expect(top).toBe(found)
    expect(button()).not.toBeNull()
  })
})

describe('a jump of the quote comments and the button', () => {
  it('stops the way down', () => {
    const { show } = open(answers(0, 20))
    scrollTo(500)
    fireEvent.click(button()!)
    frames(32)
    show([{ type: 'notice', kind: 'user', text: 'asked' }, ...answers(0, 20)], {
      jump: { seq: 1, prompt: 'asked' },
      onJump: () => {
        log.scrollTop = 0
      },
    })
    frames(LANDED)
    expect(top).toBe(0)
    expect(button()).not.toBeNull()
  })

  it('stops it too when the row is drawn first', () => {
    const asked: AgentEvent = { type: 'notice', kind: 'user', text: 'asked' }
    const { show } = open([asked, ...answers(0, 400)])
    scrollTo(20_000)
    fireEvent.click(button()!)
    frames(32)
    show([asked, ...answers(0, 400)], { jump: { seq: 1, prompt: 'asked' } })
    frames(LANDED)
    expect(log.textContent).toContain('asked')
    expect(top).toBe(0)
  })
})

describe('«Show in the chat» of a Mind map node and the button', () => {
  it.each([20, 400])('stops the way down, the row drawn or not (%i rows)', (count) => {
    useMindMapFocus.setState({ shown: null })
    const node = { id: 'who', kind: 'question', text: 'Who?', from: null, message: 'uuid-1' }
    const events: AgentEvent[] = [
      ...answers(0, 5),
      { type: 'tool_use', id: 't1', name: 'mcp__worfy-mind-map__mind_map_add', input: { topic: 'demo', kind: 'question', text: 'Who?' }, parentToolUseId: null },
      { type: 'tool_result', toolUseId: 't1', content: JSON.stringify(node), isError: false, parentToolUseId: null },
      ...answers(5, count),
    ]
    const view = render(
      <ProductSessionContext value={true}>
        <Transcript events={[]} projectId="p1" />
      </ProductSessionContext>,
    )
    lay()
    view.rerender(
      <ProductSessionContext value={true}>
        <Transcript events={events} projectId="p1" />
      </ProductSessionContext>,
    )
    scrollTo(bottom() - 600)
    fireEvent.click(button()!)
    frames(32)
    act(() => showMessage('p1', 'uuid-1'))
    const found = top
    expect(found).toBeLessThan(500)
    frames(LANDED)
    expect(top).toBe(found)
    expect(button()).not.toBeNull()
  })
})
