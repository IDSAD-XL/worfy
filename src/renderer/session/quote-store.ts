import { useSyncExternalStore } from 'react'
import { z } from 'zod'
import { imageMediaTypeSchema } from '../../shared/agent/attachments'
import { onCode, onMessages, type CodeComment, type PendingRound, type QuoteComment, type SentQuote, type SentRound } from '../../shared/chat/quote-comments'
import { isArchived, type Layout } from '../../shared/layout/types'
import type { Popover } from './QuoteCommentParts'

// The comments of a Session's agent messages (worfy-polish ticket 102, quote-comments.ts): the ones
// not sent yet, which the tray above the input field holds; the rounds sent and waiting in the
// Session's queue; and the sent ones, whose quotes stay dim in the messages for good (owner, answer 2).
//
// - Kept like the field's draft (drafts.ts, worfy-polish ticket 95): in this window's localStorage,
//   which lives in worfy's data folder (ADR-0005), so the comments survive another Session picked,
//   another Project and a restart. The copy in memory changes at once; the storage is written
//   WRITE_DELAY_MS after the last change and when the page goes.
// - No image bytes go into the storage: main keeps each image of a comment (agent.attach with
//   `keep`) and a comment names it by its ref. The bytes this window read are kept in memory alone
//   (keepImageData), so a round sent before a restart needs no read back from main.
// - One entry per Session of a Node (quoteKey): `<Project>/<Node>/<SDK session id>`. A Node that
//   leaves the Layout or that the archive takes drops its entries (dropGoneQuotes, canvas/useLayout.ts);
//   a Node keeps the entries of its SESSIONS_KEPT Sessions changed last, and an older one goes, unless it has comments
//   that did not go to the agent yet (worfy-polish ticket 368).
// - A sent round keeps its message's text once (SentRound); SENT_KEPT sent quotes stay per Session,
//   the newest; older ones lose their dim light, and a round with no quote left goes.
// - A comment is on a quote of an agent's message or on lines of code (quote-comments.ts, CodeComment;
//   worfy-changes-view ticket 04). Schema `v: 3` holds both; an entry of `v: 2`, written before
//   comments on code, holds comments on quotes alone and reads as it is, and its next write is `v: 3`.
//   A sent comment on code keeps no dim light here: its block in the bubble is read from the message.
// - An entry the storage cannot hold is kept in this window alone while it is open: the listeners of
//   onQuoteStoreError hear of it (the Session view shows it). Its write is tried again with the next one of any entry, when
//   a Session is opened and as the page goes. An entry that does not read as one
//   (another version wrote it, or it is damaged) reads as none.
// - The comments of an entry, in the tray and in each waiting round, read one by one: a comment that
//   does not read as one is dropped alone, and the rest of the entry stays. addDraft takes no comment
//   on code the schema would drop at the next read, and puts the lines of one in order.
// - A Session that gets another id (worfy-polish ticket 359). Its temporary id became the real one: everything kept under
//   the first goes to the second (quotesRenamed). Another Session took its place on the Node («New Orchestrator
//   Session»): the comments on code not sent go to it (bringCode), the ones on messages stay with the Session whose
//   messages they are on, but for a round whose message went along in the queue (bringWaiting). After a `/clear`, a round whose message still waits in the Session's queue goes along with that
//   queue (ticket 368): its prompt, or its removal, comes under the new id.
// - The popover open in a Session is kept here too, by the same key, in memory alone: another Session shown neither
//   shows it nor loses it, and a restart does.

const PREFIX = 'worfy.quotes:'

/** How long after the last change the storage is written, in ms. */
export const WRITE_DELAY_MS = 300

/** The sent quotes kept per Session. */
export const SENT_KEPT = 500

/** The Sessions of one Node whose comments are kept when all of them were sent: the ones changed last. */
export const SESSIONS_KEPT = 3

/** The key of a Session's comments: `<Project>/<Node>/<SDK session id>`. */
export function quoteKey(projectId: string, nodeId: string, sessionId: string): string {
  return `${projectId}/${nodeId}/${sessionId}`
}

