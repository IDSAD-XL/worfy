import { useCallback, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { z } from 'zod'
import { messageMaskingSchema } from '../../shared/ipc/agent'
import { MAY_HAVE_BEEN_SENT, PREVIOUS_MAY_HAVE_BEEN_SENT } from '../../shared/ipc/linked'
import { isArchived, type Layout } from '../../shared/layout/types'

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
//   (draftMaskingRenamed). Once the last field of a key goes with no text in it, they go too: there is no draft to
//   come back to. A stored choice that does not read by the schema is no choice.
// - A draft whose send lost its answer in the link (worfy-polish ticket 319) is marked: its message may have been sent, and
//   every field of the key says so (MAY_HAVE_BEEN_SENT, src/shared/ipc/linked.ts). The drop that loses the answer also
//   makes the window load again, so the mark is stored beside the text. It holds the words of that message, and goes with
//   the next send, or once none of them is left in the field: an edit of the message keeps it, another text does not.
//   worfy does not take the text out by itself: the transcript names no message by the send it came from, so an equal
//   prompt there may be another one.
// - A storage that cannot be read reads as no draft; a draft that cannot be written holds in this
//   window alone, for as long as it is open. Another window sees a draft the next time its field opens.

const PREFIX = 'worfy.draft:'
const MASKING_PREFIX = 'worfy.draftMasking:'
const MAY_BE_SENT_PREFIX = 'worfy.draftMayBeSent:'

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
/** The keys whose storage is behind their draft in memory. */
const pending = new Set<string>()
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
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (!name?.startsWith(PREFIX)) continue
      const text = storage.getItem(name)
      if (text === null || text === '') continue
      const key = name.slice(PREFIX.length)
      drafts.set(key, text)
      const masking = parsedMasking(storage.getItem(MASKING_PREFIX + key))
      if (masking !== null) maskings.set(key, masking)
      const words = parsedWords(storage.getItem(MAY_BE_SENT_PREFIX + key))
      if (words !== undefined) mayBeSent.set(key, words)
    }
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

/** Writes one key's draft as memory has it now: the text cut to DRAFT_LIMIT, its Masking choices and its mark, or no entry for an empty one. */
function store(key: string): void {
  pending.delete(key)
  const text = known().get(key) ?? ''
  const masking = text === '' ? undefined : maskings.get(key)
  try {
    // The choices first: a storage too full for them keeps no newer text without them.
    if (masking === undefined) globalThis.localStorage.removeItem(MASKING_PREFIX + key)
    else globalThis.localStorage.setItem(MASKING_PREFIX + key, JSON.stringify(masking))
    if (text === '') globalThis.localStorage.removeItem(PREFIX + key)
    else globalThis.localStorage.setItem(PREFIX + key, text.slice(0, DRAFT_LIMIT))
    // The mark last: a storage too full for it still keeps the text.
    const words = mayBeSent.get(key)
    if (words === undefined) globalThis.localStorage.removeItem(MAY_BE_SENT_PREFIX + key)
    else globalThis.localStorage.setItem(MAY_BE_SENT_PREFIX + key, JSON.stringify(words))
  } catch (error) {
    console.error('[drafts] could not keep the draft of a message', error)
  }
}

/** Writes every draft that changed since its last write, now. */
export function flushDrafts(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  for (const key of [...pending]) store(key)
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
  const words = mayBeSent.get(key)
  if (words !== undefined) {
    const now = new Set(wordsOf(text))
    const left = words.filter((word) => now.has(word))
    if (left.length > 0) mayBeSent.set(key, left)
    else mayBeSent.delete(key)
  }
  changed(key)
}

/** The mark of a field's draft whose message may have been sent (markMayBeSent): its words; undefined for none. */
export function readMayBeSent(key: string): readonly string[] | undefined {
  known()
  return mayBeSent.get(key)
}

/**
 * Marks the draft under `key` as one whose message may have been sent, when it is that message: `text`, put back after
 * the send failed. `earlier`: the mark it had before this send, when only an earlier one may have gone. False, and no
 * mark, for a field with another text in it by now, or none.
 */
export function markMayBeSent(key: string, text: string, earlier?: readonly string[]): boolean {
  if (text === '' || readDraft(key) !== text) return false
  mayBeSent.set(key, earlier ?? wordsOf(text))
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

/** Forgets a field's draft with its Masking choices and its mark, in memory and in the storage, now: the message was sent. */
export function clearDraft(key: string): void {
  const hadText = known().delete(key)
  mayBeSent.delete(key)
  const had = maskings.delete(key) || hadText
  store(key)
  if (had) notify(key)
}

/**
 * Drops the drafts of the Nodes of `projectId` that `after` no longer shows: archived in it, or in
 * `before` and gone from it (deleted). A Node absent from both is left alone: it may be one this
 * window has not seen in a Layout yet.
 */
export function dropGoneDrafts(projectId: string, before: Layout | undefined, after: Layout): void {
  const keys = new Set([...known().keys(), ...maskings.keys()])
  if (keys.size === 0) return
  const now = new Map(after.nodes.map((node) => [node.id, node]))
  const had = new Set(before?.nodes.map((node) => node.id) ?? [])
  const prefixes = FIELDS.map((field) => draftKey(field, projectId, ''))
  for (const key of keys) {
    const prefix = prefixes.find((each) => key.startsWith(each))
    if (prefix === undefined) continue
    const nodeId = key.slice(prefix.length)
    const node = now.get(nodeId)
    if (node === undefined ? had.has(nodeId) : isArchived(node)) clearDraft(key)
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
    // The last field went with no text in it: choices of no draft.
    if (readDraft(key) === '') maskings.delete(key)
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
