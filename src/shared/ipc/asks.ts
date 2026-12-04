// The `asks` domain (worfy-project-panel ticket 04; ADR-0119): the Asks of a Project — what waits for the owner in it
// now, as Needs you of the Project panel lists it and the sidebar counts it. main keeps one hub of Asks for the app
// (src/main/asks/hub.ts), which builds each Project's list from the primary sources with asksOf
// (src/shared/asks/asks.ts) when one of them changes, at most once a second per Project. Read-only, so a Linked
// machine reads it too, for the Projects it may see (src/main/ipc/asks.ts). The answers go by the channels that exist
// (a question, a permission, a message to a Session, Autopilot): there is no `asks` channel that writes.
import { z } from 'zod'
import { askListSchema } from '../asks/asks'
import { eventChannel, invokeChannel } from './channels'

/**
 * The Asks of one Project, and from now on `asks.changed` to the calling window with the list of any Project whose
 * Asks changed, until the window is gone. Of two lists of one Project the window takes the one with the larger
 * revision. A Project the caller may not see is refused as one that does not exist.
 */
export const asksGet = invokeChannel('asks.get', z.object({ projectId: z.string().min(1) }), askListSchema, 'project', 'read')

/** One Project's Asks again, after a change; never the same list twice. */
export const asksChanged = eventChannel('asks.changed', askListSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'asks.get': typeof asksGet
    'asks.changed': typeof asksChanged
  }
}
