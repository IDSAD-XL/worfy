// Where the keyboard focus goes when its control goes away with what it did (src/renderer/theme/kept-focus.ts;
// worfy-polish ticket 530): the row that took the place, itself and not a button of it, the last row, the fallback; when
// it is left alone — the person is somewhere else, went on, or pressed with the mouse; and that a key still held acts
// once. Each place that uses it has a test of its own beside the tests of its view. That Chromium drops the focus to the
// page, also from a button turned inactive, was seen in its headless shell; jsdom keeps it on the inactive button.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useKeptFocus } from '../../src/renderer/theme/kept-focus'
import { pressEnter } from './press-enter'

let show: (rows: string[], inactive?: boolean) => void = () => undefined
let nowhere = false

function List({ rows, inactive = false }: { rows: string[]; inactive?: boolean }) {
  useKeptFocus({ in: '.place', rows: '.row', or: () => (nowhere ? null : screen.getByRole('button', { name: 'Fallback' })) })
  return (
    <>
      <div className="place">
        {rows.map((name) => (
          <div key={name} className="row" data-testid={name}>
            <button type="button">Open</button>
            <button type="button">Dismiss</button>
          </div>
        ))}
        <button type="button" disabled={inactive}>
          Clear
        </button>
      </div>
      <button type="button">Fallback</button>
      <input aria-label="Elsewhere" />
    </>
  )
}

const dismiss = (row: string): HTMLElement => within(screen.getByTestId(row)).getByRole('button', { name: 'Dismiss' })
const where = (): string => {
  const active = document.activeElement
  if (active === null || active === document.body) return 'the page'
  if (active.matches('.row')) return `row ${(active as HTMLElement).dataset['testid']}`
  const row = active.closest<HTMLElement>('.row')?.dataset['testid']
  return [row, active.getAttribute('aria-label') ?? active.textContent].filter((each) => each !== undefined).join(' ')
}
const start = (...rows: string[]): void => {
  nowhere = false
  const { rerender } = render(<List rows={rows} />)
  show = (next, inactive = false) => rerender(<List rows={next} inactive={inactive} />)
}
const focus = (element: HTMLElement): void => act(() => element.focus())

afterEach(cleanup)

describe('the focus of a control that goes away', () => {
  it('goes to the row that took the place, not to a button of it; the row takes it only for now', () => {
    start('a', 'b', 'c')
    focus(dismiss('b'))
    show(['a', 'c'])
    expect(where()).toBe('row c')
    focus(dismiss('c'))
    expect(screen.getByTestId('c').hasAttribute('tabindex')).toBe(false)
  })

  it('a row keeps its place in the tab order while another window has the keyboard', () => {
    start('a', 'b', 'c')
    focus(dismiss('b'))
    show(['a', 'c'])
    const row = screen.getByTestId('c')
    // The window goes: `blur` comes, and the row is still the active element of the page.
    fireEvent.blur(row)
    expect([where(), row.hasAttribute('tabindex')]).toEqual(['row c', true])
    act(() => row.blur())
    expect(row.hasAttribute('tabindex')).toBe(false)
  })

  it('counts the place as the list last stood, not as it stood when the control took the focus', () => {
    start('a', 'b', 'c', 'd', 'e')
    focus(dismiss('c'))
    show(['b', 'c', 'd', 'e'])
    expect(where()).toBe('c Dismiss')
    show(['b', 'd', 'e'])
    expect(where()).toBe('row d')
  })

  it('goes on from a row that had it and went too, and to the last row when the last one went', () => {
    start('a', 'b', 'c')
    focus(dismiss('b'))
    show(['a', 'c'])
    show(['a'])
    expect(where()).toBe('row a')
  })

  it('goes to the fallback with no row left, and from a control outside the rows', () => {
    start('a')
    focus(dismiss('a'))
    show([])
    expect(where()).toBe('Fallback')
  })

  it('leaves a button that turned inactive under its press', () => {
    start('a')
    focus(screen.getByRole('button', { name: 'Clear' }))
    show(['a'], true)
    expect(where()).toBe('Fallback')
  })

  it('is left nowhere when the place says so', () => {
    start('a')
    nowhere = true
    focus(dismiss('a'))
    show([])
    expect(where()).toBe('the page')
  })
})

