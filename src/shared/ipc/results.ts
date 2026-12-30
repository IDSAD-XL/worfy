// The `results` domain (worfy-results ticket 03; ADR-0120): the list of a Project's Results — its Cards, the prototypes
// of its Product Session topics, the screenshots and clips of its Tickets' Evidence and its Code stories — newest
// first, with the time and origin of each (src/shared/results/result.ts). main keeps one list for the whole app, built
// when a window asks and again on the events of its sources (src/main/results/hub.ts); nothing of it is written to disk.
// Reading with the Project's right (ADR-0066): a Linked machine's window sees the list with its pictures, and asks for
// their files and a prototype's page with `results.file` (worfy-results ticket 13; ADR-0120, Amendment of 2026-12-06).
// The main process side is src/main/ipc/results.ts.
import { z } from 'zod'
import { EVIDENCE_FILE_LIMIT_BYTES, PICTURE_THEMES, RESULT_FILE_PARTS } from '../images'
import { resultSchema } from '../results/result'
import { CARD_FILE_CHUNK_BYTES, cardFileAnswerSchema } from './cards'
import { eventChannel, invokeChannel } from './channels'
import { EPIC_NAME } from './tickets'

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
 * The largest file of a Result `results.file` carries: a Card's or a prototype's picture, an Evidence file (8 MB, the
 * limit of the Evidence store and of the Card pictures store) and a prototype's `.html` (PROTOTYPE_FILE_LIMIT_BYTES of
 * src/main/results/prototype-pages.ts, the largest the list and the viewer read).
 */
export const RESULT_FILE_LIMIT_BYTES = EVIDENCE_FILE_LIMIT_BYTES

/** What `results.file` answers: as `cards.file`, and `no-copy` to a part that is a smaller copy, never to another part. */
export const resultFileAnswerSchema = z.discriminatedUnion('status', [...cardFileAnswerSchema.options, z.object({ status: z.literal('no-copy') })])
export type ResultFileAnswer = z.output<typeof resultFileAnswerSchema>

/**
 * A file of a Result, for a window of a Linked machine that shows the Project (worfy-results ticket 13; ADR-0120,
 * Amendment of 2026-12-06): `length` bytes from `offset` on, at most CARD_FILE_CHUNK_BYTES, as `cards.file` and
 * `images.file` carry theirs (src/main/link/file-chunks.ts). No path comes in: main finds Result `resultId` in its own
 * list of Project `projectId` and reads only its file of `part` (RESULT_FILE_PARTS of src/shared/images.ts) — the
 * picture of a theme from the Card pictures store, an Evidence file from the commit of its line, a prototype's `.html`
 * from its topic's folder. A Project not of this Machine is refused; an id not in the list, a part the Result has not,
 * a file that is not there — `missing`; a file over RESULT_FILE_LIMIT_BYTES — `too-large`.
 *
 * `light-small` and `dark-small` (worfy-mobile ticket 27) ask for a copy of the picture at most SMALL_PICTURE_WIDTH pixels
 * wide, made at each call and kept nowhere: a `.jpg`, or a `.png` when a pixel is not opaque; the file itself when it is
 * no wider. `no-copy` — the Result has the file, and no copy of it can be made: a clip, or a picture that cannot be read
 * (or not in time); the whole file may still be asked for. `extension` and `size` are those of what is sent.
 */
export const resultsFile = invokeChannel(
  'results.file',
  z.object({
    projectId,
    resultId: z.string().min(1).max(4096),
    part: z.enum(RESULT_FILE_PARTS),
    offset: z.number().int().nonnegative().default(0),
    length: z.number().int().nonnegative().max(CARD_FILE_CHUNK_BYTES).default(CARD_FILE_CHUNK_BYTES),
  }),
  resultFileAnswerSchema,
  'project',
  'read',
)

/**
 * The picture of a Card (worfy-results ticket 07; ADR-0121): the window asks for the page of one Card while its tile is
 * on screen and the picture of its version (`stamp`) in the window's theme is missing. `page` — draw a <webview> on
 * `partition` at `src`, laid out at `width`×`height` and scaled into the tile, and wait with `results.picture.wait`;
 * `busy` — another picture is being taken, ask again later; `skip` — no picture to take now (the version or the theme
 * is not main's, the window is not on screen, the Card gave up, or is gone); `later` — only the Card's data changed since
 * its last picture, which is too recent: ask again after `afterMs`. Only a window of this Machine: a picture is taken on
 * the Machine of the Project, and a Linked machine's window only reads the ones taken (`results.file`).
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
 * in a Dialog that draws a <webview> on `partition` at `src` (src/main/results/prototype-viewer.ts). The viewer is the
 * window's own Machine's, so the channel is `local`; a Linked machine's window names that Machine in `machine`, and
 * main fetches the prototype from it with `results.file` into a cache of its data folder (worfy-results ticket 13).
 * The Materials tab of the Epic overview opens a prototype of the Epic's materials the same way, by its Epic and its
 * path (worfy-epic-overview ticket 08): main reads it inside the read boundary of the `epic` channels, a Linked machine's
 * with that Machine's `epic.material` (src/main/results/prototype-viewer.ts).
 */
export const resultsPrototypeOpen = invokeChannel(
  'results.prototype.open',
  z.union([
    z.object({ projectId, topic: z.string().min(1), file: z.string().min(1), machine: z.string().min(1).optional() }),
    z.object({ projectId, epic: z.string().min(1).max(255).regex(EPIC_NAME), path: z.string().min(1).max(4096), machine: z.string().min(1).optional() }),
  ]),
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
    'results.file': typeof resultsFile
    'results.picture.start': typeof resultsPictureStart
    'results.picture.wait': typeof resultsPictureWait
    'results.prototype.open': typeof resultsPrototypeOpen
    'results.prototype.close': typeof resultsPrototypeClose
    'results.prototype.escape': typeof resultsPrototypeEscape
  }
}
