// What the person answers on the phone to a permission or a question of an agent. No React Native here: use-needs.ts gives it to a
// page.
//
// An answer is held on the phone for four seconds, and Undo takes it back without a word to the computer. Then the phone reads
// what the Session waits for once more: one that somebody else answered meanwhile is said as such, and only one that still
// waits is answered. The computer decides at the end: it takes the first answer and says to the other that it did not count.
//
// An answer goes out once at most. When its word did not come back, nobody knows whether it arrived: the page says so, takes no
// other press, and asks the computer what waits as soon as it can. Only a request that still waits then can be answered again,
// and by the person, never by the phone itself.
import { z } from 'zod'
import { type OpenRequestEvent, openRequestEvent } from '../../../src/shared/agent/events'
import { picksToSend, type QuestionPick } from '../../../src/shared/agent/questions'
import type { HomeAsk } from '../../../src/shared/home/read'
import { agentAnswerQuestion, agentPermission, agentRequests } from '../../../src/shared/ipc/agent'
import { NotConnected } from '../link/computers'
import { Unanswered } from '../link/connection'
import { ContractError, MaybeDone, type Transport } from '../link/transport'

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

/** The longest piece of a text that is drawn as one: iOS leaves one of many thousand letters empty. */
const PIECE = 2_000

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

const UNKNOWN = 'The connection was lost while your answer was on its way. The phone does not know whether it arrived, and does not send it twice.'
const GONE = 'It does not wait any more. The connection was lost while your answer was on its way, so the phone cannot say whether it was yours that counted: the chat shows it.'

export function createNeeds({
  transport,
  nameOf,
  awake = () => undefined,
  hold = HOLD_MS,
}: {
  transport: Transport
  /** The name of a computer. */
  nameOf: (computer: string) => string
  /** Asks iOS to let the app work on while an answer is under way, also when the person leaves it. */
  awake?: (on: boolean) => void
  hold?: number
}) {
  let replies: Replies = new Map()
  /** What is held: how it is sent at once, and the timer that does it otherwise. */
  const held = new Map<string, { send: () => void; timer: ReturnType<typeof setTimeout> }>()
  const drafts = new Map<string, readonly QuestionPick[]>()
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
    const works = [...replies.values()].some(({ state }) => state === 'held' || state === 'sending')
    if (works !== working) awake((working = works))
    tell()
  }

  const stillWaits = (place: NeedPlace): string => `${nameOf(place.computer)} still waits: your answer did not arrive. Answer again.`
  function notSent(place: NeedPlace, error: unknown): string {
    if (error instanceof NotConnected || error instanceof Unanswered) return `Not sent: ${nameOf(place.computer)} is not connected. Answer again once it is.`
    return `Not sent: ${error instanceof Error ? error.message : String(error)}`
  }

  async function send(place: NeedPlace, answer: Answer, words: string): Promise<void> {
    const key = keyOf(place)
    const began = Date.now()
    held.delete(key)
    set(key, { state: 'sending', words })
    const { computer, session: sessionId, request: requestId } = place
    try {
      if (!(await needsOf(transport, computer, sessionId)).some(({ id }) => id === requestId)) return set(key, { state: 'already', words })
      if (Date.now() - began > LATE_MS) return set(key, { state: 'failed', words, problem: 'Not sent in time. It still waits for you.' })
    } catch (error) {
      return set(key, { state: 'failed', words, problem: notSent(place, error) })
    }
    try {
      const { answered } =
        answer.kind === 'option'
          ? await transport.call(computer, agentPermission, { sessionId, requestId, decision: answer.id })
          : await transport.call(computer, agentAnswerQuestion, { sessionId, requestId, answers: answer.kind === 'picks' ? picksToSend(answer.picks) : null })
      drafts.delete(key)
      set(key, { state: answered ? 'sent' : 'already', words })
    } catch (error) {
      if (!(error instanceof MaybeDone || error instanceof ContractError)) return set(key, { state: 'failed', words, problem: notSent(place, error) })
      set(key, { state: 'unknown', words, problem: UNKNOWN })
      // Without an answer the page asks again, over the next connection.
      const now = await needsOf(transport, computer, sessionId).catch(() => null)
      if (now !== null) learned(place, now)
    }
  }

  /** The computer said what a Session waits for: by it an answer nobody knew of is known again. */
  function learned({ computer, session }: SessionPlace, needs: readonly Need[]): void {
    const start = `${computer} ${session} `
    for (const [key, reply] of replies) {
      if (reply.state !== 'unknown' || !key.startsWith(start)) continue
      const request = key.slice(start.length)
      if (needs.some(({ id }) => id === request)) set(key, { state: 'failed', words: reply.words, problem: stillWaits({ computer, session, request }) })
      else if (reply.problem !== GONE) set(key, { state: 'unknown', words: reply.words, problem: GONE })
    }
  }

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