describe('the focus is not taken from the person', () => {
  it('who went to another control before the answer came', () => {
    start('a', 'b')
    focus(dismiss('a'))
    focus(screen.getByRole('textbox', { name: 'Elsewhere' }))
    show(['b'])
    expect(where()).toBe('Elsewhere')
  })

  it('who left the control for the page before the answer came', async () => {
    start('a', 'b')
    focus(dismiss('a'))
    act(() => dismiss('a').blur())
    await act(async () => undefined)
    show(['b'])
    expect(where()).toBe('the page')
  })

  it('who pressed with the mouse; a key pressed on the same control after it counts as the keyboard', () => {
    start('a', 'b', 'c')
    fireEvent.pointerDown(dismiss('a'))
    focus(dismiss('a'))
    show(['b', 'c'])
    expect(where()).toBe('the page')
    fireEvent.pointerDown(dismiss('b'))
    focus(dismiss('b'))
    fireEvent.keyDown(dismiss('b'), { key: 'Enter' })
    show(['c'])
    expect(where()).toBe('row c')
  })

  it('but in a place that asks for it, a press with the mouse moves it too', () => {
    const Asks = ({ rows }: { rows: string[] }) => {
      useKeptFocus({ in: '.row', rows: '.row', or: () => null, afterClick: true })
      return rows.map((name) => (
        <div key={name} className="row" data-testid={name}>
          <button type="button">Dismiss</button>
        </div>
      ))
    }
    const { rerender } = render(<Asks rows={['a', 'b']} />)
    fireEvent.pointerDown(dismiss('a'))
    focus(dismiss('a'))
    rerender(<Asks rows={['b']} />)
    expect(where()).toBe('row b')
  })

  it('who went on after it was lost behind the back of the place', () => {
    start('a', 'b')
    const lost = dismiss('a')
    focus(lost)
    // Taken out with no render of the component that looks after it.
    act(() => lost.parentElement!.removeChild(lost))
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    show(['b', 'c'])
    expect(where()).toBe('the page')
  })

  it('a key still held is no going on', () => {
    start('a', 'b')
    const lost = dismiss('a')
    focus(lost)
    act(() => lost.parentElement!.removeChild(lost))
    fireEvent.keyDown(document.body, { key: 'Enter', repeat: true })
    show(['b', 'c'])
    expect(where()).toBe('row b')
  })
})

describe('a key still held after it moved the focus', () => {
  /** What each press did, in order. */
  let done: string[]

  /** The fallback is a button that does something, the worst place the focus can go to. */
  function Presses() {
    const [open, setOpen] = useState(true)
    useKeptFocus({ in: '.place', or: () => screen.getByRole('button', { name: 'Next' }) })
    return (
      <>
        <div className="place">
          {open ? (
            <button
              type="button"
              onClick={() => {
                done.push('first')
                setOpen(false)
              }}
            >
              First
            </button>
          ) : null}
        </div>
        <button type="button" onClick={() => done.push('next')} onKeyDown={(event) => done.push(`key ${event.key}`)}>
          Next
        </button>
      </>
    )
  }
  const begin = (): void => {
    done = []
    render(<Presses />)
    focus(screen.getByRole('button', { name: 'First' }))
  }

  it('Enter acts once however long it is held, and again when it is pressed anew', () => {
    begin()
    pressEnter(5)
    expect(where()).toBe('Next')
    expect(done).toEqual(['first'])
    pressEnter()
    expect(done).toEqual(['first', 'key Enter', 'next'])
  })

  it('Space is held back the same way; another key and a hold begun later are not', () => {
    begin()
    fireEvent.click(screen.getByRole('button', { name: 'First' }))
    const next = screen.getByRole('button', { name: 'Next' })
    expect(where()).toBe('Next')
    expect(fireEvent.keyDown(next, { key: ' ', repeat: true })).toBe(false)
    expect(done).toEqual(['first'])
    expect(fireEvent.keyDown(next, { key: 'ArrowDown', repeat: true })).toBe(true)
    expect(fireEvent.keyDown(next, { key: ' ' })).toBe(true)
    expect(fireEvent.keyDown(next, { key: ' ', repeat: true })).toBe(true)
    expect(done).toEqual(['first', 'key ArrowDown', 'key  ', 'key  '])
  })
})
