// The `ticketPath` domain (worfy-ticket-path ticket 03): the path of a Ticket — its Stages over time, where it went back
// and why (src/shared/flight-recorder/ticket-path.ts) — from the app's one reader of Tickets' lives in main
// (src/main/flight-recorder/ticket-path-reader.ts). Handled in src/main/ipc/ticket-path.ts. Every channel is `project`
// and `read`: a window on a Linked machine asks a path the same way a window of this Machine does (the spec, story 14);
// gh and git are only read, nothing is written, and watching a Project only polls gh as checks.get does.
import { z } from 'zod'
import { epicNameSchema } from '../binding/resolve'
import { SPAN_OUTCOMES } from '../flight-recorder/facts'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
const count = z.number().int().nonnegative()
const ciCount = z.object({ runs: count, red: count }).nullable()

const attemptSchema = z.object({
  label: z.string(),
  stages: z.array(z.string()).readonly(),
  start: z.number(),
  end: z.number().nullable(),
  until: z.number(),
  attempt: count,
  outcome: z.enum(SPAN_OUTCOMES).nullable(),
  startApprox: z.boolean(),
  endApprox: z.boolean(),
  ci: ciCount,
})

const causeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('gate'), verdict: z.enum(['REJECTED', 'NARROW']) }),
  z.object({ kind: z.literal('mark'), mark: z.string() }),
  z.object({ kind: z.literal('new-commit') }),
  z.object({ kind: z.literal('other'), event: z.string() }),
  // Only from a Run's Stage spans: no failure mark and no new head behind the move back.
  z.object({ kind: z.literal('unknown') }),
])

const returnSchema = z.object({ at: z.number(), from: z.string(), fromLabel: z.string(), to: z.string(), toLabel: z.string(), cause: causeSchema, label: z.string(), approx: z.boolean() })

const arcSchema = z.object({ from: z.string(), fromLabel: z.string(), to: z.string(), toLabel: z.string(), count, reasons: z.array(z.object({ label: z.string(), count })) })

const stageSchema = z.object({ id: z.string(), label: z.string(), time: z.number(), attempts: count, approx: z.boolean(), ci: ciCount })

/** The path of a Ticket as the reader gives it: without a Run, so with no part of a Journal. */
export const ticketPathSchema = z.object({
  ticket: z.string(),
  done: z.boolean(),
  attempts: z.array(attemptSchema),
  stages: z.array(stageSchema),
  returns: z.array(returnSchema),
  arcs: z.array(arcSchema),
  returnCount: count,
  unknownReturns: count,
  journal: z.null(),
})

/**
 * What is known of a Ticket's path: being read the first time, read (with the sources that did not answer), or failed.
 * `retry` of a path read — one of those sources may answer another time: `now` — «Retry» reads at once, `later` — no
 * sooner than 5 minutes after `at`, since GitHub was asked; absent — nothing to retry, or a Machine that does not say.
 */
export const ticketPathStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('reading') }),
  z.object({ state: z.literal('read'), path: ticketPathSchema, at: z.number(), problems: z.array(z.string()), retry: z.enum(['now', 'later']).optional() }),
  z.object({ state: z.literal('failed'), reason: z.string(), at: z.number() }),
])
export type TicketPathStateWire = z.infer<typeof ticketPathStateSchema>

const ticketRef = z.object({ projectId, epic: epicNameSchema, num: count })

/**
 * The path of a Ticket of the Project's workflow model: kept in main, or `reading` while the read this call starts goes on.
 * With `retry` (a person's «Retry») `reading` whenever the path is read again; the kept path when it is too soon for that.
 */
export const ticketPathGet = invokeChannel('ticketPath.get', ticketRef.extend({ retry: z.boolean().optional() }), ticketPathStateSchema, 'project', 'read')

/**
 * The calling window watches the Project: its Tickets in work are read again every 5 minutes, and every path read of the
 * Project comes to it as `ticketPath.changed` until `ticketPath.close` (or until the window is gone).
 */
export const ticketPathOpen = invokeChannel('ticketPath.open', z.object({ projectId }), z.object({ watching: z.boolean() }), 'project', 'read')

/** The calling window stops watching the Project. `closed` is false if it was not watching it. */
export const ticketPathClose = invokeChannel('ticketPath.close', z.object({ projectId }), z.object({ closed: z.boolean() }), 'project', 'read')

/** A path of a watched Project was read: `ticket` is `<epic>/<NN>`. */
export const ticketPathChanged = eventChannel('ticketPath.changed', z.object({ projectId, ticket: z.string(), state: ticketPathStateSchema }), 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'ticketPath.get': typeof ticketPathGet
    'ticketPath.open': typeof ticketPathOpen
    'ticketPath.close': typeof ticketPathClose
    'ticketPath.changed': typeof ticketPathChanged
  }
}
