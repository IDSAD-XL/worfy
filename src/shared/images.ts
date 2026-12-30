// The worfy-image:// protocol (worfy-ui ticket 28): how the window shows an image worfy keeps in its
// own data folder (ADR-0005), without base64 over IPC and without data: URLs, which the window's
// CSP keeps closed. main serves it (src/main/images/protocol.ts); this file is the address both
// sides build.
//
// The address is worfy-image://<store>[.<machine label>]/<file name>. The store names a folder of
// worfy's data with a fixed pattern of file names; main serves only those names, only from that
// folder:
// - `attachments` — the copies of the images sent in messages, `<data root>/attachments/images/`,
//   named `<sha256>.<ext>` (src/main/agent/attachments.ts).
// The machine label, as in worfy-card:// (machineLabel, src/shared/cards/bridge.ts), names the
// Linked machine whose data folder holds the image: a window on a Linked machine shows that
// Machine's Sessions, and their copies are there. Without it the image is this Machine's. main
// serves this Machine's images only: one of a Linked machine is a 404 for now, and the window shows
// its chip; reading it through the link is worfy-canvas ticket 24.
// - `canvas.<project label>` — the images on a Project's Canvas (worfy-canvas ticket 23),
//   `<Project data folder>/images/`, named `<32 hex>.<ext>` (src/main/layout/images.ts). The project
//   label is the hash that ends the Project's id, as in worfy-card:// (projectIdHash,
//   src/main/projects/store.ts): the rest of an id may hold what a host cannot carry. A URL spells this
//   store `canvas-<project label>` (imageHost; worfy-evidence ticket 12): the window (Chromium) reads a
//   host whose last part is all digits as an IPv4 address and refuses the URL, and a project label of 8
//   hex digits is all digits for about 2 % of Projects (`canvas.00000006` is not a URL there). The
//   store's name stays `canvas.<project label>` everywhere else — in main, and over the link to a Linked
//   machine, whose worfy may be older — and parseImageHost reads both spellings.
// - `evidence-<project label>` — the Evidence files of a Project's Tickets (worfy-evidence ticket 12):
//   screenshots and clips in `<epic>/evidence/` of its Tickets root (the Workflow folder's in Silent
//   mode), up to 8 MB. Its file name is a path below the Tickets root in one segment
//   (`<epic>%2Fevidence%2F<file>`); main serves only `<epic>/evidence/…` there, clips too, and only
//   to this Machine's window (src/main/images/stores.ts). A `-`, not a `.`, before the label: the window
//   (Chromium) reads a host whose last part is all digits as an IPv4 address and refuses the URL, and a
//   project label of 8 hex digits is all digits now and then (`evidence.00000006`).
// - `card-pictures-<project label>` — the pictures of a Project's Cards (worfy-results ticket 07; ADR-0121),
//   `<Project data folder>/card-pictures/`, named `<card id>.<stamp>.<light|dark>.png` (cardPictureName); the pictures
//   of its prototypes lie there too, under the key of each (PROTOTYPE_PICTURE_KEY_PATTERN; ticket 08). Only this
//   Machine's window gets them from this store (src/main/images/stores.ts); a Linked machine's window asks for them
//   as files of a Result, below.
// - `results.<machine label>` — the files of the Results of a Project of a Linked machine (worfy-results ticket 13;
//   ADR-0120, Amendment of 2026-12-06): a Card's or a prototype's picture, an Evidence screenshot or clip. Only with a
//   machine label: main asks that Machine for the file with `results.file` (src/shared/ipc/results.ts) by the Project's
//   id, the Result's id and the part — never a path — and that Machine finds the file in its own list (resultFileUrl).
// A new store is a new store name and a new entry of the store locator in src/main/index.ts.
import { imageFileName, type ImageMediaType } from './agent/attachments'
import { MACHINE_LABEL_PATTERN } from './cards/bridge'

export const IMAGE_SCHEME = 'worfy-image'

/** The store of the images sent in messages. */
export const ATTACHMENT_IMAGES_STORE = 'attachments'

/** What the host of a worfy-image:// address names: a store, on this Machine (machineLabel null) or on a Linked machine. */
export interface ImageHost {
  store: string
  machineLabel: string | null
}

/** The store name of a Project's Canvas images, `canvas.<project label>`, and its spelling in a URL host, `canvas-<project label>`. */
const CANVAS_STORE_NAME = /^canvas\.([0-9a-f]{8})$/
const CANVAS_STORE_HOST = /^canvas-([0-9a-f]{8})$/

/**
 * The host of `store`: the store itself on this Machine, `<store>.<machine label>` on a Linked machine.
 * `canvas.<project label>` is spelled `canvas-<project label>`, so a project label is never the last part of
 * the host (the top of this file).
 */
export function imageHost({ store, machineLabel }: ImageHost): string {
  const spelled = store.replace(CANVAS_STORE_NAME, 'canvas-$1')
  return machineLabel === null ? spelled : `${spelled}.${machineLabel}`
}

