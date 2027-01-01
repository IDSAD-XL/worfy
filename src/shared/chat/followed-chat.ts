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
//   person sent during a turn at a later place than the stream; the log keeps the place it has. One that was missed stands
//   where the file has it, before the first `delta` of the block it stands before;
// - the end of a turn, which the file of Codex holds for a turn that failed or was interrupted, is the same by the way it ended;
// - an event of a Subagent is missed when its task is not in that state at that place. Its end is taken wherever the file has it;
// - what was heard since the last follow has no hole. What only the file has there (a hook, a notice) is not shown, as
//   the window does not show it;
// - what was missed goes where a hole is (`holes`): after what was heard before it, before what was heard since;
// - nothing missed goes above what is older. When the read begins after a hole, or inside it, the chat begins with what was
//   read, and the older events go: a chat that begins later is right, one with a gap or in a wrong order is not. So they do
//   when another conversation began (`/clear`) and its file was read.
//
// A client keeps so many events (Keep.events). What goes then is the beginning of the chat as it is shown, never of one source
// alone: what only the file told would vanish from the middle with it, or what only the stream told. So the two are joined
// first, the joined chat loses its oldest events, and of `file` only what it shares with the rest stays. When that took events heard
// since the last follow, a read may end before the rest begins (`cut`): then it is left out, for nobody knows what is between.
//
// Not told apart: a message missed while away and one with the same words sent right after. They show as one until the file
// that was read holds what the agent said between them. A message sent during a turn is written only when the agent
// takes it: one missed right before the follow may come after the two reads of that call, so read on from the cursor once
// more when the turn ends. A message that was heard, with no word of the agent heard before the hole after it, goes with the
// older events until the file holds it. The end of a turn heard between two holes may stand one turn off until the file holds
// it, which that of Claude never does. An answer that a read begins with shows no row, for its call went with the older events;
// when the read holds nothing else, the chat is empty until more comes. And one order is wrong and stays so: a person sent the
// same words twice, the link was lost before each of the two, and the next read begins right there. The words then stand once,
// with what the agent did after them, above what is older. A read that begins earlier, or on from the cursor, has it right.
//
// The join costs one walk over the log and the file, as they are in a real Session: call it once for a frame, not for each event.
import type { AgentEvent } from '../agent/events'
import { identity, typed } from './past-and-live'
import { EMPTY_LOG, holdsRequest, logAfter, type Keep, type SessionLog, type SubagentSteps, type TimedEvent } from './session-log'

export interface FollowedChat {
  /** What was heard, and before the last of `holes` what the chat held at the last follow. */
  log: SessionLog
  /**
   * The places in the whole Session (as SessionLog.first counts) before which something may be missing: that of the first event
   * heard since each follow. The last one is of the last follow; an older one goes once the file told what is there.
   */
  holes: readonly number[]
  /** The end of the file as it was read, one piece without a hole. */
  file: readonly AgentEvent[]
  /** The file was read since the last follow. Until then the log holds all that `file` told. */
  read: boolean
  /** The place in the whole Session where another conversation began, whose file was not read yet; null: none did. */
  begins: number | null
  /** Of what was heard since the last follow the oldest went: a read tells of this chat only when it has an event of the log. */
  cut: boolean
}

export const EMPTY_CHAT: FollowedChat = { log: EMPTY_LOG, holes: [], file: [], read: false, begins: null, cut: false }

/** So much of Keep.events stays when more came: the join is then done once for many events, and not with each. */
const STAYS = 0.8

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

/** What the person or the agent said or did: what is sure to be of the conversation. */
const isSaid = (event: AgentEvent): boolean => hasId(event) || typed(event) !== null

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
  const { events: held, first, holes } = joined(chat)
  const events = withoutUnfinished(held)
  const steps: SubagentSteps | undefined = chat.log.steps && Object.fromEntries(Object.entries(chat.log.steps).map(([id, list]) => [id, withoutUnfinished(list)]))
  const hole = first + events.length
  return { ...chat, log: { ...chat.log, events, first, ...(steps === undefined ? {} : { steps }) }, holes: [...holes.filter((each) => each < hole), hole], read: false, cut: false }
}

/**
 * An event came live, or with the answer of `agent.requests`. After a `renamed` one the chat goes on under the new id. When
 * another conversation began with it (`/clear`), its file is another one: a read asked for before is not given to chatRead.
 */
