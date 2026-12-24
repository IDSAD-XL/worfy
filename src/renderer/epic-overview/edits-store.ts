// What the editor of the Epic overview (SectionEditor.tsx, worfy-epic-overview ticket 12) keeps beside the files: the
// `##` sections of a document as the view draws them, and which sections the person edited in this window — the ones
// that carry «not in main yet» in Full mode. The edit itself lives in main's data folder (ticket 10); this store only
// remembers where it was made, so the mark stays on its section when a tab is left and opened again. The section open
// in the editor, its typed text and a refused write live here too, so leaving the editor without «Done» loses nothing
// (review r1 of PR #2852). Also what every
// editable document of one overview shares (EditContext) and the read of one file with its version (useEpicFile).
import { createContext, useContext, useEffect, useState } from 'react'
import { create } from 'zustand'
import type { EditVersion, EpicFile } from '../../shared/ipc/epic-edit'
import { sectionText } from '../../shared/workflow/section-edit'
import { invoke } from '../ipc'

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

const FENCE = /^ {0,3}(`{3,}|~{3,})/u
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
  disk: EpicFile
}

interface EditedSections {
  /** The headings edited in this window, by the absolute path of their file. */
  byPath: Readonly<Record<string, readonly string[]>>
  /** The section open in the editor, at most one per file, by path. */
  open: Readonly<Record<string, OpenSection>>
  /** The refused writes shown in both versions, by path: at most one per section. */
  clashes: Readonly<Record<string, readonly Clash[]>>
}

export const useEditedSections = create<EditedSections>(() => ({ byPath: {}, open: {}, clashes: {} }))

/**
 * The text typed in each open section, by path. Outside the store on purpose: a key typed draws nothing. With the open
 * section in the store it outlives the editor — a tab switched, a Ticket collapsed, the overview closed and opened
 * again, a read that moves the section — until «Done» writes it or the person discards it. Not across a restart of worfy.
 */
const drafts = new Map<string, string>()

/** The text typed in the open section of `path`; undefined when none is open. */
export const draftOf = (path: string): string | undefined => drafts.get(path)

/** Keeps what was typed in the open section of `path`. */
export function keepDraft(path: string, text: string): void {
  if (useEditedSections.getState().open[path] !== undefined) drafts.set(path, text)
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

/** Opens `section` of `path` in the editor with `text`; a refused write of the same section is put away. */
export function openSection(path: string, section: OpenSection, text: string): void {
  drafts.set(path, text)
  useEditedSections.setState(({ open, clashes }) => ({ open: { ...open, [path]: section }, clashes: withoutClash(clashes, path, section.heading) }))
}

/** Closes the open section of `path`; what was typed goes with it. */
export function closeSection(path: string): void {
  drafts.delete(path)
  useEditedSections.setState(({ open }) => ({ open: without(open, path) }))
}

/** Shows the refused write of a section of `path` in both versions, beside those of its other sections. */
export function addClash(path: string, clash: Clash): void {
  useEditedSections.setState(({ clashes }) => ({ clashes: { ...clashes, [path]: [...(clashes[path] ?? []).filter((each) => each.heading !== clash.heading), clash] } }))
}

/** Puts the refused write of `heading` in `path` away, and only that one. */
export function dropClash(path: string, heading: string): void {
  useEditedSections.setState(({ clashes }) => ({ clashes: withoutClash(clashes, path, heading) }))
}

/**
 * This window has `file` anew after its own edit or Undo: each refused text now stands beside it, and the open section is
 * edited over it when its own text is the one that was opened. Otherwise the section keeps its version, and «Done» is refused.
 */
export function fileRead(path: string, file: EpicFile): void {
  useEditedSections.setState(({ open, clashes }) => {
    const section = open[path]
    const same = section !== undefined && file.version !== null && lf(sectionText(file.text, section.heading) ?? '') === section.base
    const refused = clashes[path]
    return {
      open: same ? { ...open, [path]: { ...section, version: file.version! } } : open,
      clashes: refused === undefined ? clashes : { ...clashes, [path]: refused.map((each) => ({ ...each, disk: file })) },
    }
  })
}

/** Forgets every open section, draft, refusal and mark: for tests. */
export function resetEdits(): void {
  drafts.clear()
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