/**
 * Splits a host: a last part that is a machine label names the Linked machine, the rest is the store. The
 * store comes back by its name: `canvas-<project label>` and the older `canvas.<project label>` are both the
 * store `canvas.<project label>`.
 */
export function parseImageHost(host: string): ImageHost {
  const at = host.lastIndexOf('.')
  const last = host.slice(at + 1)
  const split = at > 0 && MACHINE_LABEL_PATTERN.test(last) ? { store: host.slice(0, at), machineLabel: last } : { store: host, machineLabel: null }
  return { ...split, store: split.store.replace(CANVAS_STORE_HOST, 'canvas.$1') }
}

/** The address of the copy of a sent image; `machineLabel` names the Linked machine that keeps it, null for this one. */
export const attachmentImageUrl = (ref: string, mediaType: ImageMediaType, machineLabel: string | null): string =>
  `${IMAGE_SCHEME}://${imageHost({ store: ATTACHMENT_IMAGES_STORE, machineLabel })}/${imageFileName(ref, mediaType)}`

/** The first part of the store name of a Project's Canvas images: `canvas.<project label>`. */
export const CANVAS_IMAGES_STORE = 'canvas'

/**
 * The project label of a Project id: the 8 hex digits that end it (projectIdHash of
 * src/main/projects/store.ts, which the renderer cannot import); null for an id without them.
 */
export const projectLabelOf = (projectId: string): string | null => /-([0-9a-f]{8})$/.exec(projectId)?.[1] ?? null

/** The store name of a Project's Canvas images; null for a Project id without a project label. */
export function canvasImagesStore(projectId: string): string | null {
  const label = projectLabelOf(projectId)
  return label === null ? null : `${CANVAS_IMAGES_STORE}.${label}`
}

/**
 * The address of an image on a Project's Canvas; `machineLabel` names the Linked machine whose
 * Project it is, null for this Machine. Null for a Project id without a project label.
 */
export function canvasImageUrl(projectId: string, file: string, machineLabel: string | null): string | null {
  const store = canvasImagesStore(projectId)
  return store === null ? null : `${IMAGE_SCHEME}://${imageHost({ store, machineLabel })}/${encodeURIComponent(file)}`
}

/** The first part of the store name of a Project's Evidence files: `evidence-<project label>`. */
export const EVIDENCE_IMAGES_STORE = 'evidence'

/** The largest Evidence file served: the limit of a clip in the privacy check (harness/bin/evidence-check, Qv2 of the Epic). */
export const EVIDENCE_FILE_LIMIT_BYTES = 8 * 1024 * 1024

/** One part of a path: not empty, not `.` or `..`, no separator, no `:` (a drive or a stream on Windows), no NUL. */
const PART = String.raw`(?!\.{1,2}(?:/|$))[^/\\:\0]+`

/** The names of the Evidence store: `<epic>/evidence/<file>`, or a file in a folder below it, relative to the Tickets root. */
export const EVIDENCE_FILE_PATTERN = new RegExp(`^${PART}/evidence/(?:${PART}/)*${PART}$`)

/** The store name of a Project's Evidence files; null for a Project id without a project label. */
export function evidenceImagesStore(projectId: string): string | null {
  const label = projectLabelOf(projectId)
  return label === null ? null : `${EVIDENCE_IMAGES_STORE}-${label}`
}

/**
 * The address of an Evidence file, `relPath` relative to the Project's Tickets root with `/` between
 * its parts (`<epic>/evidence/<file>`), in one segment; `machineLabel` names the Linked machine whose
 * Project it is, null for this Machine. Null for a Project id without a project label.
 */
export function evidenceFileUrl(projectId: string, relPath: string, machineLabel: string | null): string | null {
  const store = evidenceImagesStore(projectId)
  return store === null ? null : `${IMAGE_SCHEME}://${imageHost({ store, machineLabel })}/${encodeURIComponent(relPath)}`
}

/** The first part of the store name of a Project's Card pictures: `card-pictures-<project label>`. */
export const CARD_PICTURES_STORE = 'card-pictures'

/** The folder of a Project's Card pictures, inside its data folder; it goes with the Project (ADR-0120, item 7). */
export const CARD_PICTURES_DIR = 'card-pictures'

/** The themes of worfy a Card's picture is taken in: one picture of each. */
export const PICTURE_THEMES = ['light', 'dark'] as const
export type PictureTheme = (typeof PICTURE_THEMES)[number]

/** The version of a Card a picture shows: 8 hex digits of its files' last change, then 8 of its data's (cardPictureStamp). */
export const PICTURE_STAMP_PATTERN = /^[0-9a-f]{16}$/

/**
 * The key a prototype's picture is kept under in the Card pictures store (worfy-results ticket 08): `prototype_` and 16
 * hex digits of its topic and file. The `_` is in no Card id (CARD_ID_PATTERN), so a prototype never takes a Card's name.
 */
export const PROTOTYPE_PICTURE_KEY_PATTERN = /^prototype_[0-9a-f]{16}$/