export function chatHeard(chat: FollowedChat, event: TimedEvent, keep: Keep): FollowedChat {
  if (event.type === 'renamed' && event.newConversation === true) {
    const settled = chatFollowed(chat)
    return { ...settled, file: [], begins: settled.log.first + settled.log.events.length }
  }
  if (holdsRequest(chat.log, event) || (hasId(event) && chat.log.events.some((each) => repeats(event, each)))) return chat
  const log = logAfter(chat.log, event, { ...keep, events: Infinity })
  const next = { ...chat, log }
  return log.events === chat.log.events || log.events.length <= keep.events ? next : shortened(next, Math.floor(keep.events * STAYS))
}

/** The last `most` events of the chat. */
function shortened(chat: FollowedChat, most: number): FollowedChat {
  const { events: all, first: from, holes: open, last } = joined(chat)
  const gone = Math.max(0, all.length - most)
  const [events, first] = [all.slice(gone), from + gone]
  const holes = open.filter((hole) => hole >= first)
  return { ...chat, log: { ...chat.log, events, first }, holes, file: chat.file.slice(sharedFrom(events, chat.file)), read: false, cut: chat.cut || (gone > 0 && (last === null || last < first)) }
}

/** The file was read: its end (`end`), or on from the cursor of the last read (`cursor`). */
export function chatRead(chat: FollowedChat, events: readonly AgentEvent[], from: 'end' | 'cursor', keep: Keep): FollowedChat {
  const all = from === 'end' ? events : [...chat.file, ...events]
  const reaches = !chat.cut || exactPlaces(chat.log.events, all).some((place) => place >= 0)
  const file = !reaches ? [] : all.length > keep.events ? all.slice(all.length - keep.events) : all
  if (chat.begins === null || events.length === 0) return { ...chat, file, read: true }
  const older = Math.max(0, chat.begins - chat.log.first)
  return { ...chat, log: { ...chat.log, events: chat.log.events.slice(older), first: chat.log.first + older }, file, read: true, begins: null }
}

/**
 * The chat begins where the file that was read does: what was heard before that goes. For a client that begins anew with the end
 * of the file though it heard the chat all the time: it reads the file above that end later, and the log must not hold it too.
 */
export function chatFromFile(chat: FollowedChat): FollowedChat {
  const { log, file } = chat
  const begins = exactPlaces(log.events, file).find((place) => place >= 0) ?? 0
  return begins === 0 ? chat : { ...chat, log: { ...log, events: log.events.slice(begins), first: log.first + begins } }
}

/** The events of the chat in the order of the conversation, each once, and the place of the first in the whole Session, as in a SessionLog. */
export function chatEvents(chat: FollowedChat): Pick<SessionLog, 'events' | 'first'> {
  const { events, first } = joined(chat)
  return { events, first }
}

const NOWHERE = -1
/** In the log already, at a place that tells nothing: before that of an event the file has earlier. */
const ELSEWHERE = -2

