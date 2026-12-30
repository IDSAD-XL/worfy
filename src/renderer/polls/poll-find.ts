// What find in a Session's transcript (⌘F) looks in where a message is a poll (worfy-live-blocks ticket 04). The poll draws
// no «❓ **Q1**» and has words of its own on its buttons, so the text of the message is not what is on the page: here are the
// agent's texts one by one, in the order Poll.tsx draws them. Each has the id Poll.tsx gives its element, and find counts and
// paints in those elements alone: a button of the poll and the person's answer are no match.
import type { FindText } from '../../shared/transcript/find'
import type { PollQuestion } from '../../shared/polls/round'
import { withoutLetter } from '../../shared/polls/text'
import { isOpen, type PollDraft } from './poll-store'
import type { ShownPoll } from './read-polls'

/** What has to be open for a match to be on the page: the line of a folded poll, a question, or nothing. */
export type PollReveal = 'poll' | `question:${number}` | null

export interface PollText extends FindText {
  part: string
  reveal: PollReveal
}

/** The parts of a poll, by the names Poll.tsx marks its elements with. */
export const pollPart = {
  intro: 'poll:intro',
  source: 'poll:source',
  tail: 'poll:tail',
  of: (n: number, name: 'lead' | 'title' | 'body' | 'after' | 'advice'): string => `poll:${n}:${name}`,
  option: (n: number, at: number, name: 'label' | 'note'): string => `poll:${n}:${at}:${name}`,
} as const

function questionTexts({ n, lead, title, body, options, recommended, advice, after }: PollQuestion): [part: string, text: string, plain?: true][] {
  const reason = recommended === null ? advice : withoutLetter(advice, options[recommended]!.letter)
  return [
    [pollPart.of(n, 'lead'), lead],
    [pollPart.of(n, 'title'), title, true],
    [pollPart.of(n, 'body'), body],
    ...options.flatMap(({ label, note }, at): [string, string, true?][] => [
      [pollPart.option(n, at, 'label'), label, true],
      [pollPart.option(n, at, 'note'), note, true],
      ...(at === recommended ? ([[pollPart.of(n, 'advice'), reason]] as [string, string][]) : []),
    ]),
    [pollPart.of(n, 'after'), after],
    ...(recommended === null ? ([[pollPart.of(n, 'advice'), reason]] as [string, string][]) : []),
  ]
}

/** The texts of the message of a poll as the page has them: its questions while it is open, else the round as it was written. */
export function pollTexts({ round, state }: ShownPoll, draft: PollDraft): PollText[] {
  const markdown = (part: string, text: string, reveal: PollReveal = null): PollText => ({ part, text, reveal, markdown: true, masked: true })
  const questions = !isOpen(state, draft)
    ? [markdown(pollPart.source, round.source, 'poll')]
    : round.questions.flatMap((question) => {
        const always = [pollPart.of(question.n, 'lead'), pollPart.of(question.n, 'title')]
        // The same for an open question: a match in it opens it once, and what folds it after that is the person.
        return questionTexts(question).map(([part, text, plain]): PollText => ({ part, text, masked: true, ...(plain ? {} : { markdown: true }), reveal: always.includes(part) ? null : `question:${question.n}` }))
      })
  return [markdown(pollPart.intro, round.intro), ...questions, markdown(pollPart.tail, round.tail)].filter(({ text }) => text.trim() !== '')
}