/**
 * The names of the Card pictures store: `<key>.<stamp>.<theme>.png`, the key a Card id (CARD_ID_PATTERN,
 * src/shared/ipc/cards.ts) or the key of a prototype (PROTOTYPE_PICTURE_KEY_PATTERN).
 */
export const CARD_PICTURE_FILE_PATTERN = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|prototype_[0-9a-f]{16})\.([0-9a-f]{16})\.(light|dark)\.png$/

/** The file of the picture of Card `cardId` — or of the prototype of that key — at version `stamp` in `theme`. */
export const cardPictureName = (cardId: string, stamp: string, theme: PictureTheme): string => `${cardId}.${stamp}.${theme}.png`

/** The store name of a Project's Card pictures; null for a Project id without a project label. */
export function cardPicturesStore(projectId: string): string | null {
  const label = projectLabelOf(projectId)
  return label === null ? null : `${CARD_PICTURES_STORE}-${label}`
}

/** The address of a picture of a Card of this Machine; null for a Project id without a project label. */
export function cardPictureUrl(projectId: string, name: string): string | null {
  const store = cardPicturesStore(projectId)
  return store === null ? null : `${IMAGE_SCHEME}://${imageHost({ store, machineLabel: null })}/${encodeURIComponent(name)}`
}

/** The store of the files of a Linked machine's Results (worfy-results ticket 13): always with a machine label. */
export const RESULT_FILES_STORE = 'results'

/**
 * The parts of a Result a Linked machine's window asks for (`results.file`): its picture in the light or the dark theme
 * — a Card's or a prototype's picture of that theme, an Evidence file (`light`) and its dark shot (`dark`) — or the
 * `.html` of a prototype (`prototype`), which the prototype viewer shows and worfy-image:// never serves. `light-small`
 * and `dark-small` (worfy-mobile ticket 27) are the copy of the picture of that theme, at most SMALL_PICTURE_WIDTH wide,
 * for the grid of a phone; worfy-image:// does not serve them either. A worfy that does not know a part refuses the call.
 */
export const RESULT_FILE_PARTS = ['light', 'dark', 'prototype', 'light-small', 'dark-small'] as const
export type ResultFilePart = (typeof RESULT_FILE_PARTS)[number]

/** The width, in pixels, the smaller copy of a Result's picture is no wider than. */
export const SMALL_PICTURE_WIDTH = 600

/** The query parameters of a Result file's address: the Project's id, the part, and the version the window shows. */
export const RESULT_PROJECT_PARAM = 'project'
export const RESULT_PART_PARAM = 'part'
/** Not read by main: a picture taken again, or another commit, is another address, so the window loads it anew. */
export const RESULT_KEY_PARAM = 'key'

/**
 * The address of the picture `part` of Result `resultId` of Project `projectId` on the Linked machine `machineLabel`
 * names: `worfy-image://results.<machine label>/<result id>?project=<id>&part=<theme>&key=<version>`. `key` names the
 * version the window shows — a picture's file name, an Evidence file's commit or time — so a new version is a new address.
 */
export function resultFileUrl(projectId: string, resultId: string, part: PictureTheme, machineLabel: string, key: string): string {
  const query = new URLSearchParams({ [RESULT_PROJECT_PARAM]: projectId, [RESULT_PART_PARAM]: part, [RESULT_KEY_PARAM]: key })
  return `${IMAGE_SCHEME}://${imageHost({ store: RESULT_FILES_STORE, machineLabel })}/${encodeURIComponent(resultId)}?${query.toString()}`
}

// A tile of a Result shows its picture about 200 px wide (worfy-polish ticket 225): it asks for a copy no wider than
// TILE_PICTURE_WIDTH pixels, `?width=<px>`, which main makes once per file and keeps (src/main/images/protocol.ts),
// instead of a screenshot of up to 8 MB that the window would decode whole for every tile it shows.

/** The query parameter of an address that asks for a copy of the picture no wider than that many pixels. */
export const IMAGE_WIDTH_PARAM = 'width'

/** The width a tile asks its picture at: a tile four to a row of Library, about 220 px, at twice the pixels. */
export const TILE_PICTURE_WIDTH = 480

/** The widest copy an address may ask for. */
export const MAX_PICTURE_WIDTH = 4096

/**
 * The query parameter of a copy's address that names the version of a file read from the folder (worfy-polish ticket
 * 229): the time of the file, so a file written again at the same name is another address. main reads it only as a
 * whole number; an address that pins its bytes — by this version or by its commit — gets a copy the window may keep
 * (PICTURE_COPY_CACHE of src/main/images/protocol.ts), any other answer is never stored.
 */
export const IMAGE_VERSION_PARAM = 'v'

/** The address of a copy of the picture at `url`, no wider than `width` pixels; `version`, that of a file of the folder. */
export const pictureAtWidth = (url: string, width: number, version: number | null = null): string =>
  `${url}${url.includes('?') ? '&' : '?'}${IMAGE_WIDTH_PARAM}=${width}${version === null ? '' : `&${IMAGE_VERSION_PARAM}=${version}`}`
