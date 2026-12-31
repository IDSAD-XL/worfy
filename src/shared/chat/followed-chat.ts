// The chat of one Session as a client keeps it that hears the Session only while it is connected: the phone app
// (worfy-mobile ticket 25). Two sources tell of one conversation, and each has a hole: the events heard since `agent.follow`
// lack what came before it, the transcript file is written a little after them. The steps of that call
// (src/shared/ipc/agent.ts, agentFollow) are the functions here:
//
// - chatFollowed: `agent.follow` answered, at the first opening of the chat and after each new connection;
// - chatHeard: an event of `agent.event`, or a request `agent.requests` brought;
// - chatRead: a read of `claudeHome.transcript`, of its end (`back`) or on from the cursor of the last read.
//
// chatEvents joins the two: the events in the order of the conversation, each once, for foldTranscript (fold.ts). It joins
// them anew each time, so what a later event or read tells mends the order. Pure: no clock, no timer, no connection.
//
// A window of worfy hears a Session from its start and shows its own events in place of the part of the file they cover
// (past-and-live.ts). A client that was away has holes in what it heard, so here the file is laid into the log event by event:
//
// - an event with an id of its own is the same in both (repeats), and tells where the read stands in the log;
// - a prompt has none: it is the same by its text, between the events with ids around it. The file may keep a message the
//   person sent during a turn at a later place than the stream; the log keeps the place it has;
// - what was heard since the last follow has no hole. What only the file has there — a hook, a notice — is not shown, as
//   the window does not show it;
// - what was missed goes where the hole is: after what was heard before, before what was heard since the follow.
//
// Not told apart: a message missed while away and one with the same words sent right after. They show as one until the file
// that was read holds what the agent said between them. And a message sent during a turn is written only when the agent
// takes it: one missed right before the follow may come after the two reads of that call, so read on from the cursor once
// more when the turn ends.
import type { AgentEvent } from '../agent/events'
import { identity, typed } from './past-and-live'
import { EMPTY_LOG, holdsRequest, logAfter, type Keep, type SessionLog, type SubagentSteps, type TimedEvent } from './session-log'

export interface FollowedChat {
  /** What was heard, and before `heardFrom` what the chat held at the last follow. */
  log: SessionLog
  /** The place in the whole Session (as SessionLog.first counts) of the first event heard since the last follow. */
  heardFrom: number
  /** The end of the file as it was read, one piece without a hole. */
  file: readonly AgentEvent[]
}

export const EMPTY_CHAT: FollowedChat = { log: EMPTY_LOG, heardFrom: 0, file: [] }

/**
 * Whether two events are one, by what only one event carries. The blocks of one answer share its message id, so their text
 * tells them apart. The task of a Subagent tells nothing: a Codex one gets many under one id.
 */
function repeats(event: AgentEvent, other: AgentEvent): boolean {
  if (event.type !== other.type || !hasId(event) || identity(event) !== identity(other)) return false
  return !('text' in event) || !('text' in other) || event.text === other.text
}

/** An event of the Session's own thread that carries such an id; the file read here holds no thread of a Subagent. */
const hasId = (event: AgentEvent): boolean =>
  (event.type === 'tool_use' || event.type === 'tool_result' || ((event.type === 'text' || event.type === 'thinking') && event.messageId !== '')) && event.parentToolUseId === null

/** `events` without the blocks still being written: the deltas no whole block and no end of the turn came after. */
function withoutUnfinished(events: readonly AgentEvent[]): readonly AgentEvent[] {
  const open = new Map<string, number[]>()
  events.forEach((event, index) => {
    if (event.type === 'delta') open.set(event.kind, [...(open.get(event.kind) ?? []), index])
    else if (event.type === 'text' ? !event.synthetic : event.type === 'thinking') open.delete(event.type)
    else if (event.type === 'result' || (event.type === 'state' && event.state === 'error')) open.clear()
  })
  const gone = new Set([...open.values()].flat())
  return gone.size === 0 ? events : events.filter((_, index) => !gone.has(index))
}

