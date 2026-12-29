// What the person has filled in of each poll and not sent yet (worfy-live-blocks ticket 02). It lives in the memory of the
// window: a row of the Transcript scrolled away, another view and another Session leave it as it is, a restart does not.
import { create } from 'zustand'
import type { GivenAnswer, PollAnswer } from '../../shared/polls/answer'
import type { Round } from '../../shared/polls/round'

/** «Yes», or the place of an option among the question's. */
export type PollPick = 'yes' | number

export interface PollDraft {
  /** The button pressed for each question, by its number. */
  picks: Readonly<Record<number, PollPick>>
  /** The person's own words for each question. They count while no button is pressed, and stay in sight while one is. */
  words: Readonly<Record<number, string>>
  /** The questions the person is still at: typed into, chosen in with the arrows, gone back to by «Change». */
  editing: Readonly<Record<number, true>>
  /** A poll answered in the chat is open again. */
  reopened: boolean
  /** A folded poll shows the message as it was written. */
  unfolded: boolean
  /** `now`: on its way to main; `sent`: main has it, and the chat shows it once the agent gets it. */
  sending: 'no' | 'now' | 'sent'
  /** The text main took, with the values Masking hid as placeholders; null before. */
  message: string | null
  /** Why the last answer did not go. */
  problem: string | null
}

export const EMPTY_DRAFT: PollDraft = { picks: {}, words: {}, editing: {}, reopened: false, unfolded: false, sending: 'no', message: null, problem: null }

/** The drafts by poll: `<Session>:<anchor>`. */
export const usePollDrafts = create<Record<string, PollDraft>>(() => ({}))

export const pollDraft = (key: string): PollDraft => usePollDrafts.getState()[key] ?? EMPTY_DRAFT

export function changePoll(key: string, change: Partial<PollDraft> | ((now: PollDraft) => Partial<PollDraft>)): void {
  usePollDrafts.setState((all) => {
    const now = all[key] ?? EMPTY_DRAFT
    return { [key]: { ...now, ...(typeof change === 'function' ? change(now) : change) } }
  })
}

/** The person took `message` out of the queue of `session`: the poll it answers is open again, with the same answers. */
export function answerCameBack(session: string, message: string): void {
  const [key] = Object.entries(usePollDrafts.getState()).find(([key, draft]) => key.startsWith(`${session}:`) && draft.sending === 'sent' && draft.message === message) ?? []
  if (key !== undefined) changePoll(key, { sending: 'no', message: null, reopened: true })
}

type Question = Round['questions'][number]

/** What the draft answers to `question`; null: nothing yet. */
export function givenTo({ n, options }: Question, { picks, words }: Pick<PollDraft, 'picks' | 'words'>): GivenAnswer | null {
  const pick = picks[n]
  if (pick === 'yes') return { kind: 'yes' }
  const option = pick === undefined ? undefined : options[pick]
  if (option !== undefined) return { kind: 'option', letter: option.letter, label: option.label }
  const text = words[n] ?? ''
  return text.trim() === '' ? null : { kind: 'own', text }
}

/**
 * Whether the question stands as one line: it has an answer, and the person is done with it. The one place that decides it:
 * with `false` here every question stays open, and the focus stays where the answer was given.
 */
export const isFolded = (question: Question, draft: Pick<PollDraft, 'picks' | 'words' | 'editing'>): boolean => givenTo(question, draft) !== null && draft.editing[question.n] !== true

/** `record` without question `n`. */
export const without = <T>(record: Readonly<Record<number, T>>, n: number): Record<number, T> =>
  Object.fromEntries(Object.entries(record).filter(([each]) => Number(each) !== n))

/** The draft as the answers of the whole round, the questions left out among them. */
export const answersOf = ({ questions }: Pick<Round, 'questions'>, draft: Pick<PollDraft, 'picks' | 'words'>): PollAnswer[] =>
  questions.map((question) => ({ n: question.n, title: question.title, given: givenTo(question, draft) }))

/** «Yes» for every question that has advice and no answer yet: «Yes to all advice». */
export function yesToAll({ questions }: Pick<Round, 'questions'>, draft: Pick<PollDraft, 'picks' | 'words'>): PollDraft['picks'] {
  const empty = questions.filter((question) => question.advice !== '' && givenTo(question, draft) === null)
  return { ...draft.picks, ...Object.fromEntries(empty.map(({ n }) => [n, 'yes' as const])) }
}
