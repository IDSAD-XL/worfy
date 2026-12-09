// The edit channel of the Epic overview (worfy-epic-overview ticket 10; ADR-0123, points 3–8): a person's edit of one
// section of a document the overview reads — the spec, a Ticket, a material — and its Undo. Handled in
// src/main/ipc/epic-edit.ts; the reading with the edit on top is the read channel's (src/shared/ipc/epic.ts).
//
// Full mode: the edit is kept in worfy's data folder (WORFY_DATA_DIR) with the blob of main it was made on, and is
// shown over main as "not in main yet"; nothing is written to the repository or its checkout ("Save" — the message to
// the Orchestrator — is ticket 11). Silent mode: the edit is the write of the file in the Workflow folder, only when
// the file is still the version that was read. In both modes the version before each write or edit is kept in the
// data folder, and Undo puts it back the same way.
//
// `project` and `write`: a window on a Linked machine edits on the Machine of the Project, only with full access
// (ADR-0066); with read-only access the link adapter refuses the call before its input is parsed.
import { z } from 'zod'
import { invokeChannel } from './channels'
import { EPIC_NAME } from './tickets'

const OBJECT_ID = /^[0-9a-f]{40,64}$/u

/**
 * The version of a file an edit is made on. Full mode: the blob of the main branch the text shown is based on.
 * Silent mode: the SHA-256 of the file's bytes on disk and its mtime, as they were read.
 */
export const editVersionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('main'), blob: z.string().regex(OBJECT_ID) }),
  z.object({ kind: z.literal('disk'), sha256: z.string().regex(/^[0-9a-f]{64}$/u), mtimeMs: z.number().nonnegative() }),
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
})
export type PendingEdit = z.output<typeof pendingEditSchema>

/** One document of the overview as an editor needs it: what to show, the version to edit on, what can be undone. */
export const epicFileSchema = z.object({
  /** Absolute: inside the Tickets root or the Workflow folder. */
  path: z.string(),
  /** The text shown: in Full mode with an unsaved edit, the edit's text. */
  text: z.string(),
  /** The version `epic.edit` and `epic.undo` are given back; null when the file cannot be edited. */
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
 */
export const epicEdit = invokeChannel(
  'epic.edit',
  z.object({ ...target, heading: z.string().min(1).max(1000), text: z.string().max(1024 * 1024) }),
  epicFileSchema,
  'project',
  'write',
)

/** Puts back the version kept before the last edit or write of the file; refused when there is none, or (Silent mode) when the file changed on disk. */
export const epicUndo = invokeChannel('epic.undo', z.object(target), epicFileSchema, 'project', 'write')

declare module './channels' {
  interface IpcContract {
    'epic.edit': typeof epicEdit
    'epic.undo': typeof epicUndo
  }
}
