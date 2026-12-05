// Comments on quotes of a message with a hidden value (worfy-prompt-privacy ticket 08, quote-text.ts): the chat shows
// the real value, but the quote, its offsets and the draft kept in the window's storage hold the placeholder the model
// got (the epic's spec: a draft keeps only placeholders). The same offsets point at the same words with «As the model
// saw it» on or off.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorfyBridge } from '../../src/shared/ipc/channels'
import { useQuoteComments } from '../../src/renderer/session/QuoteComments'
import { flushQuotes, forgetQuotesInMemory, readQuotes } from '../../src/renderer/session/quote-store'
import { quoteOffset, quoteRange, quoteText } from '../../src/renderer/session/quote-text'
import { maskedText } from '../../src/renderer/session/transcript-view'

const KEY = ['sk', 'ant', 'api03', 'Q7mZ'.repeat(12)].join('-')
const KEY_PH = '‹API_KEY_1›'
const TEXT = `Deploy with ${KEY_PH} now, then wait.`
const VALUES = new Map([[KEY_PH, KEY]])

let key = 0
let storeKey = ''

function Harness({ modelView = false }: { modelView?: boolean }) {
  const log = useRef<HTMLDivElement>(null)
  const layer = useQuoteComments({ storeKey, sessionId: 'live-1', log, assistant: 'claude', refusal: null, prompts: [] })
  return (
    <div>
      <div ref={log} data-testid="log">
        <div data-quote-anchor="m1#0">
          <p>{maskedText(TEXT, modelView ? new Map() : VALUES)}</p>
        </div>
      </div>
      {layer.overlay}
      <div data-testid="above-field">{layer.tray}</div>
    </div>
  )
}

const message = () => document.querySelector<HTMLElement>('[data-quote-anchor="m1#0"]')!
const paragraph = () => message().querySelector('p')!

/** Selects from `startNode`@`start` to `endNode`@`end` with the mouse, as a drag that lets go. */
function select(startNode: Node, start: number, endNode: Node, end: number) {
  const range = document.createRange()
  range.setStart(startNode, start)
  range.setEnd(endNode, end)
  const chosen = document.getSelection()!
  chosen.removeAllRanges()
  chosen.addRange(range)
  fireEvent.mouseDown(paragraph(), { button: 0 })
  fireEvent.mouseUp(paragraph())
}

beforeEach(() => {
  key += 1
  storeKey = `p1/n1/masked${key}`
  ;(globalThis as { worfy?: WorfyBridge }).worfy = { invoke: () => Promise.resolve({ ok: false, error: 'none' }), on: () => 1, off: () => undefined } as unknown as WorfyBridge
})

afterEach(() => {
  cleanup()
  forgetQuotesInMemory()
  localStorage.clear()
  delete (globalThis as { worfy?: WorfyBridge }).worfy
})

describe('a comment on a quote with a hidden value', () => {
  it('keeps the placeholder in the quote and in the stored draft, never the real value', async () => {
    render(<Harness />)
    const [before, value, after] = [...paragraph().childNodes]
    expect(value?.textContent).toBe(KEY)
    // From «with» to «now», across the shown value.
    select(before!, 'Deploy '.length, after!.firstChild ?? after!, ' now'.length)
    fireEvent.click(await screen.findByTestId('quote-button'))
    const popover = await screen.findByTestId('quote-popover')
    fireEvent.change(within(popover).getByTestId('quote-popover-text'), { target: { value: 'Rotate it.' } })
    fireEvent.click(within(popover).getByTestId('quote-popover-save'))
    await waitFor(() => expect(screen.queryByTestId('quote-popover')).toBeNull())
    act(() => flushQuotes())
    const [draft] = readQuotes(storeKey).drafts
    expect(draft).toMatchObject({ anchor: 'm1#0', quote: `with ${KEY_PH} now`, start: TEXT.indexOf('with'), end: TEXT.indexOf(' then') - 1 })
    const stored = Object.keys(localStorage).map((name) => localStorage.getItem(name) ?? '')
    expect(stored.join('\n')).toContain(KEY_PH)
    expect(stored.join('\n')).not.toContain(KEY)
    expect(screen.getByTestId('above-field').textContent).not.toContain(KEY)
  })

  it('takes the whole hidden value when the selection starts or ends inside it', () => {
    render(<Harness />)
    const value = paragraph().childNodes[1]!.firstChild!
    expect(quoteOffset(message(), value, 3, 'start')).toBe(TEXT.indexOf(KEY_PH))
    expect(quoteOffset(message(), value, 3, 'end')).toBe(TEXT.indexOf(KEY_PH) + KEY_PH.length)
    expect(quoteOffset(message(), value, 0, 'end')).toBe(TEXT.indexOf(KEY_PH))
    // Offsets inside a placeholder light the whole shown value.
    const inside = TEXT.indexOf(KEY_PH) + 2
    expect(quoteRange(message(), inside, inside + 3)?.toString()).toBe(KEY)
    expect(quoteRange(message(), inside, TEXT.indexOf(' now') + ' now'.length)?.toString()).toBe(`${KEY} now`)
  })
})

describe('the text of a quote (quote-text.ts)', () => {
  it('is the text the model got, and its offsets light the same words with «As the model saw it» on or off', () => {
    const start = TEXT.indexOf('with')
    const end = TEXT.indexOf(' then') - 1
    const { rerender } = render(<Harness />)
    expect(quoteText(message())).toBe(TEXT)
    expect(message().textContent).toContain(KEY)
    expect(quoteRange(message(), start, end)?.toString()).toBe(`with ${KEY} now`)
    rerender(<Harness modelView />)
    expect(quoteText(message())).toBe(TEXT)
    expect(quoteRange(message(), start, end)?.toString()).toBe(`with ${KEY_PH} now`)
  })

  it('is the text content where nothing is hidden', () => {
    const element = document.createElement('div')
    element.innerHTML = '<p>plain <b>bold</b> text</p>'
    expect(quoteText(element)).toBe('plain bold text')
    expect(quoteRange(element, 6, 10)?.toString()).toBe('bold')
    expect(quoteOffset(element, element.querySelector('b')!.firstChild!, 2, 'start')).toBe(8)
  })
})