const imageSchema = z.object({ kind: z.literal('image'), name: z.string(), mediaType: imageMediaTypeSchema, size: z.number(), ref: z.string().regex(/^[0-9a-f]{64}$/) })
const rangeFields = { id: z.string(), anchor: z.string(), start: z.number().int().nonnegative(), end: z.number().int().nonnegative(), quote: z.string(), text: z.string() }
const commentSchema = z.object({ ...rangeFields, images: z.array(imageSchema), messageAt: z.number().nullable(), at: z.number() })
const line = z.number().int().positive()
const codeSchema = z
  .object({
    kind: z.literal('code'),
    id: z.string(),
    path: z.string().min(1),
    repository: z.string(),
    side: z.enum(['old', 'new']),
    startLine: line,
    endLine: line,
    code: z.string(),
    commit: z.string().regex(/^[0-9a-f]{4,64}$/).nullable(),
    subject: z.object({ kind: z.literal('ticket'), epic: z.string(), number: z.string() }),
    worktree: z.string(),
    branch: z.string(),
    text: z.string(),
    images: z.array(imageSchema),
    at: z.number(),
  })
  .refine((each) => each.endLine >= each.startLine)
const draftSchema = z.union([codeSchema, commentSchema])
// The comments read one by one (oneByOne), so the entry itself takes any item.
const pendingSchema = z.object({ id: z.string(), message: z.string(), at: z.number(), before: z.number().int().nonnegative().optional(), comments: z.array(z.unknown()) })
const roundSchema = z.object({ id: z.string(), message: z.string(), at: z.number() })
const sentSchema = z.object({ ...rangeFields, round: z.string(), images: z.number().int().nonnegative(), number: z.number().int().positive() })
/** The schema this version writes; an entry of `v: 2` still reads (its comments are all on quotes). */
const VERSION = 3
const entrySchema = z.object({ v: z.union([z.literal(2), z.literal(VERSION)]), at: z.number(), drafts: z.array(z.unknown()), pending: z.array(pendingSchema), rounds: z.array(roundSchema), sent: z.array(sentSchema) })

/** The popover open in a Session, with what Save has not kept. */
export interface OpenPopover extends Popover {
  /** This opening: what an image read meanwhile is given to, whichever Session is on screen by then. */
  opened: string
  /** The comment of the edit was sent or deleted meanwhile, and Save has said so: the next Save adds the text as a new one. */
  gone?: boolean
}

/** The comments of one Session. */
export interface QuoteState {
  drafts: readonly QuoteComment[]
  pending: readonly PendingRound[]
  rounds: readonly SentRound[]
  sent: readonly SentQuote[]
  /** When it last changed, ms: which Sessions of a Node are kept. */
  at: number
}

export const EMPTY_QUOTES: QuoteState = { drafts: [], pending: [], rounds: [], sent: [], at: 0 }

/** Whether a live Session's id is a temporary one: worfy's own until its Vendor named the Session it resumes, or until its process started. */
export const isTemporaryId = (sessionId: string): boolean => /^(?:pending|starting)-/u.test(sessionId)

const isEmpty = (state: QuoteState): boolean => state.drafts.length === 0 && state.pending.length === 0 && state.sent.length === 0

/** The items that read as comments; the others are dropped alone. */
const oneByOne = (items: readonly unknown[]): QuoteComment[] =>
  items.flatMap((each) => {
    const parsed = draftSchema.safeParse(each)
    return parsed.success ? [parsed.data] : []
  })

let entries: Map<string, QuoteState> | null = null
const pending = new Set<string>()
const listeners = new Set<() => void>()
const errorListeners = new Set<(error: unknown) => void>()
const imageData = new Map<string, string>()
/** The popover open in each Session, by the key of its comments. */
const popovers = new Map<string, OpenPopover>()
/** The key the view of a live Session uses, by the live id: a resumed Session's is the id it resumes, not its temporary one. */
const liveKeys = new Map<string, string>()
/** The messages on their way with comments: the Session each was sent to and the key of its comments, as of now (followQuotes). */
const onTheirWay = new Set<{ sessionId: string; key: string }>()
/** An entry whose comments went to another one, and that other one: it is written once that one is kept. */
const writtenAfter = new Map<string, string>()
/** The entries whose last write the storage refused. */
const refused = new Set<string>()
/** How many times comments on code went to another Session of their Node. */
let codeMoves = 0
let timer: ReturnType<typeof setTimeout> | null = null

