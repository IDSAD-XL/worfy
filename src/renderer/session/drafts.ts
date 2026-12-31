import { useCallback, useMemo, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { z } from 'zod'
import { attachmentLines, baseName, MAX_ATTACHMENTS, messageText } from '../../shared/agent/attachments'
import { personsQueued, type QueueSnapshot } from '../../shared/agent/events'
import { lineFeeds } from '../../shared/chat/line-ends'
import { messageMaskingSchema } from '../../shared/ipc/agent'
import { MAY_HAVE_BEEN_SENT, PREVIOUS_MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import type { ReturnedMessage } from '../../shared/ipc/sessions'
import { isArchived, type Layout } from '../../shared/layout/types'
import { invoke } from '../ipc'
import { showToast } from '../toast/toasts'
import { roomFor, WAIT_FOR_IMAGES, WAITS } from './attach-files'
import { chipsFromStored, chipsToStored, chipOf, chipToken, goneChip, readChips, refsOf, type Chip } from './draft-attachments'

// The draft of a chat input field (worfy-polish ticket 95): the text typed and not sent yet. It stays
// when the field goes away — another Session picked in the Session view, another Project, a restart
// of worfy — and is there again when the field comes back.
//
// - One draft per field: the Session view's field of a Node (`chat`: every Session, Claude Code and
//   Codex alike, the Orchestrator and a Product Session — MessageInput.tsx) and the field of a Session
//   Node on the Canvas (`node`: canvas/nodes/SessionNode.tsx) each keep their own. The Node, not the
//   Session, is the key: the Session view's field is made again per Node (SessionView.tsx), and a
//   Node keeps its field whichever Session runs on it. The box to write to the Assistant has one
//   draft too (ASSISTANT_DRAFT, worfy-polish ticket 367).
// - The draft in memory is the one copy of the text: every field mounted under a key shows it and
//   changes it (useDraft). Focus mode draws a Node in a tile while the Canvas keeps its own copy
//   mounted (focus/FocusMode.tsx); both fields show what either one types, and a send from either
//   empties both.
// - Kept like the other choices of a Session's view (transcript-view.ts): in this window's
//   localStorage, which lives in userData — worfy's data folder (ADR-0005) — so it survives a restart.
//   The copy in memory changes at once; the storage is written DRAFT_DELAY_MS after the last change,
//   and at once when the page goes (a quit, a reload). A draft past DRAFT_LIMIT characters is cut to
//   it in the storage; the window that has it keeps it whole while it is open.
// - Sending clears the draft at once (clearDraft). A Node that leaves the Layout (Delete, to the
//   trash) or that the archive takes (`archived`) takes its drafts along (dropGoneDrafts, called by
//   canvas/useLayout.ts for every Layout it takes).
// - The person's Masking choices for the message (worfy-polish ticket 309: the shield's level, the placeholders sent as
//   is; composer/masking-input.ts) live with its draft, under the same key: every field of the key shows them, a send
//   and a Node that goes take them along, and the storage has them while it has the text. They hold a level and
//   placeholders, never a real value. The level goes with the draft to whichever Session the Node has next: the text was
//   written under it. Send as is means something only by the table of the Session it was made in, so it is kept with
//   that Session (`sessionId`, `conversation`) and another one has none of it. A Session that gets another id keeps both
//   (draftMaskingRenamed). Once the last field of a key goes with nothing in it, they go too: there is no draft to
//   come back to. A stored choice that does not read by the schema is no choice.
// - The files and images attached to the message (worfy-polish ticket 368; draft-attachments.ts) live with its draft too,
//   under the same key: every field of the key shows them, a send and a Node that goes take them along. The storage has
//   no image bytes: main keeps a copy of each image for the draft (agent.attach with `holder`, this storage's own uuid),
//   and hears every image the drafts have when one leaves a draft and when the window loads (agent.draftImages): it
//   deletes the others it kept for them. A message on its way still has its images: they come back if it is not sent.
//   What main still checks, or a message gives back, after its Node went (dropGoneDrafts) goes nowhere: no draft is made
//   for a Node that is gone, and main hears that the images are not needed.
// - A draft whose send lost its answer in the link (worfy-polish ticket 319) is marked: its message may have been sent, and
//   every field of the key says so (MAY_HAVE_BEEN_SENT, src/shared/ipc/linked.ts). The drop that loses the answer also
//   makes the window load again, so the mark is stored beside the text. It holds the words of that message, and goes with
//   the next send, or once none of them is left in the field: an edit of the message keeps it, another text does not. Its
//   attachments count as its words do: a message of files alone is marked by them.
//   worfy does not take the text out by itself: the transcript names no message by the send it came from, so an equal
//   prompt there may be another one.
// - A message that was not sent comes back before what was typed meanwhile, after the ones sent before it that are back
//   already (whereBack, giveBack; worfy-polish ticket 377). One that may have been sent does not join another text; its
//   files do, and the mark knows them. A command goes alone, so nothing joins it, and it joins no text: the message then
//   waits beside the field as a draft of its own, under the field's key, APART and a number, until the person puts it
//   back (putApartBack). It has all a draft has: it is stored, and goes with its Node. Two that wait are two drafts, so
//   they never join there either.
// - Which messages came back into a draft, where each stands and in which order they were sent, is stored beside the text
//   (worfy-polish ticket 581): one that comes back after a reload takes its place among them, and one that is a paragraph of
//   another is not taken for it, also once the person edited that one (ticket 592). A draft of an older worfy has no such
//   record, and is read by its text alone.
// - A Close whose answer the link lost, of a Session whose queue the window did not know, leaves a note under the key (ticket
//   581): messages may be lost, and every field of the key says so until the next send. A later answer of that Session does not
//   take it away: the window cannot tell whether it was closed and resumed under its id since.
// - A place in a draft kept while something is awaited (a paste main masks, or one in the review sheet) moves with the
//   text that comes back before it, whichever field of the key it was kept in (keepPlace, putAt; ticket 377).
// - A draft has the line ends of its field, `\n` alone, whatever is put in it: a paste of Windows lines, a message that comes
//   back, a stored one (lineFeeds; ticket 524).
// - A storage that cannot be read reads as no draft; a draft that cannot be written holds in this
//   window alone, for as long as it is open, and a toast says so once until a write of it goes through. Another window
//   sees a draft the next time its field opens.

const PREFIX = 'worfy.draft:'
const MASKING_PREFIX = 'worfy.draftMasking:'
const MAY_BE_SENT_PREFIX = 'worfy.draftMayBeSent:'
const ATTACHMENTS_PREFIX = 'worfy.draftAttachments:'
const BACKS_PREFIX = 'worfy.draftBacks:'
const QUEUE_LOST_PREFIX = 'worfy.draftQueueLost:'
/** The uuid main keeps the images of this storage's drafts under; made with the first of them. */
const HOLDER = 'worfy.draftHolder'

/** The most characters a draft keeps in the storage (about 100 kB of text). */
export const DRAFT_LIMIT = 100_000

/** How long after the last change the storage is written, in ms. */
export const DRAFT_DELAY_MS = 300

/** Which field of a Node the draft is of: the Session view's (`chat`) or the Session Node's on the Canvas (`node`). */
export type DraftField = 'chat' | 'node'

const FIELDS: readonly DraftField[] = ['chat', 'node']

/** The key of a field's draft: `<field>:<Project>/<Node>`. */
export function draftKey(field: DraftField, projectId: string, nodeId: string): string {
  return `${field}:${projectId}/${nodeId}`
}

/** The key of the draft of the box to write to the Assistant (assistant/AssistantPanel.tsx): of the Machine, not of a Node. */
export const ASSISTANT_DRAFT = 'assistant'

/** A Session by its id of then, and by its conversation (the SDK session id), which outlives the id over a restart. */
const draftSessionSchema = z.object({ sessionId: z.string().min(1), conversation: z.string().min(1) })
export type DraftSession = z.output<typeof draftSessionSchema>

/**
 * The Masking choices of a draft: its own Session is the one of `reveal` (Send as is). `levelOf`: the Session the level
 * (`override`) counts in while the field is empty; null: whichever has the draft.
 */
const draftMaskingSchema = z.object({ ...draftSessionSchema.shape, ...messageMaskingSchema.shape, levelOf: draftSessionSchema.nullable().default(null) })
export type DraftMasking = z.output<typeof draftMaskingSchema>

/** Every draft known to this window, by key; read from the storage once, at first use. */
let drafts: Map<string, string> | null = null
/** The Masking choices of the drafts, by key; read with them. A field with no text yet may have them in memory alone. */
const maskings = new Map<string, DraftMasking>()
/** The drafts whose message may have been sent, by key: its words still in the field. Read with the drafts. */
const mayBeSent = new Map<string, readonly string[]>()
/** The attachments of the drafts, by key; read with the drafts. */
const attachments = new Map<string, readonly Chip[]>()
const NO_CHIPS: readonly Chip[] = []
/** What a message that came back stands apart from the rest by, in a field of several lines. */
const EMPTY_LINE = '\n\n'
/**
 * A message back in a draft: `turn` tells which was sent first; `settled`: main has it no more, so no queue brings it
 * again; `files`: those it came back with, for one that main may still have: `lines`, how a queue names them, '' for none,
 * and `tokens` (chipToken). Not there when they are not known: it came from a queue, or the record is of an older worfy.
 */
interface BackMessage {
  turn: number
  text: string
  settled?: true
  files?: { lines: string; tokens: readonly string[] }
}
/** The messages back in a draft, by key, in the order they came to stand in it. Read with the drafts; none for a draft of an older worfy. */
const backs = new Map<string, readonly BackMessage[]>()
/** The keys of the Nodes whose queued messages may be lost. Read with the drafts. */
const queueLost = new Set<string>()
/** Every text that came back into a draft, by key, oldest first: `by` characters at `at`. */
const moves = new Map<string, readonly { at: number; by: number }[]>()
/** How many messages were taken out of a field to be sent. */
let turns = 0
/** The attachments of the messages on their way, with the key they were sent from; `gone`: its Node went meanwhile. */
const underWay = new Set<{ key: string; chips: readonly Chip[]; gone: boolean }>()
/** What is being attached or pasted and main has not answered yet, with the key it is for; `wait`: why a send waits for it; `gone`: its Node went meanwhile. */
const arriving = new Set<{ key: string; wait: string; gone: boolean }>()
/** An image left a draft since main was told of the images they have. */
let imageLeft = false
/** The keys whose storage is behind their draft in memory. */
const pending = new Set<string>()
/** The keys whose last write the storage refused: the person was told. */
const refused = new Set<string>()
/** The fields shown now, by key: each is told when its draft changes. */
const listeners = new Map<string, Set<() => void>>()
let timer: ReturnType<typeof setTimeout> | null = null

/** A stored choice; null for one that does not read: another version wrote it, or it is damaged. */
function parsedMasking(stored: string | null): DraftMasking | null {
  try {
    return stored === null ? null : (draftMaskingSchema.safeParse(JSON.parse(stored)).data ?? null)
  } catch {
    return null
  }
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
/** The words of a text, each once. */
function wordsOf(text: string): string[] {
  return [...new Set(Array.from(segmenter.segment(text), (each) => (each.isWordLike === true ? each.segment : '')).filter((word) => word !== ''))]
}

/** What the mark of a message knows it by: its words, and its attachments. */
const tokensOf = (text: string, chips: readonly Chip[]): string[] => [...wordsOf(text), ...chips.map(chipToken)]

/** The words of a stored mark; undefined for one that does not read: no mark. */
function parsedWords(stored: string | null): string[] | undefined {
  try {
    return stored === null ? undefined : z.array(z.string()).safeParse(JSON.parse(stored)).data
  } catch {
    return undefined
  }
}

const storedBacksSchema = z.array(z.tuple([z.number(), z.number(), z.number()]).rest(z.union([z.literal('settled'), z.object({ files: z.object({ lines: z.string(), tokens: z.array(z.string()) }) })])))
/** The messages back in the stored draft `text`; none that does not stand there apart from the rest. Undefined: no record that reads. */
function parsedBacks(stored: string | null, text: string): BackMessage[] | undefined {
  let read: z.output<typeof storedBacksSchema> | undefined
  try {
    read = stored === null ? undefined : storedBacksSchema.safeParse(JSON.parse(stored)).data
  } catch {
    return undefined
  }
  return read?.flatMap(([turn, at, length, ...more]) => {
    const message = text.slice(at, at + length)
    if (length === 0 || message.length !== length || !alone(text).startsWith(alone(message), at)) return []
    return [more.reduce<BackMessage>((back, each) => ({ ...back, ...(each === 'settled' ? { settled: true } : each) }), { turn, text: message })]
  })
}

function known(): Map<string, string> {
  if (drafts !== null) return drafts
  drafts = new Map()
  try {
    const storage = globalThis.localStorage
    const keys = new Set<string>()
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      const prefix = [PREFIX, ATTACHMENTS_PREFIX, QUEUE_LOST_PREFIX].find((each) => name?.startsWith(each))
      if (name && prefix !== undefined) keys.add(name.slice(prefix.length))
    }
    for (const key of keys) {
      if (storage.getItem(QUEUE_LOST_PREFIX + key) !== null) queueLost.add(key)
      const text = lineFeeds(storage.getItem(PREFIX + key) ?? '')
      const chips = chipsFromStored(storage.getItem(ATTACHMENTS_PREFIX + key))
      if (text === '' && chips.length === 0) continue
      if (text !== '') drafts.set(key, text)
      if (chips.length > 0) attachments.set(key, chips)
      const masking = parsedMasking(storage.getItem(MASKING_PREFIX + key))
      if (masking !== null) maskings.set(key, masking)
      const words = parsedWords(storage.getItem(MAY_BE_SENT_PREFIX + key))
      if (words !== undefined) mayBeSent.set(key, words)
      const back = parsedBacks(storage.getItem(BACKS_PREFIX + key), text)
      if (back === undefined) continue
      backs.set(key, back)
      turns = Math.max(turns, ...back.map(({ turn }) => turn))
    }
    // What a crash, or a call main did not get, left on its disk goes now.
    imageLeft = storage.getItem(HOLDER) !== null
    if (imageLeft) timer ??= setTimeout(flushDrafts, DRAFT_DELAY_MS)
  } catch {
    // An unreadable storage holds no draft.
  }
  return drafts
}

/** Tells every field shown under `key` that its draft changed; a field hears of the messages that wait beside it too. */
function notify(key: string): void {
  for (const each of new Set([key, fieldOf(key)])) for (const listener of [...(listeners.get(each) ?? [])]) listener()
}

/** A key's draft changed in memory: the storage is written after DRAFT_DELAY_MS, and its fields are told. */
function changed(key: string): void {
  pending.add(key)
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(flushDrafts, DRAFT_DELAY_MS)
  notify(key)
}

/** Why a send of the draft under `key` waits: something is still on its way into it; undefined for nothing. What was meant for a Node that went does not count. */
const waitFor = (key: string): string | undefined => [...arriving].find((each) => each.key === key && !each.gone)?.wait

/** Whether a field has nothing of a message: no text and no attachment. */
const nothingIn = (key: string): boolean => readDraft(key) === '' && !attachments.has(key)

/** Writes one key's draft as memory has it now: the text cut to DRAFT_LIMIT, its attachments, its Masking choices and its mark, or no entry for an empty one. */
function store(key: string): void {
  pending.delete(key)
  if (key.startsWith(OWN)) return
  const text = known().get(key) ?? ''
  const chips = attachments.get(key)
  const masking = nothingIn(key) ? undefined : maskings.get(key)
  try {
    // The choices first: a storage too full for them keeps no newer text without them.
    if (masking === undefined) globalThis.localStorage.removeItem(MASKING_PREFIX + key)
    else globalThis.localStorage.setItem(MASKING_PREFIX + key, JSON.stringify(masking))
    if (text === '') globalThis.localStorage.removeItem(PREFIX + key)
    else globalThis.localStorage.setItem(PREFIX + key, text.slice(0, DRAFT_LIMIT))
    if (chips === undefined) globalThis.localStorage.removeItem(ATTACHMENTS_PREFIX + key)
    else globalThis.localStorage.setItem(ATTACHMENTS_PREFIX + key, chipsToStored(chips))
    refused.delete(key)
  } catch (error) {
    console.error('[drafts] could not keep the draft of a message', error)
    if (refused.has(key) || nothingIn(key)) return
    refused.add(key)
    showToast({ kind: 'error', key: 'draft-store-error', text: 'The message being written could not be saved: it stays in this window until it closes', testId: 'draft-store-error-toast' })
    return
  }
  try {
    // The mark last: a storage too full for it still keeps the text.
    const words = mayBeSent.get(key)
    if (words === undefined) globalThis.localStorage.removeItem(MAY_BE_SENT_PREFIX + key)
    else globalThis.localStorage.setItem(MAY_BE_SENT_PREFIX + key, JSON.stringify(words))
    if (queueLost.has(key)) globalThis.localStorage.setItem(QUEUE_LOST_PREFIX + key, '1')
    else globalThis.localStorage.removeItem(QUEUE_LOST_PREFIX + key)
    // Also with none of them left: a draft without the record is one of an older worfy.
    if (text === '' || !backs.has(key)) globalThis.localStorage.removeItem(BACKS_PREFIX + key)
    else globalThis.localStorage.setItem(BACKS_PREFIX + key, JSON.stringify(standing(key).map(({ message: { turn, text, settled, files }, at }) => [turn, at, text.length, ...(settled ? ['settled'] : files === undefined ? [] : [{ files }])])))
  } catch (error) {
    console.error('[drafts] could not keep the marks of a message that came back', error)
  }
}

/** Writes every draft that changed since its last write, now. */
export function flushDrafts(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  for (const key of [...pending]) store(key)
  if (imageLeft) tellDraftImages()
}

/** The holder main keeps the images of this storage's drafts under; undefined with no storage to come back to them from. */
export function draftHolder(): string | undefined {
  try {
    const known = globalThis.localStorage.getItem(HOLDER)
    if (known !== null) return known
    const made = globalThis.crypto.randomUUID()
    globalThis.localStorage.setItem(HOLDER, made)
    return made
  } catch {
    return undefined
  }
}

/** Tells main every image the drafts have, of the other windows of this storage too, so it deletes the others it kept for them. */
function tellDraftImages(): void {
  imageLeft = false
  const refs = new Set([...attachments.values(), ...[...underWay].map(({ chips }) => chips)].flatMap(refsOf))
  let holder: string | null
  try {
    const storage = globalThis.localStorage
    holder = storage.getItem(HOLDER)
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (name?.startsWith(ATTACHMENTS_PREFIX)) for (const ref of refsOf(chipsFromStored(storage.getItem(name)))) refs.add(ref)
    }
  } catch {
    // What the drafts have is not known whole: nothing may be deleted.
    return
  }
  if (holder === null) return
  // A main that did not take it (an older worfy, a link that dropped) is told when the window loads next.
  void invoke('agent.draftImages', { holder, refs: [...refs] })
}

/** The draft of a field; empty when there is none. */
export function readDraft(key: string): string {
  return known().get(key) ?? ''
}

/** Keeps a field's text as its draft: in memory now, in the storage after DRAFT_DELAY_MS. */
export function keepDraft(key: string, given: string): void {
  const text = lineFeeds(given)
  const map = known()
  if ((map.get(key) ?? '') === text) return
  if (text === '') map.delete(key)
  else map.set(key, text)
  trimMark(key)
  changed(key)
}

/** The mark of a message goes once nothing of it is left in the field. */
function trimMark(key: string): void {
  const words = mayBeSent.get(key)
  if (words === undefined) return
  const now = new Set(tokensOf(readDraft(key), readAttachments(key)))
  const left = words.filter((word) => now.has(word))
  if (left.length > 0) mayBeSent.set(key, left)
  else mayBeSent.delete(key)
}

/** The attachments of a field's draft. */
export function readAttachments(key: string): readonly Chip[] {
  known()
  return attachments.get(key) ?? NO_CHIPS
}

/** A field's text once a refused message is back in it: before what was typed meanwhile, so neither is lost, with an empty line between. */
export function withReturned(message: string, typed: string): string {
  return message === '' || typed === '' ? message + typed : message + EMPTY_LINE + typed
}

/** A message that waits beside a field is a draft of its own: under the field's key, this and a number. */
const APART = '#apart-'
/** The key of the field a message waits beside; of a field, its own. */
const fieldOf = (key: string): string => key.split(APART)[0] ?? key
/** The keys of the messages that wait beside the field of `key`, the first to wait first. */
function apartKeys(key: string): string[] {
  const keys = new Set([...known().keys(), ...attachments.keys()])
  const number = (each: string) => Number(each.slice(key.length + APART.length))
  return [...keys].filter((each) => each.startsWith(key + APART)).sort((one, other) => number(one) - number(other))
}
/** A key for one more. */
const nextApart = (key: string): string => `${key}${APART}${Number(apartKeys(key).at(-1)?.slice(key.length + APART.length) ?? 0) + 1}`

const isCommand = (text: string): boolean => text.trimStart().startsWith('/')
/** Whether a message may join what is typed in a field: a command goes alone. */
export const mayJoin = (message: string, typed: string): boolean => typed.trim() === '' || (!isCommand(message) && !isCommand(typed))

/** Whether the draft of `key` has room for a message: for its files, and for its text in the storage, which would cut the end off. */
export const hasRoom = (key: string, text: string, chips: readonly Chip[]): boolean =>
  (chips.length === 0 || readAttachments(key).length + chips.length <= MAX_ATTACHMENTS) &&
  (text === '' || readDraft(key) === '' || readDraft(key).length + EMPTY_LINE.length + text.length <= DRAFT_LIMIT)

/** Where a message that was not sent, or not known to be, goes back to. */
export interface Back {
  /** The draft it goes to: the field's, or a new one beside it. */
  key: string
  apart: boolean
  /** Its text comes back: all but one that may have been sent, beside another text. */
  text: boolean
  /** A text is there already. */
  typed: boolean
  /** A text or a file is there already, or is on its way into it. */
  stands: boolean
}

/** Where the message `text`, taken out of the field of `key`, goes back to; `lost`: it may have been sent. */
export function whereBack(key: string, text: string, lost: boolean): Back {
  const apart = !mayJoin(text, readDraft(key))
  const to = apart ? nextApart(key) : key
  const typed = readDraft(to) !== ''
  return { key: to, apart, text: text !== '' && (!typed || !lost), typed, stands: !nothingIn(to) || waitFor(to) !== undefined }
}

/**
 * A message that was not sent. `turn`: of its take; `earlier`: the mark it had before this send; `lost`: this send may have
 * reached main; `queued`: it is known as a queue shows it, so with no `chips` nobody knows whether it had files.
 */
export interface Unsent {
  queued?: true
  text: string
  chips: readonly Chip[]
  turn: number
  lost: boolean
  earlier: readonly string[] | undefined
}

/** Puts a message back where whereBack says. True: the draft there says that it may have been sent. */
export function giveBack(to: Pick<Back, 'key' | 'text'>, { text, chips, turn, lost, earlier, queued }: Unsent): boolean {
  const doubted = lost || earlier !== undefined
  if (to.text) returnText(to.key, text, turn, !doubted ? NOT_IN_MAIN : queued && chips.length === 0 ? {} : mayBeInMain(chips))
  returnChips(to.key, chips)
  return doubted && markMayBeSent(to.key, to.text ? text : '', chips, lost ? undefined : earlier)
}

/** A message of a queue that comes back to a field: its Session closed (worfy-polish ticket 568). */
export interface ReturnedToField {
  text: string
  chips: readonly Chip[]
}

/** A text with what parts it from the others in a field: found so, it is a message of its own and no part of a word. */
const alone = (text: string): string => EMPTY_LINE + text + EMPTY_LINE

/** From where to where a message stands in a draft. */
interface Place {
  at: number
  end: number
}

/** The first place of `text` apart from the rest of a draft (`all`: alone of it) that none of `taken` has; undefined for none. */
function freePlace(all: string, text: string, taken: readonly Place[]): Place | undefined {
  for (let at = all.indexOf(alone(text)); at !== -1; at = all.indexOf(alone(text), at + 1)) {
    const end = at + text.length
    if (taken.every((other) => end <= other.at || at >= other.end)) return { at, end }
  }
  return undefined
}

/** The messages back in the draft of `key` that still stand in it apart from the rest, each with its place, the first in it first. */
function standing(key: string): (Place & { message: BackMessage })[] {
  const all = alone(readDraft(key))
  const back = backs.get(key) ?? []
  let from = 0
  const inOrder = back.flatMap((message) => {
    const at = all.indexOf(alone(message.text), from)
    if (at === -1) return []
    const end = at + message.text.length
    from = end + EMPTY_LINE.length
    return [{ message, at, end }]
  })
  if (inOrder.length === back.length) return inOrder
  // One of them is gone or edited: the longest goes first, so that one the person deleted is not found in a paragraph of another.
  const found: (Place & { message: BackMessage })[] = []
  for (const message of [...back].sort((a, b) => b.text.length - a.text.length)) {
    const place = freePlace(all, message.text, found)
    if (place !== undefined) found.push({ message, ...place })
  }
  return found.sort((a, b) => a.at - b.at)
}

/** What main has of a message that came back (BackMessage). */
type InMain = Pick<BackMessage, 'settled' | 'files'>
const NOT_IN_MAIN: InMain = { settled: true }
/** The lines a queue names `chips` in, at the end of the text; '' for none. */
const linesOf = (chips: readonly Chip[]): string => lineFeeds(messageText('', chips.map(({ attachment }) => attachment)))
/** Whether a message back with `files` had `chips`. Pasted pictures share a name: the hash tells them apart when both sides know it. */
const areFilesOf = ({ lines, tokens }: NonNullable<BackMessage['files']>, chips: readonly Chip[]): boolean =>
  lines === linesOf(chips) && chips.every((chip) => chip.ref === undefined || tokens.includes(chipToken(chip)) || tokens.includes(chipToken({ ...chip, ref: undefined })))
/** A message with `chips` main may still have. */
const mayBeInMain = (chips: readonly Chip[]): InMain => ({ files: { lines: linesOf(chips), tokens: chips.map(chipToken) } })

/**
 * Those of `chips` that `lines`, the end of a message as a queue shows it, names, each name there for one of them. The
 * longest goes first: a path may begin another one, also up to a comma in its name.
 */
function namedIn(lines: string, chips: readonly Chip[]): Chip[] {
  let left = lines
  const nameOf = ({ attachment }: Chip) => (attachment.kind === 'file' ? attachment.path : attachment.name)
  const named = [...chips].sort((one, other) => nameOf(other).length - nameOf(one).length).filter((chip) => {
    const at = left.indexOf(nameOf(chip))
    if (at === -1) return false
    left = left.slice(0, at) + left.slice(at + nameOf(chip).length)
    return true
  })
  return chips.filter((chip) => named.includes(chip))
}

/** Whether `text` is `message` as a window sees it in the queue: there its files are named in the text, not beside it. */
function namesFilesOf(text: string, message: ReturnedToField): boolean {
  if (message.chips.length === 0) return false
  const files = message.chips.map(({ attachment }) => attachment)
  if (text === lineFeeds(messageText(message.text, files))) return true
  // A file whose path Masking changed for a Linked machine stands in the text of the message itself: only then the lines are read.
  const beside = attachmentLines(messageText('', files))
  const [seen, own] = [attachmentLines(text), attachmentLines(message.text)]
  const list = (names: readonly string[]) => [...names].sort().join('\n')
  return seen.typed === own.typed && list(seen.files) === list([...own.files, ...beside.files]) && list(seen.images) === list([...own.images, ...beside.images])
}

/**
 * Whether `seen`, a path as main names it to a Linked machine, may be `path` with what Masking hides in it as placeholders.
 * Something of the file's own name must be left to tell it by: a message taken for another one is lost. The rule rests on where
 * a file a Linked machine sends lies: in a folder of its own named by a UUID (copyDir of src/main/agent/attachments.ts), so the
 * paths of two files are never alike but for what is hidden in them. A Project that hides Identifiers hides that folder too:
 * there two files of one name under one text are taken for the same.
 */
function isMaskedPath(seen: string, path: string): boolean {
  const own = seen.split(PLACEHOLDER)
  if (own.length < 2 || !/[\p{L}\p{N}]/u.test(baseName(seen).replace(/\.[^.]*$/u, '').replaceAll(PLACEHOLDER, ''))) return false
  return new RegExp(`^${own.map((part) => part.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&')).join('.+')}$`, 'u').test(path)
}

/** Whether `seen` are `paths`, some of them masked (isMaskedPath); false also when it is not sure which is which. */
function areMaskedPaths(seen: readonly string[], paths: readonly string[]): boolean {
  const left = [...paths]
  const masked = seen.filter((each) => {
    const at = left.indexOf(each)
    if (at !== -1) left.splice(at, 1)
    return at === -1
  })
  const matches = masked.map((each) => left.filter((path) => isMaskedPath(each, path)))
  return masked.length > 0 && masked.length === left.length && matches.every((each) => each.length === 1) && new Set(matches.flat()).size === left.length
}

/**
 * Where a message of a queue is back already: the draft, and which of the messages back in it, when that is known.
 * `withFiles`: with its files beside it, which the queue names in its text.
 */
interface Found {
  key: string
  message?: BackMessage
  withFiles?: true
}

/** The attachments in the draft of `key` whose message may have been sent. */
const doubtedChips = (key: string): Chip[] => readAttachments(key).filter((chip) => readMayBeSent(key)?.includes(chipToken(chip)))

/**
 * Where each of `messages` is back from a close whose answer was lost, in the field of `key` or beside it: in a draft that
 * says it may have been sent, a place for one of them only. By the messages known to be back there, and in a draft of an
 * older worfy by its text: the longest goes first, so that one which is a paragraph of another does not take its place.
 */
function backAlready(key: string, messages: readonly ReturnedToField[]): Map<ReturnedToField, Found> {
  const found = new Map<ReturnedToField, Found>()
  const drafts = [key, ...apartKeys(key)].flatMap((each) => {
    const units = standing(each)
    // A text without a word has no mark once its file is taken away: its record still knows it.
    const marked = readMayBeSent(each) ?? (units.some(({ message }) => message.settled !== true) ? [] : undefined)
    return marked === undefined ? [] : [{ key: each, all: alone(readDraft(each)), units, chips: doubtedChips(each), marked: (text: string) => wordsOf(text).every((word) => marked.includes(word)), taken: [] as Place[] }]
  })
  const find = (one: ReturnedToField): Found | undefined => {
    const unitOf = (draft: (typeof drafts)[number], same: (message: BackMessage) => boolean): BackMessage | undefined => {
      const unit = draft.units.find(({ message, at }) => message.settled !== true && same(message) && draft.marked(message.text) && !draft.taken.some((other) => other.at === at))
      if (unit !== undefined) draft.taken.push(unit)
      return unit?.message
    }
    // Of two with one text, the one whose files are named there is the one with the files. The same words with other files
    // are another message.
    for (const same of [({ text }: BackMessage) => namesFilesOf(text, one), ({ text, files }: BackMessage) => text === one.text && (files === undefined || areFilesOf(files, one.chips))]) {
      for (const draft of drafts) {
        const message = unitOf(draft, same)
        if (message !== undefined) return { key: draft.key, message }
      }
    }
    if (one.text === '') return undefined
    // The send lost its answer, and then the close: the message is back with its files, and the window's queue names them in
    // its text. By what its record says they were, also when the person took one away since; with no such record, by those
    // that are there.
    for (const draft of one.chips.length > 0 ? [] : drafts) {
      const beside = (text: string): Chip[] => (one.text.startsWith(text) ? namedIn(one.text.slice(text.length), draft.chips) : [])
      const message = unitOf(draft, ({ text, files }) => (files === undefined ? namesFilesOf(one.text, { text, chips: beside(text) }) : files.lines !== '' && one.text === text + EMPTY_LINE + files.lines))
      const chips = message?.files?.tokens.flatMap((token) => draft.chips.find((chip) => chipToken(chip) === token) ?? []) ?? beside(message?.text ?? '')
      if (message === undefined && !namesFilesOf(one.text, { text: '', chips })) continue
      draft.chips = draft.chips.filter((chip) => !chips.includes(chip))
      return { key: draft.key, ...(message === undefined ? {} : { message }), withFiles: true }
    }
    for (const draft of drafts) {
      // What such a draft has beside the messages known to be back is the person's own text.
      if (backs.has(draft.key) || !draft.marked(one.text)) continue
      const place = freePlace(draft.all, one.text, [...draft.units, ...draft.taken])
      if (place === undefined) continue
      draft.taken.push(place)
      return { key: draft.key }
    }
    return undefined
  }
  for (const one of [...messages].sort((a, b) => b.text.length - a.text.length)) {
    const at = find(one)
    if (at !== undefined) found.set(one, at)
  }
  // Those whose files Masking hides from this Machine (worfy-polish ticket 599), after the ones known for sure. Only one that can be no
  // other: a text that stands twice is better than a message lost.
  const places = messages.filter((one) => !found.has(one)).flatMap((one) => drafts.flatMap((draft) => maskedIn(one, draft).map((place) => ({ one, draft, ...place }))))
  for (const { one, draft, unit, chips } of places) {
    const isSame = (other: (typeof places)[number]): boolean => other.one === one || (unit === undefined ? other.chips.some((chip) => chips.includes(chip)) : other.unit === unit)
    if (places.filter(isSame).length === 1) found.set(one, { key: draft.key, ...(unit === undefined ? {} : { message: unit.message }), withFiles: true })
  }
  return found
}

/**
 * Where `one`, a message that names files with a masked path in its text, may stand in a draft: as a message back there (`unit`)
 * with the files its record says, or, with files alone, as `chips` of it.
 */
function maskedIn(one: ReturnedToField, draft: { units: ReturnType<typeof standing>; marked: (text: string) => boolean; taken: readonly Place[]; chips: readonly Chip[] }): { unit?: ReturnType<typeof standing>[number]; chips: Chip[] }[] {
  const seen = attachmentLines(one.text)
  const [files, images] = [[...seen.files], [...seen.images]]
  for (const { attachment } of one.chips) {
    if (attachment.kind === 'file') files.push(attachment.path)
    else images.push(attachment.name)
  }
  if (seen.typed === '') {
    const chips = draft.chips.filter(({ attachment }) => attachment.kind === 'file')
    const those = files.map((file) => chips.filter(({ attachment }) => attachment.kind === 'file' && (attachment.path === file || isMaskedPath(file, attachment.path))))
    const sure = those.every((each) => each.length === 1) && new Set(those.flat()).size === files.length
    return sure && files.length > 0 && images.length === 0 ? [{ chips: those.flat() }] : []
  }
  return draft.units.flatMap((unit) => {
    const { text, settled, files: noted } = unit.message
    if (settled === true || noted === undefined || text !== seen.typed || !draft.marked(text) || draft.taken.some((other) => other.at === unit.at)) return []
    const own = attachmentLines(noted.lines)
    return own.images.join('\n') === images.join('\n') && areMaskedPaths(files, own.files) ? [{ unit, chips: [] }] : []
  })
}

/** Notes that main has `message`, back in the draft of `key`, no more. */
function settle(key: string, message: BackMessage): BackMessage {
  const settled = { ...message, settled: true as const }
  backs.set(key, (backs.get(key) ?? []).map((each) => (each === message ? settled : each)))
  changed(key)
  return settled
}

/** Puts `text` in the place of `message` in the draft of `key`: its files came beside it, so the lines that named them go. */
function replaceBack(key: string, message: BackMessage, text: string): void {
  const place = standing(key).find((each) => each.message === message)
  if (place === undefined || message.text === text) return
  const now = readDraft(key)
  const { at, end } = place
  const [before, after] = [now.slice(0, at), now.slice(end)]
  // With no text left of it, one of the two empty lines around it goes too.
  const next = text !== '' ? before + text + after : after === '' ? before.slice(0, -EMPTY_LINE.length) : before + after.slice(EMPTY_LINE.length)
  backs.set(key, (backs.get(key) ?? []).flatMap((each) => (each !== message ? [each] : text === '' ? [] : [{ ...message, text }])))
  moves.set(key, [...(moves.get(key) ?? []), { at: end, by: next.length - now.length }])
  keepDraft(key, next)
}

/**
 * Puts the messages of a closed Session's queue back into the field of `key`, in their order, before what is typed there.
 * One that may not join waits beside the field (mayJoin), and so does one the field has no room for (hasRoom). `lost`: the
 * link lost the answer to the close, so the queue may still have them. The next close brings them again: a text that is
 * back already comes no second time, only the files main gives with it, and the lines that named them in the text go. A
 * file that came back with a send whose answer was lost comes no second time either, also when the person took it away.
 */
export function returnQueue(key: string, messages: readonly ReturnedToField[], lost = false): void {
  const queued = messages.map(({ text, chips }) => ({ text: lineFeeds(text), chips }))
  const back = backAlready(key, queued)
  const chipsBack = [key, ...apartKeys(key)].flatMap((each) => doubtedChips(each).map((chip) => ({ key: each, token: chipToken(chip) })))
  for (const [index, one] of queued.entries()) {
    const there = back.get(one)
    if (there?.message !== undefined) {
      const message = lost ? there.message : settle(there.key, there.message)
      if (there.withFiles !== true) replaceBack(there.key, message, one.text)
    }
    const text = there === undefined ? one.text : ''
    const to = there?.key ?? whereBack(key, text, false).key
    // An image without a copy in main has only its name, and another image can have the same one: it comes.
    const isBack = (chip: Chip): boolean => {
      if (chip.attachment.kind === 'image' && chip.ref === undefined) return false
      const at = chipsBack.findIndex((each) => each.key === to && each.token === chipToken(chip))
      if (at !== -1) return chipsBack.splice(at, 1).length > 0
      // It came back with its message and is not there: the person took it away.
      return there?.message?.files?.tokens.includes(chipToken(chip)) === true
    }
    const missing = one.chips.filter((chip) => !isBack(chip))
    const fits = hasRoom(to, text, missing)
    // A message that waits beside the field has its files with it, also one that is in the field already.
    const chips = fits || text === '' ? missing : one.chips
    if (text === '' && chips.length === 0) continue
    // It was sent before the next ones: with one of them back already, it goes before that one.
    const next = queued.slice(index + 1).map((each) => back.get(each)).find((each) => each?.key === to && each.message !== undefined)?.message
    const turn = next === undefined ? (turns += 1) : next.turn - 0.5
    giveBack({ key: fits ? to : nextApart(key), text: text !== '' }, { text, chips, turn, lost, earlier: undefined, queued: true })
  }
  // main has them no more: the storage does before the window may go.
  flushDrafts()
}

/** What a window knows of the queue of a Session it closes; null: main has not said what waits there. */
export interface ClosingSession {
  queue: Pick<QueueSnapshot, 'items'> | null
}

/**
 * The answer to a close came: the messages of a person in the queue go back into the field of `key` (returnQueue). `told`:
 * what main gave back; undefined for an answer that does not bring them, of an older worfy or (`lost`) one the link lost:
 * then those the window knows of come back, and when it knows of no queue, the field says that messages may be lost.
 */
export function queueClosed(key: string, { queue }: ClosingSession, told: readonly ReturnedMessage[] | undefined, lost: boolean): void {
  const chipsOf = ({ attachments }: ReturnedMessage) => attachments.map(({ attachment, ref }) => chipOf({ attachment, ref }))
  returnQueue(key, told?.map((message) => ({ text: message.text, chips: chipsOf(message) })) ?? personsQueued(queue).map(({ text }) => ({ text, chips: [] })), lost)
  if (told !== undefined || queue !== null) return
  queueLost.add(key)
  changed(key)
  flushDrafts()
}

/** Whether queued messages may be lost (queueClosed), for the fields of `key`. */
export function useQueueLost(key: string): boolean {
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key])
  return useSyncExternalStore(subscribe, () => {
    known()
    return queueLost.has(key)
  })
}

