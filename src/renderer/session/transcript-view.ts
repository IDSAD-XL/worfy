import { createContext, createElement, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Question } from '../../shared/agent/questions'
import { PLACEHOLDER } from '../../shared/masking/placeholders'
import type { VendorId } from '../../shared/vendors/vendor'
import { hasPreloadBridge, invoke, windowMachine } from '../ipc'

// Where the choice of the Session view's switch «Compact / Detailed» (DetailedButton.tsx, worfy-ui ticket
// 25, worfy-polish ticket 559) is kept: per Session, in this window's localStorage. It is how this screen shows a transcript,
// not a setting of the agent: Claude Code never reads it (the agent's own picks are
// session-settings.json, useSessionControls), and it is not one for the whole Machine
// (app-settings.json) nor for every screen of the Project (the Layout, which a read-only screen
// cannot write). localStorage lives in
// userData, which main sets to worfy's data folder (src/main/index.ts), so it stays within ADR-0005,
// survives a restart and is shared by every window of worfy on this Machine.
//
// A Session is keyed by its SDK session id: one Session keeps one choice wherever it is opened — live
// on its Node, read-only, from the Command palette — and a New Orchestrator Session on the same Node starts
// Compact. Only while no id is known yet (a Node whose Session has not started) the key is
// the Node; the choice moves to the Session's key once its id appears (useSessionDetailed). A
// Session that main renames (src/main/agent/session.ts: a process that died before its first turn,
// or a resume that Claude Code answered with another id) keeps its choice under the new id
// (detailedRenamed, called by store.ts on the `renamed` event). A Subagent is keyed under its
// Session by its agent id. Only Detailed is written, as "0"; Compact
// is the key's absence, and so is the "1" that «Hide tools» wrote before the switch had these names: who
// hid the tools gets Compact. A storage that cannot be read reads as Compact; a choice
// that cannot be written holds in this window alone, for as long as it is open.

const PREFIX = 'worfy.transcript.hideTools:'
const DETAILED = '0'

/**
 * The key of a Session's choice: `session:<SDK session id>`, a Subagent's with `/<agent id>` after
 * it; `node:<Project>/<Node>` while the Session's id is not known yet.
 */
export function detailedKey(where: { projectId: string; nodeId: string; sessionId: string | null; agentId?: string | undefined }): string {
  const session = where.sessionId === null ? `node:${where.projectId}/${where.nodeId}` : `session:${where.sessionId}`
  return where.agentId === undefined ? session : `${session}/${where.agentId}`
}

/** Choices this window could not write: they stand over the storage, so the view still switches. */
const unsaved = new Map<string, boolean>()
const listeners = new Set<() => void>()

function readStored(key: string): boolean {
  try {
    return globalThis.localStorage?.getItem(PREFIX + key) === DETAILED
  } catch {
    return false
  }
}

function isDetailed(key: string): boolean {
  return unsaved.get(key) ?? readStored(key)
}

/** Keeps a choice without telling the views: the callers tell them once they are done. */
function write(key: string, detailed: boolean): void {
  try {
    if (detailed) globalThis.localStorage.setItem(PREFIX + key, DETAILED)
    else globalThis.localStorage.removeItem(PREFIX + key)
    unsaved.delete(key)
  } catch (error) {
    unsaved.set(key, detailed)
    console.error('[transcript-view] could not keep the choice of Compact or Detailed', error)
  }
}

function notify(): void {
  for (const listener of listeners) listener()
}

function setDetailed(key: string, detailed: boolean): void {
  write(key, detailed)
  notify()
}

/** The keys of `key` and of its Subagents (`<key>/<agent id>`) that are Detailed. */
function detailedUnder(key: string): string[] {
  const found = new Set<string>()
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (name?.startsWith(PREFIX) && storage.getItem(name) === DETAILED) found.add(name.slice(PREFIX.length))
    }
  } catch {
    // An unreadable storage holds no choice to move.
  }
  for (const [name, detailed] of unsaved) {
    if (detailed) found.add(name)
    else found.delete(name)
  }
  return [...found].filter((name) => name === key || name.startsWith(`${key}/`))
}

/**
 * Moves the choice of `from` and of its Subagents to `to`: Detailed goes over, and `from` is
 * cleared. A choice `to` already has is kept.
 */
export function moveDetailed(from: string, to: string): void {
  if (from === to) return
  const moved = detailedUnder(from)
  if (moved.length === 0) return
  for (const name of moved) {
    write(`${to}${name.slice(from.length)}`, true)
    write(name, false)
  }
  notify()
}

/** The key each live Session's view used, by the live id: a rename names the old live id. */
const liveKeys = new Map<string, string>()

/**
 * main renamed a live Session `from` → `to` (the `renamed` event): its choice goes to the new id.
 * The view keyed it by the id it knew then — for a resumed Session the id it resumes, not the
 * temporary `pending-…` one — so the key is the one the view noted for `from`.
 */