function known(): Map<string, QuoteState> {
  if (entries !== null) return entries
  entries = new Map()
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (!name?.startsWith(PREFIX)) continue
      try {
        const parsed = entrySchema.safeParse(JSON.parse(storage.getItem(name) ?? 'null'))
        if (parsed.success) {
          // Memory keeps no schema version: the next write is this version's.
          const { at, drafts, pending: waiting, rounds, sent } = parsed.data
          const state: QuoteState = { at, drafts: oneByOne(drafts), pending: waiting.map((each) => ({ ...each, comments: oneByOne(each.comments) })), rounds, sent }
          if (!isEmpty(state)) entries.set(name.slice(PREFIX.length), state)
        }
      } catch {
        // Not JSON: no comments.
      }
    }
  } catch {
    // An unreadable storage holds no comments.
  }
  return entries
}

const tell = (): void => {
  for (const listener of [...listeners]) listener()
}

/** Writes one entry; answers whether the storage took it. */
function store(key: string): boolean {
  pending.delete(key)
  writtenAfter.delete(key)
  const state = known().get(key)
  try {
    if (state === undefined || isEmpty(state)) globalThis.localStorage.removeItem(PREFIX + key)
    else globalThis.localStorage.setItem(PREFIX + key, JSON.stringify({ ...state, v: VERSION }))
    refused.delete(key)
    return true
  } catch (error) {
    refused.add(key)
    console.error('[quotes] could not keep the comments of a Session', error)
    for (const listener of [...errorListeners]) listener(error)
    return false
  }
}

/** Hears every write the storage refused; answers the call that stops it. */
export function onQuoteStoreError(listener: (error: unknown) => void): () => void {
  errorListeners.add(listener)
  return () => errorListeners.delete(listener)
}

/**
 * Writes every entry that changed since its last write, now. One that gave comments away goes after the one that got
 * them, and waits for the next time while the storage refuses that one: after a restart they are in either, never in none.
 */
export function flushQuotes(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  const written = new Map<string, boolean>()
  const write = (key: string): boolean => {
    const before = written.get(key)
    if (before !== undefined) return before
    written.set(key, false)
    const first = writtenAfter.get(key)
    if (first !== undefined && (pending.has(first) || refused.has(first)) && !write(first)) return false
    const kept = store(key)
    written.set(key, kept)
    return kept
  }
  // A write the storage refused is tried again with every later one: there may be room by then.
  for (const key of [...pending, ...refused]) write(key)
}

/** The comments of `from` are in the entry of `to` now, in memory: the storage takes `to` first. */
function wentTo(from: string, to: string): void {
  writtenAfter.set(from, to)
  // What `to` gave away before is written with it.
  writtenAfter.delete(to)
}

/** The comments of a Session; none when it has none. */
export function readQuotes(key: string): QuoteState {
  return known().get(key) ?? EMPTY_QUOTES
}

/** The Node part of a key: `<Project>/<Node>/`. */
const nodeOf = (key: string): string => key.slice(0, key.lastIndexOf('/') + 1)

/** Changes a Session's comments: in memory now, in the storage after WRITE_DELAY_MS. */
export function changeQuotes(key: string, change: (state: QuoteState) => QuoteState, now = Date.now()): void {
  const map = known()
  const next = change(map.get(key) ?? EMPTY_QUOTES)
  const sent = next.sent.length > SENT_KEPT ? next.sent.slice(-SENT_KEPT) : next.sent
  const used = new Set(sent.map((each) => each.round))
  const kept: QuoteState = { ...next, sent, rounds: next.rounds.filter((each) => used.has(each.id)), at: Math.max(now, next.at) }
  if (isEmpty(kept)) map.delete(key)
  else map.set(key, kept)
  pending.add(key)
  // The Sessions of this Node past SESSIONS_KEPT, the ones changed longest ago, go; one with comments still to send stays.
  const node = nodeOf(key)
  const siblings = [...map.entries()].filter(([name]) => nodeOf(name) === node).sort(([, a], [, b]) => b.at - a.at)
  for (const [name, state] of siblings.slice(SESSIONS_KEPT)) {
    if (state.drafts.length > 0 || state.pending.length > 0) continue
    map.delete(name)
    pending.add(name)
  }
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(flushQuotes, WRITE_DELAY_MS)
  tell()
}

