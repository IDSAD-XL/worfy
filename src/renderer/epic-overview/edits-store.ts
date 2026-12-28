// What the editor of the Epic overview (SectionEditor.tsx, worfy-epic-overview ticket 12) keeps beside the files: the
// `##` sections of a document as the view draws them, and which sections the person edited in this window — the ones
// that carry «not in main yet» in Full mode. The edit itself lives in main's data folder (ticket 10); this store only
// remembers where it was made, so the mark stays on its section when a tab is left and opened again. The section open
// in the editor, its typed text and a refused write live here too, so leaving the editor without «Done» loses nothing
// (review r1 of PR #2852) — nor does the window loading again (see «Kept in the storage» below). Also what every
// editable document of one overview shares (EditContext) and the read of one file with its version (useEpicFile).
import { createContext, useContext, useEffect, useState } from 'react'
import { z } from 'zod'
import { create } from 'zustand'
import { editVersionSchema, type EditVersion, type EpicFile } from '../../shared/ipc/epic-edit'
import { sectionText } from '../../shared/workflow/section-edit'
import { invoke, windowMachine } from '../ipc'
import { showToast } from '../toast/toasts'

/** What every editable document of one overview shares: where it edits, the mode, and how to read the overview again. */
export interface EditTarget {
  projectId: string
  epic: string
  mode: 'full' | 'silent'
  /** An edit, an Undo or a Save happened: the overview reads again (the count of «Save», the marks). */
  onEdited: () => void
}

/** Set by the overview (EpicOverview.tsx); without it nothing is editable. */
export const EditContext = createContext<EditTarget | null>(null)

/**
 * The file of `path` as the editor needs it (`epic.material`: the text with an unsaved edit on top, its version, Undo),
 * read again when `version` changes; undefined until it is read, null when it could not be and outside an overview.
 */
export function useEpicFile(path: string | undefined, version: unknown): EpicFile | null | undefined {
  const target = useContext(EditContext)
  const projectId = target?.projectId
  const epic = target?.epic
  const [read, setRead] = useState<{ path: string; file: EpicFile | null } | null>(null)
  useEffect(() => {
    if (projectId === undefined || epic === undefined || path === undefined) return
    let live = true
    void invoke('epic.material', { projectId, epic, path }).then((result) => {
      if (live) setRead({ path, file: result.ok ? result.value : null })
    })
    return () => {
      live = false
    }
  }, [projectId, epic, path, version])
  if (projectId === undefined || epic === undefined) return null
  return read !== null && read.path === path ? read.file : undefined
}

/** The file's name, as «Undo» and both versions name it. */
export const fileName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)

/** The file or its unsaved edit changed since the window read it: main's two refusals of a stale version (src/main/ipc/epic-edit.ts). */
export const isStale = (reason: string): boolean => reason.includes('since it was read')

/** The text with LF line endings, as the editor has it. */
export const lf = (text: string): string => text.replace(/\r\n?/gu, '\n')

/** One part of a markdown document as the view draws it. */
export interface DocSegment {
  /** The heading line of a `##` section as the file has it, without its line ending; null for the text before the first section and a part under a `#` heading. */
  heading: string | null
  /** The lines of the part, LF between them. */
  text: string
}

const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/u
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/u

/**
 * The document cut at its `#` and `##` headings: the text before the first, then one part per heading, each up to the
 * next heading of level 1 or 2 — the same section `epic.edit` replaces (src/shared/workflow/section-edit.ts). A `#`
 * line in a fenced code block is no heading. A BOM at the start is dropped.
 */
export function docSegments(file: string): DocSegment[] {
  const lines = (file.charCodeAt(0) === 0xfeff ? file.slice(1) : file).split(/\r\n|\n|\r/u)
  const segments: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }]
  let open: string | null = null
  for (const line of lines) {
    const fence = FENCE.exec(line)?.[1]
    if (open !== null) {
      if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && line.trim() === fence) open = null
    } else if (fence !== undefined) open = fence
    else {
      const level = HEADING.exec(line)?.[1]?.length ?? 0
      if (level === 1 || level === 2) segments.push({ heading: level === 2 ? line.trimEnd() : null, lines: [] })
    }
    segments.at(-1)!.lines.push(line)
  }
  return segments.filter((segment) => segment.lines.some((line) => line.trim() !== '')).map((segment) => ({ heading: segment.heading, text: segment.lines.join('\n') }))
}