/** `agent.follow` answered: the text being written comes again from its beginning, and a hole may lie before the next event. */
export function chatFollowed(chat: FollowedChat): FollowedChat {
  const { events: held, first } = chatEvents(chat)
  const events = withoutUnfinished(held)
  const steps: SubagentSteps | undefined = chat.log.steps && Object.fromEntries(Object.entries(chat.log.steps).map(([id, list]) => [id, withoutUnfinished(list)]))
  return { ...chat, log: { ...chat.log, events, first, ...(steps === undefined ? {} : { steps }) }, heardFrom: first + events.length }
}

/**
 * An event came live, or with the answer of `agent.requests`. After a `renamed` one the chat goes on under the new id. When
 * another conversation began with it (`/clear`), its file is another one: the read of its end leaves the old conversation.
 */
export function chatHeard(chat: FollowedChat, event: TimedEvent, keep: Keep): FollowedChat {
  if (event.type === 'renamed' && event.newConversation === true) return { ...chatFollowed(chat), file: [] }
  if (holdsRequest(chat.log, event) || chat.log.events.some((each) => repeats(event, each))) return chat
  return { ...chat, log: logAfter(chat.log, event, keep) }
}

/** The file was read: its end (`end`), or on from the cursor of the last read (`cursor`). */
export function chatRead(chat: FollowedChat, events: readonly AgentEvent[], from: 'end' | 'cursor', keep: Keep): FollowedChat {
  const file = from === 'end' ? events : [...chat.file, ...events]
  return { ...chat, file: file.length > keep.events ? file.slice(file.length - keep.events) : file }
}

/** The events of the chat in the order of the conversation, each once, and the place of the first in the whole Session, as in a SessionLog. */
export function chatEvents({ log, heardFrom, file }: FollowedChat): Pick<SessionLog, 'events' | 'first'> {
  if (file.length === 0) return log
  let { events: known, first } = log
  let heardAt = Math.min(known.length, Math.max(0, heardFrom - first))
  // More was missed than was read: with nothing in common, what was held before the follow stands before a hole nothing fills.
  if (known.slice(0, heardAt).some(hasId) && file.some(hasId) && !exactPlaces(known, file).some((place) => place >= 0 && place < heardAt)) {
    known = known.slice(heardAt)
    first += heardAt
    heardAt = 0
  }
  const missed = missedAt(known, heardAt, file)
  const events = known.flatMap((event, index) => [...(missed.get(index) ?? []), event]).concat(missed.get(known.length) ?? [])
  return { events, first: first - (missed.get(0)?.length ?? 0) }
}

const NOWHERE = -1
/** In the log already, at a place that tells nothing: before that of an event the file has earlier. */
const ELSEWHERE = -2

/** For each event of the file with an id of its own: its place in `known`; the places grow. */
function exactPlaces(known: readonly AgentEvent[], file: readonly AgentEvent[]): number[] {
  const byId = new Map<string, number[]>()
  known.forEach((event, index) => {
    if (!hasId(event)) return
    const id = identity(event) as string
    const places = byId.get(id)
    if (places === undefined) byId.set(id, [index])
    else places.push(index)
  })
  let last = NOWHERE
  return file.map((event) => {
    const place = hasId(event) ? byId.get(identity(event) as string)?.find((index) => repeats(event, known[index] as AgentEvent)) : undefined
    if (place === undefined) return NOWHERE
    if (place <= last) return ELSEWHERE
    last = place
    return place
  })
}

/**
 * What of `file` the log misses, by the place in `known` it goes before (`known.length`: the end). `known` holds what was
 * heard since the follow from `heardAt` on.
 */
