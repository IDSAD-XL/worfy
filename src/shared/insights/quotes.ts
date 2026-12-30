// Whether what a model quotes for the cause of an error stands where it says (worfy-insights ticket 09, and 06 for a diagnosis on
// the computer of a person). A cause is a guess until a person has looked; its quotes at least are not invented. No Node API and no
// network: the caller has the files.
import type { Diagnosis } from './schema'

/** What the model was given to quote from: the files by their names, whole, and the lines of the log. */
export interface Given {
  files: ReadonlyMap<string, string>
  log: readonly string[]
}

/** How far from the named line a quote may begin: a model counts badly, but it does not find another place. */
export const LINES_OFF = 3

/** A quote is broken and indented as the model likes. */
const even = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A quote of nothing but brackets stands everywhere. */
const says = (quote: string): boolean => /[\p{L}\p{N}]{2}/u.test(quote)

function standsAt(text: string, line: number, quote: string): boolean {
  const lines = text.split('\n')
  for (let first = Math.max(line - LINES_OFF, 1); first <= line + LINES_OFF; first += 1) {
    const start = even(lines[first - 1] ?? '')
    // It has to begin in this line and may end in a later one.
    let read = start
    for (let next = first; next < lines.length && read.length < start.length + quote.length; next += 1) read = even(`${read} ${lines[next]}`)
    const at = read.indexOf(quote)
    if (at >= 0 && at < start.length) return true
  }
  return false
}

/** Whether every quote stands where it should, and at least one is of the source: a cause without it shows nothing. */
export function quotesStand({ source, log }: Pick<Diagnosis, 'source' | 'log'>, given: Given): boolean {
  const lines = given.log.map(even)
  return (
    source.length > 0 &&
    source.every(({ file, line, quote }) => says(quote) && standsAt(given.files.get(file) ?? '', line, even(quote))) &&
    log.every((quote) => says(quote) && lines.some((each) => each.includes(even(quote))))
  )
}
