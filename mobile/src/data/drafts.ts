// What the person writes to a chat: the text in its field, and the message on its way. The text is theirs, so it is never
// lost: it lies in a file of the app, encrypted by iOS, until it is sent, taken out, or the computer is forgotten or has removed the
// phone. An access that is only switched off leaves it there: it is nothing the computer showed.
//
// A message goes once. `agent.send` changes something, so no layer below repeats it, and neither does this one: when the
// connection ends before the answer, or the app does, nobody knows whether the message arrived. The file says before the call
// that one is on its way, so an app that was ended in the middle does not take it for unsent. Then the person is told, and
// either the chat shows the message, or the person puts the text back into the field themselves.
import { z } from 'zod'
import type { AgentEvent, QueuedMessage } from '../../../src/shared/agent/events'
import { typed } from '../../../src/shared/chat/past-and-live'
import { agentSend } from '../../../src/shared/ipc/agent'
import { type Computers, NotConnected } from '../link/computers'
import { jsonOf } from '../link/pairing'
import { ContractError, MaybeDone, type Transport } from '../link/transport'
import type { Wire } from '../link/wire'
import type { ChatLine, OnItsWay } from './chat-lines'
import { isOwn, NO_POLL, type PollEntry, unsentHere } from './polls'

const FILE = 'drafts.json'
export const NOT_SENT = 'Not connected. Your text stays here'
export const MAYBE_SENT = 'May have been sent: check the chat'

/** The chat a text is for: its Node on the Canvas, the id of its history, or both. */
export interface DraftPlace {
  computer: string
  node: string | null
  session: string | null
}

/**
 * Where the chat was when a message went: the last thing with an id of its own before it, null when there was none, and how often
 * the same words of the person stood after that. More of them later: the message arrived.
 */
export interface Mark {
  after: string | null
  times: number
}

export interface Draft {
  text: string
  sent: (OnItsWay & { mark: Mark | null }) | null
  /** Why the last message did not go; its text is in the field again. */
  problem: string
  /** What worfy said to it: a command to Autopilot is answered in words. */
  told: string
  /** What is filled in of the rounds of questions of the chat, by the anchor of each. */
  polls: Readonly<Record<string, PollEntry>>
}
export const NO_DRAFT: Draft = { text: '', sent: null, problem: '', told: '', polls: {} }
/** So many rounds of one chat are kept, the ones touched last: a round is answered soon, or never. */
const POLLS = 10

const savedPoll = z.object({
  picks: z.record(z.string(), z.union([z.literal('yes'), z.literal('no'), z.number().int()])),
  words: z.record(z.string(), z.string()),
  message: z.string().nullable(),
  at: z.number(),
})
const savedOne = z.object({
  computer: z.string(),
  node: z.string().nullable(),
  session: z.string().nullable(),
  text: z.string(),
  sent: z.object({ text: z.string(), at: z.number(), mark: z.object({ after: z.string().nullable(), times: z.number() }).nullable(), poll: z.string().optional() }).nullable(),
  // A file of an older build has none, and what is not understood here must not take the text along.
  polls: z.record(z.string(), savedPoll).optional().catch(undefined),
})
const isEmpty = ({ picks, words, message }: PollEntry): boolean => message === null && Object.keys(picks).length === 0 && Object.values(words).every((text) => text.trim() === '')
const saved = z.array(z.unknown())

interface Entry extends DraftPlace {
  draft: Draft
}

/** The id by which the file and the stream tell of the same words or call of the agent. */
export const idOf = (event: AgentEvent): string | null => {
  if (event.type === 'tool_use') return event.parentToolUseId === null ? event.id : null
  return event.type === 'text' && event.parentToolUseId === null && event.messageId !== '' ? event.messageId : null
}
/** How often the person said `text` after the first event with the id `after`; null when that is not among `events`. */
function timesAfter(events: readonly AgentEvent[], queue: readonly QueuedMessage[], text: string, after: string | null): number | null {
  const from = after === null ? 0 : events.findIndex((event) => idOf(event) === after)
  if (from === -1) return null
  const said = text.trim().replace(/^[/$]/, '')
  return events.slice(from).filter((event) => typed(event) === said).length + queue.filter((one) => one.text.trim().replace(/^[/$]/, '') === said).length
}
/** `events`: of a chat that was read; else nobody can tell later what is new in it. */
export function markOf(events: readonly AgentEvent[], queue: readonly QueuedMessage[], text: string): Mark {
  const after = events.map(idOf).findLast((id) => id !== null) ?? null
  return { after, times: timesAfter(events, queue, text, after) ?? 0 }
}

