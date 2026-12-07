// The `results` domain (worfy-results ticket 03; ADR-0120): the list of a Project's Results — its Cards, the prototypes
// of its Product Session topics, the screenshots and clips of its Tickets' Evidence and its Code stories — newest
// first, with the time and origin of each (src/shared/results/result.ts). main keeps one list for the whole app, built
// when a window asks and again on the events of its sources (src/main/results/hub.ts); nothing of it is written to disk.
// Reading with the Project's right (ADR-0066): a Linked machine's window sees the list, with a placeholder for every
// picture (ADR-0120, point 6). The main process side is src/main/ipc/results.ts.
import { z } from 'zod'
import { PICTURE_THEMES } from '../images'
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

/**
 * The picture of a Card (worfy-results ticket 07; ADR-0121): the window asks for the page of one Card while its tile is
 * on screen and the picture of its version (`stamp`) in the window's theme is missing. `page` — draw a <webview> on
 * `partition` at `src`, laid out at `width`×`height` and scaled into the tile, and wait with `results.picture.wait`;
 * `busy` — another picture is being taken, ask again later; `skip` — no picture to take now (the version or the theme
 * is not main's, the window is not on screen, the Card gave up, or is gone); `later` — only the Card's data changed since
 * its last picture, which is too recent: ask again after `afterMs`. Only a window of this Machine: the
 * pictures stay on their own Machine (ADR-0120, point 6).
 *
 * The picture of a prototype (worfy-results ticket 08) is asked the same way, with `prototype` — its topic and its file,
 * as its Result names them — in place of `cardId`; its page is 1280×800, on a scheme of its own.
 */
const pictureVersion = { projectId, stamp: z.string().regex(/^[0-9a-f]{16}$/u), theme: z.enum(PICTURE_THEMES) }
export const resultsPictureStart = invokeChannel(
  'results.picture.start',
  z.union([z.object({ ...pictureVersion, cardId: z.string().min(1) }), z.object({ ...pictureVersion, prototype: z.object({ topic: z.string().min(1), file: z.string().min(1) }) })]),
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('page'), token: z.string().min(1), partition: z.string().min(1), src: z.string().min(1), width: z.number().int().positive(), height: z.number().int().positive() }),
    z.object({ status: z.literal('busy') }),
    z.object({ status: z.literal('skip') }),
    z.object({ status: z.literal('later'), afterMs: z.number().int().positive() }),
  ]),
  'local',
)

/** Answers once the picture of `token` is taken and kept (`taken`), or not; the window then removes the page. */
export const resultsPictureWait = invokeChannel('results.picture.wait', z.object({ token: z.string().min(1) }), z.object({ taken: z.boolean() }), 'local')

/**
 * The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): a prototype opens inside worfy,
 * in a Dialog that draws a <webview> on `partition` at `src` (src/main/results/prototype-viewer.ts). Only a window of
 * this Machine: a Linked machine's window still says the file is on the other Machine (worfy-results ticket 13).
 */
export const resultsPrototypeOpen = invokeChannel(
  'results.prototype.open',
  z.object({ projectId, topic: z.string().min(1), file: z.string().min(1) }),
  z.object({ token: z.string().min(1), partition: z.string().min(1), src: z.string().min(1) }),
  'local',
)

/** The window closed its viewer `token`: main serves its page no more; false when that viewer was not open. */
export const resultsPrototypeClose = invokeChannel('results.prototype.close', z.object({ token: z.string().min(1) }), z.object({ closed: z.boolean() }), 'local')

/** Esc was pressed with the focus inside the page of viewer `token`: the window closes it. */
export const resultsPrototypeEscape = eventChannel('results.prototype.escape', z.object({ token: z.string().min(1) }), 'local')

declare module './channels' {
  interface IpcContract {
    'results.get': typeof resultsGet
    'results.close': typeof resultsClose
    'results.changed': typeof resultsChanged
    'results.picture.start': typeof resultsPictureStart
    'results.picture.wait': typeof resultsPictureWait
    'results.prototype.open': typeof resultsPrototypeOpen
    'results.prototype.close': typeof resultsPrototypeClose
    'results.prototype.escape': typeof resultsPrototypeEscape
  }
}
