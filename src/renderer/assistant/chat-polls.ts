// The rounds of questions in the Assistant's chat (worfy-live-blocks ticket 08), read as those of a Session's chat are
// (../polls/read-polls.ts): which message asks one, and what became of it, is in the conversation of the view alone, so
// both Machines of a pair and every window say the same. The chat is one conversation over its lines: a poll above a line
// cannot be answered any more, for the Assistant does not remember it.
//
// A message answers a poll once the Assistant took it. Without an answer to it (the Limits, the connection, a restart of
// worfy) the chat asks to send it again, and the poll is open with what was filled in. Until that is known the poll is
// folded as answered, and what was filled in is kept.
//
// The agent needs no skill here: its instruction gives it the form. A round it read elsewhere is marked by main
// (ConversationMessage.copied), which has the texts of its steps; the messages of the person are compared here.
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { isAnswerToUser, type AssistantView, type ConversationMessage } from '../../shared/assistant/window'
import { isAnswer } from '../../shared/polls/answer'
import { redactSecrets } from '../../shared/terminal-ai/redact'
import { answerCameBack, settlePolls, usePollDrafts, type PollDraft } from '../polls/poll-store'
import type { PollsHere } from '../polls/polls'
import { pollReader, type Polls, type PollState } from '../polls/read-polls'
import { HomeContext, sendHeld, worksOn } from './home'
import { sendAnswers, useAssistant } from './useAssistant'

/** What the drafts are kept under, in the form of a Session's (`<Project>/<Node>/<Session>`): the Assistant has one chat. */
export const CHAT_POLLS = 'assistant/chat/all'

type Reader = ReturnType<typeof pollReader>

/** What became of a message of the person: it waits for its turn, its answer is under way, the Assistant took it, or it got no answer. */
type Fate = 'waits' | 'under way' | 'taken' | 'failed'

/** The fate of the message at `at`: main puts the answer to it right after it. */
function fateOf(conversation: readonly ConversationMessage[], at: number): Fate {
  if (conversation[at]?.waiting === true) return 'waits'
  const next = conversation[at + 1]
  if (next === undefined || next.who !== 'assistant' || next.reason !== 'user' || next.state === 'pending') return 'under way'
  return next.state === 'failed' ? 'failed' : 'taken'
}

function eventsOf(conversation: readonly ConversationMessage[], at: number): AgentEvent[] {
  const message = conversation[at]!
  if (message.who === 'assistant') return isAnswerToUser(message) && message.copied !== true ? [{ type: 'text', text: message.text, messageId: message.id, parentToolUseId: null, synthetic: false }] : []
  const fate = fateOf(conversation, at)
  if (fate === 'waits') return []
  if (fate !== 'failed') return [{ type: 'notice', kind: 'user', text: message.text }]
  // It answers nothing, but a round of somebody else's in it is no question of the Assistant's.
  return isAnswer(message.text) ? [] : [{ type: 'notice', kind: 'notification', text: message.text }]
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
      const part = Array.from({ length: at - from }, (_, index) => from + index)
      const first = conversation[from]
      from = at + 1
      if (part.length === 0 || first === undefined) continue
      // The message that found the conversation lost stands below the line, and may be the answer to the poll above it.
      const next = line === 'not-continued' ? conversation.findIndex((message, index) => index >= from && message.who === 'you') : -1
      const reader = readers.get(first.id) ?? pollReader()
      readers.set(first.id, reader)
      const read = reader([...part, ...(next < 0 ? [] : [next])].flatMap((index) => eventsOf(conversation, index)), false)
      for (const [anchor, poll] of read) polls.set(anchor, at === conversation.length ? poll : { ...poll, state: above(poll.state) })
    }
    return polls
  }
}

/**
 * The polls as they may be settled, and as they are looked at before an answer goes: one whose answer is under way is
 * neither, for that answer may fail, and what was filled in is kept until it is known.
 */
function known(polls: Polls, conversation: readonly ConversationMessage[]): Polls {
  const underWay = new Set(conversation.flatMap((message, at) => (message.who === 'you' && fateOf(conversation, at) === 'under way' ? [message.text] : [])))
  if (underWay.size === 0) return polls
  return new Map([...polls].map(([anchor, poll]) => [anchor, poll.state.kind === 'answered' && poll.state.said.some((text) => underWay.has(text)) ? { ...poll, state: { kind: 'replaced' } } : poll]))
}

/** An answer main took, until the view shows its message: one that is not among `before`, the messages with this text by then. */
interface Going {
  text: string
  before: readonly string[]
}

/** The messages main took as answers to the polls of this chat, as the drafts have them, in one text. */
const sentOf = (drafts: Readonly<Record<string, PollDraft>>): string =>
  JSON.stringify(Object.entries(drafts).flatMap(([key, { sending, message }]) => (key.startsWith(`${CHAT_POLLS}:`) && sending === 'sent' && message !== null ? [message] : [])))

/** The polls of the chat `view` shows. */
export function useChatPolls({ on, conversation }: Pick<AssistantView, 'on' | 'conversation'>): PollsHere {
  const home = useContext(HomeContext)
  const [read] = useState(chatPollReader)
  const polls = useMemo(() => read(conversation), [read, conversation])
  // Sent, and not in the view yet: a view of the other Machine takes a second.
  const [going, setGoing] = useState<readonly Going[]>([])
  const mine = useMemo(() => conversation.filter((message) => message.who === 'you'), [conversation])
  const under = going.filter(({ text, before }) => !mine.some((message) => message.text === text && !before.includes(message.id)))
  if (under.length < going.length) setGoing(under)
  const waiting = mine.filter((message) => message.waiting === true)
  const queue = JSON.stringify([...waiting, ...under].map(({ text }) => text))
  const queued = useMemo(() => JSON.parse(queue) as string[], [queue])

  useEffect(() => {
    settlePolls(CHAT_POLLS, known(polls, conversation))
  }, [polls, conversation])
  // One that got no answer: its poll is open again. Told by the chat and the draft alone, so it is after a restart too.
  const sent = usePollDrafts(sentOf)
  useLayoutEffect(() => {
    for (const text of JSON.parse(sent) as string[]) {
      const at = conversation.findLastIndex((message) => message.who === 'you' && message.text === text)
      if (at >= 0 && !queued.includes(text) && fateOf(conversation, at) === 'failed') answerCameBack(CHAT_POLLS, text, (anchor) => polls.get(anchor)?.state.kind === 'chat')
    }
  }, [sent, queued, conversation, polls])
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
  const now = useCallback(() => {
    const newest = useAssistant.getState().view?.conversation ?? latest.current
    return known(read(newest), newest)
  }, [read])
  // The chat of the other Machine comes with its secrets hidden: the answer is known by the text it shows there.
  const there = worksOn(home) !== null
  const send = useCallback<NonNullable<PollsHere['send']>>(
    async (text) => {
      const shown = there ? redactSecrets(text) : text
      const newest = useAssistant.getState().view?.conversation ?? latest.current
      const one = { text: shown, before: newest.filter((message) => message.who === 'you' && message.text === shown).map(({ id }) => id) }
      setGoing((was) => [...was, one])
      const result = await sendAnswers(text)
      if (result.ok) return { ok: true, value: { text: shown } }
      setGoing((was) => was.filter((each) => each !== one))
      return result
    },
    [there],
  )
  const refusal = sendHeld(on, home)
  return useMemo(() => ({ polls, now, session: CHAT_POLLS, sessionId: CHAT_POLLS, refusal, queued, send }), [polls, now, refusal, queued, send])
}