export function createDrafts({ computers, transport, wire, wait = 1_000 }: { computers: Pick<Computers, 'get' | 'subscribe'>; transport: Pick<Transport, 'call'>; wire: Pick<Wire, 'read' | 'write'>; wait?: number }) {
  let entries: Entry[] = []
  const listeners = new Set<() => void>()
  let loaded = false
  let dirty = false
  let saving: ReturnType<typeof setTimeout> | null = null
  let writing = Promise.resolve()

  const find = ({ computer, node, session }: DraftPlace): Entry | undefined =>
    entries.find((one) => one.computer === computer && ((node !== null && one.node === node) || (session !== null && one.session === session)))

  function save(): Promise<void> {
    if (saving !== null) clearTimeout(saving)
    saving = null
    if (!dirty || !loaded) return writing
    dirty = false
    const kept = entries.flatMap(({ draft: { text, sent, polls }, ...place }) => {
      const filled = Object.entries(polls).flatMap(([anchor, one]) => (isEmpty(one) ? [] : [[anchor, { picks: one.picks, words: one.words, message: one.message, at: one.at }] as const]))
      if (text === '' && sent === null && filled.length === 0) return []
      return [{ ...place, text, sent: sent && { text: sent.text, at: sent.at, mark: sent.mark, poll: sent.poll }, ...(filled.length === 0 ? {} : { polls: Object.fromEntries(filled) }) }]
    })
    const text = kept.length === 0 ? null : JSON.stringify(kept)
    return (writing = writing.then(() => wire.write(FILE, text)).catch(later))
  }
  function later(): void {
    dirty = true
    saving ??= setTimeout(() => void save(), wait)
  }
  function set(place: DraftPlace, next: Partial<Draft>): void {
    const { computer, node, session } = place
    const old = find(place)
    const entry: Entry = { computer, node: node ?? old?.node ?? null, session: session ?? old?.session ?? null, draft: { ...(old?.draft ?? NO_DRAFT), ...next } }
    entries = old === undefined ? [...entries, entry] : entries.map((one) => (one === old ? entry : one))
    later()
    for (const listener of listeners) listener()
  }

  const pollsOf = (place: DraftPlace): Draft['polls'] => find(place)?.draft.polls ?? {}
  /** The rounds of `place` with `next` in the one at `anchor`. */
  const withPoll = (place: DraftPlace, anchor: string, next: Partial<PollEntry>): Draft['polls'] => {
    const all = Object.entries({ ...pollsOf(place), [anchor]: { ...(pollsOf(place)[anchor] ?? NO_POLL), ...next } })
    // Not toSorted: the engine of the app has none.
    return Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, POLLS))
  }

  /**
   * Sends `sent`, and says what becomes of it: `refused`: why it did not go; else `done`, with what worfy said and with the text
   * as the agent gets it, when it tells that.
   */
  async function go(place: DraftPlace, live: string, sent: NonNullable<Draft['sent']>, from: Partial<Draft>, refused: (problem: string) => Partial<Draft>, done: (told: string, text: string) => Partial<Draft>): Promise<void> {
    set(place, { ...from, sent, problem: '', told: '' })
    await save()
    // Forgotten meanwhile.
    if (find(place)?.draft.sent !== sent) return
    let next: () => Partial<Draft>
    try {
      const answer = await transport.call(place.computer, agentSend, { sessionId: live, text: sent.text, ...(sent.poll === undefined ? {} : { answerText: true }) })
      const command = answer?.autopilot
      next = command?.kind === 'refused' ? () => refused(command.message) : () => done(command?.message ?? '', answer?.text ?? sent.text)
    } catch (error) {
      // An answer nobody understands is an answer: the message was taken.
      if (error instanceof ContractError) next = () => done('', sent.text)
      else if (error instanceof MaybeDone) next = () => ({ sent: { ...sent, state: 'unknown' } })
      else next = () => refused(error instanceof NotConnected ? NOT_SENT : error instanceof Error ? error.message : String(error))
    }
    if (find(place)?.draft.sent === sent) set(place, { sent: null, ...next() })
    void save()
  }

  /** What the person wrote meanwhile stays under it. */
  const withText = (draft: Draft, text: string): string => (draft.text.trim() === '' ? text : `${text}\n${draft.text}`)

  /** Without the Keychain nobody knows who is linked; an app that is back asks the person first. */
  function look(): void {
    const links = computers.get()
    if (!loaded || !links.loaded || links.error !== '' || links.found) return
    const rest = entries.filter(({ computer }) => links.computers.some(({ id }) => id === computer))
    if (rest.length === entries.length) return
    entries = rest
    dirty = true
    void save()
    for (const listener of listeners) listener()
  }

  async function load(): Promise<void> {
    const all = saved.safeParse(jsonOf((await wire.read(FILE).catch(() => null)) ?? '[]'))
    for (const one of all.success ? all.data : []) {
      const read = savedOne.safeParse(one)
      if (!read.success || find(read.data) !== undefined) continue
      const { text, sent, polls = {}, ...place } = read.data
      const filled = Object.fromEntries(Object.entries(polls).map(([anchor, one]) => [anchor, { ...NO_POLL, ...one }]))
      // The app was ended before the answer came.
      entries = [...entries, { ...place, draft: { ...NO_DRAFT, text, sent: sent && { ...sent, state: 'unknown' }, polls: filled } }]
    }
    loaded = true
    if (dirty) later()
    for (const listener of listeners) listener()
    look()
  }

  return {
    get: (place: DraftPlace): Draft => find(place)?.draft ?? NO_DRAFT,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    type: (place: DraftPlace, text: string): void => set(place, { text }),
    /** Sends the text of the field to the live Session `live`. One message at a time: nothing goes while another is on its way. */
    async send(place: DraftPlace, live: string, mark: Mark | null): Promise<void> {
      const draft = find(place)?.draft
      if (draft === undefined || draft.sent !== null || draft.text.trim() === '') return
      const text = draft.text.trim()
      await go(place, live, { text, at: Date.now(), state: 'sending', mark }, { text: '' }, (problem) => ({ text: withText(find(place)?.draft ?? NO_DRAFT, text), problem }), (told) => ({ told }))
    },
    /** Something of the round at `anchor` is filled in, or what the page says of it changes. */
    fill: (place: DraftPlace, anchor: string, next: Partial<PollEntry>): void => set(place, { polls: withPoll(place, anchor, { ...next, at: Date.now() }) }),
    /** Sends `text`, the answer to the round at `anchor`, as a message like any other; what is filled in stays until the chat shows it. */
    async answer(place: DraftPlace, live: string, anchor: string, text: string, mark: Mark | null): Promise<void> {
      if (find(place)?.draft.sent != null) return
      const sent = { text, at: Date.now(), state: 'sending' as const, mark, poll: anchor }
      const to = (next: Partial<PollEntry>): Partial<Draft> => ({ polls: withPoll(place, anchor, { checking: false, at: Date.now(), ...next }) })
      await go(place, live, sent, to({ problem: '' }), (problem) => to({ problem }), (told, message) => ({ told, ...to({ message }) }))
    },
    /** The chat was read or heard on: does it hold the message on its way? */
    look(place: DraftPlace, events: readonly AgentEvent[], queue: readonly QueuedMessage[]): void {
      const sent = find(place)?.draft.sent
      if (sent == null || sent.mark === null) return
      const times = timesAfter(events, queue, sent.text, sent.mark.after)
      if (times !== null && times > sent.mark.times) set(place, { sent: null, ...(sent.poll === undefined ? {} : { polls: withPoll(place, sent.poll, { message: sent.text, at: Date.now() }) }) })
    },
    /** What became of the rounds, by the chat: an answer it holds is on its way no more, and what was filled in for it goes. */
    settled(place: DraftPlace, lines: readonly ChatLine[]): void {
      for (const line of lines) {
        if (line.kind !== 'poll' || (line.stands.is !== 'answered' && line.stands.is !== 'queued')) continue
        const draft = find(place)?.draft
        const entry = draft?.polls[line.anchor]
        const sent = draft?.sent?.poll === line.anchor ? draft.sent : null
        // The call itself says what becomes of one that is still on its way.
        if (draft === undefined || (entry === undefined && sent === null) || sent?.state === 'sending') continue
        const { is, text, answers } = line.stands
        // All of it is in the answer, whoever gave it: nothing is left to keep.
        const own = isOwn(line.round, entry ?? NO_POLL, sent, line.stands) || (is === 'answered' && entry !== undefined && unsentHere(line.round, entry, answers).length === 0)
        if (is === 'queued' && (!own || sent === null)) continue
        if (is === 'answered' && !own && sent === null && entry?.message === null) continue
        const rest = Object.fromEntries(Object.entries(draft.polls).filter(([anchor]) => anchor !== line.anchor))
        set(place, { ...(sent === null ? {} : { sent: null }), polls: is === 'answered' && own ? rest : withPoll(place, line.anchor, { message: is === 'queued' ? text : null }) })
      }
    },
    /** The person takes a message nobody knows of back into the field, or away. Of a round: back to its questions, or it arrived. */
    settle(place: DraftPlace, how: 'back' | 'away'): void {
      const draft = find(place)?.draft
      if (draft?.sent?.state !== 'unknown') return
      const { poll, text } = draft.sent
      if (poll !== undefined) set(place, { sent: null, polls: withPoll(place, poll, { message: how === 'away' ? text : null, at: Date.now() }) })
      else set(place, { sent: null, ...(how === 'back' ? { text: withText(draft, draft.sent.text) } : {}) })
      void save()
    },
    /** Reads the file and follows the links from then on; returns what stops it. */
    start(): () => void {
      const stop = computers.subscribe(look)
      void load()
      return () => {
        stop()
        void save()
      }
    },
    /** The app leaves the front: iOS may end it any time from now on. */
    save,
  }
}
export type Drafts = ReturnType<typeof createDrafts>
