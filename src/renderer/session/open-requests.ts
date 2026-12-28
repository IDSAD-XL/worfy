// What a live Session waits for from the user, from its events in this window (store.ts): the
// permission requests and the questions (worfy-ui ticket 17) not resolved yet. The Session's state
// says `needs_permission` for both; the Node's badges (canvas/badges/NeedsPermission.tsx,
// WaitsForAnswer.tsx) tell them apart by this. A window that opened or reloaded after a request
// arrived has not seen it: useWaitingRequests then asks main for the open ones (worfy-product-session
// ticket 30), so the card is drawn and the counts are right. A background task of the Session can wait for
// an answer while the Session itself is `idle`, so the window asks once on mounting too, whatever the state
// (worfy-polish ticket 147) and whatever it holds: it may have seen the later of two requests only (ticket 518).
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { loadOpenRequests, useSessionLog } from './store'

export type QuestionRequestEvent = Extract<AgentEvent, { type: 'question_request' }>

export interface OpenRequests {
  /** Open permission requests. */
  permissions: number
  /** Open questions, oldest first. */
  questions: QuestionRequestEvent[]
}

export function openRequests(events: readonly AgentEvent[]): OpenRequests {
  const resolved = new Set<string>()
  for (const event of events) if (event.type === 'permission_resolved' || event.type === 'question_resolved') resolved.add(event.requestId)
  let permissions = 0
  const questions: QuestionRequestEvent[] = []
  for (const event of events) {
    if (event.type === 'permission_request' && !resolved.has(event.requestId)) permissions += 1
    else if (event.type === 'question_request' && !resolved.has(event.requestId)) questions.push(event)
  }
  return { permissions, questions }
}

/** The open requests of a live Session; none for null. */
export function useOpenRequests(sessionId: string | null): OpenRequests {
  const { events } = useSessionLog(sessionId)
  return useMemo(() => openRequests(events), [events])
}

/** The open requests, and why the Session waits for an answer with no request this window can draw. */
export interface WaitingRequests extends OpenRequests {
  /** `needs_permission`, and main gave no open request either: no card can be drawn, Interrupt still refuses it. */
  unseen: boolean
  /** `needs_permission`, and main did not answer what is asked: it is being asked again (worfy-polish ticket 518). */
  unread: boolean
}

/**
 * How long a Session stays at `needs_permission` with none of its requests in this window before main is
 * asked for them. A request answered here is resolved a moment before main's `state` event leaves
 * `needs_permission`: in between the window holds no open request, and that is no request it missed.
 */
export const ASK_OPEN_REQUESTS_AFTER_MS = 250

/** How long after each refusal main is asked again; the last one goes on. */
export const ASK_AGAIN_AFTER_MS = [1000, 2000, 5000, 10_000] as const

/** What a view says in place of the card while main does not answer what the Session asks. */
export const REQUEST_UNREAD = 'worfy could not read what the Session asks, so there are no buttons yet. It is trying again.'

/**
 * Asks main for the open requests of a Session after `wait` ms (0: at once), and again while main does not answer: `told` hears of
 * each try whether it did. Answers the function that stops it; an answer that comes after it still brings its requests.
 */
export function askOpenRequests(sessionId: string, wait: number, told: (answered: boolean) => void): () => void {
  let live = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = (refusals: number): void => {
    void loadOpenRequests(sessionId).then((answered) => {
      if (!live) return
      if (!answered) timer = setTimeout(() => ask(refusals + 1), ASK_AGAIN_AFTER_MS[Math.min(refusals, ASK_AGAIN_AFTER_MS.length - 1)])
      told(answered)
    })
  }
  if (wait === 0) ask(0)
  else timer = setTimeout(() => ask(0), wait)
  return () => {
    live = false
    clearTimeout(timer)
  }
}

/**
 * The open requests of a live Session in state `state`. Asks main for them once each time it opens, in any state but
 * `closed` and whatever this window holds: a background task's request leaves the Session `idle` (worfy-polish ticket
 * 147), and a window that loaded between two requests has the later one only (ticket 518). While the Session stands at
 * `needs_permission` and this window holds none of its requests it asks again, once per such stretch, after
 * ASK_OPEN_REQUESTS_AFTER_MS (worfy-product-session ticket 30): the Session would wait for an answer with no card to give
 * it. `unseen` and `unread` hold from main's answer, or its refusal, to the end of the stretch; a new one starts without.
 */
export function useWaitingRequests(sessionId: string | null, state: string | null): WaitingRequests {
  const requests = useOpenRequests(sessionId)
  const missing = sessionId !== null && state === 'needs_permission' && requests.permissions === 0 && requests.questions.length === 0
  // Whether main answered in this stretch; null before it did or refused.
  const [answered, setAnswered] = useState<boolean | null>(null)
  /** The ask on opening is under way: a stretch it meets waits for that one. */
  const opening = useRef(false)
  const inStretch = useRef(false)
  // A closed Session has no live requests, and main refuses to be asked about it.
  const asks = sessionId !== null && state !== 'closed'
  useEffect(() => {
    if (sessionId === null || !asks) return
    opening.current = true
    const stop = askOpenRequests(sessionId, ASK_OPEN_REQUESTS_AFTER_MS, (did) => {
      opening.current = !did
      if (inStretch.current) setAnswered(did)
    })
    return () => {
      opening.current = false
      stop()
    }
  }, [sessionId, asks])
  useEffect(() => {
    if (sessionId === null || !missing) return
    inStretch.current = true
    const stop = opening.current ? null : askOpenRequests(sessionId, ASK_OPEN_REQUESTS_AFTER_MS, setAnswered)
    return () => {
      inStretch.current = false
      stop?.()
      // The stretch is over: the next one is not unseen until main has answered again.
      setAnswered(null)
    }
  }, [sessionId, missing])
  return { ...requests, unseen: missing && answered === true, unread: missing && answered === false }
}