/** Puts the message that waits under `from` back into its field, with its files and its mark; its Masking choices are the field's to join (InputMasking.putBack). */
export function putApartBack(from: string): void {
  const key = fieldOf(from)
  const [text, chips, words] = [readDraft(from), readAttachments(from), readMayBeSent(from)]
  const back = backs.get(from)?.[0]
  returnText(key, text, back?.turn ?? 0, back?.settled === true || words === undefined ? NOT_IN_MAIN : back?.files === undefined ? {} : { files: back.files })
  returnChips(key, chips)
  if (words !== undefined) markMayBeSent(key, text, chips, words)
  // The storage has it in its new place before it leaves the old one.
  flushDrafts()
  clearDraft(from)
}

/** Puts `message` before the text of a draft, after the last of the messages sent before it that are back and stand there as they came. */
function returnText(key: string, sent: string, turn: number, inMain: InMain): void {
  if (sent === '') return
  const message = lineFeeds(sent)
  const now = readDraft(key)
  const stand = standing(key)
  const back = stand.map((each) => each.message)
  const count = back.findLastIndex((each) => each.turn <= turn) + 1
  const end = stand[count - 1]?.end ?? 0
  const at = count === 0 ? 0 : Math.min(end + EMPTY_LINE.length, now.length)
  const next = withReturned(withReturned(now.slice(0, end), message), now.slice(at))
  backs.set(key, [...back.slice(0, count), { turn, text: message, ...inMain }, ...back.slice(count)])
  moves.set(key, [...(moves.get(key) ?? []), { at, by: next.length - now.length }])
  keepDraft(key, next)
}

