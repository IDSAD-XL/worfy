// What Claude Code asks before it goes on with an answer in the chat of the Assistant (worfy-polish ticket 556): the
// permission card of a Session, with Allow and Deny, below the conversation. The answer goes to main by
// `assistant.answer`; once it is given, or the question is over, the view has it no more. The chat is of this Machine, so
// it is never read-only, whatever Project the window shows. When the Assistant works on the other Machine of a pair, the
// question stays there and only there is it answered: AskedThere says so in its place.
import type { ReactElement } from 'react'
import type { ChatQuestion as Question } from '../../shared/assistant/window'
import { invoke } from '../ipc'
import { PermissionBox } from '../session/PermissionCard'
import '../session/session.css'

/** In place of the question on the Machine where the Assistant does not work; `name`: the one where it does. */
export function AskedThere({ name }: { name: string }): ReactElement {
  return (
    <div className="w-asst-question" data-testid="assistant-question-there">
      <div className="w-permission" data-open={false}>
        <div className="w-permission__head">
          <span className="w-permission__title">Assistant waits for your answer on {name}</span>
        </div>
        <div className="w-permission__description">Claude Code asks before it goes on. Allow or Deny it in the chat on {name}: it cannot be answered from here. Without an answer, this is not done.</div>
      </div>
    </div>
  )
}

export function ChatQuestions({ questions }: { questions: readonly Question[] }): ReactElement {
  return (
    <>
      {questions.map((question) => (
        <div key={question.requestId} className="w-asst-question" data-testid="assistant-question">
          <p className="w-asst-question__why">Assistant waits for your answer. Without it, this is not done.</p>
          <PermissionBox request={question} resolution={null} readOnly={null} channel="assistant.answer" answer={(optionId) => invoke('assistant.answer', { requestId: question.requestId, optionId })} />
        </div>
      ))}
    </>
  )
}