/** chatEvents, and the holes the file told nothing of. `last`: where that of the last follow is now. */
function joined({ log, holes: every, file, read }: FollowedChat): Pick<SessionLog, 'events' | 'first'> & { holes: readonly number[]; last: number | null } {
  const asHeard = { events: log.events, first: log.first, holes: every, last: every.at(-1) ?? null }
  if (!read || file.length === 0) return asHeard
  let { events: known, first } = log
  // Before the first event kept there is no hole: what is missed there is older than all of the log.
  let holes = every.map((hole) => hole - first).filter((hole) => hole > 0 && hole <= known.length)
  /** So many events were heard since the last follow. */
  let since = every.length === 0 ? null : Math.max(0, first + known.length - every.at(-1)!)
  let places = exactPlaces(known, file)
  const waiting: AgentEvent[] = []
  /** The events before `place` go, but for a request the person has not answered. */
  const beginAt = (place: number): void => {
    const answered = new Set(known.flatMap((event) => (event.type === 'permission_resolved' || event.type === 'question_resolved' ? [event.requestId] : [])))
    waiting.push(...known.slice(0, place).filter((event) => (event.type === 'permission_request' || event.type === 'question_request') && !answered.has(event.requestId)))
    first += place
    leaveOut((each) => each < place)
  }
  const leaveOut = (goes: (place: number) => boolean): void => {
    const moved: number[] = []
    let count = 0
    known.forEach((_, place) => {
      moved.push(count)
      if (!goes(place)) count += 1
    })
    moved.push(count)
    if (since !== null) since = count - moved[Math.max(0, known.length - since)]!
    known = known.filter((_, place) => !goes(place))
    holes = holes.map((hole) => moved[hole]!).filter((hole) => hole > 0)
    places = places.map((place) => (place < 0 ? place : moved[place]!))
  }
  const firstPlace = (): number => places.find((place) => place >= 0) ?? known.length

  // The read begins after a hole or inside it when it holds nothing the agent said before it.
  if (file.some(hasId)) {
    const said = known.findIndex(hasId)
    const uncovered = said < 0 ? undefined : holes.findLast((hole) => said < hole && firstPlace() >= hole)
    if (uncovered !== undefined) beginAt(uncovered)
  }
  const early = placeEnds(places, known, holes, file, true)
  if (early.size > 0) leaveOut((place) => early.has(place))
  const doubtful = placePrompts(places, known, holes, file)
  if (doubtful.size > 0) leaveOut((place) => doubtful.has(place))
  if (file.some(isSaid)) {
    const found = firstPlace()
    const uncovered = holes.findLast((hole) => hole <= found)
    if (uncovered !== undefined) beginAt(uncovered)
  } else if (holes.length > 0) return asHeard
  const ends = placeEnds(places, known, holes, file)
  if (ends.size > 0) leaveOut((place) => ends.has(place))

  const missed = missedAt(known, holes, places, file)
  if (waiting.length > 0) missed.set(0, [...(missed.get(0) ?? []), ...waiting])
  const start = first - (missed.get(0)?.length ?? 0)
  const last = places.reduce((most, place) => Math.max(most, place), NOWHERE)
  const left: number[] = []
  const events: AgentEvent[] = []
  let newest: number | null = null
  for (let place = 0; place <= known.length; place += 1) {
    events.push(...(missed.get(place) ?? []))
    if (since !== null && place === known.length - since) newest = start + events.length
    if (last < place && (place === 0 || holes.includes(place))) left.push(start + events.length)
    if (place < known.length) events.push(known[place]!)
  }
  return { events, first: start, holes: left, last: newest }
}

/** Where that part of `file` begins which `known` holds too, to its end: by the events with an id, and the prompts right before the first of them. */
function sharedFrom(known: readonly AgentEvent[], file: readonly AgentEvent[]): number {
  const places = exactPlaces(known, file)
  const found = places.findIndex((place) => place >= 0)
  let from = found < 0 ? file.length : found
  let place = found < 0 ? known.length : places[found]!
  for (let at = from - 1; at >= 0 && !hasId(file[at]!); at -= 1) {
    const words = typed(file[at]!)
    if (words === null) continue
    place = known.slice(0, place).findLastIndex((event) => typed(event) === words)
    if (place < 0) break
    from = at
  }
  return from
}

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
    const place = hasId(event) ? byId.get(identity(event) as string)?.find((index) => repeats(event, known[index]!)) : undefined
    if (place === undefined) return NOWHERE
    if (place <= last) return ELSEWHERE
    last = place
    return place
  })
}

/**
 * Finds the prompts of the file in `known`, each the next one of the same words. One heard after a hole is none the agent
 * answered in it (isLater), and one that stands after words of the agent the file does not hold yet is a later one. The places
 * of those that may be several of the file (isDoubtful) are the answer: they go, the file holds them.
 */