/** Puts attachments back into a draft, in the order they were attached: so those of a message sent before stand first. */
function returnChips(key: string, chips: readonly Chip[]): void {
  if (chips.length > 0) keepAttachments(key, [...readAttachments(key), ...chips].sort((one, other) => one.key - other.key))
}

/** A place in a draft's text, from `start` to `end`, as it was when `since` texts had come back into it. */
export interface KeptPlace {
  start: number
  end: number
  since: number
}

/** Keeps a place in the draft under `key` for what comes later (placeNow, putAt). */
export const keepPlace = (key: string, start: number, end = start): KeptPlace => ({ start, end, since: moves.get(key)?.length ?? 0 })

/** Where a kept place is now. `edge`: the end of the texts that came back before it, -1 for none; `cut`: one came back into the middle of it. */
export function placeNow(key: string, { start, end, since }: KeptPlace): { start: number; end: number; edge: number; cut: boolean } {
  const now = { start, end, edge: -1, cut: false }
  for (const { at, by } of (moves.get(key) ?? []).slice(since)) {
    if (at <= now.start) {
      now.start += by
      now.end += by
      now.edge = Math.max(now.edge, at) + by
    } else if (at < now.end) {
      // What replaces a selection never takes a message out that came back into the middle of it.
      now.end = at
      now.cut = true
    }
  }
  return now
}

