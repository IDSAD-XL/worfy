// The two records of the hub of Asks (worfy-project-panel ticket 04; ADR-0119, item 5): the answers to Tickets the
// owner sent that the Ticket does not show yet («Sent»), and the failed Runs whose Ask the owner dismissed.
// `<Project data folder>/asks.json`, next to acceptance-sent.json (src/main/acceptance/sent-store.ts), in worfy's own
// data folder (ADR-0005): nothing goes into the Project's repository. Never the owner's words: an answer is kept as the
// Ticket and its `Status:`, `Blocked reason:` and question or step when it was sent, which is what tells «Sent» from a
// recorded answer (answerSent, src/shared/asks/asks.ts).
import { join } from 'node:path'
import { z } from 'zod'
import type { TicketAnswerSent } from '../../shared/asks/asks'
import { ticketNumberSchema, ticketStateSchema } from '../../shared/workflow/types'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export const ASKS_FILE = 'asks.json'

/** How many dismissed Runs are kept: only the newest Run of a Project gives an Ask, so a few are plenty. */
export const DISMISSED_KEPT = 20

const ticketAnswerSchema = z.object({
  epic: z.string().min(1),
  num: ticketNumberSchema,
  at: z.number().int().nonnegative(),
  state: ticketStateSchema,
  statusAt: z.string().nullable(),
  blockedReason: z.string().nullable(),
  asked: z.string().nullable().optional(),
}) satisfies z.ZodType<TicketAnswerSent>

const asksFileSchema = z.object({
  ticketAnswers: z.array(ticketAnswerSchema),
  dismissedRuns: z.array(z.string().min(1)),
})
export type AskRecords = z.infer<typeof asksFileSchema>

export const NO_RECORDS: AskRecords = Object.freeze({ ticketAnswers: [], dismissedRuns: [] }) as AskRecords

export const asksPath = (projectDataDir: string): string => join(projectDataDir, ASKS_FILE)

/** The records of a Project; none when there is no file yet (an unreadable one is set aside by readJsonFile). */
export function readAskRecords(projectDataDir: string): AskRecords {
  return readJsonFile(asksPath(projectDataDir), asksFileSchema) ?? { ticketAnswers: [], dismissedRuns: [] }
}

/** Writes a Project's records as a whole; the dismissed Runs are cut to the newest DISMISSED_KEPT. */
export function writeAskRecords(projectDataDir: string, records: AskRecords): void {
  writeJsonFile(asksPath(projectDataDir), asksFileSchema, { ticketAnswers: [...records.ticketAnswers], dismissedRuns: records.dismissedRuns.slice(-DISMISSED_KEPT) })
}