function placePrompts(places: number[], known: readonly AgentEvent[], holes: readonly number[], file: readonly AgentEvent[]): ReadonlySet<number> {
  // For each event of the file: the place of the next one with an id that the log has, whether it misses one before that, and
  // whether the same words come again before that.
  const next: number[] = []
  const missesOne: boolean[] = []
  const again: boolean[] = []
  const words = new Set<string>()
  for (let at = file.length - 1, place = known.length, misses = false; at >= 0; at -= 1) {
    next[at] = place
    missesOne[at] = misses
    const said = typed(file[at]!)
    again[at] = said !== null && words.has(said)
    if (said !== null) words.add(said)
    if (places[at]! >= 0) {
      words.clear()
      ;[place, misses] = [places[at]!, false]
    } else if (places[at] === NOWHERE && hasId(file[at]!)) misses = true
  }
  /** Whether the prompt at `place` was heard after a hole that holds the answer to the one at `at` of the file: it is a later one. */
  const isLater = (at: number, place: number, before: number): boolean =>
    missesOne[at]! && !holes.some((hole) => hole > place && hole <= next[at]!) && holesIn(holes, before, place).length > 0
  const doubtful = new Set<number>()
  /** Whether the prompt at `place`, heard between two holes, may as well be the next one of the file with the same words. */
  const isDoubtful = (at: number, place: number, before: number): boolean =>
    again[at]! && holes.some((hole) => hole > place && hole <= next[at]!) && holesIn(holes, before, place).length > 0
  // For each place of the log, and the end: the first event with an id there or after it.
  const idFrom: number[] = []
  for (let index = known.length, left = known.length; index >= 0; index -= 1) {
    if (index < known.length && hasId(known[index]!)) left = index
    idFrom[index] = left
  }
  const byWords = new Map<string, number[]>()
  for (let index = known.length - 1; index >= 0; index -= 1) {
    const words = typed(known[index]!)
    if (words === null) continue
    const list = byWords.get(words)
    if (list === undefined) byWords.set(words, [index])
    else list.push(index)
  }

  let before = NOWHERE
  let lowest = NOWHERE
  let said = false
  // Before the first event with an id both have, from that event back, and from the end with none: the read may begin anywhere,
  // after an older prompt of the same words.
  const found = places.findIndex((place) => place >= 0)
  const shared = found < 0 ? file.length : found
  const passed = new Map<string, number>()
  // One the file has after words of the agent the log lacks may be another one.
  const lacking = file.findIndex(hasId)
  for (let at = 0; at < shared; at += 1) again[at] = lacking >= 0 && lacking < at
  for (let at = shared - 1, upTo = places[shared] ?? idFrom[0]!; at >= 0; at -= 1) {
    const words = typed(file[at]!)
    const alike = words === null ? undefined : byWords.get(words)
    if (words === null || alike === undefined) continue
    let each = passed.get(words) ?? 0
    while (each < alike.length && (alike[each]! >= upTo || isLater(at, alike[each]!, NOWHERE))) each += 1
    passed.set(words, each + 1)
    if (each >= alike.length) continue
    lowest = Math.max(lowest, alike[each]!)
    if (isDoubtful(at, alike[each]!, NOWHERE)) doubtful.add(alike[each]!)
    else places[at] = upTo = alike[each]!
  }
  file.forEach((event, at) => {
    if (places[at]! >= 0) {
      // A prompt the log holds from before the part that was read is not in it, but for one sent while the call ran whose answer
      // that part begins with: the file has it after the answer.
      if (before === NOWHERE && !said) {
        const calledAt = event.type === 'tool_result' ? known.findIndex((each) => each.type === 'tool_use' && each.id === event.toolUseId) : places[at]!
        lowest = Math.max(lowest, calledAt < 0 ? (holes.findLast((hole) => hole <= places[at]!) ?? 0) - 1 : calledAt)
      }
      before = places[at]!
      said ||= hasId(event)
      return
    }
    said ||= hasId(event)
    const words = typed(event)
    const alike = words === null ? undefined : byWords.get(words)
    if (alike === undefined || at < shared) return
    while (alike.length > 0 && alike.at(-1)! <= lowest) alike.pop()
    const place = alike.at(-1)
    const until = Math.min(idFrom[before + 1]!, next[at]!)
    if (place === undefined || place >= until || isLater(at, place, before)) return
    lowest = place
    if (isDoubtful(at, place, before)) doubtful.add(place)
    else places[at] = place > before ? place : ELSEWHERE
  })
  return doubtful
}

/**
 * Where what the file holds later than `run`, or not yet, begins between the places `after` and `upTo`: the next words or call,
 * or a message sent during the turn. When the agent went on in `run`, that was in a hole: a message heard before it is older.
 */
function laterThan(run: readonly AgentEvent[], known: readonly AgentEvent[], holes: readonly number[], after: number, upTo = known.length): number {
  const hole = after === NOWHERE || !run.some(hasId) ? 0 : (holes.find((each) => each > after) ?? upTo)
  let later = after + 1
  while (later < upTo && !hasId(known[later]!) && (later < hole || typed(known[later]!) === null)) later += 1
  return later
}

/** An end of a turn, a state of a Subagent, a hook or a notice: it has no id of its own, and still may tell a place. */
const isMark = (event: AgentEvent): boolean => event.type === 'result' || event.type === 'subagent' || likeness(event) !== null

/**
 * Whether two such events may be one. Codex tells how long a turn took, but for one that ended with an `error` of its own.
 */
function mayBeOne(one: AgentEvent, other: AgentEvent): boolean {
  if (one.type === 'subagent') return other.type === 'subagent' && identity(one) === identity(other)
  const like = likeness(one)
  if (like !== null) return like === likeness(other)
  return one.type === 'result' && other.type === 'result' && one.subtype === other.subtype && one.interrupted === other.interrupted && (one.durationMs === other.durationMs || one.durationMs === 0 || other.durationMs === 0)
}

