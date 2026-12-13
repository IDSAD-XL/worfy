// The address of a prototype's page (worfy-results ticket 08; ADR-0121, the rights of the snapshot page): the picture of
// an HTML prototype of a Product Session topic is taken the way a Card's is (card-pictures.ts), from a page served by a
// scheme of its own, worfy-prototype://prototypes-<project label>/<topic>/<file>, on the session of the snapshot
// partition alone. The page gets less than a Card's snapshot page:
// - only `.html` files (isPrototypeFile) right in the folder of the topic of the picture under way: no other file,
//   topic or Project, no path out of the folder — `..`, an absolute path, a link to a file elsewhere — and nothing
//   between pictures;
// - no network: the CSP has `connect-src 'none'`, images and fonts only data:, and the snapshot session's request filter
//   lets through only this scheme, data: and about: while a prototype is taken (snapshotRequestAllowed);
// - no API: the file is served as it lies, with no runtime, and the guest has no preload — there is no window.worfy;
// - no storage: the CSP `sandbox` keeps scripts but not the page's origin, so the page has an opaque origin, and
//   localStorage, IndexedDB and cookies throw;
// - no window, dialog or download: the sandbox has no allow-popups, allow-modals or allow-downloads, and the session's
//   other walls stay (card-pictures.ts).
// The prototype viewer (worfy-results ticket 12, prototype-viewer.ts) serves a prototype opened inside worfy with the
// same handler on a session of its own, under PROTOTYPE_VIEWER_CSP: the same page with `connect-src https:`. «Open in
// the default program» does not come here: it opens the file in the default program (src/main/ipc/shell.ts).
// A prototype of a Linked machine's Project (worfy-results ticket 13) has the machine label in its host and is served
// by the viewer only, from the copy fetched into its cache (linked-prototypes.ts); the snapshot page never serves one.
// A prototype of an Epic's materials (worfy-epic-overview ticket 08) has an address of another form, which names its
// viewer and lets its page load the files beside it (the section at the end of this file); only the viewer serves it.
import { readFile, realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import type { CustomScheme } from 'electron'
import { MACHINE_LABEL_PATTERN } from '../../shared/cards/bridge'
import { isProductTopicName } from '../../shared/product/paths'
import { isPrototypeFile } from '../../shared/results/rules'
import { CARD_CONTENT_TYPES, CARD_HEADERS } from '../cards/protocol'
import { isProjectIdHash, projectIdHash } from '../projects/store'
import { leadsToRemote, type LinkFs, type PathRules } from '../remote-links'

export const PROTOTYPE_SCHEME = 'worfy-prototype'

/**
 * The first part of the host, before the project label: a host whose last part is all digits is read as an IPv4
 * address, and a project label of 8 hex digits is all digits now and then (src/shared/images.ts).
 */
const HOST_PREFIX = 'prototypes-'

/** The size of a prototype's page: a laptop screen, whatever the tile it is shown in. */
export const PROTOTYPE_PAGE_SIZE = { width: 1280, height: 800 } as const

/** The largest prototype served, as the list reads no larger one (PROTOTYPE_READ_LIMIT, sources.ts). */
export const PROTOTYPE_FILE_LIMIT_BYTES = 8 * 1024 * 1024

/**
 * The Content-Security-Policy of a prototype's page: the snapshot CSP of a Card (SNAPSHOT_CARD_CSP of
 * src/main/cards/protocol.ts) with a sandbox that keeps scripts and nothing else — no allow-same-origin, so the page's
 * origin is opaque and it has no storage (ADR-0121, PROTOTYPE_CSP of the spike).
 */
export const PROTOTYPE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts',
].join('; ')

/**
 * The Content-Security-Policy of a prototype in the viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06):
 * PROTOTYPE_CSP with `connect-src https:`, as a Card on the Canvas has it (CARD_CSP of src/main/cards/protocol.ts) — the
 * live prototype may call an API over https, its picture may not. The same sandbox: no storage, no window, no dialog,
 * no download.
 */
export const PROTOTYPE_VIEWER_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  'connect-src https:',
  "frame-src 'none'",
  "form-action 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts',
].join('; ')

/** Headers on every answer of the prototype handler, found or not. */
export const PROTOTYPE_HEADERS: Readonly<Record<string, string>> = { ...CARD_HEADERS, 'Content-Security-Policy': PROTOTYPE_CSP }