/**
 * Adds a comment, or puts a deleted one back; answers false, adding nothing, for a comment on code
 * that would not read back after a restart (no file, a commit that is no hash). The lines of a
 * comment on code selected from the bottom up are put in order.
 */
export function addDraft(key: string, comment: QuoteComment): boolean {
  const added = comment.kind === 'code' && comment.startLine > comment.endLine ? { ...comment, startLine: comment.endLine, endLine: comment.startLine } : comment
  if (added.kind === 'code' && !codeSchema.safeParse(added).success) {
    console.error('[quotes] a comment on code of a wrong shape was not added', added)
    return false
  }
  changeQuotes(key, (state) => ({ ...state, drafts: [...state.drafts.filter((each) => each.id !== added.id), added] }))
  return true
}

/** Changes the text and the images of a comment. */
export function editDraft(key: string, id: string, change: Pick<QuoteComment, 'text' | 'images'>): void {
  changeQuotes(key, (state) => ({ ...state, drafts: state.drafts.map((each) => (each.id === id ? { ...each, ...change } : each)) }))
}

/** Deletes comments; answers the ones deleted, for Undo. */
export function removeDrafts(key: string, ids: readonly string[]): QuoteComment[] {
  const gone = readQuotes(key).drafts.filter((each) => ids.includes(each.id))
  if (gone.length > 0) changeQuotes(key, (state) => ({ ...state, drafts: state.drafts.filter((each) => !ids.includes(each.id)) }))
  return gone
}

/**
 * The comments went in a message with the text `message`: they leave the tray and wait for its prompt. They leave the
 * other Sessions of the Node too (the Session may have got another id while the message was on its way), and the storage
 * is written at once: after a crash they must not be there to send again.
 */
export function markPending(key: string, round: PendingRound): void {
  const ids = new Set(round.comments.map((each) => each.id))
  const rest = (drafts: readonly QuoteComment[]) => drafts.filter((each) => !ids.has(each.id))
  changeQuotes(key, (state) => ({ ...state, drafts: rest(state.drafts), pending: [...state.pending.filter((each) => each.id !== round.id), round] }))
  for (const [name, state] of othersOfNode(key)) if (rest(state.drafts).length < state.drafts.length) changeQuotes(name, (now) => ({ ...now, drafts: rest(now.drafts) }), state.at)
  flushQuotes()
}

/** The entries of the other Sessions of the Node of `key`. */
const othersOfNode = (key: string): [string, QuoteState][] => [...known().entries()].filter(([name]) => name !== key && nodeOf(name) === nodeOf(key))

/** The comments on code not sent yet that other Sessions of the Node of `key` hold. */
export const codeElsewhere = (key: string): CodeComment[] => othersOfNode(key).flatMap(([, state]) => onCode(state.drafts))

/**
 * The Session of `key` is the one its Node runs now: the comments on code not sent yet that the Node's other Sessions
 * hold go to it. Theirs on messages, and the rounds they sent, stay with them.
 */
export function bringCode(key: string): void {
  const code = codeElsewhere(key)
  if (code.length === 0) return
  const others = othersOfNode(key).filter(([, state]) => onCode(state.drafts).length > 0)
  const ids = new Set(code.map((each) => each.id))
  codeMoves += 1
  changeQuotes(key, (state) => ({ ...state, drafts: [...state.drafts.filter((each) => !ids.has(each.id)), ...code] }))
  // At the time they were changed last: giving comments away makes no Session a newer one (SESSIONS_KEPT).
  for (const [name, { at }] of others) {
    changeQuotes(name, (state) => ({ ...state, drafts: onMessages(state.drafts) }), at)
    wentTo(name, key)
  }
}

