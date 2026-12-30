// The worfy-image:// protocol (worfy-ui ticket 28): the images worfy keeps in its own data folder,
// for the window. The address is worfy-image://<store>[.<machine label>]/<file name>
// (src/shared/images.ts); a store is one folder with one pattern of file names and one size limit,
// found by its name (ImageStoreLocator). Today there is one store, `attachments`: the copies of sent
// images, `<data root>/attachments/images/<sha256>.<ext>` (src/main/agent/attachments.ts,
// storeImages). The images on the Canvas (worfy-canvas ticket 23) are meant to be a second store,
// `<Project data folder>/images/`, under a name of their own; the handler and its checks stay as
// they are.
//
// An address with a machine label is an image of that Linked machine (worfy-canvas ticket 24): its
// bytes come over the link with `images.file` (src/shared/ipc/images.ts), from the second source
// (src/main/images/remote.ts). Only the store name and the file name go there, never a path: the
// Linked machine finds its own store and checks the name and the file as for its own window
// (readImageFileChunk below, on that Machine). What comes back is checked again here: an extension
// served, the one the name asked for, up to the limit. No file is a 404, a file over the limit a
// 413, a Linked machine that did not answer a 502; images.status tells the window which one. The
// files of a Linked machine's Results (`results.<machine label>`, worfy-results ticket 13) come the
// same way with `results.file`, by the Project's id, the Result's id and a theme (linkedResultResponse).
//
// What is served: a file of this Machine whose name matches the store's pattern, read from the
// store's folder itself, never through a symlink — neither the folder, nor the file — and never a
// folder; GET and HEAD only; png, jpeg, gif and webp only, by the name's extension; up to the
// store's limit. Everything else is a 404. The answers carry nosniff, no-store and a CSP that allows nothing, so an
// answer opened as a page runs nothing. One exception to no-store: a copy (`?width=`) whose address pins its bytes —
// by its commit, or by the version of its file, `?v=` (worfy-polish ticket 229) — is PICTURE_COPY_CACHE, so the window
// keeps it decoded and a Library tile mounted again asks and decodes nothing.
//
// The Evidence store (worfy-evidence ticket 12, src/main/images/stores.ts) is the one that differs, by
// two marks of its own: `nested` — its names are paths of several parts below its folder, `/` between
// them, each part checked, no symlink on any step; `media` — it serves the clips too (webm, mp4,
// EVIDENCE_CONTENT_TYPES), answers a `Range` with 206 and Content-Range so a <video> can seek, and tells
// a file over its limit with a 413, which the window shows as «File over 8 MB». The other stores'
// answers do not change.
//
// An Evidence address may name a commit, `?commit=<sha>` (worfy-results ticket 04; ADR-0120, point 5): the commit of
// the main branch its Evidence line was read from (ADR-0107). The store's `committed` then gives the bytes of that
// commit from git objects (src/main/images/stores.ts), checked by the same names, extensions and limit, and a clip of
// it is served in ranges as from the disk. Where the store reads the folder — Silent mode, a Tickets root outside git,
// a main branch that does not resolve — `committed` answers null and the file comes from the disk, as before. A
// `commit` that is not a full SHA is a 404.
//
// An address may ask for a copy of a picture no wider than `?width=<px>` (worfy-polish ticket 225; pictureAtWidth of
// src/shared/images.ts): what a tile of Results and Library asks, about 200 px of a screenshot of up to 8 MB. The copy is
// made once per file — by its device, inode, size and time of change, or for a file of a commit by the commit and the
// name — and kept, up to RENDITIONS_KEPT_BYTES, so a tile shown again reads no file and decodes nothing large; the window
// decodes some 500 × 300 pixels instead of the whole screenshot. Any picture a store serves gets one, an Evidence `.jpeg`
// too (worfy-polish ticket 227). The copy is a JPEG (RENDITION_JPEG_QUALITY), or a PNG when a pixel of it is not opaque.
// The copy is made outside main (pictureResizerFor). On macOS a PNG is scaled by QuickLook (thumbnailResizer): the bytes
// read from the checked descriptor are written to a private temporary folder, and that file, never the store's path, is
// what QuickLook opens. Any other picture, and on Windows and Linux every one, is scaled by Chromium in a hidden renderer
// (copy-renderer.ts, worfy-polish ticket 228), which gets those bytes and never a path: on Windows Electron's
// createThumbnailFromPath runs in main, and nativeImage is not there in a utilityProcess. Neither is waited for longer
// than PICTURE_COPY_TIME_LIMIT_MS, and a hidden renderer not ready yet is not waited for at all; a copy they fail to make,
// or make empty, nativeImage makes in main, synchronously (resizeWithNativeImage), and main's log says why (copyOutcomes). A picture no wider than the width, or one no resizer can read, is served itself. A clip, a HEAD and an image of a Linked machine are served as without a width; a width that is not one whole
// number from 1 to MAX_PICTURE_WIDTH is a 404.
//
// The window's CSP opens `img-src` and `media-src` to this scheme ('self' and blob: too for images) only
// (src/renderer/index.html). The scheme is standard and secure, like worfy-card://
// (src/main/cards/protocol.ts): its URL has a host, and a page on file:// or on the dev server loads it
// as an image; `stream` lets a <video> read it in ranges.
import { lstat, mkdtemp, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as nativePath from 'node:path'
import { nativeImage, protocol, type CustomScheme, type NativeImage } from 'electron'
import { FILE_COPY_LIMIT_BYTES, IMAGE_EXTENSIONS, IMAGE_FILE_NAME_PATTERN } from '../../shared/agent/attachments'
import {
  IMAGE_SCHEME,
  IMAGE_VERSION_PARAM,
  IMAGE_WIDTH_PARAM,
  MAX_PICTURE_WIDTH,
  parseImageHost,
  PICTURE_THEMES,
  RESULT_FILES_STORE,
  RESULT_PART_PARAM,
  RESULT_PROJECT_PARAM,
  type PictureTheme,
} from '../../shared/images'
import { IMAGE_FILE_LIMIT_BYTES, IMAGE_STORE_PATTERN, type ImageFileAnswer, type ImageStatus } from '../../shared/ipc/images'
import { RESULT_FILE_LIMIT_BYTES } from '../../shared/ipc/results'
import { COMMIT_SHA, EVIDENCE_COMMIT_PARAM } from '../../shared/workflow/evidence'
import { readFileChunk, type LinkedFile } from '../link/file-chunks'
import { labelled } from '../perf/watchdog'
import { leadsToRemote, type LinkFs, type PathRules } from '../remote-links'
import { CopyLarger, CopyNotReady, CopyRendererGone, createCopyRenderer } from './copy-renderer'
import { appLinkedImageSource } from './remote'

/** The extensions served, and their content types: those of the stored images. Any other name is a 404. */
export const IMAGE_CONTENT_TYPES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(IMAGE_EXTENSIONS).map(([type, ext]) => [`.${ext}`, type]))

