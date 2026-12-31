// How wide the columns of a table are: React Native lays out no tables. By the letters of the cells, since nothing is measured
// before it is drawn. Pure.
import { plainOf, type Span } from './blocks'

/** The mean width of a letter of the table, and the least and the most of a column with its padding of 24. */
const LETTER = 8
const PADDING = 24
const LEAST = 56
const MOST = 250
/** Digits, capitals and the widest letters take more: a column of numbers is made of them alone. */
const lettersOf = (text: string): number => text.length + 0.3 * (text.match(/[\d\p{Lu}%mw]/gu)?.length ?? 0)

/** `letters`: how much larger than usual the person reads. `room`: a table narrower than it is widened to it. */
export function columnsOf({ head, rows }: { head: readonly Span[][]; rows: readonly Span[][][] }, room: number, letters = 1): number[] {
  const widths = head.map((title, at) => {
    const cells = [title, ...rows.map((row) => row[at] ?? [])].map(plainOf)
    const longest = (parts: readonly string[]): number => parts.reduce((most, part) => Math.max(most, lettersOf(part)), 0)
    const lines = longest(cells.flatMap((cell) => cell.split('\n')))
    // A word is broken only when it is longer than a column may be. The head stays on one line.
    const least = Math.max(lettersOf(plainOf(title)), longest(cells.flatMap((cell) => cell.split(/\s+/))))
    const width = (count: number): number => (count * LETTER + PADDING) * letters
    return Math.round(Math.min(MOST * Math.max(1, letters * 0.8), Math.max(LEAST * letters, width(least), Math.min(width(lines), (MOST * 2) / 3))))
  })
  const all = widths.reduce((sum, width) => sum + width, 0)
  return all >= room || all === 0 ? widths : widths.map((width) => (width * room) / all)
}