/**
 * The rounds of the Node's other Sessions whose message is among `queued`, the texts the queue of the Session of `key` has,
 * go to it: «New Orchestrator Session» took the queue along (worfy-polish ticket 568). Their prompt, or removal, comes there.
 */
export function bringWaiting(key: string, queued: readonly string[]): void {
  if (queued.length === 0) return
  for (const [name] of othersOfNode(key)) moveWaiting(name, key, queued)
}

/** Grows each time comments on code went to another Session of their Node. */
export function useCodeMoves(): number {
  return useSyncExternalStore(
    subscribe,
    () => codeMoves,
    () => 0,
  )
}

/** The view of the live Session `sessionId`, opened now, keeps its comments under `key`. Writes the storage refused are tried again. */
export function noteLiveQuotes(sessionId: string, key: string): void {
  liveKeys.set(sessionId, key)
  if (refused.size > 0) timer ??= setTimeout(flushQuotes, WRITE_DELAY_MS)
}

/** Everything kept under `from` goes under `to`, before what is there. */
function moveQuotes(from: string, to: string): void {
  const open = popovers.get(from)
  if (open !== undefined && !popovers.has(to)) popovers.set(to, open)
  popovers.delete(from)
  const map = known()
  const state = map.get(from)
  if (state === undefined) {
    tell()
    return
  }
  map.delete(from)
  changeQuotes(to, (now) => ({ at: now.at, drafts: [...state.drafts, ...now.drafts], pending: [...state.pending, ...now.pending], rounds: [...state.rounds, ...now.rounds], sent: [...state.sent, ...now.sent] }))
  pending.add(from)
  wentTo(from, to)
}

/**
 * A message with comments of `key` is being sent to the live Session `sessionId`. `key()` is where its round goes once
 * main answered: the Session may have got another id by then, and its queue and its prompt come under that one. `stop`
 * ends it.
 */
export function followQuotes(sessionId: string, key: string): { key: () => string; stop: () => void } {
  const message = { sessionId, key }
  onTheirWay.add(message)
  return { key: () => message.key, stop: () => void onTheirWay.delete(message) }
}

/**
 * main renamed the live Session `from` to `to` (the `renamed` event). `sameConversation`: a temporary id became the one of
 * the Vendor (a new Codex Session has a uuid of worfy's own until its thread has an id), and what was kept for the
 * Session, the popover open in it too, goes to its new id. Otherwise another conversation began (`/clear`): what was kept
 * stays with the one it was written in, but for the rounds whose message is among `queued`, the texts the Session's
 * queue has: they go on with it. A message on its way goes to the Session either way.
 */
export function quotesRenamed(from: string, to: string, sameConversation: boolean, queued: readonly string[] = []): void {
  const viewed = liveKeys.get(from)
  liveKeys.delete(from)
  for (const message of onTheirWay) {
    if (message.sessionId !== from) continue
    message.sessionId = to
    message.key = `${nodeOf(message.key)}${to}`
  }
  const own = [...new Set([...known().keys(), ...popovers.keys()])].filter((key) => key.endsWith(`/${from}`))
  for (const key of new Set(viewed === undefined ? own : [...own, viewed])) {
    const next = `${nodeOf(key)}${to}`
    if (next === key) continue
    if (sameConversation) moveQuotes(key, next)
    else moveWaiting(key, next, queued)
  }
}

/** The rounds under `from` whose message is among `queued` go under `to`. */
function moveWaiting(from: string, to: string, queued: readonly string[]): void {
  const state = readQuotes(from)
  const goes = state.pending.filter((round) => queued.includes(round.message))
  if (goes.length === 0) return
  const ids = new Set(goes.map((round) => round.id))
  changeQuotes(to, (now) => ({ ...now, pending: [...goes, ...now.pending] }))
  changeQuotes(from, (now) => ({ ...now, pending: now.pending.filter((round) => !ids.has(round.id)) }), state.at)
  wentTo(from, to)
}

/** The popover open in a Session; null without one. */
export const quotePopover = (key: string | null): OpenPopover | null => (key === null ? null : (popovers.get(key) ?? null))