/** The holes between the places `after` and `upTo` of the log. Before the first event both have, the log is missing all there is. */
const holesIn = (holes: readonly number[], after: number, upTo: number): readonly number[] => (after === NOWHERE ? [0] : holes.filter((hole) => hole > after && hole <= upTo))

/**
 * Finds the ends of turns and the states of Subagents of the file in `known`, between two events both have. What the log misses
 * there stands in a hole: an end heard before all holes comes before it in the file too, one heard after them, after. The places
 * of ends of turns that go are the answer, for the file holds them: one heard between two holes that may be several of the file,
 * and one an older read laid a message too early.
 * `sure`: only those heard right after an event both have, and the one that took as long; they tell a place to the prompts too.
 */
function placeEnds(places: number[], known: readonly AgentEvent[], holes: readonly number[], file: readonly AgentEvent[], sure = false): ReadonlySet<number> {
  const gone = new Set<number>()
  let written: { at: number; missed: number }[] = []
  let missed = 0
  let lastMissed = NOWHERE
  let after = NOWHERE
  let begun = 0
  /** Ends heard at a hole where the file, read past it, has none, though it holds each one of the kind: it may have them after `from`. */
  const early: { place: number; from: number }[] = []
  /** Whether the end at `place`, `at` in the file, stands before a message the file has before it. */
  const isBeforeItsTurn = (place: number, at: number, upTo: number): boolean => {
    const has = (from: number, to: number, words: string): boolean => known.slice(from, to).some((event) => typed(event) === words)
    return file.slice(begun, at).some((event) => {
      const words = typed(event)
      return words !== null && !has(after + 1, place, words) && has(place + 1, upTo, words)
    })
  }
  const between = (upTo: number, from?: number): void => {
    const within = holesIn(holes, after, upTo)
    if (written.length === 0) {
      if (from === undefined || after === NOWHERE || within.length === 0) return
      for (let place = after + 1; place < upTo; place += 1) {
        const event = known[place]!
        if (event.type === 'result' && (event.isError || event.interrupted)) early.push({ place, from })
      }
      return
    }
    const [first, last] = [within[0] ?? upTo, within.at(-1) ?? upTo]
    const heard: number[] = []
    for (let place = after + 1; place < upTo; place += 1) if (isMark(known[place]!)) heard.push(place)
    /** What of the file may be the one at `place`, in the order of what was found already. */
    const alike = (place: number): typeof written => {
      const from = written.findLastIndex(({ at }) => places[at]! >= 0 && places[at]! < place)
      const upTo = written.findIndex(({ at }) => places[at]! > place)
      return written.slice(from + 1, upTo < 0 ? written.length : upTo).filter(({ at }) => places[at]! < 0 && mayBeOne(file[at]!, known[place]!))
    }
    const take = (place: number, end: { at: number } | undefined): void => {
      if (end !== undefined) places[end.at] = place
    }
    const isAside = (place: number): boolean => likeness(known[place]!) !== null
    for (const place of heard) if (place < first && !isAside(place)) take(place, alike(place).find((end) => end.missed === 0))
    if (sure) {
      const took = (event: AgentEvent): number => (event.type === 'result' ? event.durationMs : 0)
      for (const place of heard) {
        const found = took(known[place]!) === 0 ? [] : alike(place).filter((end) => took(file[end.at]!) === took(known[place]!))
        if (found.length !== 1) continue
        if (place >= first && isBeforeItsTurn(place, found[0]!.at, from === undefined ? known.length : upTo)) gone.add(place)
        else take(place, found[0])
      }
      return
    }
    for (const place of heard.toReversed()) if (place >= last && !isAside(place)) take(place, alike(place).findLast((end) => end.at > lastMissed))
    for (const place of heard) {
      if (place < first || place >= last) continue
      const found = alike(place)
      if (found.length > 1 && known[place]!.type === 'result') gone.add(place)
      else if (found.length === 1) take(place, found[0])
    }
  }
  file.forEach((event, at) => {
    const place = places[at]!
    if (place >= 0) {
      between(place, at)
      ;[written, missed, after, begun] = [[], 0, place, at + 1]
    } else if (isMark(event)) written.push({ at, missed })
    else if (place === NOWHERE && isSaid(event)) {
      lastMissed = at
      if (hasId(event)) missed += 1
    }
  })
  between(laterThan(file, known, holes, after))
  if (!sure) for (const { place, from } of early) if (file.some((event, at) => at > from && places[at] === NOWHERE && mayBeOne(known[place]!, event))) gone.add(place)
  return gone
}

