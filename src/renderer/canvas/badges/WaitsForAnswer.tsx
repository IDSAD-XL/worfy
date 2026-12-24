import { useSessionNodeViewOf } from '../../session/node-sessions'
import { AnswerBadge } from '../WaitingBadge'
import type { SlotProps } from './index'

// "Waits for answer" on the Node of a Session worfy runs, while Claude Code waits for the answer to
// its questions (worfy-ui ticket 17; the questions are a card in the transcript,
// session/QuestionCard.tsx). It stands where "Needs permission" stands (the same order), which
// gives way to it while every open request of the Session is a question. A click opens the Session.
export const order = 5

export default function WaitsForAnswer({ subject }: SlotProps) {
  const view = useSessionNodeViewOf(subject.kind === 'session' ? subject.projectId : undefined, subject.kind === 'session' ? subject.sessionId : '')
  return <AnswerBadge view={subject.kind === 'session' ? view : undefined} />
}
