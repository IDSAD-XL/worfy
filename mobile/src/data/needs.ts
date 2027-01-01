// What the person answers on the phone to a thing that waits for them: a permission or a question of an agent, which is read and
// answered here, and a Ticket or a thing that stands still, whose way to the computer is asks.ts. No React Native here:
// use-needs.ts gives it to a page.
//
// An answer is held on the phone for four seconds, and Undo takes it back without a word to the computer. Then the phone reads
// what the Session waits for once more: one that somebody else answered meanwhile is said as such, and only one that still
// waits is answered. The computer decides at the end: it takes the first answer and says to the other that it did not count.
//
// An answer goes out once at most. When its word did not come back, nobody knows whether it arrived: the page says so, takes no
// other press, and each new connection asks the computer once what waits, whatever page is open. Only a request that still waits
// then can be answered again, and by the person, never by the phone itself. What is no request cannot be asked for: there the person
// looks at the computer or in the chat, and says that they want to answer again. A press the computer took is done once its list has
// the thing no more, and until then nobody knows that either.
//
// That a thing is missing in a list says nothing by itself: the list may have come before its Asks were read, or have only the
// first of many. Nothing is over, and nothing the person has sent or typed goes, by such a list (`listed`).
//
// All of it is in memory only, and what is of a computer goes with its link: after Forget, and when the computer removes the phone.
import { z } from 'zod'
import { type OpenRequestEvent, openRequestEvent } from '../../../src/shared/agent/events'
import { picksToSend, type QuestionPick } from '../../../src/shared/agent/questions'
import type { AskKind } from '../../../src/shared/asks/asks'
import type { HomeAsk } from '../../../src/shared/home/read'
import { agentAnswerQuestion, agentPermission, agentRequests } from '../../../src/shared/ipc/agent'
import { type Computers, NotConnected } from '../link/computers'
import { Unanswered } from '../link/connection'
import { ContractError, MaybeDone, Refused, type Transport } from '../link/transport'

/** How long an answer can be taken back. */
export const HOLD_MS = 4_000
/** An answer that is on its way for longer is not sent: iOS put the app to sleep in the middle of it, and the person has gone on since. */
export const LATE_MS = 15_000

/** A Session of a computer. */
export interface SessionPlace {
  computer: string
  session: string
}
/** One request of it. */
export interface NeedPlace extends SessionPlace {
  request: string
}
/**
 * A thing that waits and is no request of a Session. `mark`: what it asks and since when, for worfy gives the next question of a
 * Ticket, and the next error of a Session, the id of the one before.
 */
export interface AskPlace {
  computer: string
  project: string
  ask: string
  mark: string
}

/** One request that waits. `request`: null for a kind of a newer worfy, which this app cannot show. */
export interface Need {
  id: string
  request: OpenRequestEvent | null
}

/** `id`: of an option of a permission. */
export type Answer = { kind: 'option'; id: string } | { kind: 'picks'; picks: readonly QuestionPick[] } | { kind: 'decline' }

/** What became of an answer. `words`: the answer as the person gave it. `note`: what they have to know beside that it went. */
export type Reply =
  | { state: 'held' | 'sending'; words: string }
  | { state: 'sent'; words: string; note?: string }
  /** The computer took it, and no list has shown yet that it is done. */
  | { state: 'taken'; words: string; problem: string }
  /** Somebody else answered first, or the request was withdrawn. */
  | { state: 'already'; words: string }
  /** `failed`: it did not count, and the request can be answered again. `unknown`: nobody knows whether it arrived. */
  | { state: 'failed' | 'unknown'; words: string; problem: string }

/** What became of every answer given since the app was started, by keyOf. */
export type Replies = ReadonlyMap<string, Reply>
/** The id of a computer has no space, and a Session has always an id: the empty place says that it is no request. */
export const keyOf = (place: NeedPlace | AskPlace): string => ('request' in place ? [place.computer, place.session, place.request] : [place.computer, '', place.project, place.ask, place.mark]).join(' ')
export const replyIn = (replies: Replies, place: NeedPlace | AskPlace): Reply | undefined => replies.get(keyOf(place))

/** The place of `ask`, which is no request. One whose answer was not recorded for a day may be answered again. */
export function askPlace(computer: string, project: string, ask: HomeAsk): AskPlace {
  return { computer, project, ask: ask.id, mark: `${ask.since ?? ''} ${ask.known && ask.sent?.state === 'not-recorded' ? 'again ' : ''}${ask.text}` }
}