/** The extensions the Evidence store serves (`media`): the images', and the clips a test helper records. */
export const EVIDENCE_CONTENT_TYPES: Readonly<Record<string, string>> = { ...IMAGE_CONTENT_TYPES, '.jpeg': 'image/jpeg', '.webm': 'video/webm', '.mp4': 'video/mp4' }

/** The largest sent image served: the largest file worfy copies into its data folder. */
export const ATTACHMENT_IMAGE_LIMIT_BYTES = FILE_COPY_LIMIT_BYTES

/** Headers on every answer, found or not. */
export const IMAGE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
}

/**
 * The Cache-Control of a copy whose address pins its bytes (worfy-polish ticket 229): by its commit, or by the version
 * of its file (`?v=`). The window keeps the copy, decoded, and a tile mounted again takes it from there instead of
 * asking and decoding a new one; private to this window, and never older than an hour. Any other answer is no-store.
 */
export const PICTURE_COPY_CACHE = 'private, max-age=3600'

/** The label of the protocol's requests in the watchdog of the main thread (src/main/perf/watchdog.ts). */
export const IMAGE_PROTOCOL_LABEL = 'protocol:images'

/** The privileges the scheme gets before the app is ready (src/main/schemes.ts). */
export const IMAGE_SCHEME_PRIVILEGES: CustomScheme = { scheme: IMAGE_SCHEME, privileges: { standard: true, secure: true, stream: true } }

/** One store: its folder, the only names it serves, and the largest file it serves. */
export interface ImageStore {
  dir: string
  names: RegExp
  limit: number
  /** A name is a path of several parts below `dir`, `/` between them; without it a name is one file name. */
  nested?: true
  /** Clips too (EVIDENCE_CONTENT_TYPES), a `Range` answered with 206, a file over the limit a 413. */
  media?: true
  /**
   * The file a name stands for in `commit`, from git objects, for an address that names a commit; null where the store
   * reads its folder whatever the commit (the file is then found in `dir`). Called only for a name the store serves.
   */
  committed?: (commit: string, name: string) => Promise<CommittedFile | null>
}

/** A file of a commit: its bytes, or why there is none to serve — no such file (a link, a folder), or over the limit. */
export type CommittedFile = { bytes: Uint8Array } | 'missing' | 'too-large'

/** The extensions a store serves, with their content types. */
const typesOf = (store: Pick<ImageStore, 'media'>): Readonly<Record<string, string>> => (store.media ? EVIDENCE_CONTENT_TYPES : IMAGE_CONTENT_TYPES)

/** The store of the images sent in messages, in `dir` (attachmentImagesDir). */
export const attachmentImageStore = (dir: string): ImageStore => ({ dir, names: IMAGE_FILE_NAME_PATTERN, limit: ATTACHMENT_IMAGE_LIMIT_BYTES })

/** The store of this Machine a store name (src/shared/images.ts) names, or null for a name that names none. */
export type ImageStoreLocator = (store: string) => ImageStore | null | Promise<ImageStore | null>

/** What a worfy-image:// URL names: a host, one file name, decoded, and the commit its bytes come from, if any. */
export interface ImageAddress {
  host: string
  name: string
  /** `?commit=<sha>` of an Evidence file's address (evidenceFileAt); null without one. */
  commit: string | null
  /** `?width=<px>`: a copy no wider than that (pictureAtWidth); null for the picture itself. */
  width: number | null
  /** `?v=<n>`: the version of a file of the folder the address pins (pictureAtWidth); null without one. */
  version: string | null
}

const WIDTH = /^[1-9]\d*$/
const VERSION = /^\d{1,20}$/

/**
 * Splits a worfy-image:// URL; null for any other URL, for a path that is not exactly one file name, for a `commit`
 * parameter that is not one full SHA, for a `width` that is not one whole number from 1 to MAX_PICTURE_WIDTH, and for a
 * `v` that is not one whole number.
 */
export function parseImageUrl(url: string): ImageAddress | null {
  if (!URL.canParse(url)) return null
  const parsed = new URL(url)
  if (parsed.protocol !== `${IMAGE_SCHEME}:` || parsed.port !== '' || parsed.username !== '' || parsed.password !== '' || parsed.hostname === '') return null
  const segments = parsed.pathname.split('/')
  if (segments.length !== 2 || segments[0] !== '') return null
  let name: string
  try {
    name = decodeURIComponent(segments[1] ?? '')
  } catch {
    return null
  }
  const commits = parsed.searchParams.getAll(EVIDENCE_COMMIT_PARAM)
  if (commits.length > 1 || (commits.length === 1 && !COMMIT_SHA.test(commits[0]!))) return null
  const widths = parsed.searchParams.getAll(IMAGE_WIDTH_PARAM)
  if (widths.length > 1 || (widths.length === 1 && (!WIDTH.test(widths[0]!) || Number(widths[0]) > MAX_PICTURE_WIDTH))) return null
  const versions = parsed.searchParams.getAll(IMAGE_VERSION_PARAM)
  if (versions.length > 1 || (versions.length === 1 && !VERSION.test(versions[0]!))) return null
  return { host: parsed.hostname, name, commit: commits[0] ?? null, width: widths.length === 1 ? Number(widths[0]) : null, version: versions[0] ?? null }
}

/** What resolveImageFile asks of the system; replaced in tests. */
export interface ImageFileOptions {
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules & Pick<typeof nativePath, 'basename' | 'extname'>
  /** lstat and readlink for the links on the way to the file (remote-links.ts). */
  links?: LinkFs
  /** realpath; rejects when there is nothing at the path. */
  real?: (path: string) => Promise<string>
  /** The file's size when the path is a file, null otherwise. */
  fileSize?: (path: string) => Promise<number | null>
  /** Reads the file served; rejects when it cannot. */
  read?: (path: string) => Promise<Uint8Array>
  /** Opens a file of a `media` store for reading (fs.open); rejects when it cannot. */
  open?: (path: string) => Promise<MediaFile>
  /** lstat of a path (fs.lstat with `bigint`): the file the name leads to now, by device and inode, and its size and time of change. */
  lstat?: (path: string, options: { bigint: true }) => Promise<FileIdentity & { size?: bigint; mtimeNs?: bigint }>
  /** Makes the copy of a picture an address with a width asks for (appPictureResizer). */
  resize?: PictureResizer
}

