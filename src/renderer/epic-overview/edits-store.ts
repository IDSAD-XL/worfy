// What the editor of the Epic overview (SectionEditor.tsx, worfy-epic-overview ticket 12) keeps beside the files: the
// `##` sections of a document as the view draws them, and which sections the person edited in this window — the ones
// that carry «not in main yet» in Full mode. The edit itself lives in main's data folder (ticket 10); this store only
// remembers where it was made, so the mark stays on its section when a tab is left and opened again. Also what every
// editable document of one overview shares (EditContext) and the read of one file with its version (useEpicFile).
import { createContext, useContext, useEffect, useState } from 'react'
import { create } from 'zustand'
import type { EpicFile } from '../../shared/ipc/epic-edit'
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

interface EditedSections {
  /** The headings edited in this window, by the absolute path of their file. */
  byPath: Readonly<Record<string, readonly string[]>>
}

export const useEditedSections = create<EditedSections>(() => ({ byPath: {} }))

/** The section `heading` of `path` was edited here: it carries the mark while the file has an unsaved edit. */
export function markEdited(path: string, heading: string): void {
  useEditedSections.setState(({ byPath }) => ({ byPath: { ...byPath, [path]: [...(byPath[path] ?? []).filter((each) => each !== heading), heading] } }))
}

/** The file has no edit of this window any more: Undo, or main now carries it. */
export function forgetEdited(path: string): void {
  useEditedSections.setState(({ byPath }) => {
    if (byPath[path] === undefined) return { byPath }
    const rest = { ...byPath }
    delete rest[path]
    return { byPath: rest }
  })
}
