// The `epicReturns` domain (worfy-ticket-path ticket 06): the summary of an Epic's returns
// (src/shared/flight-recorder/epic-returns.ts) over the paths of all its Tickets, read by the app's one reader of
// Tickets' lives (src/main/flight-recorder/ticket-path-reader.ts) when the frame's «Returns» is pressed, never polled.
// Handled in src/main/ipc/epic-returns.ts. `project` and `read`, as the `ticketPath` channels: a window on a Linked
// machine asks it the same way, gh and git are only read, nothing is written.
import { z } from 'zod'
import { epicNameSchema } from '../binding/resolve'
import { invokeChannel } from './channels'

const count = z.number().int().nonnegative()
const ticketCount = z.object({ ticket: z.string(), count })

const pairSchema = z.object({
  from: z.string(),
  fromLabel: z.string(),
  to: z.string(),
  toLabel: z.string(),
  count,
  reasons: z.array(z.object({ label: z.string(), count })),
  tickets: z.array(ticketCount),
})

export const epicReturnsSchema = z.object({
  tickets: count,
  returns: count,
  pairs: z.array(pairSchema),
  unknown: z.object({ count, pairs: z.array(pairSchema), tickets: z.array(ticketCount) }),
})

/**
 * The summary of the Epic over the paths read: `summary` counts the Tickets read; `failed` — the Tickets whose path could
 * not be read, with the reason; `problems` — the sources that did not answer for some of them, each once.
 */
export const epicReturnsReadSchema = z.object({
  epic: z.string(),
  summary: epicReturnsSchema,
  failed: z.array(z.object({ ticket: z.string(), reason: z.string() })),
  problems: z.array(z.string()),
  at: z.number(),
})
export type EpicReturnsRead = z.infer<typeof epicReturnsReadSchema>

/** Reads the paths of every Ticket of the Epic (those kept are not read again) and answers their summary. */
export const epicReturnsRead = invokeChannel('epicReturns.read', z.object({ projectId: z.string().min(1), epic: epicNameSchema }), epicReturnsReadSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'epicReturns.read': typeof epicReturnsRead
  }
}
