// The `asks` domain (worfy-project-panel ticket 04; ADR-0119): the Asks of a Project — what waits for the owner in it
// now, as Needs you of the Project panel lists it and the sidebar counts it. main keeps one hub of Asks for the app
// (src/main/asks/hub.ts), which builds each Project's list from the primary sources with asksOf
// (src/shared/asks/asks.ts) when one of them changes, at most once a second per Project. Read-only, so a Linked
// machine reads it too, for the Projects it may see (src/main/ipc/asks.ts). The answers go by the channels that exist
// (a question, a permission, a message to a Session, Autopilot). The two `asks` channels that write keep the hub's own
// records: «Sent» of an answer to a Ticket (worfy-project-panel ticket 07; the answer itself went to the Orchestrator as
// a message, by `agent.send`), and the Dismiss of a failed Run (ticket 08).
import { z } from 'zod'
import { askListSchema } from '../asks/asks'
import { ticketNumberSchema } from '../workflow/types'
import { eventChannel, invokeChannel } from './channels'

/**
 * The Asks of one Project, and from now on `asks.changed` to the calling window with the list of any Project whose
 * Asks changed, until the window is gone. Of two lists of one Project the window takes the one with the larger
 * revision. A Project the caller may not see is refused as one that does not exist.
 */
export const asksGet = invokeChannel('asks.get', z.object({ projectId: z.string().min(1) }), askListSchema, 'project', 'read')

/** One Project's Asks again, after a change; never the same list twice. */
export const asksChanged = eventChannel('asks.changed', askListSchema, 'project', 'read')

/**
 * The owner's answer to a Ticket of Waits for you went to the Orchestrator (worfy-project-panel ticket 07): its Ask reads
 * «Sent», out of the count, until the Ticket's `Status:`, `Blocked reason:` or question changes, and «Not recorded yet»
 * after 24 hours without a change (src/main/asks/hub.ts, markSent). Refused for a Ticket that does not wait for the owner's
 * answer. A write: a read-only Linked machine is refused.
 */
export const asksAnswerSent = invokeChannel(
  'asks.answerSent',
  z.object({ projectId: z.string().min(1), epic: z.string().min(1), num: ticketNumberSchema }),
  z.void(),
  'project',
  'write',
)

/**
 * The owner's Dismiss of the Resume Ask of a Run that ended in a failure (worfy-project-panel ticket 08): the hub keeps
 * it in the Project's data folder, so the Ask goes and does not come back after a restart of worfy
 * (src/main/asks/hub.ts, dismissRun). A write: a read-only Linked machine is refused.
 */
export const asksDismissRun = invokeChannel('asks.dismissRun', z.object({ projectId: z.string().min(1), runId: z.string().min(1) }), z.void(), 'project', 'write')

declare module './channels' {
  interface IpcContract {
    'asks.get': typeof asksGet
    'asks.changed': typeof asksChanged
    'asks.answerSent': typeof asksAnswerSent
    'asks.dismissRun': typeof asksDismissRun
  }
}