export function detailedRenamed(from: string, to: string): void {
  const before = liveKeys.get(from) ?? `session:${from}`
  liveKeys.delete(from)
  moveDetailed(before, `session:${to}`)
}

/** Another window of worfy changed a choice: what it wrote replaces this window's. */
function onStorage(event: StorageEvent): void {
  if (event.key === null) unsaved.clear()
  else if (event.key.startsWith(PREFIX)) unsaved.delete(event.key.slice(PREFIX.length))
  else return
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) globalThis.addEventListener?.('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) globalThis.removeEventListener?.('storage', onStorage)
  }
}

/** Whether the Session of `key` is shown Detailed, a row for each step of the work, and the setter of that choice. */
export function useDetailed(key: string): [boolean, (detailed: boolean) => void] {
  const detailed = useSyncExternalStore(
    subscribe,
    () => isDetailed(key),
    () => false,
  )
  const set = useCallback((value: boolean) => setDetailed(key, value), [key])
  return [detailed, set]
}

/**
 * The choice of a live Session's view (SessionView.tsx), keyed as detailedKey keys it. `liveId` is
 * the id the `agent.*` channels know it by (temporary for a resumed Session until system/init);
 * `sessionId` its SDK session id, null while unknown. A choice made while the Node stood in for the
 * Session moves to the Session's key once its id is known.
 */
export function useSessionDetailed(where: { projectId: string; nodeId: string; liveId: string | null; sessionId: string | null }): [boolean, (detailed: boolean) => void] {
  const { projectId, nodeId, liveId, sessionId } = where
  const key = detailedKey({ projectId, nodeId, sessionId })
  const previous = useRef(key)
  useLayoutEffect(() => {
    if (liveId !== null) liveKeys.set(liveId, key)
    const before = previous.current
    previous.current = key
    if (sessionId !== null && before === detailedKey({ projectId, nodeId, sessionId: null })) moveDetailed(before, key)
  }, [key, liveId, projectId, nodeId, sessionId])
  return useDetailed(key)
}

// ── the real values of Masking (worfy-prompt-privacy ticket 08) ─────────────────────────────────────
//
// The events of a Session carry placeholders only (‹API_KEY_1›): what the model got. The chat shows the real values
// in their place, with a dashed underline and the placeholder in the tooltip; «As the model saw it» shows the
// placeholders. The values come from the Session's table in main, by `agent.maskingTable`, a `local` channel: a
// window on a Linked machine never asks for it, so its chat keeps the placeholders (advisor's decision 5). The
// table is asked for once a text holds a placeholder, and again when one comes that the last answer lacked; a
// placeholder no answer knows (a foreign one, quoted from elsewhere) stays as it is and is not asked for twice.
// A question shown outside its chat — in Needs you, in a toast — takes them the same way (worfy-polish ticket 299), by
// the live id of its Session (`agent.maskingInput`, `local` too): this window may know no more of that Session.

/** A Session as the Masking store keys its table: its Vendor and the Vendor's id of it. */
export interface MaskedSessionRef {
  vendor: VendorId
  id: string
}

/** A live Session, by the id the `agent.*` channels take. */
export interface LiveSessionRef {
  live: string
}

/** The real value behind each placeholder of a Session's table. */
export type MaskedValues = ReadonlyMap<string, string>

const NO_VALUES: MaskedValues = new Map()

/** A piece of a text: as it is, or a placeholder of the table with its real value. */
export type MaskedPart = string | { placeholder: string; value: string }

/** `text` cut at the placeholders `values` knows; one string when it holds none. */
export function maskedParts(text: string, values: MaskedValues): MaskedPart[] {
  const parts: MaskedPart[] = []
  let from = 0
  for (const match of text.matchAll(PLACEHOLDER)) {
    const value = values.get(match[0])
    if (value === undefined) continue
    if (match.index > from) parts.push(text.slice(from, match.index))
    parts.push({ placeholder: match[0], value })
    from = match.index + match[0].length
  }
  if (from < text.length || parts.length === 0) parts.push(text.slice(from))
  return parts
}

/** `text` with the real value in place of each placeholder `values` knows: what Copy takes. */
export function unmask(text: string, values: MaskedValues): string {
  return values.size === 0 ? text : text.replace(PLACEHOLDER, (placeholder) => values.get(placeholder) ?? placeholder)
}

/** Every placeholder in `texts`. */
export function placeholdersIn(texts: Iterable<string>): Set<string> {
  const found = new Set<string>()
  for (const text of texts) for (const [placeholder] of text.matchAll(PLACEHOLDER)) found.add(placeholder)
  return found
}

/** Every text of a question card that may hold a placeholder: the questions as the agent wrote them, and their answers. */
export function questionTexts(questions: readonly Question[], answers: Readonly<Record<string, string>>): string[] {
  const asked = questions.flatMap(({ question, header, options }) => [question, header, ...options.flatMap(({ label, description, preview }) => [label, description, preview ?? ''])])
  return [...asked, ...Object.values(answers)]
}