/** What of `file` the log misses, by the place in `known` it goes before (`known.length`: the end). */
function missedAt(known: readonly AgentEvent[], holes: readonly number[], places: readonly number[], file: readonly AgentEvent[]): Map<number, AgentEvent[]> {
  const tasks = new Map<string, { place: number; phase: string }[]>()
  known.forEach((event, place) => {
    if (event.type !== 'subagent') return
    const told = tasks.get(event.taskId)
    if (told === undefined) tasks.set(event.taskId, [{ place, phase: event.phase }])
    else told.push({ place, phase: event.phase })
  })
  const called = new Set(known.flatMap((event) => (event.type === 'tool_use' ? [event.id] : [])))
  /** Whether the log does not tell what `event` tells of its task, for a place before `place`. */
  const isNews = (event: Extract<AgentEvent, { type: 'subagent' }>, place: number, inHole: boolean): boolean => {
    const told = tasks.get(event.taskId) ?? []
    const later = told.findIndex((each) => each.place >= place)
    const before = told[later < 0 ? told.length - 1 : later - 1]
    if (before?.phase === event.phase || (later >= 0 && told[later]!.phase === event.phase)) return false
    // With no hole there, only the end of one that stands as working: the file names it when the agent takes it.
    if (!inHole && (event.phase !== 'finished' || (before === undefined && !called.has(event.toolUseId ?? '')))) return false
    told.splice(later < 0 ? told.length : later, 0, { place: place - 0.5, phase: event.phase })
    tasks.set(event.taskId, told)
    return true
  }

  const missed = new Map<number, AgentEvent[]>()
  const put = (place: number, events: readonly AgentEvent[]): void => {
    if (events.length > 0) missed.set(place, [...(missed.get(place) ?? []), ...events])
  }
  /** The events `run` of the file, none of them in the log, between the places `after` and `upTo` of it. */
  const lay = (run: readonly AgentEvent[], after: number, upTo: number): void => {
    if (run.length === 0) return
    const within = holesIn(holes, after, upTo)
    const [from, hole] = [within[0], within.at(-1)]
    const own = run.map((event) => isSaid(event) || (event.type === 'result' && hole !== undefined) || (event.type === 'subagent' && isNews(event, hole ?? after + 1, hole !== undefined)))
    // No hole: it was missed in one before `after`, and written later. All that was heard after `after` is later than it.
    if (from === undefined || hole === undefined) return put(after + 1, run.filter((_, at) => own[at]))
    // A hook or a notice is missed only where words or a call are missed too: the stream may tell it at another place.
    const lastOwn = own.lastIndexOf(true)
    if (lastOwn < 0 && after !== NOWHERE) return
    const alike = new Map<string, number[]>()
    for (let index = upTo - 1; index > after; index -= 1) {
      const like = likeness(known[index]!)
      if (like === null) continue
      const same = alike.get(like)
      if (same === undefined) alike.set(like, [index])
      else same.push(index)
    }
    const left = run.filter((event, at) => {
      if (own[at]) return true
      const like = likeness(event)
      if (like === null) return event.type !== 'subagent'
      const same = alike.get(like)
      if (same === undefined || same.length === 0 || (same.at(-1)! >= hole && at <= lastOwn)) return true
      same.pop()
      return false
    })
    // Of two holes, the rest of the turn was missed in the first, before an end of it that was heard; the next turns in the last.
    const turn = left.findIndex((event) => typed(event) !== null)
    const rest = turn < 0 ? left.length : turn
    put(from, left.slice(0, rest))
    put(hole, left.slice(rest))
  }
  let run: AgentEvent[] = []
  let after = NOWHERE
  file.forEach((event, at) => {
    const place = places[at]!
    if (place === NOWHERE) run.push(event)
    if (place < 0) return
    lay(run, after, laterThan(run, known, holes, after, place))
    run = []
    after = place
  })
  lay(run, after, laterThan(run, known, holes, after))
  return missed
}

/** What a hook or a notice is alike by, null for any other event; the file and the stream may differ in the rest of it. */
function likeness(event: AgentEvent): string | null {
  if (event.type === 'notice' && event.kind !== 'user') return `notice:${event.kind}:${event.text}`
  return event.type === 'hook' ? `hook:${event.hookEvent}:${event.hookName}` : null
}