/**
 * Where each kind of thing that waits is answered: on its own page here (`answer`, `ticket`, `resume`), in its chat, or on the
 * computer. `row`: worfy sends only how many there are (`counts` of a Project), so it has a row and no page. A kind that is new in
 * worfy does not compile without its place here.
 */
export const PAGES: Readonly<Record<AskKind, 'answer' | 'ticket' | 'resume' | 'chat' | 'computer' | 'row'>> = {
  'session-question': 'answer',
  permission: 'answer',
  'run-cut-off': 'resume',
  'run-failed': 'resume',
  'session-error': 'resume',
  'session-cut-off': 'resume',
  'side-effects': 'resume',
  // `schedules.resume` is not open to a Linked machine.
  'schedule-paused': 'computer',
  ticket: 'ticket',
  'product-session': 'chat',
  'pull-requests': 'row',
  'schedule-accept': 'row',
  checks: 'row',
}

/** Where a thing that waits is answered. A permission or a question has a request; without one it is a `poll`, which its chat takes. */
export function waitsOn(ask: HomeAsk): { kind: 'request'; session: string; request: string } | { kind: 'ticket' | 'resume' | 'poll' | 'other' } {
  if (!ask.known) return { kind: 'other' }
  const page = PAGES[ask.kind]
  if (page === 'answer' && ask.target.kind === 'session') {
    const { sessionId, requestId } = ask.target
    if (requestId !== undefined) return { kind: 'request', session: sessionId, request: requestId }
    return { kind: ask.kind === 'session-question' ? 'poll' : 'other' }
  }
  return { kind: page === 'ticket' || page === 'resume' ? page : page === 'chat' ? 'poll' : 'other' }
}
/** The place of the answer to `ask`, of whatever kind. */
export function placeOf(computer: string, project: string, ask: HomeAsk): NeedPlace | AskPlace {
  const waits = waitsOn(ask)
  return waits.kind === 'request' ? { computer, session: waits.session, request: waits.request } : askPlace(computer, project, ask)
}

const requestsRead = { ...agentRequests, output: z.object({ requests: z.array(z.unknown()) }) }
const strange = z.object({ requestId: z.string().min(1) })

/** What a Session waits for, in its order. One that this app does not know takes none of the others along; one without an id cannot be asked for. */
export async function needsOf(transport: Transport, computer: string, session: string): Promise<Need[]> {
  const { requests } = await transport.call(computer, requestsRead, { sessionId: session })
  return requests.flatMap((each): Need[] => {
    const known = openRequestEvent.safeParse(each)
    if (known.success) return [{ id: known.data.requestId, request: known.data }]
    const other = strange.safeParse(each)
    return other.success ? [{ id: other.data.requestId, request: null }] : []
  })
}

/**
 * The computer does not run the Session any more, so nothing waits in it. It says so with an id of the Session, which no person knows
 * and which may be a newer one than the phone has: these words are never shown.
 */
export const isClosed = (error: unknown, session: string): boolean => error instanceof Refused && (error.message.includes(session) || /\bSession \S+ is closed$/.test(error.message))
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** One request as the computer says now. `refused`: it did not say, and why; `unread`: the same, for want of a connection or of words this app knows. */
export type RequestRead = { is: 'waits'; request: OpenRequestEvent | null } | { is: 'over' | 'closed' } | { is: 'refused' | 'unread'; problem: string }

/** `heard`: told what else the Session waits for. */
export async function readRequest(transport: Transport, { computer, session, request }: NeedPlace, heard: (needs: readonly Need[]) => void = () => undefined): Promise<RequestRead> {
  try {
    const all = await needsOf(transport, computer, session)
    heard(all)
    const one = all.find(({ id }) => id === request)
    return one === undefined ? { is: 'over' } : { is: 'waits', request: one.request }
  } catch (error) {
    if (!isClosed(error, session)) return { is: error instanceof Refused ? 'refused' : 'unread', problem: reasonOf(error) }
    heard([])
    return { is: 'closed' }
  }
}

/** Why a request can be answered no more; null while it can. `listed`: the list of the computer has it. `old`: that list is not the newest one, or not whole. */
export function endOf(read: RequestRead | null, listed: boolean, old: boolean): 'over' | 'closed' | null {
  if (read?.is === 'over' || read?.is === 'closed') return read.is
  return read?.is === 'refused' && !listed && !old ? 'over' : null
}

