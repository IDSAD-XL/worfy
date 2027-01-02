// What a person has filled in of a poll and not sent yet, and the answers it makes: the same rules in the window of worfy
// (src/renderer/polls/poll-store.ts keeps it there) and on the phone (mobile/src/data/drafts.ts). Pure: no storage, no clock.
import { ownWords, type GivenAnswer, type PollAnswer } from './answer'
import type { PollQuestion, Round } from './round'

/** «Yes» or «No» to the advice, or the place of an option among the question's. */
export type PollPick = 'yes' | 'no' | number

export interface FilledIn {
  /** The button pressed for each question, by its number. */
  picks: Readonly<Record<number, PollPick>>
  /** The person's own words for each question. They count while no button is pressed, and stay in sight while one is. */
  words: Readonly<Record<number, string>>
}

/** `record` without question `n`. */
export const without = <T>(record: Readonly<Record<number, T>>, n: number): Record<number, T> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => Number(each) !== n))

/** Words the person types: they are the answer now, and take a press back. */
export const withWords = ({ picks, words }: FilledIn, n: number, text: string): FilledIn => ({ picks: without(picks, n), words: { ...words, [n]: text } })

/** What the draft answers to `question`; null: nothing yet. */
export function givenTo({ n, options }: PollQuestion, { picks, words }: FilledIn): GivenAnswer | null {
  const pick = picks[n]
  if (pick === 'yes' || pick === 'no') return { kind: pick }
  const option = pick === undefined ? undefined : options[pick]
  if (option !== undefined) return { kind: 'option', letter: option.letter, label: option.label }
  const text = words[n] ?? ''
  return text.trim() === '' ? null : { kind: 'own', text }
}

/** The draft as the answers of the whole round, the questions left out among them. */
export const answersOf = ({ questions }: Pick<Round, 'questions'>, draft: FilledIn): PollAnswer[] =>
  questions.map((question) => ({ n: question.n, title: question.title, given: givenTo(question, draft) }))

/** An answer as the message holds it: its own words without the space around them. */
const asSent = (given: GivenAnswer | null | undefined): string => JSON.stringify(given?.kind === 'own' ? { ...given, text: ownWords(given.text) } : given)

/** What is filled in and is in no answer that went: `answers` are the ones the history has, null without. */
export const unsentOf = (round: Pick<Round, 'questions'>, draft: FilledIn, answers: readonly PollAnswer[] | null): PollAnswer[] =>
  answersOf(round, draft).filter(({ given }, at) => given !== null && asSent(given) !== asSent(answers?.[at]?.given))

/** «Yes» for every question that has advice and no answer yet: «Yes to all advice». */
export function yesToAll({ questions }: Pick<Round, 'questions'>, draft: FilledIn): FilledIn['picks'] {
  const empty = questions.filter((question) => question.advice !== '' && givenTo(question, draft) === null)
  return { ...draft.picks, ...Object.fromEntries(empty.map(({ n }) => [n, 'yes' as const])) }
}

/** How many of the questions have an answer. */
export const countOf = (answers: readonly PollAnswer[]): string => `${answers.filter(({ given }) => given !== null).length} of ${answers.length}`

/** An answer in words, for the person who gave it. */
export function givenWords(given: GivenAnswer): string {
  if (given.kind === 'yes') return 'Yes, as advised'
  if (given.kind === 'no') return 'No, not as advised'
  return given.kind === 'option' ? given.label : given.text.trim()
}
