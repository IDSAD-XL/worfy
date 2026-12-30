// A round of questions in words: the line of a folded poll, and what Needs you shows of a Product Session that asks one
// (src/shared/asks/asks.ts), where the marks of the format would stand in place of the question.
import { parseRound, type Round } from './round'

/** «5 questions: Storage, Retries, …», every title in it: a reader cuts the line where it has no more room. */
export const roundInWords = ({ questions }: Pick<Round, 'questions'>): string => `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}: ${questions.map(({ title }) => title).join(', ')}`

/** The round a message of the agent asks, in words; null when it asks none. */
export function roundWords(message: string): string | null {
  const round = parseRound(message)
  return round.kind === 'round' ? roundInWords(round) : null
}

/** What ends a letter: one sign, a dash, or both. Not «...», and not the minus of «-5 %». */
const LETTER_ENDS = /^[ \t]*(?:[.,:;](?![.,:;]))?[ \t]*(?:[\u2013\u2014]|-(?=\s))?/

/** What Markdown reads at the start of a line as a quote, a heading or an item of a list: «> 90 %» would lose its sign. */
const MARKDOWN_BLOCK = /^[ \t]*(?:>|(?:#{1,6}|[+*-]|\d{1,9}[.)])[ \t])/

/**
 * The advice without the letter it begins with («(b): …», «b) …», «**(b)** …»): it stands under the option that has it.
 * Whole when nothing would be left to read, or what is left would begin with a sign of Markdown. `letter` is one letter (round.ts).
 */
export function withoutLetter(advice: string, letter: string | null): string {
  const start = letter === null ? null : new RegExp(`^\\s*(\\*\\*?|__?|)(?:\\(?${letter}\\)(?!-\\S)|${letter}(?= ?[:\\u2013\\u2014]))`, 'iu').exec(advice)
  if (start === null) return advice
  const mark = start[1]!
  let rest = advice.slice(start[0].length).replace(LETTER_ENDS, '')
  // Of «**(b)**: …» nothing is left in bold; of «**(b) Card**: …» the name is.
  const closed = mark !== '' && rest.startsWith(mark)
  if (closed) rest = rest.slice(mark.length).replace(LETTER_ENDS, '')
  if (MARKDOWN_BLOCK.test(rest)) return advice
  return /[\p{L}\p{N}]/u.test(rest) ? (closed ? '' : mark) + rest.replace(/^[ \t]+/, '') : advice
}
