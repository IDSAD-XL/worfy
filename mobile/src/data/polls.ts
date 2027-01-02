// A round of questions of an agent as the page of its chat shows it: what can be pressed on it now and why not, and what became of
// the answer. What is a round, and what its answer says, is src/shared/polls/, the same as in the window of worfy. Pure: no React,
// no clock.
//
// The phone reads the end of a chat, so it cannot always tell a round from a copy of one that stands further up. The computer has read
// all of it: it names the round that is open among the things that wait, and only that one is answered from here.
import type { HomeProjectShown } from '../../../src/shared/home/read'
import { PLACEHOLDER } from '../../../src/shared/masking/placeholders'
import { ownWords, type PollAnswer } from '../../../src/shared/polls/answer'
import { answersOf, type FilledIn, unsentOf } from '../../../src/shared/polls/draft'
import type { Round } from '../../../src/shared/polls/round'
import { roundInWords, saysRound } from '../../../src/shared/polls/text'
import type { ComputerView } from '../link/computers'
import { wordsFor } from '../link/words'
import type { ComputerHome } from './home'
import { waitsOn } from './needs'
import { awayWord, chatOf, isOf, isOld, oldWords } from './projects'

/** What the person filled in of one poll, and its answer on its way (drafts.ts). */
export interface PollEntry extends FilledIn {
  /** The answer the computer took, as the agent gets it, until the chat shows it; null before. `at`: when something last changed. */
  message: string | null
  at: number
  /** Why the answer did not go. */
  problem: string
  /** The chat is read again before the answer goes. */
  checking: boolean
}
export const NO_POLL: PollEntry = { picks: {}, words: {}, message: null, at: 0, problem: '', checking: false }

/** How a round stands by what was read of the chat. */
export type PollStands =
  | { is: 'open' }
  /** An answer to it waits in the queue until the turn is over. `text`: the message. */
  | { is: 'queued'; answers: PollAnswer[]; text: string }
  /** `elsewhere`: it was open on this phone, and the answer is not of this phone. */
  | { is: 'answered'; answers: PollAnswer[]; text: string; elsewhere: boolean }
  /** The person wrote something else, or the agent asked a newer round. */
  | { is: 'chat' | 'replaced' }

/** What the computer says a chat waits with, when that is a round of questions: its words (roundInWords), masked and cut. null: with none. */
export function askedRound(project: HomeProjectShown, chat: { node: string | null; session: string | null }): string | null {
  const one = chatOf(project, chat)
  if (one === undefined) return null
  return project.asks.find((ask) => isOf(ask, one) && waitsOn(ask).kind === 'poll' && saysRound(ask.text))?.text ?? null
}

/** Whether the words `asked` are of `round`. */
export function isAsked(asked: string, round: Pick<Round, 'questions'>): boolean {
  const words = roundInWords(round)
  // The topic of a Product Session stands before them.
  const own = /(?:^|: )(\d+ questions?: .*)$/s.exec(asked)?.[1] ?? asked
  // Masked as one text there and as the message here, a value may be hidden in one of the two alone: then the count has to do.
  if (`${own}${words}`.search(PLACEHOLDER) !== -1) return own.slice(0, own.indexOf(':')) === words.slice(0, words.indexOf(':'))
  return own.endsWith('\u2026') ? words.startsWith(own.slice(0, -1)) : own === words
}

/** What can be done with an open poll now. */
export interface PollCan {
  /** This phone may only read: there is no button and no field. */
  reads: boolean
  /** An answer can be chosen and written. */
  fill: boolean
  /** The answers can go. */
  send: boolean
  /** Why one of them cannot be; empty when everything can, or in the moment in which nobody knows yet. */
  why: string
}
interface PollAround {
  view: ComputerView
  home: ComputerHome
  /** What the computer says the chat waits with (askedRound). */
  asked: string | null
  chat: { runs: boolean | null; fresh: boolean; turn: boolean }
  /** A message of this chat is on its way, or nobody knows whether it arrived. */
  busy: boolean
}
export function pollCan(round: Pick<Round, 'questions'>, { view, home, asked, chat, busy }: PollAround): PollCan {
  const not = (why: string): PollCan => ({ reads: false, fill: false, send: false, why })
  if (view.access === 'read' || view.access === 'off') return { ...not(wordsFor(view).long), reads: true }
  if (isOld(view, home) || view.state !== 'on') return not(awayWord(view) === '' ? oldWords(view, home) : `${awayWord(view)}. What you filled in stays here.`)
  if (chat.runs === false) return not('This chat is closed. Continue it to answer.')
  if (chat.runs === null || !chat.fresh) return not('')
  const waits = (why: string): PollCan => ({ reads: false, fill: true, send: false, why })
  if (busy) return waits('Another message is on its way.')
  if (asked !== null && isAsked(asked, round)) return { reads: false, fill: true, send: true, why: '' }
  return waits(chat.turn ? 'The answers can go once the agent has ended its turn.' : unaskedWords(view.name))
}
const unaskedWords = (name: string): string => `${name} does not show these questions as waiting, so no answer goes from here. Answer them there, or write in the chat.`

