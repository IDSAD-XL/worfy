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
import { readFile, realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import type { CustomScheme } from 'electron'
import { isProductTopicName } from '../../shared/product/paths'
import { isPrototypeFile } from '../../shared/results/rules'
import { CARD_HEADERS } from '../cards/protocol'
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

/** The address of the page of prototype `file` of `topic` of Project `projectId`; null when one of them cannot be in one. */
export function prototypeUrl(projectId: string, topic: string, file: string): string | null {
  const label = projectIdHash(projectId)
  if (label === null || !isProductTopicName(topic) || !isPrototypeName(file)) return null
  return `${PROTOTYPE_SCHEME}://${HOST_PREFIX}${label}/${encodeURIComponent(topic)}/${encodeURIComponent(file)}`
}

/** What a prototype address names: the Project by its label, the topic and the file. */
export interface PrototypeAddress {
  projectLabel: string
  topic: string
  file: string
}

/**
 * Splits a worfy-prototype:// address; null for any other address, a host that is not `prototypes-<project label>`, and
 * a path that is not exactly `/<topic>/<file>` of a topic name and a prototype file — so no `..`, no absolute path, no
 * deeper file and no other kind of file.
 */
export function parsePrototypeUrl(url: string): PrototypeAddress | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.protocol !== `${PROTOTYPE_SCHEME}:` || parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return null
  if (!parsed.hostname.startsWith(HOST_PREFIX)) return null
  const label = parsed.hostname.slice(HOST_PREFIX.length)
  if (!isProjectIdHash(label)) return null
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
  return { projectLabel: label, topic, file }
}

/** The page the prototype handler serves now: the topic of the picture under way and its folder. */
export interface SnapshotPrototypePage {
  projectLabel: string
  topic: string
  /** The topic's folder in the Product Session folder of the Project (prototypeTopicFolder, src/main/product/topic.ts). */
  topicDir: string
}

/** Whether the prototype page of `page` may go to `url`: only to a prototype of the same topic. */
export function prototypeNavigationAllowed(page: SnapshotPrototypePage, url: string): boolean {
  const target = parsePrototypeUrl(url)
  return target !== null && target.projectLabel === page.projectLabel && target.topic === page.topic
}

/** What resolvePrototypeFile asks of the system; replaced in tests. */
export interface PrototypeFileOptions {
  paths?: PathRules & Pick<typeof nativePath, 'basename'>
  /** lstat and readlink for the links on the way to the file (remote-links.ts). */
  links?: LinkFs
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
  if (!isPrototypeName(file)) return null
  try {
    const candidate = paths.join(topicDir, file)
    if (await leadsToRemote(candidate, [topicDir], { paths, links: options.links })) return null
    const realTopic = await realpath(topicDir)
    const target = await realpath(candidate)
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
    if (address === null || current === null || address.projectLabel !== current.projectLabel || address.topic !== current.topic) return plain(404, 'Not found')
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

/** The privileges the scheme gets before the app is ready, with the app's other schemes (src/main/schemes.ts). */
export const PROTOTYPE_SCHEME_PRIVILEGES: CustomScheme = { scheme: PROTOTYPE_SCHEME, privileges: { standard: true, secure: true } }