/** A file name a prototype address may carry: a prototype file, one segment, nothing a path could be made of. */
function isPrototypeName(file: string): boolean {
  return isPrototypeFile(file) && !/[/\\\0]/u.test(file) && file !== '.' && file !== '..'
}

/**
 * The address of the page of prototype `file` of `topic` of Project `projectId`; null when one of them cannot be in one.
 * A prototype of a Linked machine's Project, which the viewer shows from its cache (worfy-results ticket 13), names that
 * Machine by its label after the Project's — `prototypes-<project label>.<machine label>` — so it is never the page of
 * a Project of this Machine at the same path, and never one the snapshot page serves.
 */
export function prototypeUrl(projectId: string, topic: string, file: string, machineLabel: string | null = null): string | null {
  const label = projectIdHash(projectId)
  if (label === null || !isProductTopicName(topic) || !isPrototypeName(file) || (machineLabel !== null && !MACHINE_LABEL_PATTERN.test(machineLabel))) return null
  const host = machineLabel === null ? `${HOST_PREFIX}${label}` : `${HOST_PREFIX}${label}.${machineLabel}`
  return `${PROTOTYPE_SCHEME}://${host}/${encodeURIComponent(topic)}/${encodeURIComponent(file)}`
}

/** What a prototype address names: the Project by its label, the Linked machine of that Project (null — this one), the topic and the file. */
export interface PrototypeAddress {
  projectLabel: string
  machineLabel: string | null
  topic: string
  file: string
}

/**
 * Splits a worfy-prototype:// address; null for any other address, a host that is not `prototypes-<project label>` or
 * `prototypes-<project label>.<machine label>`, and a path that is not exactly `/<topic>/<file>` of a topic name and a
 * prototype file — so no `..`, no absolute path, no deeper file and no other kind of file.
 */
export function parsePrototypeUrl(url: string): PrototypeAddress | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.protocol !== `${PROTOTYPE_SCHEME}:` || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return null
  if (!parsed.hostname.startsWith(HOST_PREFIX)) return null
  const [label = '', machineLabel = null, ...rest] = parsed.hostname.slice(HOST_PREFIX.length).split('.')
  if (!isProjectIdHash(label) || rest.length > 0 || (machineLabel !== null && !MACHINE_LABEL_PATTERN.test(machineLabel))) return null
  const parts = parsed.pathname.split('/')
  if (parts.length !== 3 || parts[0] !== '') return null
  let topic: string
  let file: string
  try {
    topic = decodeURIComponent(parts[1]!)
    file = decodeURIComponent(parts[2]!)
  } catch {
    return null
  }
  if (!isProductTopicName(topic) || !isPrototypeName(file)) return null
  return { projectLabel: label, machineLabel, topic, file }
}

/** The page the prototype handler serves now: the topic of the picture under way and its folder. */
export interface SnapshotPrototypePage {
  projectLabel: string
  /**
   * The Linked machine whose prototype the page is, served from the viewer's cache (worfy-results ticket 13); absent or
   * null — a prototype of this Machine. Only an address with the same machine label gets it.
   */
  machineLabel?: string | null
  topic: string
  /** The topic's folder in the Product Session folder of the Project (prototypeTopicFolder, src/main/product/topic.ts). */
  topicDir: string
}

/** Whether `address` is of the Project, the Machine and the topic of `page`. */
const ofPage = (page: SnapshotPrototypePage, address: PrototypeAddress): boolean =>
  address.projectLabel === page.projectLabel && address.machineLabel === (page.machineLabel ?? null) && address.topic === page.topic

/** Whether the prototype page of `page` may go to `url`: only to a prototype of the same topic. */
export function prototypeNavigationAllowed(page: SnapshotPrototypePage, url: string): boolean {
  const target = parsePrototypeUrl(url)
  return target !== null && ofPage(page, target)
}

/** What resolvePrototypeFile asks of the system; replaced in tests. */
export interface PrototypeFileOptions {
  paths?: PathRules & Pick<typeof nativePath, 'basename'>
  /** lstat and readlink for the links on the way to the file (remote-links.ts). */
  links?: LinkFs
  /** realpath; rejects when there is nothing at the path. */
  real?: (path: string) => Promise<string>
}