function missedAt(known: readonly AgentEvent[], heardAt: number, file: readonly AgentEvent[]): Map<number, AgentEvent[]> {
  const places = exactPlaces(known, file)
  // For each event of the file: the place of the next one with an id that the log has, and whether it misses one before that.
  const next: number[] = []
  const missesOne: boolean[] = []
  for (let at = file.length - 1, place = known.length, misses = false; at >= 0; at -= 1) {
    next[at] = place
    missesOne[at] = misses
    if (places[at]! >= 0) [place, misses] = [places[at]!, false]
    else if (places[at] === NOWHERE && hasId(file[at]!)) misses = true
  }

  // The prompts, each with the next one of the same words. One heard since the follow is none the agent answered in the hole,
  // and one that stands after words of the agent the file does not hold yet is a later one.
  const newer = (after: number, upTo: number): number => (after === NOWHERE && upTo < known.length ? upTo : known.findIndex((event, index) => index > after && (index === upTo || hasId(event))))
  let before = NOWHERE
  let lowest = NOWHERE
  file.forEach((event, at) => {
    if (places[at]! >= 0) {
      // A prompt the log holds from before the part that was read is not in it, but for one sent while the call ran whose answer
      // that part begins with: the file has it after the answer.
      if (before === NOWHERE && !file.slice(0, at).some(hasId)) {
        const calledAt = event.type === 'tool_result' ? known.findIndex((each) => each.type === 'tool_use' && each.id === event.toolUseId) : NOWHERE
        lowest = Math.max(lowest, calledAt === NOWHERE ? places[at]! : calledAt)
      }
      before = places[at]!
      return
    }
    const words = typed(event)
    if (words === null) return
    const until = newer(before, next[at]!)
    const place = known.findIndex((each, index) => index > lowest && (until < 0 || index < until) && (index < heardAt || before >= heardAt || !missesOne[at]) && typed(each) === words)
    if (place < 0) return
    lowest = place
    places[at] = place > before ? place : ELSEWHERE
  })

  const missed = new Map<number, AgentEvent[]>()
  const put = (place: number, events: readonly AgentEvent[]): void => {
    if (events.length > 0) missed.set(place, [...(missed.get(place) ?? []), ...events])
  }
  /** The events `run` of the file, none of them in the log, between the places `after` and `upTo` of it. */
  const lay = (run: readonly AgentEvent[], after: number, upTo: number): void => {
    // A hook or a notice is missed only where words or a call are missed too: the stream may tell it at another place.
    if (after !== NOWHERE && !run.some((event) => hasId(event) || typed(event) !== null)) return
    const hole = after === NOWHERE ? 0 : after < heardAt && heardAt <= upTo ? heardAt : upTo
    const alike = known.slice(after + 1, upTo).map((event, index) => ({ event, heard: after + 1 + index >= heardAt }))
    const lastOwn = run.findLastIndex((event) => hasId(event) || typed(event) !== null)
    const left = run.filter((event, at) => {
      if (hasId(event) || typed(event) !== null) return true
      const same = alike.findIndex((each) => (!each.heard || at > lastOwn) && likeness(each.event) === likeness(event))
      if (same >= 0) alike.splice(same, 1)
      return same < 0
    })
    // The rest of a turn whose end was heard goes before that end, the next turns after it.
    const turn = left.findIndex((event) => typed(event) !== null)
    const rest = turn < 0 ? left.length : turn
    const end = known.findIndex((event, index) => index > after && index < hole && event.type === 'result')
    put(end < 0 ? hole : end, left.slice(0, rest))
    put(hole, left.slice(rest))
  }
  let run: AgentEvent[] = []
  let after = NOWHERE
  file.forEach((event, at) => {
    const place = places[at]!
    if (place === NOWHERE) run.push(event)
    if (place < 0) return
    lay(run, after, place)
    run = []
    after = place
  })
  // The file ends here: words the log holds after this place, and the file does not yet, are later than all of `run`.
  const later = known.findIndex((event, index) => index > after && (hasId(event) || typed(event) !== null))
  lay(run, after, later < 0 ? known.length : later)
  return missed
}

/** What an event without an id of its own is alike by; the file and the stream may differ in the rest of it. */
function likeness(event: AgentEvent): string {
  if (event.type === 'notice') return `notice:${event.kind}:${event.text}`
  if (event.type === 'hook') return `hook:${event.hookEvent}:${event.hookName}`
  return identity(event) ?? event.type
}
