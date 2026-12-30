// The rounds of questions in the Assistant's chat (worfy-live-blocks ticket 08), read as those of a Session's chat are
// (../polls/read-polls.ts): which message asks one, and what became of it, is in the conversation of the view alone, so
// both Machines of a pair and every window say the same. The chat is one conversation over its lines: a poll above a line
// cannot be answered any more, for the Assistant does not remember it.
//
// The agent needs no skill here: its instruction gives it the form. A round it read elsewhere is marked by main
// (ConversationMessage.copied), which has the texts of its steps; the messages of the person are compared here.
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { isAnswerToUser, type AssistantView, type ConversationMessage } from '../../shared/assistant/window'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { answerCameBack, settlePolls } from '../polls/poll-store'
import type { PollsHere } from '../polls/polls'
import { pollReader, type Polls, type PollState } from '../polls/read-polls'
import { HomeContext, sendHeld, worksOn } from './home'
import { sendAnswers, useAssistant } from './useAssistant'

/** What the drafts are kept under, in the form of a Session's (`<Project>/<Node>/<Session>`): the Assistant has one chat. */
export const CHAT_POLLS = 'assistant/chat/all'

type Reader = ReturnType<typeof pollReader>

const eventOf = (message: ConversationMessage): AgentEvent[] => {
  // One that waits for its turn went nowhere yet.
  if (message.who === 'you') return message.waiting === true ? [] : [{ type: 'notice', kind: 'user', text: message.text }]
  return isAnswerToUser(message) && message.copied !== true ? [{ type: 'text', text: message.text, messageId: message.id, parentToolUseId: null, synthetic: false }] : []
}

/** The state of a poll above a line. */
const above = (state: PollState): PollState => (state.kind === 'open' ? { kind: 'ended' } : state.kind === 'chat' ? { ...state, last: false } : state)

/** A reader of the chat's polls, which keeps what it knows of each part between two lines. */
export function chatPollReader(): (conversation: readonly ConversationMessage[]) => Polls {
  const readers = new Map<string, Reader>()
  return (conversation) => {
    const polls = new Map<string, NonNullable<ReturnType<Polls['get']>>>()
    let from = 0
    for (let at = 0; at <= conversation.length; at += 1) {
      const line = conversation[at]?.line
      if (at < conversation.length && line === undefined) continue
      const part = conversation.slice(from, at)
      from = at + 1
      const [first] = part
      if (first === undefined) continue
      // The message that found the conversation lost stands below the line, and may be the answer to the poll above it.
      const next = line === 'not-continued' ? conversation.slice(from).find((message) => message.who === 'you') : undefined
      const reader = readers.get(first.id) ?? pollReader()
      readers.set(first.id, reader)
      const read = reader([...part, ...(next === undefined ? [] : [next])].flatMap(eventOf), false)
      for (const [anchor, poll] of read) polls.set(anchor, at === conversation.length ? poll : { ...poll, state: above(poll.state) })
    }
    return polls
  }
}

/** The polls of the chat `view` shows. */
export function useChatPolls({ on, conversation }: Pick<AssistantView, 'on' | 'conversation'>): PollsHere {
  const home = useContext(HomeContext)
  const [read] = useState(chatPollReader)
  const polls = useMemo(() => read(conversation), [read, conversation])
  // Sent, and not in the view yet: a view of the other Machine takes a second.
  const [going, setGoing] = useState<readonly string[]>([])
  const mine = useMemo(() => conversation.filter((message) => message.who === 'you'), [conversation])
  const under = going.filter((text) => !mine.some((message) => message.text === text))
  if (under.length < going.length) setGoing(under)
  const waiting = mine.filter((message) => message.waiting === true)
  const queue = JSON.stringify([...waiting.map(({ text }) => text), ...under])
  const queued = useMemo(() => JSON.parse(queue) as string[], [queue])

  useEffect(() => {
    settlePolls(CHAT_POLLS, polls)
  }, [polls])
  // A message that waited and is gone was taken back, here or in another window: its poll is open again.
  const waited = useRef<ReadonlyMap<string, string>>(new Map())
  useEffect(() => {
    const now = new Set(mine.map(({ id }) => id))
    for (const [id, text] of waited.current) if (!now.has(id)) answerCameBack(CHAT_POLLS, text, (anchor) => polls.get(anchor)?.state.kind === 'chat')
    waited.current = new Map(mine.flatMap(({ id, text, waiting: waits }) => (waits === true ? [[id, text] as const] : [])))
  }, [mine, polls])

  const latest = useRef(conversation)
  useLayoutEffect(() => {
    latest.current = conversation
  })
  const now = useCallback(() => read(useAssistant.getState().view?.conversation ?? latest.current), [read])
  // The chat of the other Machine comes with its secrets hidden: the answer is known by the text it shows there.
  const there = worksOn(home) !== null
  const send = useCallback<NonNullable<PollsHere['send']>>(
    async (text) => {
      const shown = there ? redactSecrets(text) : text
      setGoing((was) => [...was, shown])
      const result = await sendAnswers(text)
      if (result.ok) return { ok: true, value: { text: shown } }
      setGoing((was) => was.filter((each) => each !== shown))
      return result
    },
    [there],
  )
  const refusal = sendHeld(on, home)
  return useMemo(() => ({ polls, now, session: CHAT_POLLS, sessionId: CHAT_POLLS, refusal, queued, send }), [polls, now, refusal, queued, send])
}
