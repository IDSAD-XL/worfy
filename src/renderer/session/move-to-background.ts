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
  /** Moves one call; null: every one that runs. */
  move: (toolUseId: string | null) => void
}

/** What can be moved in the chat drawn now; null: nothing, and no action is drawn. */
export const MoveToBackgroundContext = createContext<MoveToBackground | null>(null)

export interface ForegroundCall {
  id: string
  /** When it began to run, ms since the epoch: the call, or the answer that let it run; null: unknown. */
  at: number | null
}

/** The later and the earlier of two times, where an unknown one says nothing. */
const later = (a: number | null, b: number | null): number | null => (a === null || b === null ? (a ?? b) : Math.max(a, b))
const earlier = (a: number | null, b: number | null): number | null => (a === null || b === null ? (a ?? b) : Math.min(a, b))

/**
 * Where the events of the turn that runs begin. The live events, from `liveFrom`, end a turn with `result` and start one
 * with `init`, and a Session that is not in a turn says so; a transcript file has neither, there the user's message starts one.
 */
function turnStart(events: readonly AgentEvent[], liveFrom: number): number {
  let prompted = false
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!
    // A message sent in this turn's events, or a turn just sent: the turns of the file are over.
    if (index < liveFrom && prompted) return index + 1
    if (event.type === 'result' || event.type === 'init') return index + 1
    if (event.type === 'state' && event.state !== 'busy' && event.state !== 'needs_permission') return index + 1
    if (event.type === 'notice' && event.kind === 'user') prompted = true
  }
  return 0
}

/**
 * The calls of the main thread that run in the foreground now, oldest first: Bash or a Subagent, with no result yet.
 * `events`: the events of the transcript before the live ones, then the live ones, from `liveFrom`.
 * Claude Code runs the calls of one answer in their order, and only some of them together: a call behind one with no result
 * has not begun, unless its task says it has (`subagent` started, as of every Subagent). Nor has one that waits for a
 * permission answer.
 */
export function foregroundCalls(events: readonly AgentEvent[], liveFrom: number): ForegroundCall[] {
  /** The main thread's calls with no result yet, in their order. */
  const open = new Map<string, { at: number | null; movable: boolean }>()
  /** Permission requests by call, and the answers given, by request, and when; the tasks begun, by call, and when. */
  const requests = new Map<string, string>()
  const answered = new Map<string, number | null>()
  const begun = new Map<string, number | null>()
  for (const event of events.slice(turnStart(events, liveFrom))) {
    switch (event.type) {
      case 'tool_use':
        // One that starts in the background answers at once and is no foreground call.
        if (event.parentToolUseId === null) open.set(event.id, { at: event.at ?? null, movable: (event.name === 'Bash' || AGENT_TOOLS.has(event.name)) && (event.input as { run_in_background?: unknown } | null)?.run_in_background !== true })
        break
      case 'tool_result': {
        // The calls behind it wait no longer for it.
        let behind = false
        for (const [id, call] of open) {
          if (id === event.toolUseId) behind = true
          else if (behind) call.at = later(call.at, event.at ?? null)
        }
        open.delete(event.toolUseId)
        break
      }
      case 'permission_request':
        if (event.toolUseId !== null) requests.set(event.toolUseId, event.requestId)
        break
      case 'permission_resolved':
        answered.set(event.requestId, event.at ?? null)
        break
      case 'subagent':
        if (event.phase === 'started' && event.toolUseId !== null && event.isBackgrounded !== true) begun.set(event.toolUseId, event.at ?? null)
        break
      default:
        break
    }
  }
  const calls: ForegroundCall[] = []
  let first = true
  for (const [id, call] of open) {
    const request = requests.get(id)
    const waits = request !== undefined && !answered.has(request)
    if (call.movable && !waits && (first || begun.has(id))) {
      // One that ran beside others may have the time of their end in call.at: its task began before that.
      const start = earlier(first ? call.at : null, begun.get(id) ?? null)
      calls.push({ id, at: later(start, request === undefined ? null : (answered.get(request) ?? null)) })
    }
    first = false
  }
  return calls
}

const keyOf = (call: ForegroundCall): string => `${call.at}:${call.id}`

/** How long until `call` has run SHOW_AFTER_MS, by this Machine's clock: a clock of the Project's Machine that is off delays it by no more. */
const waitOf = (call: ForegroundCall): number => (call.at === null ? 0 : Math.min(SHOW_AFTER_MS, Math.max(0, call.at + SHOW_AFTER_MS - Date.now())))

const NONE: readonly ForegroundCall[] = []

/** How long a press waits for main's answer before another press is taken, ms. */
const ANSWER_MS = 10_000

/** Asks main to move one call; null: moved. */
async function moveCall(sessionId: string, toolUseId: string): Promise<string | null> {
  const result = await invoke('agent.moveToBackground', { sessionId, toolUseId })
  return result.ok ? result.value.refused : `Move to background did not go through: ${readableReason(failureReason('agent.moveToBackground', result.error))}`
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
  // By call and the time it began: one that stopped to wait and goes on counts anew.
  const [ripe, setRipe] = useState<readonly string[]>([])
  useEffect(() => {
    const timers = calls.map((call) => setTimeout(() => setRipe((now) => [...now.filter((key) => key !== keyOf(call) && calls.some((each) => keyOf(each) === key)), keyOf(call)]), waitOf(call)))
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [calls])
  // Moved, as main said of each, and its result not here yet: not offered again.
  const [moved, setMoved] = useState<readonly string[]>([])
  const pressed = useRef<{ sessionId: string; until: number } | null>(null)
  const running = JSON.stringify(calls.map((call) => call.id).filter((id) => !moved.includes(id)))
  const offered = JSON.stringify(calls.filter((call) => ripe.includes(keyOf(call)) && !moved.includes(call.id)).map((call) => call.id))
  return useMemo(() => {
    const ids = JSON.parse(offered) as string[]
    if (ids.length === 0 || sessionId === null) return null
    const move = (toolUseId: string | null) => {
      if (refusal !== null || (pressed.current?.sessionId === sessionId && Date.now() < pressed.current.until)) return
      const press = { sessionId, until: Date.now() + ANSWER_MS }
      pressed.current = press
      void (async () => {
        const refusals: string[] = []
        let any = false
        // One by one: only for a request with an id does the agent say whether anything was moved.
        for (const id of toolUseId === null ? (JSON.parse(running) as string[]) : [toolUseId]) {
          const reason = await moveCall(sessionId, id)
          if (reason === null) {
            any = true
            setMoved((now) => [...now, id])
          } else refusals.push(reason)
        }
        if (pressed.current === press) pressed.current = null
        if (!any && refusals[0] !== undefined) showToast({ kind: 'error', key: 'move-to-background', text: refusals[0], testId: 'move-to-background-toast' })
      })()
    }
    return { ids: new Set(ids), refusal, move }
  }, [offered, running, sessionId, refusal])
}