/** The text of the draft that stays when something goes in place of a kept place of it: what is before and after it, a line each. */
export function textAround(key: string, place: KeptPlace): string {
  const text = readDraft(key)
  const { start, end } = placeNow(key, place)
  return `${text.slice(0, start)}\n${text.slice(end)}`
}

/**
 * Puts `inserted` in place of a kept place of the draft; answers where it stands now. An empty line parts it from a
 * message that came back right before it, or into the middle of it. `type` puts the same piece into the field itself first,
 * as typed (type-into.ts): it gets the draft's text before it, and what goes where.
 */
export function putAt(key: string, place: KeptPlace, inserted: string, type?: (before: string, start: number, end: number, put: string) => void): { start: number; end: number } {
  const text = readDraft(key)
  const now = placeNow(key, place)
  const start = Math.min(now.start, text.length)
  const before = text.slice(0, start)
  const put = (before !== '' && start <= now.edge && !before.endsWith(EMPTY_LINE) ? EMPTY_LINE : '') + lineFeeds(inserted) + (now.cut ? EMPTY_LINE : '')
  const end = Math.max(start, now.end)
  type?.(text, start, end, put)
  keepDraft(key, before + put + text.slice(end))
  return { start, end: start + put.length }
}

/** Keeps the attachments of a field's draft as keepDraft keeps its text. */
function keepAttachments(key: string, chips: readonly Chip[]): void {
  const before = readAttachments(key)
  if (before === chips) return
  if (chips.length === 0) attachments.delete(key)
  else attachments.set(key, chips)
  noteImagesLeft(before, chips)
  trimMark(key)
  changed(key)
}

