import { useEffect } from 'react'
import { z } from 'zod'
import { create } from 'zustand'
import { replacesUnseen, type Layout, type LayoutNode } from '../../../shared/layout/types'
import { invoke, readableReason, windowMachine } from '../../ipc'
import { showToast } from '../../toast/toasts'
import { acceptLayoutState, applyLayoutOp, currentLayout } from '../useLayout'

// The text of a note that main did not take (worfy-polish ticket 394): the link to a Linked machine broke, or main
// refused the write for any other reason. The note shows it with "Not saved" (NoteNode.tsx) until it is written.
//
// - Kept in this window's localStorage beside the message drafts (session/drafts.ts), so it is there again after the
//   window loads again, which it does by itself when a Linked machine comes back. Never sent anywhere but to the note.
// - The Canvas sends it again (useResendUnsaved): at once when it is there, then every RESEND_MS while it stays.
// - Each time main's own Layout is read first, by the rule of `textVersion` (src/main/mcp/canvas-server.ts): the text
//   replaces only a text it was typed over (`known`) or an empty one. When someone else changed the note meanwhile,
//   nothing is written, and the note offers to keep both. Every write names the texts it may replace (`textOver`), and
//   main compares once more as it writes; an older worfy on a Linked machine does not know the field and only writes.
// - A write of a Linked machine's window carries an id of its own, which main keeps in the note beside the text
//   (`textWrite`, worfy-polish ticket 407). A note that still has the id of the unsaved text's write had that text, whatever
//   an agent or a window of that Machine wrote over it since: the text is saved, and nothing is asked or sent. No id, or
//   another one, proves nothing, and the text stays.
//   shortcut: the note keeps one id, so a write from a window of another Linked machine since leaves the needless question;
//   redo with an id per window when that is met.
// - A note deleted meanwhile has nowhere to show the text: a toast offers it to copy.
// - Only the notes of the Project on screen are sent; those of another one wait until its Canvas opens.
// - shortcut: two windows that both hold an unsaved text of one note have one entry in the storage, the later one, redo
//   when an entry per window is needed.

/** How often an unsaved text is sent again. */
export const RESEND_MS = 5000

const PREFIX = 'worfy.noteUnsaved:'

const storedSchema = z.object({
  text: z.string(),
  /** The texts main may have that this one was typed over: what the note showed, and what was sent since without a known end. */
  known: z.array(z.string()),
  /** The id of the write that sent exactly `text`; absent when it was not sent, or from this Machine's own window. */
  write: z.string().optional(),
})

export interface UnsavedNote extends z.output<typeof storedSchema> {
  /** Why main did not take it; absent until it said so, and after the window loads again. */
  reason?: string
}

/** The keys start with the window's Machine: windows on other Machines share the storage. */
const projectPrefix = (projectId: string): string => `${windowMachine() ?? ''}/${projectId}/`

export const noteKey = (projectId: string, nodeId: string): string => projectPrefix(projectId) + nodeId

/** The text this window last put into the storage, or read there, by key. */
const written = new Map<string, string>()
/** The keys whose text the storage did not take: the person was told, once until the text is saved. */
const refused = new Set<string>()

function stored(): Record<string, UnsavedNote> {
  const notes: Record<string, UnsavedNote> = {}
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index += 1) {
      const name = storage.key(index)
      if (name?.startsWith(PREFIX) !== true) continue
      try {
        const key = name.slice(PREFIX.length)
        const note = storedSchema.parse(JSON.parse(storage.getItem(name) ?? ''))
        notes[key] = note
        written.set(key, note.text)
      } catch (error) {
        console.error('[note] an unsaved text in the storage does not read', error)
      }
    }
  } catch {
    // An unreadable storage holds no text.
  }
  return notes
}

const useStore = create<{ notes: Readonly<Record<string, UnsavedNote>> }>(() => ({ notes: stored() }))

export const unsavedNote = (key: string): UnsavedNote | undefined => useStore.getState().notes[key]

export const useUnsavedNote = (key: string): UnsavedNote | undefined => useStore((store) => store.notes[key])

/** Whether the storage has a text another window put there since this one did. */
function othersEntry(key: string): boolean {
  const entry = globalThis.localStorage.getItem(PREFIX + key)
  return entry !== null && storedSchema.parse(JSON.parse(entry)).text !== written.get(key)
}

export function keepUnsaved(key: string, note: UnsavedNote): void {
  useStore.setState(({ notes }) => ({ notes: { ...notes, [key]: note } }))
  try {
    // Only a text typed here since goes over the one of another window.
    if (note.text === written.get(key) && othersEntry(key)) return
    globalThis.localStorage.setItem(PREFIX + key, JSON.stringify({ text: note.text, known: note.known, write: note.write }))
    written.set(key, note.text)
  } catch (error) {
    console.error('[note] could not keep an unsaved text', error)
    if (refused.has(key)) return
    refused.add(key)
    showToast({ kind: 'error', key: 'note-store-error', text: 'The unsaved text of a note could not be stored: it stays in this window until it closes' })
  }
}

function drop(key: string): void {
  useStore.setState(({ notes }) => ({ notes: Object.fromEntries(Object.entries(notes).filter(([each]) => each !== key)) }))
  refused.delete(key)
  try {
    if (!othersEntry(key)) globalThis.localStorage.removeItem(PREFIX + key)
  } catch (error) {
    console.error('[note] could not forget a saved text', error)
  }
}

/**
 * Whether the window's copy of the note, `now`, proves that main has the unsaved text: it is the text sent last, and main
 * had none like it before. Otherwise the copy may be older than a write whose answer was lost, and only the resend, which
 * reads main's own, can tell (worfy-polish ticket 401).
 */
