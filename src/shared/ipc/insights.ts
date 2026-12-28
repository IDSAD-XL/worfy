// The `insights` domain (worfy-insights ticket 05): what the window shows of the daily Reports worfy sends its developer —
// the notice before the first one, and the rows of Settings → Diagnostics. The switch itself is `insights` of the app
// settings. Handled in src/main/ipc/insights.ts over src/main/insights/service.ts.
//
// Every channel is `local`: a window that shows a Project of a Linked machine speaks of the Reports of its own Machine, and
// no Linked machine reads them.
import { z } from 'zod'
import { eventChannel, invokeChannel } from './channels'

export const insightsStateSchema = z.object({
  /** Whether this worfy has the address of a server. Without it nothing is counted, shown or sent, and the switch is off. */
  available: z.boolean(),
  /** The switch «Send daily reports». */
  on: z.boolean(),
  /** The server asked this build to count and send nothing more. */
  stopped: z.boolean(),
  /** The person was not told yet what is sent, so nothing is. */
  toTell: z.boolean(),
  /** When the server took the last Report. */
  lastSent: z.iso.datetime().nullable(),
  /** The random id the server gave this installation. */
  install: z.uuid().nullable(),
})
export type InsightsState = z.infer<typeof insightsStateSchema>

export const insightsState = invokeChannel('insights.state', z.void(), insightsStateSchema, 'local')

/** A window in front asks to show the notice; false when there is none to show or another window has it. */
export const insightsTell = invokeChannel('insights.tell', z.void(), z.boolean(), 'local')

/** The person has seen the notice in the calling window, or answered it: from now on the Reports are counted and sent. */
export const insightsTold = invokeChannel('insights.told', z.void(), z.void(), 'local')

/** The last Report the server took, as it was sent; null when it took none. */
export const insightsLastReport = invokeChannel('insights.lastReport', z.void(), z.string().nullable(), 'local')

export const insightsChanged = eventChannel('insights.changed', insightsStateSchema, 'local')

declare module './channels' {
  interface IpcContract {
    'insights.state': typeof insightsState
    'insights.tell': typeof insightsTell
    'insights.told': typeof insightsTold
    'insights.lastReport': typeof insightsLastReport
    'insights.changed': typeof insightsChanged
  }
}
