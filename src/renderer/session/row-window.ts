// The row window of a long list (worfy-ui ticket 22; shared since worfy-agent-turn ticket 03): the
// height each row had when it was last drawn, the height a row never drawn is taken to have, and the rows
// to draw around the visible part. A row is only a key and a height here; the Transcript
// (Transcript.tsx) and the Sequence view of a turn draw their own rows with it.

/** Up to this many rows every row is drawn; past it, only those in sight and OVERSCAN px around them. */
export const DRAW_ALL_UP_TO = 150
/** How far above and below the visible part rows are drawn, in px. */
export const OVERSCAN = 1000
/** Rows drawn at most, whatever their heights. */
export const MAX_DRAWN = 250
/** Rows drawn before the list is measured: the newest, where it opens. */
export const FIRST_DRAWN = 40

/** The room a row of height `size` takes in the list with the gap after it: none for a row that draws nothing. */
export const stepOf = (size: number, gap: number): number => (size > 0 ? size + gap : 0)

/** The height of the space that stands for rows [from, to) of `sizes`: their room, without the gap after the last (the space has its own). */
export function spanOf(sizes: readonly number[], gap: number, from: number, to: number): number {
  let total = 0
  for (let row = from; row < to; row += 1) total += stepOf(sizes[row] ?? 0, gap)
  return Math.max(0, total - gap)
}

/**
 * The rows to draw, [start, end) of `sizes` (each row's height, px, without the `gap` between
 * rows): those that cover `height` px of the list from row `at` placed `offset` px below its top,
 * or the last ones with `at` -1 (the reader at the bottom), with OVERSCAN px more on each side.
 */
export function rowWindow(sizes: readonly number[], gap: number, at: number, offset: number, height: number): { start: number; end: number } {
  const n = sizes.length
  const size = (row: number): number => stepOf(sizes[row] ?? 0, gap)
  if (at < 0) {
    let start = n
    for (let space = height + OVERSCAN; start > 0 && space > 0; ) space -= size((start -= 1))
    return { start: Math.max(start, n - MAX_DRAWN), end: n }
  }
  let start = at
  for (let space = offset + OVERSCAN; start > 0 && space > 0; ) space -= size((start -= 1))
  let end = at
  for (let reach = offset; end < n && reach < height + OVERSCAN; end += 1) reach += size(end)
  start = Math.max(start, at - Math.floor(MAX_DRAWN / 4))
  return { start, end: Math.max(Math.min(end, start + MAX_DRAWN), at + 1) }
}

/** A row as it is drawn: its box gives its height. */
interface DrawnRow {
  getBoundingClientRect(): { height: number }
}

/**
 * The heights of a list's rows, by key: each as it was when the row was last drawn; a row never drawn
 * is taken at the mean of those measured, or at `fallback` while none is.
 */
export class RowHeights {
  private readonly known = new Map<string, number>()

  constructor(private readonly fallback: number) {}

  /** Notes the height of the row `key`, drawn now. */
  note(key: string, height: number): void {
    this.known.set(key, height)
  }

  /** Notes the height of every row drawn; `keyOf` names the row. */
  measure<Row extends DrawnRow>(rows: Iterable<Row>, keyOf: (row: Row) => string): void {
    for (const row of rows) this.note(keyOf(row), row.getBoundingClientRect().height)
  }

  /** The height the row `key` had when it was last drawn; undefined for a row never drawn. */
  get(key: string): number | undefined {
    return this.known.get(key)
  }

  /** The height a row never drawn is taken to have: the mean of the rows measured, or the fallback. */
  estimate(): number {
    let sum = 0
    for (const height of this.known.values()) sum += height
    return this.known.size > 0 ? sum / this.known.size : this.fallback
  }

  /** The height of each row of `keys`, in order: measured, or the estimate. */
  sizes(keys: readonly string[]): number[] {
    const estimate = this.estimate()
    return keys.map((key) => this.known.get(key) ?? estimate)
  }
}