/** A copy of a picture served for an address with a width: its bytes and their type. */
export interface Rendition {
  bytes: Uint8Array
  type: string
}

/**
 * The copy of `bytes` no wider than `width` pixels; null when the picture is no wider, so it is served itself. Throws,
 * rejects or answers null for bytes it cannot read as a picture: they are served as they are.
 */
export type PictureResizer = (bytes: Uint8Array, width: number) => Rendition | null | Promise<Rendition | null>

/** The JPEG quality of a copy: a tile shows it at about half its pixels, where 80 shows no artefacts. */
export const RENDITION_JPEG_QUALITY = 80

/** What encodeRendition reads of a scaled picture (Electron's NativeImage). */
export type ScaledPicture = Pick<NativeImage, 'toBitmap' | 'toJPEG' | 'toPNG'>

/**
 * A scaled picture as a copy: a JPEG, cheaper to encode and to send than a PNG; a PNG when a pixel is not opaque, since
 * a JPEG has no alpha and that pixel would turn black on the tile. toBitmap gives 4 bytes a pixel, alpha the last of them.
 */
export function encodeRendition(picture: ScaledPicture): Rendition {
  const pixels = picture.toBitmap()
  for (let at = 3; at < pixels.length; at += 4) {
    if (pixels[at] !== 255) return { bytes: picture.toPNG(), type: 'image/png' }
  }
  return { bytes: picture.toJPEG(RENDITION_JPEG_QUALITY), type: 'image/jpeg' }
}

/** nativeImage decodes and scales the picture in main, synchronously: the fallback of the resizers outside main. */
export const resizeWithNativeImage: PictureResizer = (bytes, width) => {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  if (image.isEmpty() || image.getSize().width <= width) return null
  return encodeRendition(image.resize({ width, quality: 'good' }))
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** The width and height in the header of a PNG; null for bytes that do not start as a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 24 || PNG_SIGNATURE.some((byte, at) => bytes[at] !== byte)) return null
  if (Buffer.from(bytes.buffer, bytes.byteOffset + 12, 4).toString('latin1') !== 'IHDR') return null
  const header = new DataView(bytes.buffer, bytes.byteOffset + 16, 8)
  const width = header.getUint32(0)
  const height = header.getUint32(4)
  return width > 0 && height > 0 ? { width, height } : null
}

/** What thumbnailResizer asks of the system; the app's below, replaced in tests. */
export interface ThumbnailSystem {
  /**
   * A picture of the file at `path` scaled to fit `size`, made outside main (nativeImage.createThumbnailFromPath on
   * macOS, QuickLook). Its size is `size` itself whatever the file's proportions, so `size` is given in them.
   */
  thumbnail: (path: string, size: { width: number; height: number }) => Promise<ScaledPicture & Pick<NativeImage, 'isEmpty'>>
  /** The folder the private temporary folders are made in (os.tmpdir). */
  temp: () => string
  /** The resizer for what QuickLook is not given — a picture other than a PNG — or what it fails on. */
  fallback: PictureResizer
}

/**
 * The macOS resizer (worfy-polish ticket 227): QuickLook scales a PNG outside main, so a tile of a new screenshot does not
 * hold main while it decodes 4 to 8 MB. QuickLook opens a file by its path, in its own process, following links; so it is
 * never given the store's path, which another file could take between the check and its open. The bytes the handler read
 * from the descriptor it checked (readChecked) are written to a temporary folder of this call, mode 0700, and removed
 * once the picture is made. Any other picture, and a PNG QuickLook fails on, goes to `fallback`.
 */
export function thumbnailResizer(system: ThumbnailSystem): PictureResizer {
  return async (bytes, width) => {
    const size = pngSize(bytes)
    if (size === null) return system.fallback(bytes, width)
    if (size.width <= width) return null
    const box = { width, height: Math.max(1, Math.round((size.height * width) / size.width)) }
    let folder: string | null = null
    let picture: Awaited<ReturnType<ThumbnailSystem['thumbnail']>>
    try {
      folder = await mkdtemp(nativePath.join(system.temp(), 'worfy-thumbnail-'))
      const file = nativePath.join(folder, 'picture.png')
      await writeFile(file, bytes, { flag: 'wx', mode: 0o600 })
      // QuickLook that does not answer in time is left: the copy is made without it (worfy-polish ticket 228).
      picture = await withinTimeLimit(() => system.thumbnail(file, box))
    } catch {
      return system.fallback(bytes, width)
    } finally {
      if (folder !== null) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
    return picture.isEmpty() ? system.fallback(bytes, width) : encodeRendition(picture)
  }
}

/**
 * How long a copy made outside main is waited for — by the hidden renderer (copy-renderer.ts) or by QuickLook — before
 * it is made without it. The first copy of a run includes the start of the hidden renderer, a few hundred milliseconds.
 */
export const PICTURE_COPY_TIME_LIMIT_MS = 2000

/**
 * The copy of `bytes` made outside main (copy-renderer.ts): null when the picture is no wider than `width`; rejects when
 * it is made by no one. `signal` aborts once the copy is no longer waited for.
 */
export type OffMainResize = (bytes: Uint8Array, width: number, signal: AbortSignal) => Promise<Rendition | null>

/** The rejection of withinTimeLimit: no answer within PICTURE_COPY_TIME_LIMIT_MS. */
export class CopyTimeout extends Error {}

/** What `work` gives, or a rejection (CopyTimeout) once PICTURE_COPY_TIME_LIMIT_MS have passed; `work`'s signal then aborts. */
export function withinTimeLimit<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const late = new CopyTimeout(`no copy of the picture within ${PICTURE_COPY_TIME_LIMIT_MS} ms`)
      controller.abort(late)
      reject(late)
    }, PICTURE_COPY_TIME_LIMIT_MS)
    Promise.resolve()
      .then(() => work(controller.signal))
      .then(resolve, reject)
      .finally(() => clearTimeout(timer))
  })
}

