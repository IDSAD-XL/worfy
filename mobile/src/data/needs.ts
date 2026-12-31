// What the person answers on the phone to a permission or a question of an agent. No React Native here: use-needs.ts gives it to a
// page.
//
// An answer is held on the phone for four seconds, and Undo takes it back without a word to the computer. Then the phone reads
// what the Session waits for once more: one that somebody else answered meanwhile is said as such, and only one that still
// waits is answered. The computer decides at the end: it takes the first answer and says to the other that it did not count.
//
// An answer goes out once at most. When its word did not come back, nobody knows whether it arrived: the page says so, takes no
// other press, and each new connection asks the computer once what waits, whatever page is open. Only a request that still waits
// then can be answered again, and by the person, never by the phone itself.
//
// All of it is in memory only, and what is of a computer goes with its link: after Forget, and when the computer removes the phone.
import { z } from 'zod'
import { type OpenRequestEvent, openRequestEvent } from '../../../src/shared/agent/events'
import { picksToSend, type QuestionPick } from '../../../src/shared/agent/questions'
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

/** One request that waits. `request`: null for a kind of a newer worfy, which this app cannot show. */
export interface Need {
  id: string
  request: OpenRequestEvent | null
}

/** `id`: of an option of a permission. */
export type Answer = { kind: 'option'; id: string } | { kind: 'picks'; picks: readonly QuestionPick[] } | { kind: 'decline' }

/** What became of an answer. `words`: the answer as the person gave it. */
export type Reply =
  | { state: 'held' | 'sending' | 'sent'; words: string }
  /** Somebody else answered first, or the request was withdrawn. */
  | { state: 'already'; words: string }
  /** `failed`: it did not count, and the request can be answered again. `unknown`: nobody knows whether it arrived. */
  | { state: 'failed' | 'unknown'; words: string; problem: string }

/** What became of every answer given since the app was started, by keyOf. */
export type Replies = ReadonlyMap<string, Reply>
const keyOf = ({ computer, session, request }: NeedPlace): string => [computer, session, request].join(' ')
export const replyIn = (replies: Replies, place: NeedPlace): Reply | undefined => replies.get(keyOf(place))

/** Where a thing that waits is answered: a permission or a question by its request; a poll, which has none, in the chat. */
export function waitsOn(ask: HomeAsk): { kind: 'request'; session: string; request: string } | { kind: 'poll' | 'other' } {
  if (!ask.known || ask.target.kind !== 'session') return { kind: 'other' }
  const { sessionId, requestId } = ask.target
  if (requestId !== undefined) return { kind: 'request', session: sessionId, request: requestId }
  return { kind: ask.kind === 'session-question' ? 'poll' : 'other' }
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
const isClosed = (error: unknown, session: string): boolean => error instanceof Refused && (error.message.includes(session) || /\bSession \S+ is closed$/.test(error.message))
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
  function notSent(place: NeedPlace, error: unknown): string {
    if (error instanceof NotConnected || error instanceof Unanswered) return `Not sent: ${nameOf(place.computer)} is not connected. Answer again once it is.`
    return `Not sent: ${reasonOf(error)}`
  }

  async function send(place: NeedPlace, answer: Answer, words: string): Promise<void> {
    const key = keyOf(place)
    const began = Date.now()
    held.delete(key)
    const sending: Reply = { state: 'sending', words }
    set(key, sending)
    /** Nothing once the computer is forgotten: its answers went with it. */
    const end = (reply: Reply): void => {
      if (replies.get(key) === sending) set(key, reply)
    }
    const { computer, session: sessionId, request: requestId } = place
    try {
      if (!(await needsOf(transport, computer, sessionId)).some(({ id }) => id === requestId)) return end({ state: 'already', words })
      if (Date.now() - began > LATE_MS) return end({ state: 'failed', words, problem: 'Not sent in time. It still waits for you.' })
    } catch (error) {
      return end(isClosed(error, sessionId) ? { state: 'already', words } : { state: 'failed', words, problem: notSent(place, error) })
    }
    if (replies.get(key) !== sending) return
    try {
      const { answered } =
        answer.kind === 'option'
          ? await transport.call(computer, agentPermission, { sessionId, requestId, decision: answer.id })
          : await transport.call(computer, agentAnswerQuestion, { sessionId, requestId, answers: answer.kind === 'picks' ? picksToSend(answer.picks) : null })
      end({ state: answered ? 'sent' : 'already', words })
    } catch (error) {
      if (isClosed(error, sessionId)) return end({ state: 'already', words })
      if (!(error instanceof MaybeDone || error instanceof ContractError)) return end({ state: 'failed', words, problem: notSent(place, error) })
      asked.delete(key)
      end({ state: 'unknown', words, problem: UNKNOWN })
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
    set(key, null)
  }

  /** Asks each Session of `computer` with an answer that is unknown what it waits for, once over a connection. */
  function ask(computer: string, epoch: number): void {
    const sessions = new Set<string>()
    for (const [key, reply] of replies) {
      const [of, session] = key.split(' ')
      if (of !== computer || reply.state !== 'unknown' || reply.problem === GONE || asked.get(key) === epoch) continue
      asked.set(key, epoch)
      sessions.add(session!)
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

  computers.subscribe(look)

  return {
    /** Another object after every change. */
    replies: (): Replies => replies,
    reply: (place: NeedPlace): Reply | undefined => replyIn(replies, place),
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Holds the answer, and sends it then. Nothing while one of the same request is under way or has arrived. */
    answer(place: NeedPlace, answer: Answer, words: string): void {
      const key = keyOf(place)
      const before = replies.get(key)
      if (before !== undefined && before.state !== 'failed') return
      const go = (): void => void send(place, answer, words)
      held.set(key, { send: go, timer: setTimeout(go, hold) })
      set(key, { state: 'held', words })
    },
    /** Takes a held answer back; one that is on its way is not. */
    undo(place: NeedPlace): void {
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
    read(place: NeedPlace): void {
      if (replies.get(keyOf(place))?.state === 'failed') set(keyOf(place), null)
    },
    /** What is picked and typed in a question and not sent yet: it outlives the page, not the app. */
    picks: (place: NeedPlace): readonly QuestionPick[] | undefined => drafts.get(keyOf(place)),
    pick(place: NeedPlace, picks: readonly QuestionPick[]): void {
      drafts.set(keyOf(place), picks)
      tell()
    },
  }
}
export type Needs = ReturnType<typeof createNeeds>