/** An image of `before` that is not in `after` left its draft: main is told with the next write. */
function noteImagesLeft(before: readonly Chip[], after: readonly Chip[]): void {
  const has = new Set(refsOf(after))
  if (refsOf(before).some((ref) => !has.has(ref))) imageLeft = true
}

/** Attachments no draft takes: main is told soon that their images are not needed. */
function letGo(chips: readonly Chip[]): void {
  noteImagesLeft(chips, NO_CHIPS)
  if (imageLeft) timer ??= setTimeout(flushDrafts, DRAFT_DELAY_MS)
}

/** The mark of a field's draft whose message may have been sent (markMayBeSent): its words; undefined for none. */
export function readMayBeSent(key: string): readonly string[] | undefined {
  known()
  return mayBeSent.get(key)
}

/**
 * Marks the draft under `key` as one with a message in it that may have been sent: `text` and its attachments, or what
 * of the two came back. `earlier`: the mark it had before this send, when only an earlier one may have gone. False, and
 * no mark, when nothing came back. The mark of another message in the draft stays beside it.
 */
function markMayBeSent(key: string, text: string, chips: readonly Chip[], earlier?: readonly string[]): boolean {
  if (text === '' && chips.length === 0) return false
  mayBeSent.set(key, [...new Set([...(mayBeSent.get(key) ?? []), ...(earlier ?? tokensOf(text, chips))])])
  changed(key)
  return true
}