/**
 * Why main made a copy itself: the hidden renderer was not ready (no wait), did not answer in time, failed, or gave a
 * copy of no bytes.
 */
export type CopyFallbackReason = 'not-ready' | 'timeout' | 'error' | 'empty'

/** Who made a copy: the hidden renderer (`off-main`, a picture no wider included), or main, and why. */
export type CopyOutcome = 'off-main' | CopyFallbackReason

/** A reason main made a copy itself is written to the log at most once in this time. */
export const COPY_FALLBACK_LOG_INTERVAL_MS = 60_000

/**
 * The record of who made the copies: a count of each outcome, and one console.warn line in main for a reason main made a
 * copy itself, at most one per reason each COPY_FALLBACK_LOG_INTERVAL_MS, so a hidden renderer that never works is seen
 * in the log without filling it.
 */
export function copyOutcomes(options: { now?: () => number; warn?: (line: string) => void } = {}) {
  const now = options.now ?? Date.now
  const warn = options.warn ?? ((line: string) => console.warn(line))
  const counts: Record<CopyOutcome, number> = { 'off-main': 0, 'not-ready': 0, timeout: 0, error: 0, empty: 0 }
  const written = new Map<CopyFallbackReason, number>()
  return {
    report(outcome: CopyOutcome, detail?: string): void {
      counts[outcome] += 1
      if (outcome === 'off-main') return
      const last = written.get(outcome)
      if (last !== undefined && now() - last < COPY_FALLBACK_LOG_INTERVAL_MS) return
      written.set(outcome, now())
      warn(`[picture-copies] a copy made in main: ${outcome}${detail === undefined ? '' : ` (${detail})`}; ${counts[outcome]} so far`)
    },
    counts: (): Record<CopyOutcome, number> => ({ ...counts }),
  }
}

/**
 * The copy made outside main (worfy-polish ticket 228), and `fallback` — nativeImage in main — when it is not: the
 * hidden renderer is not ready (CopyNotReady: at once, without a wait), did not answer within PICTURE_COPY_TIME_LIMIT_MS,
 * failed, or gave a copy of no bytes. `report` is told who made each copy (copyOutcomes).
 */
export function offMainResizer(system: { offMain: OffMainResize; fallback: PictureResizer; report?: (outcome: CopyOutcome, detail?: string) => void }): PictureResizer {
  const report = system.report ?? (() => undefined)
  return async (bytes, width) => {
    let copy: Rendition | null
    try {
      copy = await withinTimeLimit((signal) => system.offMain(bytes, width, signal))
    } catch (error) {
      report(error instanceof CopyNotReady ? 'not-ready' : error instanceof CopyTimeout ? 'timeout' : 'error', error instanceof Error ? error.message : String(error))
      return system.fallback(bytes, width)
    }
    if (copy !== null && copy.bytes.byteLength === 0) {
      report('empty')
      return system.fallback(bytes, width)
    }
    report('off-main')
    return copy
  }
}

/** What pictureResizerFor makes the resizer of: QuickLook (macOS), the hidden renderer, and nativeImage in main. */
export interface PictureResizers {
  thumbnail: ThumbnailSystem['thumbnail']
  temp: () => string
  offMain: OffMainResize
  inMain: PictureResizer
  /** Told who made each copy the hidden renderer was asked for (copyOutcomes). */
  report?: (outcome: CopyOutcome, detail?: string) => void
}

/**
 * The resizer of a system: on macOS QuickLook scales a PNG (thumbnailResizer) and the hidden renderer any other picture;
 * elsewhere the hidden renderer scales every picture. nativeImage in main only makes what those do not.
 */
export function pictureResizerFor(platform: NodeJS.Platform, parts: PictureResizers): PictureResizer {
  const offMain = offMainResizer({ offMain: parts.offMain, fallback: parts.inMain, ...(parts.report === undefined ? {} : { report: parts.report }) })
  return platform === 'darwin' ? thumbnailResizer({ thumbnail: parts.thumbnail, temp: parts.temp, fallback: offMain }) : offMain
}

/**
 * The resizer of a grid a phone asks for (worfy-mobile ticket 27): as pictureResizerFor, but main decodes no picture, so
 * sixty asked for at once do not hold it; it only encodes the small picture QuickLook gives (macOS). A copy waits for the
 * hidden renderer to be ready, outside its time limit, and rejects when none can be made; null also for a picture whose
 * copy would be larger than itself. A picture that ends the renderer takes the copies at its side with it: each is tried
 * once more, one after another, so that picture ends only its own copy the second time.
 */
export function offMainOnlyResizer(platform: NodeJS.Platform, parts: Pick<PictureResizers, 'thumbnail' | 'temp' | 'offMain'> & { ready: () => Promise<void> }): PictureResizer {
  const once = async (bytes: Uint8Array, width: number): Promise<Rendition | null> => {
    await parts.ready()
    try {
      return await withinTimeLimit((signal) => parts.offMain(bytes, width, signal))
    } catch (error) {
      if (error instanceof CopyLarger) return null
      throw error
    }
  }
  /** The last second try, ended either way: the next begins after it. */
  let last: Promise<unknown> = Promise.resolve()
  const hidden: PictureResizer = async (bytes, width) => {
    try {
      return await once(bytes, width)
    } catch (error) {
      if (!(error instanceof CopyRendererGone)) throw error
      const again = last.then(() => once(bytes, width))
      last = again.catch(() => undefined)
      return again
    }
  }
  return platform === 'darwin' ? thumbnailResizer({ thumbnail: parts.thumbnail, temp: parts.temp, fallback: hidden }) : hidden
}

/** The hidden renderer of the app: made on the first copy (copy-renderer.ts). */
const appCopyRenderer = createCopyRenderer(RENDITION_JPEG_QUALITY)

/** Who made the app's copies; the log of main says when main made one itself. */
const appCopyOutcomes = copyOutcomes()

/** What makes the app's copies outside main: QuickLook (macOS) and the hidden renderer. */
const appOffMain: Pick<PictureResizers, 'thumbnail' | 'temp' | 'offMain'> = {
  thumbnail: (path, size) => nativeImage.createThumbnailFromPath(path, size),
  temp: tmpdir,
  offMain: (bytes, width, signal) => appCopyRenderer.resize(bytes, width, signal),
}

/** The app's resizer for a phone's grid (offMainOnlyResizer). */
export const appOffMainOnlyResizer: PictureResizer = offMainOnlyResizer(process.platform, { ...appOffMain, ready: () => appCopyRenderer.ready() })