/** The words of a `##` heading line: without its marks, its closing `#`s, code marks, emphasis and link targets. */
export function headingWords(heading: string): string {
  return heading
    .replace(/^ {0,3}#{1,6}[ \t]*/u, '')
    .replace(/[ \t]+#+[ \t]*$/u, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/[`*_]/gu, '')
    .trim()
}

/** The section of a file open in the editor: its heading, its text in the file, and the version the edit is made on. */
export interface OpenSection {
  heading: string
  /** The section's text in the file when «Edit» was pressed: «Done» with this text changes nothing. */
  base: string
  version: EditVersion
}

/** An edit refused because the file on disk (Silent mode) or its unsaved edit (Full mode) changed since it was read: the text typed and the file read again. */
export interface Clash {
  heading: string
  mine: string
  /** The file read again; null after the window loaded again: the file as the view has it. */
  disk: EpicFile | null
  /**
   * Not refused: typed on while «Done» wrote the text before it as several sections. It is there to read and copy: the
   * editor opens one section, and would write the others a second time.
   */
  late?: true | undefined
}

interface EditedSections {
  /** The headings edited in this window, by the absolute path of their file. */
  byPath: Readonly<Record<string, readonly string[]>>
  /** The section open in the editor, at most one per file, by path. */
  open: Readonly<Record<string, OpenSection>>
  /** The refused writes shown in both versions, by path: at most one per section. */
  clashes: Readonly<Record<string, readonly Clash[]>>
}

/**
 * The text typed in each open section, by path. Outside the store on purpose: a key typed draws nothing. With the open
 * section in the store it outlives the editor — a tab switched, a Ticket collapsed, the overview closed and opened
 * again, a read that moves the section — until «Done» writes it or the person discards it.
 */
const drafts = new Map<string, string>()

// Kept in the storage (worfy-polish ticket 435). A window of a Linked machine loads again by itself when the link comes
// back after a longer drop, so the typed texts also live in this window's localStorage, beside the unsaved texts of notes
// (canvas/nodes/note-unsaved.ts): one entry per Machine, Project and file, with the open section, its typed text and
// version, and the texts of the refused writes. The window reads them when it loads: the section is open again, and its
// «Done» goes by the version it was opened on, so a file changed meanwhile is refused as ever. An entry goes once no text
// of its file is left unwritten: «Done», «Discard your text», or the text typed back to the file's own.
//
// shortcut: two windows that edit one file have one entry, that of the last one typed in, redo when an entry per window
// is needed. An entry whose file is gone for good stays in the storage, redo when such texts must be offered somewhere.
const PREFIX = 'worfy.epicUnsaved:'

const storedSchema = z.object({
  open: z.object({ heading: z.string(), base: z.string(), version: editVersionSchema, text: z.string() }).optional(),
  clashes: z.array(z.object({ heading: z.string(), mine: z.string(), late: z.literal(true).optional() })),
})

/** The key starts with the window's Machine: windows on other Machines share the storage. */
const storageKey = (projectId: string, path: string): string => PREFIX + JSON.stringify([windowMachine() ?? '', projectId, path])

/** The key of each file with a section opened here, by path. */
const keys = new Map<string, string>()
/** The entry this window last put into the storage, or read there, by key. */
const written = new Map<string, string>()
/** The keys whose text the storage did not take: the person was told once. */
const refused = new Set<string>()

/** The open sections and refused writes the storage has for this window's Machine. */
function stored(): Pick<EditedSections, 'open' | 'clashes'> {
  const open: Record<string, OpenSection> = {}
  const clashes: Record<string, readonly Clash[]> = {}
  try {
    const storage = globalThis.localStorage
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key?.startsWith(PREFIX) !== true) continue
      try {
        const [machine, , path] = z.tuple([z.string(), z.string(), z.string()]).parse(JSON.parse(key.slice(PREFIX.length)))
        if (machine !== (windowMachine() ?? '')) continue
        const text = storage.getItem(key) ?? ''
        const entry = storedSchema.parse(JSON.parse(text))
        keys.set(path, key)
        written.set(key, text)
        if (entry.open !== undefined) {
          const { text: typed, ...section } = entry.open
          open[path] = section
          drafts.set(path, typed)
        }
        if (entry.clashes.length > 0) clashes[path] = entry.clashes.map((clash) => ({ ...clash, disk: null }))
      } catch (error) {
        console.error('[epic-overview] a typed text in the storage does not read', error)
      }
    }
  } catch {
    // An unreadable storage holds no text.
  }
  return { open, clashes }
}

export const useEditedSections = create<EditedSections>(() => ({ byPath: {}, ...stored() }))

