// What Claude Code asks before it goes on with an answer in the chat of the Assistant (worfy-polish ticket 556): the
// permission card of a Session, with Allow and Deny, below the conversation. The answer goes to main by
// `assistant.answer`; once it is given, or the question is over, the view has it no more. The chat is of this Machine, so
// it is never read-only, whatever Project the window shows.
import type { ReactElement } from 'react'
import type { ChatQuestion as Question } from '../../shared/assistant/window'
import { invoke } from '../ipc'
import { PermissionBox } from '../session/PermissionCard'
import '../session/session.css'

export function ChatQuestions({ questions }: { questions: readonly Question[] }): ReactElement {
  return (
    <>
      {questions.map((question) => (
        <div key={question.requestId} className="w-asst-question" data-testid="assistant-question">
          <p className="w-asst-question__why">Assistant waits for your answer. Without it, this is not done.</p>
          <PermissionBox request={question} resolution={null} readOnly={null} answer={(optionId) => invoke('assistant.answer', { requestId: question.requestId, optionId })} />
        </div>
      ))}
    </>
  )
}
