// The edits of the Epic overview kept in worfy's own data folder (worfy-epic-overview ticket 10; ADR-0123, point 4;
// ADR-0005): `<Project data folder>/epic-edits.json`, never in the repository of the Project or its Workflow folder.
//
// - `edits` — the unsaved edits of Full mode: the file (absolute, and its path in the repository), the blob of main
//   the edit was made on, and the new text of the whole file. The read channel shows each over main as "not in main
//   yet" (src/main/ipc/epic.ts), also when main no longer has the file: then it stays until «Discard»; "Save" hands them to the Orchestrator (ticket 11). An edit main now has is dropped at
//   the next edit or Undo of its file, and at "Save" — there also one whose text main had after the edit's version and
//   changed since.
// - `kept` — the version of a file before each edit (Full mode: the unsaved edit before it, or none) or write (Silent
//   mode: the file's bytes, and the hash of the bytes written over them), and an edit the person discarded, newest last, at most KEPT_PER_FILE per
//   file. Undo puts the newest back and drops it.
//
// Written by src/main/ipc/epic-edit.ts only, through json-file.ts (a temporary file and rename).
import { join } from 'node:path'
import { z } from 'zod'
import { readJsonFile, writeJsonFile } from './json-file'

export const EPIC_EDITS_FILE = 'epic-edits.json'

/** How many earlier versions of one file Undo can go back through. */
export const KEPT_PER_FILE = 10

const objectId = z.string().regex(/^[0-9a-f]{40,64}$/u)

export const storedEditSchema = z.object({
  /** The file, absolute. */
  path: z.string().min(1),
  /** Its path in the repository, `/` between the parts: what a commit of it names. */
  repoPath: z.string().min(1),
  /** The blob of main the edit was made on. */
  base: objectId,
  /** The new text of the whole file. */
  text: z.string(),
  at: z.iso.datetime(),
})
export type StoredEdit = z.output<typeof storedEditSchema>

export const keptVersionSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('full'),
    path: z.string().min(1),
    /** The unsaved edit before the change; null when there was none (main's text was shown). */
    edit: storedEditSchema.nullable(),
    at: z.iso.datetime(),
  }),
  z.object({
    mode: z.literal('silent'),
    path: z.string().min(1),
    /** The file's bytes before the write, base64. */
    bytes: z.string(),
    /**
     * The SHA-256 of the bytes worfy wrote. Undo puts `bytes` back only while the file is still exactly that write: a
     * file bin/ticket or an agent wrote since is never overwritten with an older version (review of PR #2823).
     */
    wrote: z.string().regex(/^[0-9a-f]{64}$/u),
    at: z.iso.datetime(),
  }),
])
export type KeptVersion = z.output<typeof keptVersionSchema>

const epicEditsSchema = z.object({ edits: z.array(storedEditSchema), kept: z.array(keptVersionSchema) })
export type EpicEdits = z.output<typeof epicEditsSchema>

export function epicEditsPath(projectDataDir: string): string {
  return join(projectDataDir, EPIC_EDITS_FILE)
}

/** The edits and kept versions of the Project; none when there is no file (an unreadable one is set aside by readJsonFile). */
export function readEpicEdits(projectDataDir: string): EpicEdits {
  return readJsonFile(epicEditsPath(projectDataDir), epicEditsSchema) ?? { edits: [], kept: [] }
}

/** Writes them as a whole, keeping at most KEPT_PER_FILE versions per file (the newest). */
export function writeEpicEdits(projectDataDir: string, state: EpicEdits): void {
  const counts = new Map<string, number>()
  const kept: KeptVersion[] = []
  for (const each of [...state.kept].reverse()) {
    const count = counts.get(each.path) ?? 0
    if (count >= KEPT_PER_FILE) continue
    counts.set(each.path, count + 1)
    kept.unshift(each)
  }
  writeJsonFile(epicEditsPath(projectDataDir), epicEditsSchema, { edits: state.edits, kept })
}