/** Puts what is typed and not written in `path` into the storage, or takes its entry away when there is nothing; `typed`: the person typed just now. */
function store(path: string, typed = false): void {
  const key = keys.get(path)
  if (key === undefined) return
  const state = useEditedSections.getState()
  const section = state.open[path]
  const text = drafts.get(path)
  const open = section !== undefined && text !== undefined && text !== section.base ? { ...section, text } : undefined
  const clashes = (state.clashes[path] ?? []).map(({ heading, mine, late }) => ({ heading, mine, late }))
  const entry = open === undefined && clashes.length === 0 ? null : JSON.stringify({ open, clashes })
  try {
    const now = globalThis.localStorage.getItem(key)
    // Only a text typed here just now goes over the one of another window.
    if (now !== (written.get(key) ?? null) && (!typed || entry === null)) return
    if (entry === null) {
      globalThis.localStorage.removeItem(key)
      written.delete(key)
    } else {
      globalThis.localStorage.setItem(key, entry)
      written.set(key, entry)
    }
    refused.delete(key)
  } catch (error) {
    console.error('[epic-overview] could not keep a typed text', error)
    if (refused.has(key)) return
    refused.add(key)
    showToast({ kind: 'error', key: 'epic-store-error', text: `The text typed in ${fileName(path)} could not be stored: it stays in this window until it closes` })
  }
}

/** The text typed in the open section of `path`; undefined when none is open. */
export const draftOf = (path: string): string | undefined => drafts.get(path)

/** Keeps what was typed in the open section of `path`. */
export function keepDraft(path: string, text: string): void {
  if (useEditedSections.getState().open[path] === undefined) return
  drafts.set(path, text)
  store(path, true)
}

const without = <T>(record: Readonly<Record<string, T>>, path: string): Readonly<Record<string, T>> => {
  if (record[path] === undefined) return record
  const rest = { ...record }
  delete rest[path]
  return rest
}

/** The refusals but the one of `heading` in `path`; the others of the file stay (their typed text is nowhere else). */
function withoutClash(clashes: EditedSections['clashes'], path: string, heading: string): EditedSections['clashes'] {
  const rest = (clashes[path] ?? []).filter((each) => each.heading !== heading)
  return rest.length === 0 ? without(clashes, path) : { ...clashes, [path]: rest }
}

/** Opens `section` of `path`, a file of `projectId`, in the editor with `text`; a refused write of the same section is put away. */
export function openSection(projectId: string, path: string, section: OpenSection, text: string): void {
  keys.set(path, storageKey(projectId, path))
  drafts.set(path, text)
  useEditedSections.setState(({ open, clashes }) => ({ open: { ...open, [path]: section }, clashes: withoutClash(clashes, path, section.heading) }))
  store(path)
}

/** Closes the open section of `path`; what was typed goes with it. */
export function closeSection(path: string): void {
  drafts.delete(path)
  useEditedSections.setState(({ open }) => ({ open: without(open, path) }))
  store(path)
}

/** Shows the refused write of a section of `path` in both versions, beside those of its other sections. */
export function addClash(path: string, clash: Clash): void {
  useEditedSections.setState(({ clashes }) => ({ clashes: { ...clashes, [path]: [...(clashes[path] ?? []).filter((each) => each.heading !== clash.heading), clash] } }))
  store(path)
}

/** Puts the refused write of `heading` in `path` away, and only that one. */
export function dropClash(path: string, heading: string): void {
  useEditedSections.setState(({ clashes }) => ({ clashes: withoutClash(clashes, path, heading) }))
  store(path)
}

/**
 * This window has `file` anew after its own edit or Undo: each refused text now stands beside it, and the open section is
 * edited over it when its own text is the one that was opened. Otherwise the section keeps its version, and «Done» is refused.
 */
export function fileRead(path: string, file: EpicFile): void {
  useEditedSections.setState(({ open, clashes }) => {
    const section = open[path]
    const same = section !== undefined && file.version !== null && lf(sectionText(file.text, section.heading) ?? '') === section.base
    const texts = clashes[path]
    return {
      open: same ? { ...open, [path]: { ...section, version: file.version! } } : open,
      clashes: texts === undefined ? clashes : { ...clashes, [path]: texts.map((each) => ({ ...each, disk: file })) },
    }
  })
  store(path)
}

/** Forgets every open section, draft, refusal and mark, but not what the storage has: for tests. */
export function resetEdits(): void {
  drafts.clear()
  keys.clear()
  written.clear()
  refused.clear()
  useEditedSections.setState({ byPath: {}, open: {}, clashes: {} })
}

/** The section `heading` of `path` was edited here: it carries the mark while the file has an unsaved edit. */
export function markEdited(path: string, heading: string): void {
  useEditedSections.setState(({ byPath }) => ({ byPath: { ...byPath, [path]: [...(byPath[path] ?? []).filter((each) => each !== heading), heading] } }))
}

/** The file has no edit of this window any more: Undo, or main now carries it. */
export function forgetEdited(path: string): void {
  useEditedSections.setState(({ byPath }) => ({ byPath: without(byPath, path) }))
}