/** What the prototype handler is given beyond the file options: the CSP of its pages, PROTOTYPE_CSP by default. */
export interface PrototypeHandlerOptions extends PrototypeFileOptions {
  csp?: string
}

/**
 * The real path of prototype `file` in `topicDir`, or null when it is not one to serve: the file, followed through any
 * link, is not a regular file right in the topic's real folder, its real name is not a prototype file, it is larger
 * than PROTOTYPE_FILE_LIMIT_BYTES, or a link on the way leads to another host (read before any realpath, as for a Card:
 * worfy-windows ticket 18).
 */
export async function resolvePrototypeFile(topicDir: string, file: string, options: PrototypeFileOptions = {}): Promise<string | null> {
  const paths = options.paths ?? nativePath
  const real = options.real ?? realpath
  if (!isPrototypeName(file)) return null
  try {
    const candidate = paths.join(topicDir, file)
    if (await leadsToRemote(candidate, [topicDir], { paths, links: options.links })) return null
    const realTopic = await real(topicDir)
    const target = await real(candidate)
    if (paths.dirname(target) !== realTopic || !isPrototypeFile(paths.basename(target))) return null
    const stats = await stat(target)
    if (!stats.isFile() || stats.size > PROTOTYPE_FILE_LIMIT_BYTES) return null
    return target
  } catch {
    return null
  }
}

/**
 * The worfy-prototype handler of a session: the prototype file an address names in the topic `page(address)` names now,
 * as it lies — no runtime — under the CSP of `options.csp` (PROTOTYPE_CSP, the snapshot's, by default). Another topic or
 * Project, any other file, and any address `page` answers null for is a 404; any method but GET and HEAD a 405. The
 * snapshot session's `page` names the topic of the picture under way (card-pictures.ts); the viewer's, the prototype a
 * window has open (prototype-viewer.ts).
 */
export function createPrototypeHandler(page: (address: PrototypeAddress) => SnapshotPrototypePage | null, options: PrototypeHandlerOptions = {}): (request: { url: string; method: string }) => Promise<Response> {
  const base: Readonly<Record<string, string>> = { ...CARD_HEADERS, 'Content-Security-Policy': options.csp ?? PROTOTYPE_CSP }
  const plain = (status: number, text: string): Response => new Response(text, { status, headers: { ...base, 'Content-Type': 'text/plain; charset=utf-8' } })
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { ...base, Allow: 'GET, HEAD' } })
    const address = parsePrototypeUrl(request.url)
    const current = address === null ? null : page(address)
    if (address === null || current === null || !ofPage(current, address)) return plain(404, 'Not found')
    const file = await resolvePrototypeFile(current.topicDir, address.file, options)
    if (file === null) return plain(404, 'Not found')
    const headers = { ...base, 'Content-Type': 'text/html; charset=utf-8' }
    if (request.method === 'HEAD') return new Response(null, { status: 200, headers })
    try {
      return new Response(new Uint8Array(await readFile(file)), { status: 200, headers })
    } catch {
      return plain(404, 'Not found')
    }
  }
}

// ── a prototype of an Epic's materials (worfy-epic-overview ticket 08) ──────
//
// The Materials tab of the Epic overview opens a prototype `.html` in the viewer too (ADR-0121, Amendment of
// 2026-12-09). Its address names the viewer that has it open, worfy-prototype://material-<viewer token>/<file>, so each
// viewer is an origin of its own, and the path below the host is a file of the prototype's folder or of a folder under
// it: the pictures, CSS, scripts and fonts a prototype loads beside it. Which files those are and where they are read
// from — the commit of main in Full mode, the Workflow folder in Silent mode, inside the read boundary of the `epic`
// channels — is the viewer's (MaterialPrototype, src/main/ipc/epic.ts); the address only keeps a path from leaving the
// folder: no `..`, no absolute path, no hidden file or folder, no part with a slash or a backslash in it.

/** The first part of the host of a prototype of an Epic's materials, before the token of its viewer. */
const MATERIAL_HOST_PREFIX = 'material-'

/** A viewer's token: a random UUID, as crypto.randomUUID writes it. */
const VIEWER_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

/** How deep below the prototype's folder a file beside it may lie. */
export const MATERIAL_DEPTH = 16

/** One part of the path of a file beside a prototype: a name, not hidden, nothing a path could be made of. */
function isMaterialPart(part: string): boolean {
  return part !== '' && !part.startsWith('.') && !/[/\\\0]/u.test(part)
}

