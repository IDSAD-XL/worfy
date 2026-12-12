// The row window of a long list (worfy-agent-turn ticket 03, src/renderer/session/row-window.ts): the
// heights of the rows drawn, by key; the height a row never drawn is taken to have; and the rows to draw
// at the start, in the middle and at the end of the list, never more than MAX_DRAWN. Rows are only a key
// and a height here: the module knows nothing of a Session's events.
import { describe, expect, it } from 'vitest'
import { MAX_DRAWN, OVERSCAN, RowHeights, rowWindow, spanOf } from '../../src/renderer/session/row-window'

/** A drawn row as the log holds it: its key and the box the layout gave it. */
const drawn = (key: string, height: number) => ({ key, getBoundingClientRect: () => ({ height }) })

describe('row heights', () => {
  it('takes the fallback for every row while none is measured', () => {
    const heights = new RowHeights(72)
    expect(heights.estimate()).toBe(72)
    expect(heights.get('a')).toBeUndefined()
    expect(heights.sizes(['a', 'b'])).toStrictEqual([72, 72])
  })

  it('keeps the height a row had when it was last drawn, and takes the mean of those for a row never drawn', () => {
    const heights = new RowHeights(72)
    heights.measure([drawn('a', 100), drawn('b', 40)], (row) => row.key)
    expect(heights.get('a')).toBe(100)
    expect(heights.estimate()).toBe(70)
    expect(heights.sizes(['a', 'c', 'b'])).toStrictEqual([100, 70, 40])
    // Drawn again, taller: the new height replaces the old one, and the mean follows.
    heights.note('a', 160)
    expect(heights.get('a')).toBe(160)
    expect(heights.sizes(['a', 'c', 'b'])).toStrictEqual([160, 100, 40])
  })

  it('counts a row that draws nothing as measured at 0', () => {
    const heights = new RowHeights(72)
    heights.measure([drawn('a', 0), drawn('b', 100)], (row) => row.key)
    expect(heights.sizes(['a', 'c'])).toStrictEqual([0, 50])
  })
})

describe('the rows to draw', () => {
  const rows = (count: number, size: number): number[] => Array.from({ length: count }, () => size)

  it('at the start of the list: from the first row to the visible part and OVERSCAN px below it', () => {
    expect(rowWindow(rows(1000, 100), 0, 0, 0, 300)).toStrictEqual({ start: 0, end: (300 + OVERSCAN) / 100 })
  })

  it('in the middle: OVERSCAN px above the reader row, the visible part and OVERSCAN px below', () => {
    expect(rowWindow(rows(1000, 100), 0, 500, 0, 300)).toStrictEqual({ start: 500 - OVERSCAN / 100, end: 500 + (300 + OVERSCAN) / 100 })
  })

  it('at the end, the reader at the bottom: the last rows that fill the visible part and OVERSCAN px', () => {
    expect(rowWindow(rows(1000, 50), 0, -1, 0, 300)).toStrictEqual({ start: 1000 - (300 + OVERSCAN) / 50, end: 1000 })
  })

  it('measured and estimated rows count alike: a tall measured row takes the room of several estimated', () => {
    const heights = new RowHeights(72)
    heights.measure([drawn('r0', 1000)], (row) => row.key)
    const keys = Array.from({ length: 1000 }, (_, row) => `r${row}`)
    // Every row not measured is taken at the mean, 1000 px: the first two cover the visible part and OVERSCAN.
    expect(rowWindow(heights.sizes(keys), 0, 0, 0, 300)).toStrictEqual({ start: 0, end: 2 })
    // With more rows measured at 50 px the mean drops, and more rows fill the same space.
    for (let row = 1; row < 10; row += 1) heights.note(`r${row}`, 50)
    const sizes = heights.sizes(keys)
    expect(sizes[500]).toBe((1000 + 9 * 50) / 10)
    expect(spanOf(sizes, 0, 0, 10)).toBe(1450)
  })

  it('draws no more than MAX_DRAWN (250) rows, wherever the reader is', () => {
    expect(MAX_DRAWN).toBe(250)
    const empty = rows(1000, 0)
    for (const at of [0, 500, -1]) {
      const { start, end } = rowWindow(empty, 8, at, 0, 300)
      expect(end - start).toBe(MAX_DRAWN)
    }
    // Tiny rows: the space would hold far more than 250.
    const tiny = rowWindow(rows(5000, 1), 0, 2500, 0, 3000)
    expect(tiny.end - tiny.start).toBeLessThanOrEqual(MAX_DRAWN)
  })
})