/** The longest piece of a text that is drawn as one: iOS leaves one of many thousand letters empty. */
const PIECE = 2_000
/** So many pieces of a text stand on a page at first: one of a hundred thousand letters is slow to come. */
const FIRST = 5

/** A long text in pieces, cut at the ends of its lines, and inside a line that is longer than a piece. */
export function pieces(text: string): string[] {
  const all: string[] = []
  let piece: string | null = null
  const end = (): void => {
    if (piece !== null) all.push(piece)
    piece = null
  }
  for (const whole of text.split('\n')) {
    let line = whole
    if (piece !== null && piece.length + 1 + line.length <= PIECE) {
      piece += `\n${line}`
      continue
    }
    end()
    while (line.length > PIECE) {
      // Never between the two halves of one letter.
      const at = /[\ud800-\udbff]/.test(line[PIECE - 1]!) ? PIECE - 1 : PIECE
      all.push(line.slice(0, at))
      line = line.slice(at)
    }
    piece = line
  }
  end()
  return all
}

/** What stands on a page of a long text, in pieces: all of it when it is opened (`whole`), else its beginning. `left`: how many letters are hidden. */
export function shownOf(text: string, whole: boolean): { some: string[]; left: number } {
  const all = pieces(text)
  const some = whole ? all : all.slice(0, FIRST)
  return { some, left: all.slice(some.length).reduce((sum, piece) => sum + piece.length, 0) }
}

const UNKNOWN = 'The connection was lost while your answer was on its way. The phone does not know whether it arrived, and does not send it twice.'
const GONE = 'It does not wait any more. The connection was lost while your answer was on its way, so the phone cannot say whether it was yours that counted: the chat shows it.'
const LEFT = 'It does not wait any more. The connection was lost while your answer was on its way, so the phone cannot say whether it was yours that did it.'

/** The computer took it and says that it did not do it: these words stand as they are. */
export class NotDone extends Error {
  override readonly name = 'NotDone'
}
/** How an answer goes to the computer. */
export interface Way {
  /** Whether the thing still waits, asked just before. Throws when the phone cannot know. */
  waits(): Promise<boolean>
  /** `counts` is false when somebody else was faster. `taken`: the computer took it, and these words say that it is not seen to be done. */
  tell(): Promise<{ counts: boolean; note?: string; taken?: string }>
  /** How the person is told to do it again: "Answer again", "Press again". */
  again: string
  /** Where it shows whether an answer arrived that nobody knew of. */
  look: string
}