/** The resizer of the app (pictureResizerFor): every picture's copy is made outside main, main's nativeImage the fallback. */
export const appPictureResizer: PictureResizer = pictureResizerFor(process.platform, {
  ...appOffMain,
  inMain: resizeWithNativeImage,
  report: (outcome, detail) => appCopyOutcomes.report(outcome, detail),
})

/** The bytes of the copies kept by one handler, the oldest asked for dropped first. */
export const RENDITIONS_KEPT_BYTES = 48 * 1024 * 1024

/** A copy larger than this is served and not kept: a picture the resizer did not make smaller. */
const RENDITION_KEPT_MAX_BYTES = 2 * 1024 * 1024

const fileSizeOf = async (path: string): Promise<number | null> => {
  const info = await stat(path)
  return info.isFile() ? info.size : null
}

/** What findImageFile found: the file and its size, or why there is none to serve. */
export type FoundImageFile = { path: string; size: number } | 'missing' | 'too-large'

/** The parts of a name in a store: one, or for a `nested` store its parts between `/`; null for a part that is empty, `.` or `..`. */
function partsOf(store: Pick<ImageStore, 'nested'>, name: string): string[] | null {
  if (name.includes('\\')) return null
  if (!store.nested) return name.includes('/') ? null : [name]
  const parts = name.split('/')
  // The store's pattern refuses these already; what is served never depends on the pattern alone.
  return parts.some((part) => part === '' || part === '.' || part === '..') ? null : parts
}

/**
 * The parts of a name the store serves: one that matches its pattern, has no empty, `.` or `..` part, and an extension
 * it serves (typesOf); null for any other name.
 */
function servedParts(store: ImageStore, name: string, paths: Pick<typeof nativePath, 'extname'>): string[] | null {
  const parts = store.names.test(name) ? partsOf(store, name) : null
  return parts === null || typesOf(store)[paths.extname(name).toLowerCase()] === undefined ? null : parts
}

/**
 * The file a name stands for in a store, or why there is none to serve. `missing`: the name does not
 * match the store's pattern, has an empty, `.` or `..` part, or an extension the store does not serve
 * (typesOf); the store's folder is a symlink, or a symlink leads to the file on any step below it; the
 * file is missing or a folder. `too-large`: the file is over the store's limit. On Windows the links on
 * the way are read before any realpath, as for a Card (resolveCardFile): realpath of a link to
 * `\\host\share\…` would contact that host.
 */
export async function findImageFile(store: ImageStore, name: string, options: ImageFileOptions = {}): Promise<FoundImageFile> {
  const paths = options.paths ?? nativePath
  const real = options.real ?? realpath
  const fileSize = options.fileSize ?? fileSizeOf
  const parts = servedParts(store, name, paths)
  if (parts === null) return 'missing'
  try {
    if (await leadsToRemote(paths.join(store.dir, ...parts), [paths.dirname(store.dir)], { paths, ...(options.links ? { links: options.links } : {}) })) return 'missing'
    // The store's own folder is not a link: its real path is its parent's real path and its name.
    const realDir = await real(store.dir)
    if (realDir !== paths.join(await real(paths.dirname(store.dir)), paths.basename(store.dir))) return 'missing'
    const candidate = paths.join(realDir, ...parts)
    // Nor is the file, nor a folder on the way to it: what is served is the file of that path in that folder.
    if ((await real(candidate)) !== candidate) return 'missing'
    const size = await fileSize(candidate)
    if (size === null) return 'missing'
    return size > store.limit ? 'too-large' : { path: candidate, size }
  } catch {
    return 'missing'
  }
}

/** The file a name stands for in a store, or null when there is none to serve (findImageFile), a file over the limit included. */
export async function resolveImageFile(store: ImageStore, name: string, options: ImageFileOptions = {}): Promise<string | null> {
  const found = await findImageFile(store, name, options)
  return typeof found === 'string' ? null : found.path
}

/**
 * On the Machine that keeps the image: one piece of it for a Linked machine that shows it
 * (`images.file`, src/main/ipc/images.ts). The file is found and checked as for this Machine's own
 * window (resolveImageFile): `store` null — no store of that name; a name outside the store's
 * pattern, a symlink, a folder or a missing file — `missing`. A file over the store's limit is
 * `too-large` and is not read.
 */
export async function readImageFileChunk(store: ImageStore | null, name: string, offset: number, length: number, options: ImageFileOptions = {}): Promise<ImageFileAnswer> {
  if (store === null) return { status: 'missing' }
  // The limit is told apart from a missing file here: resolveImageFile itself turns both into null.
  const file = await resolveImageFile({ ...store, limit: Number.POSITIVE_INFINITY }, name, options)
  return readFileChunk(file, offset, length, store.limit)
}

/** What the handler asks of the second source: one image of the Linked machine `machineLabel` names. */
export interface LinkedImageRequest {
  machineLabel: string
  store: string
  /** The file name, decoded; the Linked machine checks it against its store's pattern. */
  name: string
  /** HEAD: the size and type are enough, the bytes are not needed. */
  head: boolean
  /**
   * A file of a Result (the store `results`, worfy-results ticket 13): asked for with `results.file` by the Project's
   * id, the Result's id (`name`) and the theme of its picture, not with `images.file`.
   */
  result?: { projectId: string; resultId: string; part: PictureTheme }
}

/** The second source of images: the stored images of Linked machines (src/main/images/remote.ts). */
export type LinkedImageSource = (request: LinkedImageRequest) => Promise<LinkedFile>

/** What the handler reads of a request: the URL, the method and, for a `media` store, the `Range` header. */
type ImageRequest = Pick<Request, 'url' | 'method'> & { headers?: Pick<Headers, 'get'> }

const plain = (status: number, text: string): Response => new Response(text, { status, headers: { ...IMAGE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } })

const notFound = (): Response => plain(404, 'Not found')

const tooLarge = (): Response => plain(413, `An image is served up to ${IMAGE_FILE_LIMIT_BYTES} bytes`)

/** The answer for an image found, by its extension; the body only for GET. */
function imageResponse(method: string, extension: string, body: Uint8Array): Response {
  const headers = { ...IMAGE_HEADERS, 'Content-Type': IMAGE_CONTENT_TYPES[extension] ?? 'application/octet-stream' }
  if (method === 'HEAD') return new Response(null, { status: 200, headers })
  return new Response(new Uint8Array(body), { status: 200, headers })
}