const MASKED_CLASS = 'w-masked'
/** The attribute of a shown hidden value that names its placeholder: comments on quotes read the quote back by it (quote-text.ts). */
export const MASKED_PLACEHOLDER = 'data-placeholder'
const MASKED_TEST_ID = 'masked-value'

/** A plain text of the chat with the real values in place, each a span with the placeholder in its tooltip. */
export function maskedText(text: string, values: MaskedValues): ReactNode {
  const parts = maskedParts(text, values)
  if (parts.length === 1 && typeof parts[0] === 'string') return text
  return parts.map((part, at) =>
    typeof part === 'string' ? part : createElement('span', { key: at, className: MASKED_CLASS, title: part.placeholder, [MASKED_PLACEHOLDER]: part.placeholder, 'data-testid': MASKED_TEST_ID }, part.value),
  )
}

/** The part of a hast tree (the markdown of a message, after remark) the substitution walks. */
interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function substitute(node: HastNode, values: MaskedValues): void {
  if (node.children === undefined) return
  node.children = node.children.flatMap((child): HastNode[] => {
    if (child.type !== 'text' || child.value === undefined) {
      // A link keeps its placeholders: the address it shows is the address it opens (its href holds the placeholder).
      if (child.tagName !== 'a') substitute(child, values)
      return [child]
    }
    const parts = maskedParts(child.value, values)
    if (parts.length === 1 && typeof parts[0] === 'string') return [child]
    return parts.map((part) =>
      typeof part === 'string'
        ? { type: 'text', value: part }
        : { type: 'element', tagName: 'span', properties: { className: [MASKED_CLASS], title: part.placeholder, dataPlaceholder: part.placeholder, dataTestid: MASKED_TEST_ID }, children: [{ type: 'text', value: part.value }] },
    )
  })
}

/**
 * A rehype plugin for Markdown (its `rehypePlugins`): the real values in place in the parsed message, prose and code
 * alike, so a value is never read as markdown and Copy of a code block takes it as shown.
 */
export function rehypeMaskedValues(values: MaskedValues): () => (tree: unknown) => void {
  return () => (tree) => substitute(tree as HastNode, values)
}

/** What the rows of a chat show: the real values (none while «As the model saw it» is on), and the plugin for markdown. */
export interface MaskingView {
  shown: MaskedValues
  /** The real values, also while the placeholders are shown: for the person's own words taken elsewhere (a Habit's draft). */
  values: MaskedValues
  rehypePlugins: (() => (tree: unknown) => void)[] | undefined
}

export const MaskingContext = createContext<MaskingView>({ shown: NO_VALUES, values: NO_VALUES, rehypePlugins: undefined })

/** The view for `values`, with the real values shown or, «As the model saw it», the placeholders. */
export function maskingView(values: MaskedValues, modelView: boolean): MaskingView {
  const shown = modelView ? NO_VALUES : values
  return { shown, values, rehypePlugins: shown.size === 0 ? undefined : [rehypeMaskedValues(shown)] }
}

/** The table of `session` as main has it now; null when main refuses it, and in a window on a Linked machine, which never asks. */
export async function readMaskedValues(session: MaskedSessionRef | LiveSessionRef): Promise<MaskedValues | null> {
  if (windowMachine() !== null || !hasPreloadBridge()) return null
  const result = await ('live' in session ? invoke('agent.maskingInput', { sessionId: session.live }) : invoke('agent.maskingTable', session))
  return result.ok ? new Map(Object.entries(result.value.values)) : null
}

/**
 * The table of `session` as main last answered it, for the placeholders in the chat's texts. Asked for when a
 * placeholder comes that neither the answer nor an earlier ask covers; never in a window on a Linked machine, nor
 * without a Session.
 */
export function useMaskedValues(session: MaskedSessionRef | LiveSessionRef | null, placeholders: ReadonlySet<string>): MaskedValues {
  // null: a live Session, which main knows by its id alone.
  const vendor = session === null || 'live' in session ? null : session.vendor
  const id = session === null ? null : 'live' in session ? session.live : session.id
  const key = id === null ? null : `${vendor ?? 'live'}:${id}`
  const [got, setGot] = useState<{ key: string; values: MaskedValues; asked: ReadonlySet<string> } | null>(null)
  const current = got !== null && got.key === key ? got : null
  const values = current?.values ?? NO_VALUES
  const missing = [...placeholders]
    .filter((placeholder) => !values.has(placeholder) && current?.asked.has(placeholder) !== true)
    .sort()
    .join(' ')
  useEffect(() => {
    if (id === null || key === null || missing === '') return
    let live = true
    void readMaskedValues(vendor === null ? { live: id } : { vendor, id }).then((read) => {
      if (!live || read === null) return
      setGot((before) => ({
        key,
        values: read,
        asked: new Set([...(before?.key === key ? before.asked : []), ...missing.split(' ')]),
      }))
    })
    return () => {
      live = false
    }
  }, [vendor, id, key, missing])
  return values
}
