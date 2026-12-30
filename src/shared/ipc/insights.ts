// The `insights` domain (worfy-insights ticket 05): what the window shows of the daily Reports worfy sends its developer —
// the notice before the first one, the rows of Settings → Diagnostics, and the errors that are fixed (ticket 11). The switch itself is `insights` of the app
// settings. Handled in src/main/ipc/insights.ts over src/main/insights/service.ts.
//
// Every channel is `local`: a window that shows a Project of a Linked machine speaks of the Reports of its own Machine, and
// no Linked machine reads them.
import { z } from 'zod'
import { eventChannel, invokeChannel } from './channels'

export const insightsStateSchema = z.object({
  /** Whether this worfy has the address of a server. Without it nothing is counted, shown or sent, and the switch is off. */
  available: z.boolean(),
  /** The switch «Send daily reports», as it holds: a refusal of the person outlives the settings (src/main/insights/service.ts). */
  on: z.boolean(),
  /** The server asked this build to count and send nothing more. */
  stopped: z.boolean(),
  /** The person was not told yet all of what is sent: of the Reports, and nothing is sent then, or of the search on this computer, and it does not begin. */
  toTell: z.boolean(),
  /** The server asks this computer to look for the causes of its errors itself (ticket 06): what the person reads says so, and on no other computer. */
  causesHere: z.boolean(),
  /** When the server took the last Report. */
  lastSent: z.iso.datetime().nullable(),
  /** That one went without the texts of its errors: worfy could not read the names it has to hide in them. */
  withoutTexts: z.boolean(),
  /** The Report the server refused since, and the status it answered with: it was deleted. */
  refused: z.object({ day: z.iso.date(), status: z.int() }).nullable(),
  /** The random id the server gave this installation. */
  install: z.uuid().nullable(),
})
export type InsightsState = z.infer<typeof insightsStateSchema>

export const insightsState = invokeChannel('insights.state', z.void(), insightsStateSchema, 'local')

/** The person pressed the switch. The one way to turn the reports on again: the settings alone do not. */
export const insightsTurn = invokeChannel('insights.turn', z.boolean(), z.void(), 'local')

/**
 * True: a window in front asks to show the notice; the answer is false when there is none to show or another window has it.
 * False: the window has it no more, for it went behind before the person had seen it, or the person closed it; another one may ask then.
 */
export const insightsTell = invokeChannel('insights.tell', z.boolean(), z.boolean(), 'local')

/** The person has seen the notice in the calling window, or answered it: from now on the Reports are counted and sent. */
export const insightsTold = invokeChannel('insights.told', z.void(), z.void(), 'local')

/** The last Report the server took, as it was sent; null when it took none. */
export const insightsLastReport = invokeChannel('insights.lastReport', z.void(), z.string().nullable(), 'local')

/** The last answer of Claude on this computer about the cause of an error, as it was sent (ticket 06); null when none was. */
export const insightsLastDiagnosis = invokeChannel('insights.lastDiagnosis', z.void(), z.string().nullable(), 'local')

export const fixedLinesSchema = z.object({
  /** What insights.fixedShown gives back. */
  id: z.string(),
  /** One line for each fixed error, three at most. */
  lines: z.array(z.string()).min(1),
})
export type FixedLines = z.infer<typeof fixedLinesSchema>

/**
 * The errors of this computer that the running build fixes and the person was not told of (ticket 11). The window that is
 * given them shows them; another one is answered null meanwhile, and so is each one when there are none.
 */
export const insightsFixed = invokeChannel('insights.fixed', z.void(), fixedLinesSchema.nullable(), 'local')

/** The person has seen the lines with this id in the calling window: they are not shown again. */
export const insightsFixedShown = invokeChannel('insights.fixedShown', z.string(), z.void(), 'local')

/** The server has answered: insights.fixed may have other lines now, or none. */
export const insightsFixedChanged = eventChannel('insights.fixedChanged', z.void(), 'local')

export const insightsChanged = eventChannel('insights.changed', insightsStateSchema, 'local')

declare module './channels' {
  interface IpcContract {
    'insights.state': typeof insightsState
    'insights.turn': typeof insightsTurn
    'insights.tell': typeof insightsTell
    'insights.told': typeof insightsTold
    'insights.lastReport': typeof insightsLastReport
    'insights.lastDiagnosis': typeof insightsLastDiagnosis
    'insights.changed': typeof insightsChanged
    'insights.fixed': typeof insightsFixed
    'insights.fixedShown': typeof insightsFixedShown
    'insights.fixedChanged': typeof insightsFixedChanged
  }
}
