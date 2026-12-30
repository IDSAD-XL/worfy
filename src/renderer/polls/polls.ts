// How the chat of a Session hands its polls to the rows of the Transcript (worfy-live-blocks ticket 02). Without this
// context — a Subagent, a Codex Session, any text outside a chat — a round of questions stays the text it is.
import { createContext, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { typedText } from '../../shared/agent/attachments'
import type { AgentEvent } from '../../shared/agent/events'
import { onQueuedMessageRemoved } from '../session/queue-removals'
import { answerCameBack, noteLivePolls, settlePolls } from './poll-store'
import { pollReader, type Polls } from './read-polls'

export interface PollsHere {
  polls: Polls
  /** The polls with what came since the last render: an answer from elsewhere may be there already. */
  now: () => Polls
  /** The Session the drafts are kept under (quoteKey). */
  session: string
  /** The live Session the answer goes to; null: none runs. */
  sessionId: string | null
  /** Why nothing can be answered here; null: it can. */
  refusal: string | null
  /** The messages in the queue of the live Session, as main has them; null: not known, or none runs, so a message may still go. */
  queued: readonly string[] | null
  /** Sends the answers where the poll is no Session's: the chat of the Assistant. Absent: `agent.send`. */
  send?: (text: string) => Promise<{ ok: true; value: { text: string } } | { ok: false; error: string }>
}

export const PollsContext = createContext<PollsHere | null>(null)

interface PollsOptions extends Pick<PollsHere, 'sessionId' | 'refusal'> {
  events: readonly AgentEvent[]
  /** The events as they are now, not as of the last render; absent: `events`. */
  latest?: () => readonly AgentEvent[]
  /** The events begin where the Session does. */
  whole: boolean
  /** Null: the Session has no polls. */
  session: string | null
  queued?: readonly string[] | null | undefined
}

/** The polls of the Session `events` belong to; null for one that has none. */
export function usePolls({ events, latest, whole, session, sessionId, refusal, queued = null }: PollsOptions): PollsHere | null {
  const [read] = useState(pollReader)
  const polls = useMemo(() => (session === null ? null : read(events, whole)), [read, events, whole, session])
  const fresh = useRef({ events: () => events, whole, polls })
  useLayoutEffect(() => {
    fresh.current = { events: latest ?? (() => events), whole, polls }
  })
  const now = useCallback(() => read(fresh.current.events(), fresh.current.whole), [read])
  useEffect(() => {
    if (session !== null && sessionId !== null) noteLivePolls(sessionId, session)
  }, [session, sessionId])
  useEffect(() => {
    if (session !== null && polls !== null) settlePolls(session, polls)
  }, [session, polls])
  // An empty queue is no proof that the message will not come (Start now, a relaunch): only the person's own removal is.
  useEffect(() => {
    if (session === null || sessionId === null) return
    return onQueuedMessageRemoved((from, text) => {
      if (from === sessionId) answerCameBack(session, typedText(text), (anchor) => fresh.current.polls?.get(anchor)?.state.kind === 'chat')
    })
  }, [session, sessionId])
  return useMemo(() => (polls === null || session === null ? null : { polls, now, session, sessionId, refusal, queued }), [polls, now, session, sessionId, refusal, queued])
}
