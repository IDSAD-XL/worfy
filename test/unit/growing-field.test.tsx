// The height of a field to write a message in (src/renderer/session/growing-field.ts, worfy-polish ticket 367): as tall as
// its text up to FIELD_MAX_HEIGHT, measured again when the field gets another width. The Session view's field and the
// Assistant's use it (the Assistant's: test/unit/assistant-panel.test.tsx).
import { useRef } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FIELD_MAX_HEIGHT, useGrowingField } from '../../src/renderer/session/growing-field'
import { MessageInput } from '../../src/renderer/session/MessageInput'

/** The text's height and the field's width, as a layout would give them. */
let shown = { scrollHeight: 0, clientWidth: 0 }
let resized: (() => void)[] = []

beforeEach(() => {
  shown = { scrollHeight: 44, clientWidth: 300 }
  resized = []
  vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLTextAreaElement) {
    // As a browser counts it: never less than the element's own height.
    return Math.max(shown.scrollHeight, Number.parseFloat(this.style.height) || 0)
  })
  vi.spyOn(HTMLTextAreaElement.prototype, 'clientWidth', 'get').mockImplementation(() => shown.clientWidth)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly told: () => void) {}
      observe() {
        resized.push(this.told)
      }
      unobserve() {}
      disconnect() {
        resized = resized.filter((each) => each !== this.told)
      }
    },
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Field({ text, placeholder = '' }: { text: string; placeholder?: string }) {
  const field = useRef<HTMLTextAreaElement>(null)
  useGrowingField(field, text)
  return <textarea ref={field} value={text} placeholder={placeholder} readOnly />
}

const height = () => screen.getByRole<HTMLTextAreaElement>('textbox').style.height

it('follows its text up to the limit, and down again', () => {
  const { rerender } = render(<Field text="one" />)
  expect(height()).toBe('44px')
  shown.scrollHeight = 900
  rerender(<Field text="many" />)
  expect(height()).toBe(`${FIELD_MAX_HEIGHT}px`)
  shown.scrollHeight = 44
  rerender(<Field text="" />)
  expect(height()).toBe('44px')
})

it('follows its placeholder too: a longer one in a narrow panel is not cut (worfy-polish 584)', () => {
  const { rerender } = render(<Field text="" placeholder="Mac: read-only access" />)
  expect(height()).toBe('44px')
  shown.scrollHeight = 62
  rerender(<Field text="" placeholder="Workstation-in-the-office cannot be asked now" />)
  expect(height()).toBe('62px')
  shown.scrollHeight = 44
  rerender(<Field text="" placeholder="Mac: read-only access" />)
  expect(height()).toBe('44px')
  // Drawn again with the same words it is not measured again.
  shown.scrollHeight = 62
  rerender(<Field text="" placeholder="Mac: read-only access" />)
  expect(height()).toBe('44px')
})

it('a field that was hidden when it got its text has its height once it is shown', () => {
  shown = { scrollHeight: 0, clientWidth: 0 }
  render(<Field text="a draft of four lines" />)
  expect(height()).toBe('0px')
  shown = { scrollHeight: 98, clientWidth: 300 }
  act(() => resized.forEach((tell) => tell()))
  expect(height()).toBe('98px')
  // Its own new height is no reason to measure again.
  shown.scrollHeight = 500
  act(() => resized.forEach((tell) => tell()))
  expect(height()).toBe('98px')
})

it('stops watching a field that is gone', () => {
  const { unmount } = render(<Field text="one" />)
  expect(resized).toHaveLength(1)
  unmount()
  expect(resized).toEqual([])
})

it("the Session view's field grows the same way", () => {
  shown.scrollHeight = 900
  render(<MessageInput sessionId={null} busy={false} history={[]} recipient="Session" onSend={() => Promise.resolve(null)} onInterrupt={() => undefined} />)
  expect(height()).toBe(`${FIELD_MAX_HEIGHT}px`)
})
