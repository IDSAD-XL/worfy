// The `results` domain (worfy-results ticket 03; ADR-0120): the list of a Project's Results — its Cards, the prototypes
// of its Product Session topics, the screenshots and clips of its Tickets' Evidence and its Code stories — newest
// first, with the time and origin of each (src/shared/results/result.ts). main keeps one list for the whole app, built
// when a window asks and again on the events of its sources (src/main/results/hub.ts); nothing of it is written to disk.
// Reading with the Project's right (ADR-0066): a Linked machine's window sees the list, with a placeholder for every
// picture (ADR-0120, point 6). The main process side is src/main/ipc/results.ts.
import { z } from 'zod'
import { resultSchema } from '../results/result'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)

export const resultsStateSchema = z.object({
  projectId,
  /** Every Result of the Project, newest first (orderResults). */
  results: z.array(resultSchema),
})
export type ResultsState = z.output<typeof resultsStateSchema>

/**
 * The Results of Project `projectId` now, and from now on `results.changed` to the calling window whenever the list
 * changes, until `results.close` or until the window is gone.
 */
export const resultsGet = invokeChannel('results.get', z.object({ projectId }), resultsStateSchema, 'project', 'read')

/** Ends the calling window's subscription to the list of `projectId`; false when it had none. */
export const resultsClose = invokeChannel('results.close', z.object({ projectId }), z.object({ closed: z.boolean() }), 'project', 'read')

/** The whole list again after it changed; an unchanged list is never sent twice. */
export const resultsChanged = eventChannel('results.changed', resultsStateSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'results.get': typeof resultsGet
    'results.close': typeof resultsClose
    'results.changed': typeof resultsChanged
  }
}
