// «Move to background» in the chat of a Session worfy runs (worfy-polish ticket 205): a foreground command or Subagent
// holds the turn, and with it every message that waits. Once it has run SHOW_AFTER_MS the action stands on its row
// (Transcript.tsx), in the line «Waiting to send» (QuoteComments.tsx) and at the first message of the queue
// (QueuedMessages.tsx, composer/Queue.tsx); they take it from MoveToBackgroundContext. `agent.moveToBackground` asks the
// Session's agent; what it refuses is a toast. No Session that runs elsewhere and no Vendor without the capability has it.
import { createContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AgentEvent } from '../../shared/agent/events'
import { failureReason } from '../../shared/ipc/channels'
import { AGENT_TOOLS } from '../../shared/transcript/subagents'
import { invoke, readableReason } from '../ipc'
import { showToast } from '../toast/toasts'
import { useCapabilities } from './useCapabilities'

/** How long a call runs in the foreground before it can be moved, ms. */
export const SHOW_AFTER_MS = 5000

export interface MoveToBackground {
  /** The running foreground calls that can be moved now, by tool_use id. */
  ids: ReadonlySet<string>
  /** Why a press does nothing here (a read-only screen of a Linked machine); null: it works. */
  refusal: string | null
  /** Moves one call; null: every one of them. */
  move: (toolUseId: string | null) => void
}

/** What can be moved in the chat drawn now; null: nothing, and no action is drawn. */
export const MoveToBackgroundContext = createContext<MoveToBackground | null>(null)

export interface ForegroundCall {
  id: string
  /** When it began to run, ms since the epoch: the call, or the answer that let it run; null: unknown. */
  at: number | null
}

const later = (a: number | null, b: number | null): number | null => (a === null || b === null ? (a ?? b) : Math.max(a, b))

/**
 * The calls of the main thread that run in the foreground now, newest first: Bash or a Subagent, with no result yet and
 * no open permission request. `events`: the events of the transcript before the live ones, then the live ones, from
 * `liveFrom`. Only the turn that runs is read: the live events end a turn with `result`, start one with `init`, and a
 * Session that is not in a turn says so; a transcript file has neither, there the user's message starts one.
 */
export function foregroundCalls(events: readonly AgentEvent[], liveFrom: number): ForegroundCall[] {
  const calls: ForegroundCall[] = []
  const ended = new Set<string>()
  /** Answered permission requests, by request, and when; the calls whose request is open or was answered, by call. */
  const answered = new Map<string, number | null>()
  const asked = new Map<string, { open: boolean; at: number | null }>()
  let prompted = false
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!
    // A message sent in this turn's events, or a turn just sent: the turns of the file are over.
    if (index < liveFrom && prompted) break
    switch (event.type) {
      case 'result':
      case 'init':
        return calls
      case 'state':
        if (event.state !== 'busy' && event.state !== 'needs_permission') return calls
        break
      case 'notice':
        if (event.kind === 'user') prompted = true
        break
      case 'tool_result':
        ended.add(event.toolUseId)
        break
      case 'permission_resolved':
        answered.set(event.requestId, event.at ?? null)
        break
      case 'permission_request':
        if (event.toolUseId !== null) asked.set(event.toolUseId, { open: !answered.has(event.requestId), at: answered.get(event.requestId) ?? null })
        break
      case 'tool_use': {
        if (event.parentToolUseId !== null || ended.has(event.id) || (event.name !== 'Bash' && !AGENT_TOOLS.has(event.name))) break
        const request = asked.get(event.id)
        if (request?.open !== true) calls.push({ id: event.id, at: later(event.at ?? null, request?.at ?? null) })
        break
      }
      default:
        break
    }
  }
  return calls
}

/** How long until `call` has run SHOW_AFTER_MS, by this Machine's clock: a clock of the Project's Machine that is off delays it by no more. */
const waitOf = (call: ForegroundCall): number => (call.at === null ? 0 : Math.min(SHOW_AFTER_MS, Math.max(0, call.at + SHOW_AFTER_MS - Date.now())))

const NONE: readonly ForegroundCall[] = []

function refuse(reason: string): void {
  showToast({ kind: 'error', key: 'move-to-background', text: reason, testId: 'move-to-background-toast' })
}

/**
 * What can be moved to the background in the chat of the live Session `sessionId`. `busy`: it is in a turn; `events`,
 * `liveFrom`: as foregroundCalls takes them; `refusal`: why nothing can be changed on this screen.
 */
export function useMoveToBackground({
  sessionId,
  busy,
  events,
  liveFrom,
  refusal,
}: {
  sessionId: string | null
  busy: boolean
  events: readonly AgentEvent[]
  liveFrom: number
  refusal: string | null
}): MoveToBackground | null {
  const able = useCapabilities(sessionId).capabilities?.moveToBackground === true
  // The same list while the same calls run, whatever other events come: the timers below go on.
  const found = useMemo(() => JSON.stringify(able && busy ? foregroundCalls(events, liveFrom) : NONE), [able, busy, events, liveFrom])
  const calls = useMemo(() => JSON.parse(found) as ForegroundCall[], [found])
  const [ripe, setRipe] = useState<readonly string[]>([])
  useEffect(() => {
    const timers = calls.map((call) => setTimeout(() => setRipe((now) => [...now.filter((id) => id !== call.id && calls.some((each) => each.id === id)), call.id]), waitOf(call)))
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [calls])
  // Moved, and its result not here yet: not offered again.
  const [moved, setMoved] = useState<readonly string[]>([])
  const moving = useRef(false)
  const offered = JSON.stringify(calls.map((call) => call.id).filter((id) => ripe.includes(id) && !moved.includes(id)))
  return useMemo(() => {
    const ids = JSON.parse(offered) as string[]
    if (ids.length === 0 || sessionId === null) return null
    const move = (toolUseId: string | null) => {
      if (refusal !== null || moving.current) return
      moving.current = true
      void invoke('agent.moveToBackground', { sessionId, toolUseId }).then((result) => {
        moving.current = false
        if (!result.ok) refuse(`Move to background did not go through: ${readableReason(failureReason('agent.moveToBackground', result.error))}`)
        else if (result.value.refused !== null) refuse(result.value.refused)
        else setMoved((now) => [...now, ...(toolUseId === null ? ids : [toolUseId])])
      })
    }
    return { ids: new Set(ids), refusal, move }
  }, [offered, sessionId, refusal])
}
