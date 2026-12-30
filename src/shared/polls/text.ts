// A round of questions in words: the line of a folded poll, what Needs you shows of a Session that asks one
// (src/shared/asks/asks.ts), a notification (src/main/notify.ts) and a Session's Node, where the marks of the format would
// stand in place of the question.
import { parseRound, type Round } from './round'

/** «5 questions: Storage, Retries, …», every title in it: a reader cuts the line where it has no more room. */
export const roundInWords = ({ questions }: { questions: readonly Pick<Round['questions'][number], 'title'>[] }): string => `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}: ${questions.map(({ title }) => title).join(', ')}`

/** Whether the text of an Ask of a Product Session, its topic and its last message, says a round in words. */
export const saysRound = (text: string): boolean => /(?:^|: )\d+ questions?: /.test(text)

/** The round a message of the agent asks, in words; null when it asks none. */
export function roundWords(message: string): string | null {
  const round = parseRound(message)
  return round.kind === 'round' ? roundInWords(round) : null
}

/** A message of the agent for a place of a few lines, which draws no poll: a round in words, any other text as it is. */
export const briefly = (message: string): string => roundWords(message) ?? message

/**
 * The first word of a text when it is an ordinary one, in small letters to its end: not «iOS», «package.json» or «src/main»,
 * which are written so, nor a tool whose name is all small letters: a closed list, of names that are no words of the language.
 * Of the scripts whose sentences begin with a capital letter.
 */
const FIRST_WORD = /^([*_]{0,3})(?!(?:git|npm|npx|pnpm|ssh|curl|grep|bash|zsh|tmux|sudo|eslint|vitest)(?![\p{L}\p{N}]))((?=[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}])\p{Ll})(?=[\p{Ll}\p{M}'\u2019-]{0,60}[*_]{0,3}[.,;:!?]{0,3}(?:\s|$))/u

/**
 * The text of a question as it stands on a line of its own: in the message it goes on after «**title**:», with a small letter
 * as often as not. One letter for one, so find (poll-find.ts) counts the same places.
 */
export const asSentence = (body: string): string => body.replace(FIRST_WORD, (_, marks: string, letter: string) => marks + letter.toUpperCase())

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
