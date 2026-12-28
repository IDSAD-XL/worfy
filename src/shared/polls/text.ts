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