/** The Masking choices of a field's draft; null when the person made none. */
export function readDraftMasking(key: string): DraftMasking | null {
  known()
  return maskings.get(key) ?? null
}

/** Keeps the Masking choices of a field's draft as keepDraft keeps its text; null, or none in them: no choices. */
export function keepDraftMasking(key: string, masking: DraftMasking | null): void {
  if (readDraftMasking(key) === masking) return
  if (masking === null || (masking.override === undefined && masking.reveal.length === 0)) maskings.delete(key)
  else maskings.set(key, masking)
  changed(key)
}

/**
 * The Session `from` goes on under the id `to` with the same table (main keeps it): the choices made in it go along. The
 * id of before stays beside the new one, since a view may still have it.
 */
export function draftMaskingRenamed(from: string, to: string): void {
  known()
  const was = (session: DraftSession | null) => session !== null && (session.sessionId === from || session.conversation === from)
  const now: DraftSession = { sessionId: from, conversation: to }
  for (const [key, masking] of [...maskings]) {
    if (was(masking) || was(masking.levelOf)) keepDraftMasking(key, { ...masking, ...(was(masking) ? now : {}), levelOf: was(masking.levelOf) ? now : masking.levelOf })
  }
}

/** Forgets a field's draft with its attachments, its Masking choices and its mark, in memory and in the storage, now: the message was sent. */
export function clearDraft(key: string): void {
  const hadText = known().delete(key)
  const hadNote = queueLost.delete(key)
  mayBeSent.delete(key)
  backs.delete(key)
  noteImagesLeft(readAttachments(key), NO_CHIPS)
  const hadFiles = attachments.delete(key)
  const had = maskings.delete(key) || hadText || hadFiles || hadNote
  store(key)
  if (imageLeft) timer ??= setTimeout(flushDrafts, DRAFT_DELAY_MS)
  if (had) notify(key)
}