/** The prototype a viewer of an Epic's materials has open: its file name, and the files of its folder its page may load. */
export interface MaterialPrototype {
  /** The prototype's file name: the last part of its address. */
  name: string
  /**
   * The bytes of the file at `parts` below the prototype's folder (`[name]` is the prototype itself), at most `max`;
   * null when it is no file to serve — missing, larger, a link out of the folder, outside the read boundary.
   */
  read(parts: readonly string[], max: number): Promise<Uint8Array | null>
}

/** The address of prototype `name` in viewer `token`; null when the token is no viewer's or the name no prototype's. */
export function materialPrototypeUrl(token: string, name: string): string | null {
  if (!VIEWER_TOKEN.test(token) || !isPrototypeName(name)) return null
  return `${PROTOTYPE_SCHEME}://${MATERIAL_HOST_PREFIX}${token}/${encodeURIComponent(name)}`
}

/** What an address of a prototype of an Epic's materials names: the viewer, and the file below the prototype's folder. */
export interface MaterialAddress {
  token: string
  parts: string[]
}

/**
 * Splits an address of a prototype of an Epic's materials; null for any other address, a host that is not
 * `material-<viewer token>`, and a path any part of which is not a plain name (isMaterialPart) or that is deeper than
 * MATERIAL_DEPTH. The URL parser works `.` and `..` out before this reads the path; one encoded so that it is kept
 * (`%2e%2e%2f`) is a part with a slash in it.
 */
export function parseMaterialPrototypeUrl(url: string): MaterialAddress | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.protocol !== `${PROTOTYPE_SCHEME}:` || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return null
  if (!parsed.hostname.startsWith(MATERIAL_HOST_PREFIX)) return null
  const token = parsed.hostname.slice(MATERIAL_HOST_PREFIX.length)
  if (!VIEWER_TOKEN.test(token)) return null
  const raw = parsed.pathname.split('/')
  if (raw[0] !== '' || raw.length < 2 || raw.length - 1 > MATERIAL_DEPTH) return null
  const parts: string[] = []
  for (const each of raw.slice(1)) {
    let part: string
    try {
      part = decodeURIComponent(each)
    } catch {
      return null
    }
    if (!isMaterialPart(part)) return null
    parts.push(part)
  }
  return { token, parts }
}

/** The type a file beside a prototype is served as, by its extension: a Card's kinds (CARD_CONTENT_TYPES); null — not served. */
function materialContentType(name: string): string | null {
  const at = name.lastIndexOf('.')
  if (at <= 0) return null
  const extension = name.slice(at).toLowerCase()
  return Object.hasOwn(CARD_CONTENT_TYPES, extension) ? CARD_CONTENT_TYPES[extension]! : null
}

/**
 * The handler of the addresses of prototypes of an Epic's materials: the file `file(address)` gives, under the CSP of
 * `options.csp` with the headers of every prototype's page (no sniffing, no cache), typed by its extension. A kind a
 * Card does not serve either is a 404 before anything is read; so is an address that is not one, or a file `file`
 * answers null for. Any method but GET and HEAD is a 405.
 */
export function createMaterialPrototypeHandler(file: (address: MaterialAddress) => Promise<Uint8Array | null>, options: { csp: string }): (request: { url: string; method: string }) => Promise<Response> {
  const base: Readonly<Record<string, string>> = { ...CARD_HEADERS, 'Content-Security-Policy': options.csp }
  const notFound = (): Response => new Response('Not found', { status: 404, headers: { ...base, 'Content-Type': 'text/plain; charset=utf-8' } })
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { ...base, Allow: 'GET, HEAD' } })
    const address = parseMaterialPrototypeUrl(request.url)
    const type = address === null ? null : materialContentType(address.parts.at(-1)!)
    if (address === null || type === null) return notFound()
    const bytes = await file(address).catch(() => null)
    if (bytes === null) return notFound()
    const headers = { ...base, 'Content-Type': type }
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), { status: 200, headers })
  }
}

/** The privileges the scheme gets before the app is ready, with the app's other schemes (src/main/schemes.ts). */
export const PROTOTYPE_SCHEME_PRIVILEGES: CustomScheme = { scheme: PROTOTYPE_SCHEME, privileges: { standard: true, secure: true } }
