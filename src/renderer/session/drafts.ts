import { useCallback, useMemo, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { z } from 'zod'
import { messageMaskingSchema } from '../../shared/ipc/agent'
import { MAY_HAVE_BEEN_SENT, PREVIOUS_MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import { isArchived, type Layout } from '../../shared/layout/types'
import { invoke } from '../ipc'
import { showToast } from '../toast/toasts'
import { roomFor } from './attach-files'
import { chipsFromStored, chipsToStored, chipToken, goneChip, readChips, refsOf, type Chip } from './draft-attachments'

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
// - A storage that cannot be read reads as no draft; a draft that cannot be written holds in this
//   window alone, for as long as it is open, and a toast says so once until a write of it goes through. Another window
//   sees a draft the next time its field opens.

const PREFIX = 'worfy.draft:'
const MASKING_PREFIX = 'worfy.draftMasking:'
const MAY_BE_SENT_PREFIX = 'worfy.draftMayBeSent:'
const ATTACHMENTS_PREFIX = 'worfy.draftAttachments:'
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
/** The attachments of the messages on their way, with the key they were sent from; `gone`: its Node went meanwhile. */
const underWay = new Set<{ key: string; chips: readonly Chip[]; gone: boolean }>()
/** What is being attached and main has not answered yet, with the key it is for; `gone`: its Node went meanwhile. */
const arriving = new Set<{ key: string; gone: boolean }>()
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

function known(): Map<string, string> {
  if (drafts !== null) return drafts
  drafts = new Map()
  try {
    const storage = globalThis.localStorage
    const keys = new Set<string>()
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      const prefix = [PREFIX, ATTACHMENTS_PREFIX].find((each) => name?.startsWith(each))
      if (name && prefix !== undefined) keys.add(name.slice(prefix.length))
    }
    for (const key of keys) {
      const text = storage.getItem(PREFIX + key) ?? ''
      const chips = chipsFromStored(storage.getItem(ATTACHMENTS_PREFIX + key))
      if (text === '' && chips.length === 0) continue
      if (text !== '') drafts.set(key, text)
      if (chips.length > 0) attachments.set(key, chips)
      const masking = parsedMasking(storage.getItem(MASKING_PREFIX + key))
      if (masking !== null) maskings.set(key, masking)
      const words = parsedWords(storage.getItem(MAY_BE_SENT_PREFIX + key))
      if (words !== undefined) mayBeSent.set(key, words)
    }
    // What a crash, or a call main did not get, left on its disk goes now.
    imageLeft = storage.getItem(HOLDER) !== null
    if (imageLeft) timer ??= setTimeout(flushDrafts, DRAFT_DELAY_MS)
  } catch {
    // An unreadable storage holds no draft.
  }
  return drafts
}

/** Tells every field shown under `key` that its draft changed. */
function notify(key: string): void {
  for (const listener of [...(listeners.get(key) ?? [])]) listener()
}

/** A key's draft changed in memory: the storage is written after DRAFT_DELAY_MS, and its fields are told. */
function changed(key: string): void {
  pending.add(key)
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(flushDrafts, DRAFT_DELAY_MS)
  notify(key)
}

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
  } catch (error) {
    console.error('[drafts] could not keep the mark of a message that may have been sent', error)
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
export function keepDraft(key: string, text: string): void {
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

/**
 * A field's text once a refused message is back in it: before what was typed meanwhile, so neither is lost, with an empty
 * line between; `between`: what stands there in a field of one line.
 */
export function withReturned(message: string, typed: string, between = '\n\n'): string {
  return message === '' || typed === '' ? message + typed : message + between + typed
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
 * Marks the draft under `key` as one whose message may have been sent, when it is that message: `text` and its
 * attachments, put back after the send failed. `earlier`: the mark it had before this send, when only an earlier one may
 * have gone. False, and no mark, for a field that does not start with that text by now.
 */
export function markMayBeSent(key: string, text: string, earlier?: readonly string[], chips: readonly Chip[] = NO_CHIPS): boolean {
  if (text === '' ? chips.length === 0 : !readDraft(key).startsWith(text)) return false
  mayBeSent.set(key, earlier ?? tokensOf(text, chips))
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
  mayBeSent.delete(key)
  noteImagesLeft(readAttachments(key), NO_CHIPS)
  const hadFiles = attachments.delete(key)
  const had = maskings.delete(key) || hadText || hadFiles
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
  const keys = new Set([...known().keys(), ...maskings.keys(), ...attachments.keys(), ...[...underWay, ...arriving].map(({ key }) => key)])
  if (keys.size === 0) return
  const now = new Map(after.nodes.map((node) => [node.id, node]))
  const had = new Set(before?.nodes.map((node) => node.id) ?? [])
  const prefixes = FIELDS.map((field) => draftKey(field, projectId, ''))
  for (const key of keys) {
    const prefix = prefixes.find((each) => key.startsWith(each))
    if (prefix === undefined) continue
    const nodeId = key.slice(prefix.length)
    const node = now.get(nodeId)
    if (node === undefined ? !had.has(nodeId) : !isArchived(node)) continue
    clearDraft(key)
    for (const each of [...underWay, ...arriving]) if (each.key === key) each.gone = true
  }
}

/** Tells `listener` of every change of the draft under `key`, until the function answered is called. */
function listen(key: string, listener: () => void): () => void {
  const shown = listeners.get(key) ?? new Set()
  listeners.set(key, shown.add(listener))
  return () => {
    shown.delete(listener)
    if (shown.size > 0) return
    listeners.delete(key)
    if (key.startsWith(OWN)) attachments.delete(key)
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

/**
 * A field's text kept as its draft under `key` (none: a plain state). Opens with the draft there is,
 * and keeps every change. A new key shows its own draft. Every field under one key shows the same
 * text: the draft in memory, not a copy of it.
 */
export function useDraft(key: string | undefined): [string, Dispatch<SetStateAction<string>>] {
  return useKept(key, '', readDraft, keepDraft)
}

/** What a field does with the attachments of its message (useAttachments). */
export interface FieldAttachments {
  chips: readonly Chip[]
  /** The attachments as they are now, ahead of the next render: attaching and sending are async. */
  now: () => readonly Chip[]
  /** Something is being attached: `add` puts in what main took, unless the Node is gone by then; `end`: no more of it comes. */
  attach: () => { add: (chips: readonly Chip[]) => void; end: () => void }
  /** Whether something is being attached to the message, from any field of its draft, one that is gone too. */
  awaited: () => boolean
  remove: (key: number) => void
  /** An image did not load from main's copy (goneChip). */
  gone: (key: number) => void
  /** How many more the message takes, counting those of a message on its way. */
  room: () => number
  /** Asks main for what the draft was read back with: the images' bytes, and whether each file is still there (readChips). */
  check: (sessionId: string) => Promise<void>
  /** Takes them out of the field, for a message on its way; `settle` says what comes back: null, sent, or the ones to try again with. */
  take: () => TakenAttachments
}

/** The attachments of a message on its way. */
export interface TakenAttachments {
  chips: readonly Chip[]
  /** Its Node went meanwhile, its drafts with it: nothing of the message has a field to come back to. */
  gone: () => boolean
  settle: (back: readonly Chip[] | null) => void
}

/** The key of a field with no draft: its attachments are its own, in memory, and go with it. */
const OWN = 'own:'
let ownKeys = 0

/** The attachments of the draft under `key`, kept and shared as its text is (useDraft); of this field alone without one. */
export function useAttachments(key: string | undefined): FieldAttachments {
  const [own] = useState(() => `${OWN}${ownKeys++}`)
  const id = key ?? own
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
      attach: () => {
        const one = { key: id, gone: false }
        arriving.add(one)
        return {
          add: (more: readonly Chip[]) => (one.gone ? letGo(more) : keepAttachments(id, [...now(), ...more])),
          end: () => void arriving.delete(one),
        }
      },
      awaited: () => [...arriving].some((each) => each.key === id),
      remove: (chip: number) => keepAttachments(id, now().filter((other) => other.key !== chip)),
      gone: (chip: number) => each((other) => (other.key === chip ? goneChip(other) : other)),
      room: () => roomFor([...underWay].reduce((sum, message) => sum + (message.key === id ? message.chips.length : 0), now().length)),
      check: async (sessionId: string) => {
        const read = await readChips(now(), sessionId, invoke)
        each((chip) => read.get(chip.key) ?? chip)
      },
      take: () => {
        const message = { key: id, chips: now(), gone: false }
        underWay.add(message)
        keepAttachments(id, NO_CHIPS)
        return {
          chips: message.chips,
          gone: () => message.gone,
          settle: (back: readonly Chip[] | null) => {
            underWay.delete(message)
            if (message.gone) letGo(message.chips)
            else if (back !== null && back.length > 0) keepAttachments(id, [...back, ...now()])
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

/** Whether the message of the draft under `key` may have been sent already; every field of the key is told. */
export function useMayBeSent(key: string | undefined): boolean {
  const subscribe = useCallback((listener: () => void) => (key === undefined ? () => undefined : listen(key, listener)), [key])
  return useSyncExternalStore(subscribe, () => key !== undefined && readMayBeSent(key) !== undefined)
}

/**
 * What went wrong at a field that shows `text`. The line about a message that may have been sent goes once the field is
 * emptied; any other reason stays until it is set again.
 */
export function useFieldProblem(text: string): [string | null, Dispatch<SetStateAction<string | null>>] {
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(text)
  if (shown !== text) {
    setShown(text)
    if (text === '' && (problem === MAY_HAVE_BEEN_SENT || problem === PREVIOUS_MAY_HAVE_BEEN_SENT)) setProblem(null)
  }
  return [problem, setProblem]
}

// A quit or a reload goes before the timer fires: the drafts are written as the page goes.
globalThis.addEventListener?.('pagehide', flushDrafts)
globalThis.addEventListener?.('beforeunload', flushDrafts)