/** One range of bytes of a file, both ends included. */
export interface ByteRange {
  start: number
  end: number
}

const RANGE = /^bytes=(\d*)-(\d*)$/

/**
 * The bytes a `Range` header asks of a file of `size` bytes (RFC 9110, 14.1.2): `bytes=a-b`, `bytes=a-`,
 * or the last n, `bytes=-n`; an end past the file stops at its last byte. `unsatisfiable` — the range
 * starts at or past the end, or asks for the last 0 bytes: a 416. null — no header, or one this handler
 * does not read (another unit, several ranges, an end before the start): the whole file, a 200.
 */
export function byteRange(header: string | null | undefined, size: number): ByteRange | 'unsatisfiable' | null {
  const match = header == null ? null : RANGE.exec(header.trim())
  if (match === null) return null
  const [, first = '', last = ''] = match
  if (first === '' && last === '') return null
  if (first === '') {
    const suffix = Number(last)
    return suffix === 0 || size === 0 ? 'unsatisfiable' : { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(first)
  if (last !== '' && Number(last) < start) return null
  if (start >= size) return 'unsatisfiable'
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) }
}

/**
 * What tells one file from another: its device and inode (fs.BigIntStats). Read as bigints: on Windows
 * the NTFS file id has 64 bits and a number keeps 53, so two files made one after the other could get
 * one inode as numbers, and another file put at the path would pass for the one opened (worfy-polish 47).
 */
export interface FileIdentity {
  dev: bigint
  ino: bigint
}

/** An open file of a `media` store: the part of fs/promises' FileHandle the handler uses. */
export interface MediaFile {
  stat(options: { bigint: true }): Promise<FileIdentity & { size: bigint }>
  read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
  close(): Promise<void>
}

const tooLargeMedia = (limit: number): Response => plain(413, `An Evidence file is served up to ${limit} bytes`)

/**
 * The answer of a `media` store for the file findImageFile checked: the whole file with Accept-Ranges, or the
 * range asked for with 206 and Content-Range. The file is opened once, and that descriptor is what is served:
 * its device and inode must be those of the path now (lstat) — a link or another file put at the path since
 * the check is a 404 — its size is the descriptor's, checked against the limit again, and only the bytes of
 * the range are read from it. A file that ends before them (cut since) is a 404.
 */