/** Opens, changes or closes (null) the popover of a Session. */
export function putQuotePopover(key: string, next: OpenPopover | null): void {
  if (next === null) popovers.delete(key)
  else popovers.set(key, next)
  tell()
}

/** Where the popover of this opening is now, and what it holds; undefined once it is closed. */
export const openedQuotePopover = (opened: string): [key: string, open: OpenPopover] | undefined => [...popovers.entries()].find(([, each]) => each.opened === opened)

/** Changes the popover of this opening, in whichever Session it is by now. */
export function changeQuotePopover(opened: string, change: (open: OpenPopover) => Partial<OpenPopover>): void {
  const found = openedQuotePopover(opened)
  if (found !== undefined) putQuotePopover(found[0], { ...found[1], ...change(found[1]) })
}

/** The popover open in a Session, kept up to date. */
export function useQuotePopover(key: string | null): OpenPopover | null {
  return useSyncExternalStore(
    subscribe,
    () => quotePopover(key),
    () => null,
  )
}

/**
 * A waiting round is settled: `sent` — its prompt came: its comments stay as sent quotes, numbered in
 * its order, its text kept once; `back` — its message left the queue unsent: its comments go back to
 * the tray as they were.
 */
export function settlePending(key: string, id: string, how: 'sent' | 'back'): PendingRound | null {
  const round = readQuotes(key).pending.find((each) => each.id === id)
  if (round === undefined) return null
  changeQuotes(key, (state) => {
    const rest = state.pending.filter((each) => each.id !== id)
    if (how === 'back') return { ...state, pending: rest, drafts: [...state.drafts, ...round.comments] }
    return {
      ...state,
      pending: rest,
      rounds: [...state.rounds, { id: round.id, message: round.message, at: round.at }],
      sent: [
        ...state.sent,
        ...onMessages(round.comments).map((each, index): SentQuote => ({ id: each.id, round: round.id, anchor: each.anchor, start: each.start, end: each.end, quote: each.quote, text: each.text, images: each.images.length, number: index + 1 })),
      ],
    }
  })
  return round
}

/** Keeps the bytes of a kept image in this window's memory, by its ref (never in the storage). */
export function keepImageData(ref: string, data: string): void {
  imageData.set(ref, data)
}

/** The bytes of a kept image this window read; undefined when it has to be read back from main. */
export function imageDataOf(ref: string): string | undefined {
  return imageData.get(ref)
}

/**
 * Drops the comments of the Nodes of `projectId` that `after` no longer shows: archived in it, or in
 * `before` and gone from it (deleted). A Node absent from both is left alone, as drafts.ts does.
 */
export function dropGoneQuotes(projectId: string, before: Layout | undefined, after: Layout): void {
  const map = known()
  if (map.size === 0 && popovers.size === 0) return
  const now = new Map(after.nodes.map((node) => [node.id, node]))
  const had = new Set(before?.nodes.map((node) => node.id) ?? [])
  const prefix = `${projectId}/`
  for (const key of new Set([...map.keys(), ...popovers.keys()])) {
    if (!key.startsWith(prefix)) continue
    const nodeId = key.slice(prefix.length).split('/')[0] ?? ''
    const node = now.get(nodeId)
    if (node === undefined ? had.has(nodeId) : isArchived(node)) {
      map.delete(key)
      popovers.delete(key)
      store(key)
      tell()
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** A Session's comments, kept up to date; none without a key. */
export function useQuotes(key: string | null): QuoteState {
  return useSyncExternalStore(
    subscribe,
    () => (key === null ? EMPTY_QUOTES : readQuotes(key)),
    () => EMPTY_QUOTES,
  )
}

/** Forgets what memory holds, so the next read is from the storage: for tests, as a restart. */
export function forgetQuotesInMemory(): void {
  flushQuotes()
  entries = null
  imageData.clear()
  popovers.clear()
  liveKeys.clear()
  onTheirWay.clear()
  writtenAfter.clear()
  refused.clear()
}

// A quit or a reload goes before the timer fires: the comments are written as the page goes.
globalThis.addEventListener?.('pagehide', flushQuotes)
globalThis.addEventListener?.('beforeunload', flushQuotes)
