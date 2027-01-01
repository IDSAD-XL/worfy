// The answers of a Sitting that are not sent yet (worfy-guided-acceptance ticket 03): `<Project data folder>/acceptance-sitting.json`,
// next to acceptance-sent.json, in worfy's own data folder (ADR-0005). Each Project has its own file with its own checks;
// the id of the Sitting and the place of a check in it tie them together, so the answers of a Project removed go with its file.
//
// It holds the words of the owner as they typed them, until they are sent and no longer: an answer that went is written out
// of the file at once, and a file with nothing left is deleted. ProjectStore.remove leaves the data folder of the Project, so
// sitting.ts deletes the file itself then. The file is for its user only (0600).
import { join } from 'node:path'
import { z } from 'zod'
import { SITTING_WORDS_MAX } from '../../shared/ipc/acceptance'
import { OWNER_CHECK_COPIES } from '../../shared/projects/action-templates'
import { readJsonFile, writeJsonFile } from '../storage/json-file'
import { removeFile } from '../storage/remove'

export const ACCEPTANCE_SITTING_FILE = 'acceptance-sitting.json'

const keptCheckSchema = z.object({
  /** Its place in the Sitting, over every Project. */
  order: z.number().int().nonnegative(),
  id: z.string().min(1),
  epic: z.string().min(1),
  num: z.number().int().nonnegative(),
  item: z.number().int().positive(),
  /** The item's text as the owner saw it, or as it was when the Sitting began: it says which item the answer is on. */
  text: z.string().min(1),
  /** The numbers of the items of its Ticket that had this text then; absent for a text of its own. */
  twins: z.array(z.number().int().positive()).optional(),
  /** The commit of what was shown, and what it was (shownText of src/shared/acceptance/sitting.ts); '' before an answer. */
  commit: z.string().nullable(),
  shown: z.string(),
  answer: z.enum(['yes', 'wrong', 'skip', 'broken']).nullable(),
  words: z.string().max(SITTING_WORDS_MAX),
  step: z.number().int().min(1).max(3).nullable(),
  /** The name of the picture that goes with the words (./pictures.ts); absent without one. */
  picture: z.string().min(1).optional(),
  /** What this worfy was when a screen of it was answered about; absent for every other place, and without an answer. */
  copy: z.enum(OWNER_CHECK_COPIES).optional(),
  problem: z.string().nullable(),
  /**
   * Written before the answer goes to the Orchestrator, in ms since the epoch: worfy that ended in between finds it at its
   * next start, and does not send the answer a second time by itself.
   */
  sendingAt: z.number().nullable(),
})
export type KeptCheck = z.infer<typeof keptCheckSchema>

const sittingFileSchema = z.object({
  version: z.literal(1),
  /** The same id in the file of every Project of one Sitting. */
  sitting: z.string().min(1),
  startedAt: z.iso.datetime(),
  checks: z.array(keptCheckSchema),
  /** Answers sent while Autopilot ran in the Project: they go once it stops. */
  held: z.array(keptCheckSchema),
})
export type SittingFile = z.infer<typeof sittingFileSchema>

export const sittingPath = (projectDataDir: string): string => join(projectDataDir, ACCEPTANCE_SITTING_FILE)

/** What is kept for the Project; undefined without a file (a damaged one is set aside by readJsonFile). Throws when the disk refuses it. */
export const readSitting = (projectDataDir: string): SittingFile | undefined => readJsonFile(sittingPath(projectDataDir), sittingFileSchema)

/** Writes what is kept for the Project as a whole; null deletes the file. */
export function writeSitting(projectDataDir: string, kept: SittingFile | null): void {
  const file = sittingPath(projectDataDir)
  if (kept === null) removeFile(file)
  else writeJsonFile(file, sittingFileSchema, kept, { mode: 0o600 })
}