export function createNeeds({
  transport,
  computers,
  nameOf,
  awake = () => undefined,
  hold = HOLD_MS,
}: {
  transport: Transport
  computers: Pick<Computers, 'get' | 'subscribe'>
  /** The name of a computer. */
  nameOf: (computer: string) => string
  /**
   * Asks iOS to let the app work on while an answer is under way, also when the person leaves it: `true` with each new answer, for
   * the time iOS gave for the one before may be over, and `false` once none is under way.
   */
  awake?: (on: boolean) => void
  hold?: number
}) {
  let replies: Replies = new Map()
  /** What is held: how it is sent at once, and the timer that does it otherwise. */
  const held = new Map<string, { send: () => void; timer: ReturnType<typeof setTimeout> }>()
  const drafts = new Map<string, readonly QuestionPick[]>()
  /** The `epoch` of the connection over which was asked for an answer that is unknown. */
  const asked = new Map<string, number>()
  /** The things that are no requests and that are over, as a list has said. */
  const gone = new Set<string>()
  const listeners = new Set<() => void>()
  let working = false

  const tell = (): void => {
    for (const listener of listeners) listener()
  }
  function set(key: string, reply: Reply | null): void {
    const next = new Map(replies)
    if (reply === null) next.delete(key)
    else next.set(key, reply)
    replies = next
    if (reply?.state === 'sent' || reply?.state === 'already') drafts.delete(key)
    const works = [...replies.values()].some(({ state }) => state === 'held' || state === 'sending')
    if (reply?.state === 'held' || (working && !works)) awake(works)
    working = works
    tell()
  }

  const stillWaits = (place: NeedPlace): string => `${nameOf(place.computer)} still waits: your answer did not arrive. Answer again.`
  function notSent(computer: string, error: unknown, again: string): string {
    if (error instanceof NotDone) return error.message
    if (error instanceof NotConnected || error instanceof Unanswered) return `Not sent: ${nameOf(computer)} is not connected. ${again} once it is.`
    return `Not sent: ${reasonOf(error)}`
  }

  /** The way of an answer to a request. An ended Session waits for nothing. */
  function wayOf({ computer, session: sessionId, request: requestId }: NeedPlace, answer: Answer): Way {
    const unlessClosed = async <T>(ask: Promise<T>, closed: T): Promise<T> => {
      try {
        return await ask
      } catch (error) {
        if (isClosed(error, sessionId)) return closed
        throw error
      }
    }
    const told = async (): Promise<{ counts: boolean }> => {
      const { answered } =
        answer.kind === 'option'
          ? await transport.call(computer, agentPermission, { sessionId, requestId, decision: answer.id })
          : await transport.call(computer, agentAnswerQuestion, { sessionId, requestId, answers: answer.kind === 'picks' ? picksToSend(answer.picks) : null })
      return { counts: answered }
    }
    return {
      waits: () => unlessClosed(needsOf(transport, computer, sessionId).then((all) => all.some(({ id }) => id === requestId)), false),
      tell: () => unlessClosed(told(), { counts: false }),
      again: 'Answer again',
      look: '',
    }
  }

  async function send(place: NeedPlace | AskPlace, way: Way, words: string): Promise<void> {
    const { computer } = place
    const key = keyOf(place)
    const began = Date.now()
    held.delete(key)
    const sending: Reply = { state: 'sending', words }
    set(key, sending)
    /** Nothing once the computer is forgotten: its answers went with it. */
    const end = (reply: Reply): void => {
      if (replies.get(key) === sending) set(key, reply)
    }
    try {
      if (!(await way.waits())) return end({ state: 'already', words })
      if (Date.now() - began > LATE_MS) return end({ state: 'failed', words, problem: 'Not sent in time. It still waits for you.' })
    } catch (error) {
      return end({ state: 'failed', words, problem: notSent(computer, error, way.again) })
    }
    if (replies.get(key) !== sending) return
    try {
      const { counts, note, taken } = await way.tell()
      if (taken !== undefined) return end({ state: 'taken', words, problem: taken })
      end(!counts ? { state: 'already', words } : note === undefined ? { state: 'sent', words } : { state: 'sent', words, note })
    } catch (error) {
      if (!(error instanceof MaybeDone || error instanceof ContractError)) return end({ state: 'failed', words, problem: notSent(computer, error, way.again) })
      asked.delete(key)
      end({ state: 'unknown', words, problem: way.look === '' ? UNKNOWN : `${UNKNOWN} ${way.look}` })
      // Now when the connection holds, else over the next one.
      look()
    }
  }

  /** What the links say now: whose answers go, and whom to ask for those that are unknown. */
  function look(): void {
    const links = computers.get()
    // Without the Keychain nobody knows who is linked; an app that is back asks the person first.
    if (!links.loaded || links.error !== '' || links.found) return
    const linked = new Set(links.computers.map(({ id }) => id))
    for (const key of new Set([...replies.keys(), ...drafts.keys()])) if (!linked.has(key.slice(0, key.indexOf(' ')))) forget(key)
    for (const { id, state, access, epoch } of links.computers) if (state === 'on' && access !== null && access !== 'off') ask(id, epoch)
  }

  function forget(key: string): void {
    clearTimeout(held.get(key)?.timer)
    held.delete(key)
    drafts.delete(key)
    asked.delete(key)
    gone.delete(key)
    set(key, null)
  }

  /** Asks each Session of `computer` with an answer that is unknown what it waits for, once over a connection. */
  function ask(computer: string, epoch: number): void {
    const sessions = new Set<string>()
    for (const [key, reply] of replies) {
      const [of, session = ''] = key.split(' ')
      if (session === '' || of !== computer || reply.state !== 'unknown' || reply.problem === GONE || asked.get(key) === epoch) continue
      asked.set(key, epoch)
      sessions.add(session)
    }
    for (const session of sessions) {
      needsOf(transport, computer, session).then(
        (all) => learned({ computer, session }, all),
        (error: unknown) => isClosed(error, session) && learned({ computer, session }, []),
      )
    }
  }

  /** The computer said what a Session waits for: by it an answer nobody knew of is known again, and what is typed for a request that is over goes. */
  function learned({ computer, session }: SessionPlace, needs: readonly Need[]): void {
    const start = `${computer} ${session} `
    for (const key of drafts.keys()) if (key.startsWith(start) && !needs.some(({ id }) => id === key.slice(start.length))) drafts.delete(key)
    for (const [key, reply] of replies) {
      if (reply.state !== 'unknown' || !key.startsWith(start)) continue
      const request = key.slice(start.length)
      if (needs.some(({ id }) => id === request)) set(key, { state: 'failed', words: reply.words, problem: stillWaits({ computer, session, request }) })
      else if (reply.problem !== GONE) set(key, { state: 'unknown', words: reply.words, problem: GONE })
    }
  }

  /**
   * The newest list of `computer` has these things that are no requests. `whole`: the ids of the Projects of which it has all that
   * waits; of another Project a missing thing may wait all the same, so nothing changes. One that went and is there again waits
   * anew, also with the same words, so what became of the answer before says nothing of it.
   */
  function listed(computer: string, places: readonly AskPlace[], whole: ReadonlySet<string>): void {
    const there = new Set(places.map(keyOf))
    for (const key of new Set([...replies.keys(), ...drafts.keys()])) {
      if (!key.startsWith(`${computer}  `)) continue
      const reply = replies.get(key)
      if (!there.has(key)) {
        // The id of a Project is the name of its folder and a hash, so it may have spaces.
        if (![...whole].some((id) => key.startsWith(`${computer}  ${id} `))) continue
        gone.add(key)
        drafts.delete(key)
        if (reply?.state === 'taken') set(key, { state: 'sent', words: reply.words })
        if (reply?.state === 'unknown' && reply.problem !== LEFT) set(key, { ...reply, problem: LEFT })
      } else if (gone.delete(key) && reply !== undefined && reply.state !== 'held' && reply.state !== 'sending') set(key, null)
    }
  }

  function keep(place: NeedPlace | AskPlace, way: Way, words: string): void {
    const key = keyOf(place)
    const before = replies.get(key)
    if (before !== undefined && before.state !== 'failed') return
    const go = (): void => void send(place, way, words)
    held.set(key, { send: go, timer: setTimeout(go, hold) })
    set(key, { state: 'held', words })
  }

  computers.subscribe(look)

  return {
    /** Another object after every change. */
    replies: (): Replies => replies,
    reply: (place: NeedPlace | AskPlace): Reply | undefined => replyIn(replies, place),
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Holds the answer, and sends it then. Nothing while one of the same request is under way or has arrived. */
    answer: (place: NeedPlace, answer: Answer, words: string): void => keep(place, wayOf(place, answer), words),
    /** The same for what is no request: `way` is of asks.ts. */
    act: (place: AskPlace, way: Way, words: string): void => keep(place, way, words),
    /** The person has looked whether an answer arrived, or a press was done, that nobody knew of, and wants another. A request is asked for instead. */
    again(place: AskPlace): void {
      const state = replies.get(keyOf(place))?.state
      if (state === 'unknown' || state === 'taken') set(keyOf(place), null)
    },
    listed,
    /** Takes a held answer back; one that is on its way is not. */
    undo(place: NeedPlace | AskPlace): void {
      const key = keyOf(place)
      const one = held.get(key)
      if (one === undefined) return
      clearTimeout(one.timer)
      held.delete(key)
      set(key, null)
    },
    /** The app leaves the front: everything that is held goes at once, for iOS may end the app any time from now on. */
    leave(): void {
      for (const { send: go, timer } of [...held.values()]) {
        clearTimeout(timer)
        go()
      }
    },
    learned,
    /** The page is left: the person has read why the answer did not go. */
    read(place: NeedPlace | AskPlace): void {
      if (replies.get(keyOf(place))?.state === 'failed') set(keyOf(place), null)
    },
    /** What is picked and typed in a question and not sent yet: it outlives the page, not the app. */
    picks: (place: NeedPlace | AskPlace): readonly QuestionPick[] | undefined => drafts.get(keyOf(place)),
    pick(place: NeedPlace | AskPlace, picks: readonly QuestionPick[]): void {
      drafts.set(keyOf(place), picks)
      tell()
    },
  }
}
export type Needs = ReturnType<typeof createNeeds>