/**
 * Drops the drafts of the Nodes of `projectId` that `after` no longer shows: archived in it, or in
 * `before` and gone from it (deleted). A Node absent from both is left alone: it may be one this
 * window has not seen in a Layout yet.
 */
export function dropGoneDrafts(projectId: string, before: Layout | undefined, after: Layout): void {
  const keys = new Set([...known().keys(), ...maskings.keys(), ...attachments.keys(), ...queueLost.keys(), ...[...underWay, ...arriving].map(({ key }) => key)])
  if (keys.size === 0) return
  const now = new Map(after.nodes.map((node) => [node.id, node]))
  const had = new Set(before?.nodes.map((node) => node.id) ?? [])
  const prefixes = FIELDS.map((field) => draftKey(field, projectId, ''))
  for (const key of keys) {
    const prefix = prefixes.find((each) => key.startsWith(each))
    if (prefix === undefined) continue
    const nodeId = fieldOf(key).slice(prefix.length)
    const node = now.get(nodeId)
    if (node === undefined ? !had.has(nodeId) : !isArchived(node)) continue
    clearDraft(key)
    for (const each of [...underWay, ...arriving]) if (each.key === key) each.gone = true
  }
}

/** Tells `listener` of every change of the draft under `key`, before its fields show it, until the function answered is called. */
export function listen(key: string, listener: () => void): () => void {
  const shown = listeners.get(key) ?? new Set()
  listeners.set(key, shown.add(listener))
  return () => {
    shown.delete(listener)
    if (shown.size > 0) return
    listeners.delete(key)
    if (key.startsWith(OWN)) for (const kept of [known(), attachments, maskings, mayBeSent, backs, moves, queueLost]) kept.delete(key)
    // The last field went with nothing in it: choices of no draft.
    if (nothingIn(key)) maskings.delete(key)
  }
}

