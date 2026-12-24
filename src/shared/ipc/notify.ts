// The `notify` domain (ticket 21): main shows a macOS notification when a Session finished its
// turn or waits for a permission answer while no worfy window has focus (src/main/notify.ts). A
// click on it raises the window (or opens one) and main keeps the note until that window's
// renderer takes it (`notify.pending`); the renderer opens that Session
// (src/renderer/canvas/overlays/NotificationTarget.tsx), or for a Ticket that waits for the owner
// the Pipeline board of its Project (worfy-pipeline ticket 06), or for a PR of the PR inbox the Pull requests view on
// that PR (worfy-pr-inbox ticket 07). `notify.open` carries no Session: it only
// tells a mounted overlay to take the note now. An overlay that is not mounted yet misses it and
// takes the note when it mounts, so a signal lost to a loading page loses nothing. A Linked machine's
// note (worfy-link ticket 13) is shown and clicked on this Machine, and the window opens the Session
// on that Machine.
import { z } from 'zod'
import { eventChannel, invokeChannel } from './channels'

export const sessionOpenSchema = z.object({
  /** A Session worfy runs (its id for `agent.*` or its SDK id), or a Session from the registry under ~/.claude. */
  sessionId: z.string().min(1),
  /** The Project root of a Session from the registry; null for a Session worfy runs. */
  projectRoot: z.string().min(1).nullable(),
  /**
   * The Linked machine whose Session it is (worfy-link ticket 13): the renderer opens it among the
   * Projects of that Machine. Null or absent: a Session of this Machine.
   */
  machineId: z.string().min(1).nullable().optional(),
})
export type SessionOpen = z.output<typeof sessionOpenSchema>

/**
 * A Ticket that came to wait for the owner (worfy-pipeline ticket 06, src/main/workflow/waits-notify.ts):
 * the window opens the Pipeline board of its Project, or the Acceptance view on the Ticket when its Acceptance queue
 * holds it (worfy-acceptance ticket 06). A Ticket of this Machine names its Project by
 * root; one of a Linked machine (worfy-pipeline ticket 10) names that Machine and its Project's id
 * there, and the window opens the board among that Machine's Projects, as for a Session.
 */
export const pipelineOpenSchema = z
  .object({
    view: z.literal('pipeline'),
    projectRoot: z.string().min(1).optional(),
    /** The id of the Project on the note's Machine: a Linked machine's root is not sent (Q16). */
    projectId: z.string().min(1).optional(),
    /** The Linked machine whose Ticket it is; null or absent: a Ticket of this Machine. */
    machineId: z.string().min(1).nullable().optional(),
    epic: z.string().min(1),
    num: z.number().int().nonnegative(),
  })
  .refine((note) => note.projectRoot !== undefined || note.projectId !== undefined, { message: 'a Pipeline note names its Project by root or id' })
export type PipelineOpen = z.output<typeof pipelineOpenSchema>

/**
 * A PR of the PR inbox (worfy-pr-inbox ticket 07): a new review request, or a new reply in a thread of the user's PR.
 * The window opens the Pull requests view of the Project of this Machine on that PR (openPrInboxOf). `search`: a PR a
 * scheduled run reviewed (worfy-polish ticket 372), which need not be in the inbox: it is searched for then.
 */
export const prInboxOpenSchema = z.object({
  view: z.literal('pull-requests'),
  projectId: z.string().min(1),
  /** `owner/name`. */
  repo: z.string().min(1),
  number: z.number().int().positive(),
  search: z.literal(true).optional(),
})
export type PrInboxOpen = z.output<typeof prInboxOpenSchema>

export const notifyOpenSchema = z.union([sessionOpenSchema, pipelineOpenSchema, prInboxOpenSchema])
export type NotifyOpen = z.output<typeof notifyOpenSchema>

/** Sent to the window a click on a notification raised: take the note with `notify.pending` now. */
export const notifyOpen = eventChannel('notify.open', z.object({}), 'local')

/** The note a click left for the window it opened, taken once; null when there is none. */
export const notifyPending = invokeChannel('notify.pending', z.void(), z.object({ note: notifyOpenSchema.nullable() }), 'local')

declare module './channels' {
  interface IpcContract {
    'notify.open': typeof notifyOpen
    'notify.pending': typeof notifyPending
  }
}
