// The edit channel of the Epic overview (worfy-epic-overview ticket 10; ADR-0123, points 3–8): a person's edit of one
// section of a document the overview reads — the spec, a Ticket, a material — and its Undo. Handled in
// src/main/ipc/epic-edit.ts; the reading with the edit on top is the read channel's (src/shared/ipc/epic.ts).
//
// Full mode: the edit is kept in worfy's data folder (WORFY_DATA_DIR) with the blob of main it was made on, and is
// shown over main as "not in main yet"; nothing is written to the repository or its checkout, and `epic.save` hands the
// edits to the Orchestrator for a docs PR (ticket 11). Silent mode: the edit is the write of the file in the Workflow folder, only when
// the file is still the version that was read. In both modes the version before each write or edit is kept in the
// data folder, and Undo puts it back the same way. An unsaved edit whose file main no longer has stays, marked `gone`,
// until the person discards it (`epic.discard`).
//
// `project` and `write`: a window on a Linked machine edits on the Machine of the Project, only with full access
// (ADR-0066); with read-only access the link adapter refuses the call before its input is parsed.
import { z } from 'zod'
import { invokeChannel } from './channels'
import { EPIC_NAME } from './tickets'

const OBJECT_ID = /^[0-9a-f]{40,64}$/u
const SHA256 = /^[0-9a-f]{64}$/u

/**
 * The version of a file an edit is made on. Full mode: the blob of the main branch the text shown is based on, and
 * `edit`, the SHA-256 of the unsaved edit shown over it (null: none was shown), so a window that did not see another
 * one's edit does not replace it; a worfy before worfy-polish ticket 410 sends no `edit`. Silent mode: the SHA-256 of
 * the file's bytes on disk and its mtime, as they were read.
 */
export const editVersionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('main'), blob: z.string().regex(OBJECT_ID), edit: z.string().regex(SHA256).nullable().optional() }),
  z.object({ kind: z.literal('disk'), sha256: z.string().regex(SHA256), mtimeMs: z.number().nonnegative() }),
])
export type EditVersion = z.output<typeof editVersionSchema>

/**
 * An unsaved edit of Full mode, shown over main with the mark "not in main yet". `main` is set when the main branch
 * changed the file after the version the edit was made on: then both versions are shown, and nothing is overwritten.
 */
export const pendingEditSchema = z.object({
  /** The blob of main the edit was made on. */
  base: z.string().regex(OBJECT_ID),
  /** The text main has now, when it is not the version the edit was made on; null otherwise. */
  main: z.object({ text: z.string(), blob: z.string().regex(OBJECT_ID) }).nullable(),
  /** True when main has no such file any more: renamed, deleted, or larger than worfy reads. */
  gone: z.boolean().optional(),
})
export type PendingEdit = z.output<typeof pendingEditSchema>

/**
 * Why a file that is not UTF-8 text cannot be edited, in both modes (`readOnly`): its text was read with loss, so a
 * file written from it, or a commit of it, would change bytes nobody edited.
 */
export const NOT_UTF8 = 'not UTF-8 text: worfy keeps the encoding of a file it writes'

/** One document of the overview as an editor needs it: what to show, the version to edit on, what can be undone. */
export const epicFileSchema = z.object({
  /** Absolute: inside the Tickets root or the Workflow folder. */
  path: z.string(),
  /** The text shown: in Full mode with an unsaved edit, the edit's text. */
  text: z.string(),
  /** The version `epic.edit` and `epic.undo` are given back; null when the file can be neither edited nor undone. */
  version: editVersionSchema.nullable(),
  /** Why the file cannot be edited (product code, a binary or non-UTF-8 file, no commit of main); null when it can. */
  readOnly: z.string().nullable(),
  /** The unsaved edit of Full mode; null in Silent mode and when there is none. */
  pending: pendingEditSchema.nullable(),
  /** Whether worfy keeps an earlier version of the file that `epic.undo` puts back. */
  undo: z.boolean(),
})
export type EpicFile = z.output<typeof epicFileSchema>

const target = {
  projectId: z.string().min(1),
  epic: z.string().min(1).max(255).regex(EPIC_NAME),
  /** The file, absolute, as `epic.read` and `epic.material` name it. */
  path: z.string().min(1).max(4096),
  /** The version the edit or the Undo is made on: the one the file was read with. */
  version: editVersionSchema,
}

/**
 * Replaces one section of the file: from the line of `heading` (exactly as the file has it, e.g. `## Result`) up to the
 * next heading of the same or a higher level, or the end of the file. `text` is the new section, its heading line
 * included. The header of a Ticket (the `Key:` lines above its first `## ` heading) is never changed: an edit that
 * would change it is refused, and so is a file of product code. Line endings, the BOM and the encoding are kept.
 * `was` is the section as the window read it (Full mode): when another edit of the file was kept or taken away since, the
 * section is replaced only while it still has this text.
 */
export const epicEdit = invokeChannel(
  'epic.edit',
  z.object({ ...target, heading: z.string().min(1).max(1000), text: z.string().max(1024 * 1024), was: z.string().max(1024 * 1024).optional() }),
  epicFileSchema,
  'project',
  'write',
)

/** Puts back the version kept before the last edit or write of the file; refused when there is none, or when the unsaved edit (Silent mode: the file on disk) changed since it was read. */
export const epicUndo = invokeChannel('epic.undo', z.object(target), epicFileSchema, 'project', 'write')

/**
 * Full mode: takes the unsaved edit of the file away whole, also when main no longer has the file; refused when the edit
 * changed since it was read. Its text is kept as an earlier version, so `epic.undo` brings it back.
 */
export const epicDiscard = invokeChannel('epic.discard', z.object(target), epicFileSchema, 'project', 'write')

/**
 * What «Save» did (ticket 11). `sent` — one message to the Orchestrator with `files`; `already` — those edits were sent
 * before, and go again only with `again`; `nothing` — no edit to save; `autopilot` — Autopilot runs the Orchestrator, nothing was sent; `silent` —
 * Silent mode, where «Done» is the save. Paths are those of the repository: `conflicts` — edits whose file main changed
 * after their version, never sent and kept; `dropped` — edits main now carries, removed from the data folder;
 * `notUtf8` — edits of files that are not UTF-8 text, never sent and kept; absent without one.
 */
export const epicSaveAnswerSchema = z.object({
  kind: z.enum(['sent', 'already', 'nothing', 'autopilot', 'silent']),
  files: z.array(z.string()),
  conflicts: z.array(z.string()),
  dropped: z.array(z.string()),
  notUtf8: z.array(z.string()).optional(),
})
export type EpicSaveAnswer = z.output<typeof epicSaveAnswerSchema>

/**
 * «Save» of Full mode: hands every unsaved edit of the Project to its Orchestrator, which commits them to a branch from
 * main and opens a docs PR (ADR-0123, point 5). worfy writes nothing to the repository; only this call — the person's
 * «Save» — sends the edits. `again`: «Send again», the person's word that the same edits go once more (the message was
 * taken off the Orchestrator's queue, or its docs PR was not made).
 */
export const epicSave = invokeChannel('epic.save', z.object({ projectId: z.string().min(1), again: z.boolean().optional() }), epicSaveAnswerSchema, 'project', 'write')

declare module './channels' {
  interface IpcContract {
    'epic.edit': typeof epicEdit
    'epic.undo': typeof epicUndo
    'epic.discard': typeof epicDiscard
    'epic.save': typeof epicSave
  }
}