/** Whether `shown` is what Masking leaves of `text`: each placeholder stands for something in its place. */
function isShownAs(text: string, shown: string): boolean {
  const [start = '', ...rest] = shown.split(PLACEHOLDER)
  const end = rest.pop()
  if (end === undefined) return text === shown
  if (!text.startsWith(start)) return false
  let at = start.length
  for (const part of rest) {
    const next = text.indexOf(part, at + 1)
    if (next === -1) return false
    at = next + part.length
  }
  return text.endsWith(end) && text.length - end.length > at
}
/** What is filled in and is in no answer the chat shows. A value it hides is no other answer. */
export const unsentHere = (round: Pick<Round, 'questions'>, entry: FilledIn, answers: readonly PollAnswer[] | null): PollAnswer[] =>
  unsentOf(round, entry, answers).filter(({ n, given }) => {
    const shown = answers?.find((one) => one.n === n)?.given
    return !(given?.kind === 'own' && shown?.kind === 'own' && isShownAs(ownWords(given.text), shown.text))
  })
/** Whether the answer the chat shows is the one from here: the same message, or the same answers. `sent`: the one nobody knows of. */
export function isOwn(round: Pick<Round, 'questions'>, entry: PollEntry, sent: { text: string } | null, { text, answers }: { text: string; answers: readonly PollAnswer[] }): boolean {
  if (text === entry.message || text === sent?.text) return true
  const mine = answersOf(round, entry)
  return sent !== null && mine.every(({ given }, at) => (given === null) === ((answers[at]?.given ?? null) === null)) && unsentHere(round, entry, answers).length === 0
}

/** What a poll shows. */
export interface PollCard {
  /** `questions`: it is open, and answered here. `answers`: what was answered, each on a line. */
  shows: 'questions' | 'answers'
  title: string
  note: string
  answers: readonly PollAnswer[]
  /** Filled in here, and in no answer the agent got. `unsentWords` stands over it. */
  unsent: readonly PollAnswer[]
  unsentWords: string
  /** The answer went, and nothing shows it: the person may take it back to the questions. */
  back: boolean
}

/** `sent`: the message on its way is the answer to this poll. `back`: the answer went some time ago, and the computer still shows the round as open. */
export function pollCard(stands: PollStands, round: Pick<Round, 'questions'>, entry: PollEntry, sent: { state: 'sending' | 'unknown'; text: string } | null, back: boolean): PollCard {
  const mine = answersOf(round, entry)
  const card = (title: string, note: string, over: Partial<PollCard> = {}): PollCard => ({ shows: 'answers', title, note, answers: [], unsent: [], unsentWords: 'Filled in here and not sent', back: false, ...over })
  switch (stands.is) {
    case 'open':
      if (sent !== null) return sent.state === 'sending' ? card('Sending your answers', '', { answers: mine }) : card('Not known whether your answers arrived', 'The phone does not send them twice. The chat shows them when they did.', { answers: mine })
      if (entry.message !== null) return card('You answered', back ? 'The agent did not get it: it may have been taken out of the queue on the computer.' : '', { answers: mine, back })
      return card(round.questions.length === 1 ? '1 question waits for you' : `${round.questions.length} questions wait for you`, '', { shows: 'questions' })
    case 'queued': {
      const own = isOwn(round, entry, sent, stands)
      return card(own ? 'You answered' : 'Already answered', 'It goes to the agent once this turn is over.', { answers: stands.answers, unsent: own ? [] : unsentHere(round, entry, stands.answers) })
    }
    case 'answered': {
      const unsent = unsentHere(round, entry, stands.answers)
      return card(stands.elsewhere || unsent.length > 0 ? 'Already answered' : 'Answered', '', { answers: stands.answers, unsent })
    }
    case 'chat':
    case 'replaced': {
      const why = stands.is === 'chat' ? 'Answered in the chat' : 'Newer questions stand below'
      // Nobody knows whether an answer on its way arrived: the foot of the chat says so.
      const unsent = sent === null ? unsentOf(round, entry, null) : []
      if (unsent.length === 0) return card(why, '')
      // The computer took it, and it is neither in the queue nor in the chat: it was taken out there.
      if (entry.message !== null) return card('Already answered', `${why}. The agent did not get your answers.`, { unsent, unsentWords: 'Filled in here' })
      return card('Already answered', `${why}. Nothing was sent from here.`, { unsent })
    }
  }
}