/** What a field keeps under `key` (none: a plain state), read and changed by `read` and `keep`; `none` for nothing. */
function useKept<T>(key: string | undefined, none: T, read: (key: string) => T, keep: (key: string, value: T) => void): [T, Dispatch<SetStateAction<T>>] {
  const [plain, setPlain] = useState(none)
  const subscribe = useCallback((listener: () => void) => (key === undefined ? () => undefined : listen(key, listener)), [key])
  const kept = useSyncExternalStore(subscribe, () => (key === undefined ? none : read(key)))
  const set = useCallback(
    (next: SetStateAction<T>) => {
      if (key === undefined) setPlain(next)
      else keep(key, typeof next === 'function' ? (next as (now: T) => T)(read(key)) : next)
    },
    [key, read, keep],
  )
  return [key === undefined ? plain : kept, set]
}

/** The key of a field with no draft: what is in it is its own, in memory, and goes with it. */
const OWN = 'own:'
let ownKeys = 0

/** The key a field keeps its message under: its draft's, or one of its own. */
export function useFieldKey(draft: string | undefined): string {
  const [own] = useState(() => `${OWN}${ownKeys++}`)
  return draft ?? own
}

/**
 * A field's text kept as its draft under `key`. Opens with the draft there is,
 * and keeps every change. A new key shows its own draft. Every field under one key shows the same
 * text: the draft in memory, not a copy of it.
 */
export function useDraft(key: string): [string, Dispatch<SetStateAction<string>>] {
  return useKept(key, '', readDraft, keepDraft)
}

/** What a field does with the attachments of its message (useAttachments). */
export interface FieldAttachments {
  chips: readonly Chip[]
  /** The attachments as they are now, ahead of the next render: attaching and sending are async. */
  now: () => readonly Chip[]
  /**
   * Something is being attached: `add` puts in what main took, unless the Node is gone by then; `end`: no more of it comes.
   * A pasted text main still masks is on its way too, with a `wait` of its own.
   */
  attach: (wait?: string) => { add: (chips: readonly Chip[]) => void; end: () => void }
  /** Why a send waits: something any field of the draft attaches or pastes is not in it yet, and the message would go without it (worfy-polish ticket 432). */
  waitFor: () => string | undefined
  remove: (key: number) => void
  /** An image did not load from main's copy (goneChip). */
  gone: (key: number) => void
  /** How many more the message takes, counting those of a message on its way, and of the ones that wait beside the field. */
  room: () => number
  /** Asks main for what the draft was read back with: the images' bytes, and whether each file is still there (readChips). */
  check: (sessionId: string) => Promise<void>
  /** Takes them out of the field, for a message on its way. */
  take: () => TakenAttachments
}

/** The attachments of a message on its way. */
export interface TakenAttachments {
  chips: readonly Chip[]
  /** Which of the messages taken it is: a later one has a greater number. */
  turn: number
  /** Its Node went meanwhile, its drafts with it: nothing of the message has a field to come back to. */
  gone: () => boolean
  /** The message is on its way no more: sent, or back in a draft (giveBack). */
  settle: () => void
}

/** The attachments of the draft under `id`, kept and shared as its text is (useDraft). */
export function useAttachments(id: string): FieldAttachments {
  const subscribe = useCallback((listener: () => void) => listen(id, listener), [id])
  const chips = useSyncExternalStore(subscribe, () => readAttachments(id))
  const act = useMemo(() => {
    const now = () => readAttachments(id)
    const each = (change: (chip: Chip) => Chip) => {
      const next = now().map(change)
      if (next.some((chip, index) => chip !== now()[index])) keepAttachments(id, next)
    }
    return {
      now,
      attach: (wait = WAIT_FOR_IMAGES) => {
        const one = { key: id, wait, gone: false }
        arriving.add(one)
        return {
          add: (more: readonly Chip[]) => (one.gone ? letGo(more) : keepAttachments(id, [...now(), ...more])),
          end: () => {
            arriving.delete(one)
            notify(id)
          },
        }
      },
      waitFor: () => waitFor(id),
      remove: (chip: number) => keepAttachments(id, now().filter((other) => other.key !== chip)),
      gone: (chip: number) => each((other) => (other.key === chip ? goneChip(other) : other)),
      room: () => roomFor([...underWay].reduce((sum, message) => sum + (message.key === id ? message.chips.length : 0), [id, ...apartKeys(id)].reduce((sum, each) => sum + readAttachments(each).length, 0))),
      check: async (sessionId: string) => {
        const read = await readChips(now(), sessionId, invoke)
        each((chip) => read.get(chip.key) ?? chip)
      },
      take: () => {
        const message = { key: id, chips: now(), gone: false }
        underWay.add(message)
        keepAttachments(id, NO_CHIPS)
        turns += 1
        return {
          chips: message.chips,
          turn: turns,
          gone: () => message.gone,
          settle: () => {
            underWay.delete(message)
            if (message.gone) letGo(message.chips)
          },
        }
      },
    }
  }, [id])
  return { chips, ...act }
}

/** The Masking choices of the draft under `key`, kept and shared as its text is (useDraft). */
export function useDraftMasking(key: string | undefined): [DraftMasking | null, Dispatch<SetStateAction<DraftMasking | null>>] {
  return useKept<DraftMasking | null>(key, null, readDraftMasking, keepDraftMasking)
}

/** The keys of the messages that wait beside the field of `key` (putApartBack), the first to wait first. */
export function useApart(key: string): string[] {
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key])
  const keys = useSyncExternalStore(subscribe, () => apartKeys(key).join('\n'))
  return keys === '' ? [] : keys.split('\n')
}

/** Whether the message of the draft under `key` may have been sent already; every field of the key is told. */
export function useMayBeSent(key: string): boolean {
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key])
  return useSyncExternalStore(subscribe, () => readMayBeSent(key) !== undefined)
}

/**
 * What went wrong at the field of `key` that shows `text`. The line about a message that may have been sent goes once the
 * field is emptied, and the one about what a send waits for once it is there; any other reason stays until it is set again.
 */
export function useFieldProblem(key: string, text: string): [string | null, Dispatch<SetStateAction<string | null>>] {
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(text)
  const subscribe = useCallback((listener: () => void) => listen(key, listener), [key])
  const wait = useSyncExternalStore(subscribe, () => waitFor(key))
  if (WAITS.has(problem) && problem !== wait) setProblem(null)
  if (shown !== text) {
    setShown(text)
    if (text === '' && (problem === MAY_HAVE_BEEN_SENT || problem === PREVIOUS_MAY_HAVE_BEEN_SENT)) setProblem(null)
  }
  return [problem, setProblem]
}

// A quit or a reload goes before the timer fires: the drafts are written as the page goes.
globalThis.addEventListener?.('pagehide', flushDrafts)
globalThis.addEventListener?.('beforeunload', flushDrafts)