async function mediaResponse(method: string, extension: string, file: string, limit: number, header: string | null | undefined, options: ImageFileOptions): Promise<Response> {
  let handle: MediaFile
  try {
    handle = await (options.open ?? ((path: string) => open(path, 'r')))(file)
  } catch {
    return notFound()
  }
  try {
    const [opened, named] = await Promise.all([handle.stat({ bigint: true }), (options.lstat ?? lstat)(file, { bigint: true })])
    if (opened.dev !== named.dev || opened.ino !== named.ino) return notFound()
    const size = Number(opened.size)
    if (size > limit) return tooLargeMedia(limit)
    return await rangedResponse(method, extension, size, header, async (body, start) => {
      for (let done = 0; done < body.length; ) {
        const { bytesRead } = await handle.read(body, done, body.length - done, start + done)
        if (bytesRead === 0) return false
        done += bytesRead
      }
      return true
    })
  } catch {
    return notFound()
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/**
 * The answer of a `media` store for a file of `size` bytes: the whole file with Accept-Ranges, or the range a `Range`
 * header asks for with 206 and Content-Range; a range past the end is a 416. `fill` puts the bytes from `start` into
 * `body`, false when the file ends before them (a 404); HEAD reads none.
 */
async function rangedResponse(method: string, extension: string, size: number, header: string | null | undefined, fill: (body: Uint8Array, start: number) => Promise<boolean>): Promise<Response> {
  const headers = { ...IMAGE_HEADERS, 'Content-Type': EVIDENCE_CONTENT_TYPES[extension] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes' }
  const range = byteRange(header, size)
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  const status = range === null ? 200 : 206
  const span = range ?? { start: 0, end: size - 1 }
  const length = Math.max(0, span.end - span.start + 1)
  const rangeHeaders = { ...headers, 'Content-Length': String(length), ...(range === null ? {} : { 'Content-Range': `bytes ${span.start}-${span.end}/${size}` }) }
  if (method === 'HEAD') return new Response(null, { status, headers: rangeHeaders })
  const body = new Uint8Array(length)
  if (!(await fill(body, span.start))) return notFound()
  return new Response(body, { status, headers: rangeHeaders })
}

/**
 * The answer for a file of a commit (ImageStore.committed): a 404 for none, a 413 for one over a `media` store's limit
 * (a 404 for another store's, as from the disk), the bytes otherwise — in ranges for a `media` store.
 */
function committedResponse(method: string, extension: string, store: ImageStore, file: CommittedFile, header: string | null | undefined): Promise<Response> | Response {
  if (file === 'too-large') return store.media ? tooLargeMedia(store.limit) : notFound()
  if (file === 'missing') return notFound()
  const { bytes } = file
  if (bytes.byteLength > store.limit) return store.media ? tooLargeMedia(store.limit) : notFound()
  if (!store.media) return imageResponse(method, extension, bytes)
  return rangedResponse(method, extension, bytes.byteLength, header, async (body, start) => {
    body.set(bytes.subarray(start, start + body.length))
    return true
  })
}

/** An image of a Linked machine: its bytes from the second source, checked again on this side. */
async function linkedResponse(method: string, request: Omit<LinkedImageRequest, 'head'>, source: LinkedImageSource | undefined): Promise<Response> {
  const extension = nativePath.extname(request.name).toLowerCase()
  // Asked only for a store and a name that could be served at all: no separator, an image's extension.
  if (source === undefined || !IMAGE_STORE_PATTERN.test(request.store) || /[/\\\0]/.test(request.name) || IMAGE_CONTENT_TYPES[extension] === undefined) return notFound()
  const file = await source({ ...request, head: method === 'HEAD' })
  switch (file.status) {
    case 'unknown-machine':
    case 'missing':
      return notFound()
    case 'too-large':
      return tooLarge()
    case 'unreachable':
      return plain(502, file.reason)
    case 'file':
      // A Linked machine does not choose what this side serves: the type the name asked for, up to the limit.
      if (file.extension !== extension) return notFound()
      if (file.bytes.byteLength > IMAGE_FILE_LIMIT_BYTES) return tooLarge()
      return imageResponse(method, extension, file.bytes)
  }
}

/**
 * A file of a Result of a Linked machine (worfy-results ticket 13): the address names the Project, the Result and the
 * theme (resultFileUrl, src/shared/images.ts), and the Linked machine finds the file in its own list (`results.file`).
 * What comes back is checked here as an Evidence file is: a picture's or a clip's extension, up to
 * RESULT_FILE_LIMIT_BYTES; a clip is answered in ranges, so a <video> can seek. A Linked machine whose worfy does not
 * know `results.file` answers with an error: a 502, as one that did not answer, and the window shows its placeholder.
 */
async function linkedResultResponse(request: ImageRequest, resultId: string, machineLabel: string, source: LinkedImageSource | undefined): Promise<Response> {
  const query = new URL(request.url).searchParams
  const projectIds = query.getAll(RESULT_PROJECT_PARAM)
  const parts = query.getAll(RESULT_PART_PARAM)
  const part = parts[0] as PictureTheme
  if (source === undefined || projectIds.length !== 1 || projectIds[0] === '' || parts.length !== 1 || !PICTURE_THEMES.includes(part)) return notFound()
  const result = { projectId: projectIds[0]!, resultId, part }
  const file = await source({ machineLabel, store: RESULT_FILES_STORE, name: resultId, head: request.method === 'HEAD', result })
  switch (file.status) {
    case 'unknown-machine':
    case 'missing':
      return notFound()
    case 'too-large':
      return tooLargeMedia(RESULT_FILE_LIMIT_BYTES)
    case 'unreachable':
      return plain(502, file.reason)
    case 'file': {
      const type = EVIDENCE_CONTENT_TYPES[file.extension]
      if (type === undefined) return notFound()
      if (file.bytes.byteLength > RESULT_FILE_LIMIT_BYTES) return tooLargeMedia(RESULT_FILE_LIMIT_BYTES)
      if (request.method === 'HEAD') return new Response(null, { status: 200, headers: { ...IMAGE_HEADERS, 'Content-Type': type } })
      const { bytes } = file
      // shortcut: every range of a clip fetches the whole file over the Link again (up to 8 MB, two pieces); keep the
      // bytes by address for a while if seeking a clip of a Linked machine is slow.
      return rangedResponse(request.method, file.extension, bytes.byteLength, request.headers?.get('range'), async (body, start) => {
        body.set(bytes.subarray(start, start + body.length))
        return true
      })
    }
  }
}

/**
 * The copies one handler makes and keeps, by a key that changes with the picture: `kept` answers one made, the oldest
 * asked for dropped past RENDITIONS_KEPT_BYTES; `make` reads and resizes a picture once for all the tiles that ask for it
 * at the same time. A picture the resizer makes no copy of, or cannot read, is its own copy.
 */
function renditions(resize: PictureResizer) {
  const kept = new Map<string, Rendition>()
  const making = new Map<string, Promise<Rendition | null>>()
  let keptBytes = 0
  const keep = (key: string, rendition: Rendition): void => {
    if (rendition.bytes.byteLength > RENDITION_KEPT_MAX_BYTES) return
    kept.set(key, rendition)
    keptBytes += rendition.bytes.byteLength
    for (const [oldKey, old] of kept) {
      if (keptBytes <= RENDITIONS_KEPT_BYTES) break
      kept.delete(oldKey)
      keptBytes -= old.bytes.byteLength
    }
  }
  return {
    kept(key: string): Rendition | null {
      const found = kept.get(key)
      if (found === undefined) return null
      // The last asked for goes last, so the first in the map is the oldest asked for.
      kept.delete(key)
      kept.set(key, found)
      return found
    },
    /** The copy of the picture `read` gives (null — none to serve), at most `width` wide; `type`, its own type. */
    make(key: string, width: number, type: string, read: () => Promise<Uint8Array | null>): Promise<Rendition | null> {
      const found = this.kept(key)
      if (found !== null) return Promise.resolve(found)
      const pending = making.get(key)
      if (pending !== undefined) return pending
      const made = (async () => {
        const bytes = await read()
        if (bytes === null) return null
        let copy: Rendition | null
        try {
          copy = await resize(bytes, width)
        } catch {
          copy = null
        }
        const rendition = copy ?? { bytes, type }
        keep(key, rendition)
        return rendition
      })().finally(() => making.delete(key))
      making.set(key, made)
      return made
    },
  }
}

/** A copy, or a 404; `pinned` — its address names its bytes (PICTURE_COPY_CACHE), so the window may keep it. */
const renditionResponse = (rendition: Rendition | null, pinned: boolean): Response =>
  rendition === null
    ? notFound()
    : new Response(new Uint8Array(rendition.bytes), {
        status: 200,
        headers: { ...IMAGE_HEADERS, ...(pinned ? { 'Cache-Control': PICTURE_COPY_CACHE } : {}), 'Content-Type': rendition.type },
      })

/**
 * The bytes of a file findImageFile checked, read from one descriptor whose device and inode are those `named` gave for
 * the path (as mediaResponse reads); null when another file is at the path since, it is over `limit`, or it ends early.
 */
async function readChecked(file: string, named: FileIdentity, limit: number, options: ImageFileOptions): Promise<Uint8Array | null> {
  let handle: MediaFile
  try {
    handle = await (options.open ?? ((path: string) => open(path, 'r')))(file)
  } catch {
    return null
  }
  try {
    const opened = await handle.stat({ bigint: true })
    if (opened.dev !== named.dev || opened.ino !== named.ino || Number(opened.size) > limit) return null
    const body = new Uint8Array(Number(opened.size))
    for (let done = 0; done < body.length; ) {
      const { bytesRead } = await handle.read(body, done, body.length - done, done)
      if (bytesRead === 0) return null
      done += bytesRead
    }
    return body
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/**
 * The whole of a picture a name stands for in a store, for this Machine to make a copy of (worfy-mobile ticket 27): found
 * and checked as for its own window (findImageFile), read from one descriptor (readChecked). `mtimeMs` as fs.stat gives it.
 */
export async function readImageFile(store: ImageStore, name: string, options: Pick<ImageFileOptions, 'open'> = {}): Promise<{ bytes: Uint8Array; mtimeMs: number } | 'missing' | 'too-large'> {
  const found = await findImageFile(store, name)
  if (typeof found === 'string') return found
  try {
    const named = await lstat(found.path, { bigint: true })
    const bytes = await readChecked(found.path, named, store.limit, options)
    return bytes === null ? 'missing' : { bytes, mtimeMs: Number(named.mtimeNs) / 1e6 }
  } catch {
    return 'missing'
  }
}

/**
 * The protocol's request handler; Electron gives it to protocol.handle, tests call it directly.
 * `locate` finds the stores of this Machine; `linked`, the second source, the images of Linked
 * machines (an address with a machine label). Without it such an address is a 404.
 */
export function createImageHandler(locate: ImageStoreLocator, options: ImageFileOptions = {}, linked?: LinkedImageSource): (request: ImageRequest) => Promise<Response> {
  const copies = renditions(options.resize ?? appPictureResizer)
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { ...IMAGE_HEADERS, Allow: 'GET, HEAD' } })
    }
    const address = parseImageUrl(request.url)
    if (address === null) return notFound()
    const host = parseImageHost(address.host)
    // A file of a Result of a Linked machine (worfy-results ticket 13); there is no such store on this Machine.
    if (host.store === RESULT_FILES_STORE) return host.machineLabel === null ? notFound() : linkedResultResponse(request, address.name, host.machineLabel, linked)
    // An image of a Linked machine is in that Machine's data folder: it comes over the link.
    if (host.machineLabel !== null) return linkedResponse(request.method, { machineLabel: host.machineLabel, store: host.store, name: address.name }, linked)
    let store: ImageStore | null
    try {
      store = await locate(host.store)
    } catch {
      return notFound()
    }
    if (store === null) return notFound()
    // A copy no wider than the width: of any picture the store serves (an Evidence `.jpeg` too), for a GET (the head of
    // the file); a clip is served as without a width.
    const asked = nativePath.extname(address.name).toLowerCase()
    const type = typesOf(store)[asked] ?? 'application/octet-stream'
    const width = address.width !== null && request.method === 'GET' && type.startsWith('image/') ? address.width : null
    // An address that names a commit: the file of that commit, where the store reads one (ImageStore.committed).
    if (address.commit !== null && store.committed !== undefined) {
      if (servedParts(store, address.name, options.paths ?? nativePath) === null) return notFound()
      // A file of a commit never changes: its copy is known by the commit and the name.
      const key = `${host.store}\0${address.commit}\0${address.name}\0${width}`
      const kept = width === null ? null : copies.kept(key)
      if (kept !== null) return renditionResponse(kept, true)
      let file: CommittedFile | null
      try {
        file = await store.committed(address.commit, address.name)
      } catch {
        return notFound()
      }
      if (file !== null && width !== null && typeof file !== 'string' && file.bytes.byteLength <= store.limit) {
        const { bytes } = file
        return renditionResponse(await copies.make(key, width, type, async () => bytes), true)
      }
      if (file !== null) return committedResponse(request.method, asked, store, file, request.headers?.get('range'))
    }
    const found = await findImageFile(store, address.name, options)
    // Only a `media` store tells a file over its limit; for the others it is not there, as before.
    if (found === 'too-large' && store.media) return tooLargeMedia(store.limit)
    if (typeof found === 'string') return notFound()
    const file = found.path
    if (width !== null) {
      // A file on the disk is known by its device, inode, size and time of change: another file at the path, or this
      // one written again, is another copy. Its bytes are read only for a copy not made yet.
      let named: Awaited<ReturnType<NonNullable<ImageFileOptions['lstat']>>>
      try {
        named = await (options.lstat ?? lstat)(file, { bigint: true })
      } catch {
        return notFound()
      }
      const key = `${named.dev}\0${named.ino}\0${named.size ?? ''}\0${named.mtimeNs ?? ''}\0${width}`
      // Kept by the window only at the version of the file (`?v=`): the name alone does not pin its bytes.
      return renditionResponse(await copies.make(key, width, type, () => readChecked(file, named, store.limit, options)), address.version !== null)
    }
    const extension = nativePath.extname(file).toLowerCase()
    if (store.media) return mediaResponse(request.method, extension, file, store.limit, request.headers?.get('range'), options)
    if (request.method === 'HEAD') return imageResponse('HEAD', extension, new Uint8Array())
    let body: Uint8Array
    try {
      body = await (options.read ?? readFile)(file)
    } catch {
      return notFound()
    }
    return imageResponse(request.method, extension, body)
  }
}

/** What the window's <img> could not tell: why the handler does not serve an address (images.status). */
export async function imageStatus(handler: (request: ImageRequest) => Promise<Response>, url: string): Promise<ImageStatus> {
  const { status } = await handler({ url, method: 'HEAD' })
  if (status === 200) return 'ok'
  if (status === 413) return 'too-large'
  if (status === 502) return 'unreachable'
  return 'missing'
}

/**
 * Whether the file on the disk is another one than the file of the commit `url` names (images.differsOnDisk): both read
 * as the window gets them, and compared by their bytes. False when there is nothing to tell apart: a commit without the
 * file, no file on the disk, an address without a commit (one file twice). A file on the disk over the limit is another
 * one: that of the commit was served.
 */
export async function differsOnDisk(handler: (request: ImageRequest) => Promise<Response>, url: string): Promise<boolean> {
  const disk = new URL(url)
  disk.searchParams.delete(EVIDENCE_COMMIT_PARAM)
  const [shown, there] = await Promise.all([url, disk.href].map((each) => handler({ url: each, method: 'GET' })))
  if (shown!.status !== 200) return false
  if (there!.status !== 200) return there!.status === 413
  return !Buffer.from(await shown!.arrayBuffer()).equals(Buffer.from(await there!.arrayBuffer()))
}

/**
 * Serves the protocol: the stores of this Machine from `locate`, the images of Linked machines from
 * the app's link (src/main/images/remote.ts). Runs once, after the app is ready, before the first window.
 */
export function installImageProtocol(locate: ImageStoreLocator): void {
  // e2e runs only (the fake agent, test/e2e/launch-env.ts): who made the copies, so a test sees the hidden renderer make one.
  if (process.env.WORFY_AGENT === 'fake') (globalThis as { worfyPictureCopies?: () => Record<CopyOutcome, number> }).worfyPictureCopies = () => appCopyOutcomes.counts()
  // Labelled for the watchdog of the main thread: a cold resize of a large picture is a block of `protocol:images`.
  protocol.handle(IMAGE_SCHEME, labelled(IMAGE_PROTOCOL_LABEL, createImageHandler(locate, {}, appLinkedImageSource)))
}
