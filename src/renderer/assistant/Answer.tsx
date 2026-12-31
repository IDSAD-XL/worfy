// A message of the Assistant in the chat. An answer to the user may hold a list of tasks, drawn as their cards
// (../live-blocks/Tasks.tsx), and a round of questions, drawn as the poll of a Session's chat (../polls/Poll.tsx) between
// the text before and after it (worfy-live-blocks ticket 08). What the Assistant writes by itself is text.
import type { ReactElement, ReactNode } from 'react'
import { isAnswerToUser, type ConversationMessage } from '../../shared/assistant/window'
import { quoteAnchor } from '../../shared/chat/quote-comments'
import { byClockHere } from '../../shared/clock-text'
import { LiveBlock } from '../live-blocks/Tasks'
import { Poll } from '../polls/Poll'
import type { PollsHere } from '../polls/polls'
import { AssistantWords } from './parts'

const liveBlock = (source: string, code: ReactNode): ReactElement => <LiveBlock source={source} code={code} />

export function Answer({ message, polls }: { message: ConversationMessage; polls: PollsHere }): ReactElement {
  const { id, text, time, at } = message
  if (!isAnswerToUser(message)) return <AssistantWords text={time === undefined ? text : byClockHere(text, time, at)} />
  const anchor = quoteAnchor(id, text)
  const shown = polls.polls.get(anchor)
  if (shown === undefined) return <AssistantWords text={text} blocks={liveBlock} />
  const { intro, tail } = shown.round
  return (
    <div className="w-asst-answer">
      {intro.trim() === '' ? null : <AssistantWords text={intro} blocks={liveBlock} />}
      <Poll anchor={anchor} shown={shown} here={polls} row={`${id}:`} reveal={null} breaks />
      {tail.trim() === '' ? null : <AssistantWords text={tail} blocks={liveBlock} />}
    </div>
  )
}
