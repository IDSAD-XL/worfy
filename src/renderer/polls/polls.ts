// How the chat of a Session hands its polls to the rows of the Transcript (worfy-live-blocks ticket 02). Without this
// context — a Subagent, a Codex Session, any text outside a chat — a round of questions stays the text it is.
import { createContext, useMemo, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { pollReader, type Polls } from './read-polls'

export interface PollsHere {
  polls: Polls
  /** The Session the drafts are kept under. */
  session: string
  /** The live Session the answer goes to; null: none runs. */
  sessionId: string | null
  /** Why nothing can be answered here; null: it can. */
  refusal: string | null
}

export const PollsContext = createContext<PollsHere | null>(null)

/** The polls of the Session `events` belong to; null for one that has none (`session` null). `whole`: the events begin where it does. */
export function usePolls({ events, whole, session, sessionId, refusal }: Omit<PollsHere, 'polls' | 'session'> & { events: readonly AgentEvent[]; whole: boolean; session: string | null }): PollsHere | null {
  const [read] = useState(pollReader)
  const polls = useMemo(() => (session === null ? null : read(events, whole)), [read, events, whole, session])
  return useMemo(() => (polls === null || session === null ? null : { polls, session, sessionId, refusal }), [polls, session, sessionId, refusal])
}