export const toldSaved = (note: UnsavedNote, now: string): boolean => now === note.text && note.known.indexOf(now) === note.known.length - 1

/**
 * A new id for a write of a note's text; undefined in a window of this Machine, whose write is answered while it is there.
 * Reused only to send the same text again.
 */
export const newWrite = (): string | undefined => (windowMachine() === null ? undefined : crypto.randomUUID())

/** What a write puts into the note's data. */
export const textData = (text: string, write: string | undefined): { text: string; textWrite?: string } => (write === undefined ? { text } : { text, textWrite: write })

/** Whether main took the unsaved text: the note still has the id of its write, whatever its text is now. */
export const taken = (note: UnsavedNote, node: LayoutNode | undefined): boolean => note.write !== undefined && node?.data.textWrite === note.write

/** main has `text` in the note: it is no longer unsaved, unless more was typed since. */
export function noteSaved(key: string, text: string): void {
  if (unsavedNote(key)?.text === text) drop(key)
}

/** Whether the note now has a text of someone else, which the unsaved one would replace unseen. */
export const changedElsewhere = (note: UnsavedNote, now: string): boolean => replacesUnseen(now, note.text, note.known)

const nodeIn = (layout: Layout | undefined, nodeId: string): LayoutNode | undefined => layout?.nodes.find((each) => each.id === nodeId)

/** A note's text in a Layout; undefined when the note is not there. */
function textIn(layout: Layout | undefined, nodeId: string): string | undefined {
  const node = nodeIn(layout, nodeId)
  if (node === undefined) return undefined
  return typeof node.data.text === 'string' ? node.data.text : ''
}

function offerCopy(key: string, text: string): void {
  const copy = () => void navigator.clipboard.writeText(text).catch(() => offerCopy(key, text))
  showToast({ kind: 'action', key: `note-deleted:${key}`, text: 'A note was deleted before its last text was saved', actions: [{ label: 'Copy text', run: copy }] })
}

/**
 * main has the text of `note`, or had it. The window's copy of the Layout may still have an older text of it: a worfy that started
 * again counts its revisions anew, and useLayout.ts takes none of them until the window loads again. The text then
 * stays here till that load, so the screen does not go back, and typing on is known to go over it.
 */
function saved(projectId: string, nodeId: string, note: UnsavedNote): void {
  const key = noteKey(projectId, nodeId)
  const layout = currentLayout(projectId)
  const here = textIn(layout, nodeId)
  const left = unsavedNote(key)
  if (left !== undefined && here !== undefined && here !== note.text && note.known.includes(here) && !taken(note, nodeIn(layout, nodeId))) keepUnsaved(key, { text: left.text, known: [here, note.text], write: left.write })
  else noteSaved(key, note.text)
}

async function resend(projectId: string, nodeId: string, layout: Layout): Promise<void> {
  const key = noteKey(projectId, nodeId)
  const note = unsavedNote(key)
  if (note === undefined) return
  const now = textIn(layout, nodeId)
  if (now === undefined) {
    drop(key)
    if (note.text !== '') offerCopy(key, note.text)
    return
  }
  if (now === note.text || taken(note, nodeIn(layout, nodeId))) return saved(projectId, nodeId, note)
  if (changedElsewhere(note, now)) return
  const write = note.write ?? newWrite()
  keepUnsaved(key, { ...note, known: [now, note.text], write })
  const refusal = await applyLayoutOp(projectId, { op: 'patchData', id: nodeId, data: textData(note.text, write), textOver: [now] })
  if (refusal === undefined) return saved(projectId, nodeId, note)
  const left = unsavedNote(key)
  if (left !== undefined) keepUnsaved(key, { ...left, reason: refusal })
}

/** Sends the unsaved texts of a Project's notes to main again, those that replace nobody else's text. */
export async function resendUnsaved(projectId: string): Promise<void> {
  const prefix = projectPrefix(projectId)
  const here = currentLayout(projectId)
  const waiting = Object.entries(useStore.getState().notes).flatMap(([key, note]) => {
    if (!key.startsWith(prefix)) return []
    const nodeId = key.slice(prefix.length)
    return changedElsewhere(note, textIn(here, nodeId) ?? '') ? [] : [nodeId]
  })
  if (waiting.length === 0) return
  // The window's copy may be from before the drop.
  const result = await invoke('layout.get', { projectId })
  if (!result.ok) {
    for (const nodeId of waiting) {
      const note = unsavedNote(prefix + nodeId)
      if (note !== undefined && note.reason !== result.error) keepUnsaved(prefix + nodeId, { ...note, reason: result.error })
    }
    return
  }
  acceptLayoutState(result.value)
  // All at once: a wait for one answer would make the Layout read here old for the next.
  await Promise.all(waiting.map((nodeId) => resend(projectId, nodeId, result.value.layout)))
}

/** The Canvas of a Project sends the unsaved texts of its notes again while there are any. */
export function useResendUnsaved(projectId: string): void {
  const any = useStore(({ notes }) => Object.keys(notes).some((key) => key.startsWith(projectPrefix(projectId))))
  useEffect(() => {
    if (!any) return
    let running = false
    const run = () => {
      if (running) return
      running = true
      void resendUnsaved(projectId).finally(() => {
        running = false
      })
    }
    run()
    const timer = setInterval(run, RESEND_MS)
    return () => clearInterval(timer)
  }, [any, projectId])
}

/** What the mark of an unsaved note says when asked why. */
export const whyUnsaved = (note: UnsavedNote): string => (note.reason === undefined ? 'Waiting to be saved' : readableReason(note.reason))
