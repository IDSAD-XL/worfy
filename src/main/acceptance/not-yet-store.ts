// The Epics the owner answered "Not yet" to (worfy-guided-acceptance ticket 08): `<Project data folder>/
// acceptance-by-use.json`, beside acceptance-sent.json, in worfy's own data folder (ADR-0005). Per answer: the Epic, the
// day its card may come back, and the numbers of its Tickets done then: another set is new work, and the answer was not
// about it. Never the text of a check.
import { join } from 'node:path'
import { z } from 'zod'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export const BY_USE_FILE = 'acceptance-by-use.json'

const notYetSchema = z.object({
  epic: z.string().min(1),
  /** The first local day the card may be shown again, `YYYY-MM-DD`. */
  until: z.iso.date(),
  /** The Epic's Tickets done when the owner answered, in order. */
  done: z.array(z.number().int().nonnegative()),
})
export type NotYet = z.infer<typeof notYetSchema>

const fileSchema = z.object({ notYet: z.array(notYetSchema) })

export const byUsePath = (projectDataDir: string): string => join(projectDataDir, BY_USE_FILE)

export const readNotYet = (projectDataDir: string): NotYet[] => readJsonFile(byUsePath(projectDataDir), fileSchema)?.notYet ?? []

export function writeNotYet(projectDataDir: string, notYet: readonly NotYet[]): void {
  writeJsonFile(byUsePath(projectDataDir), fileSchema, { notYet: [...notYet] })
}
