// The pictures of the Cards (worfy-results ticket 07; ADR-0121, the webview way): while a Card's tile is on screen and the window
// is shown, the window draws a temporary <webview> of the Card's page in the tile and main takes its picture, one at a
// time. main serves the page, watches it load, waits 1.5 s of quiet (6 s at most from the start), captures the guest's
// own surface — menus, toasts and tooltips over the tile are the window's, not the guest's — and keeps the PNG in
// `<Project data folder>/card-pictures/` (ADR-0005), whence the worfy-image:// store `card-pictures-<project label>`
// serves it to this Machine's window only (src/main/images/stores.ts). Nothing goes into a repository.
//
// The page has less than the Card on the Canvas (spec Q58; ADR-0121, the rights of the snapshot page), whoever draws it:
// - no network, after a navigation inside the Card too: the snapshot CSP (src/main/cards/protocol.ts) and the
//   session's own request filter, which lets through only worfy-card:, data: and about: (snapshotRequestAllowed);
// - its Card API answers from the page itself (snapshotCardRuntime): data.get and workflow.get answer, data.set answers
//   success and writes nothing, ask answers «canceled» with no dialog;
// - localStorage and IndexedDB on SNAPSHOT_PARTITION, a partition in memory that the Canvas never uses, cleared before
//   and after every picture: they live until the picture ends;
// - no window (window.open is denied), no dialog (`disableDialogs`, and no allow-modals in the CSP sandbox), no
//   download (cancelled, and no allow-downloads), no permission; navigation only inside the Card's own host;
// - no focus and no mouse: the page is a WebContents of its own, so its focus() stays inside it, and the tile that holds
//   it is inert and lets no pointer through (src/renderer/project-panel/CardSnapshot.tsx).
// A guest of this partition is no Browser: no CDP, no MCP, no Browser profile (ADR-0078 item 3, as amended).
//
// Taken again when the Card's files or its data change (a new stamp, cardPictureStamp) or worfy's theme changes (each
// theme has its own picture). Two failures in a row for the same files: the tile stays drawn until the files change.
// The failures are counted in memory: a restart tries twice more.
//
// The picture of an HTML prototype of a Product Session topic (worfy-results ticket 08) is taken the same way, one at a
// time with the Cards', from a page of 1280×800 that gets even less: its own scheme, which serves only the `.html` files
// of its topic folder, no API and no storage (src/main/results/prototype-pages.ts). Its version is when its file last
// changed; it is kept in the same folder, under the key of its topic and file (prototypePictureKey).
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { CARD_PICTURE_FILE_PATTERN, CARD_PICTURES_DIR, cardPictureName, PICTURE_STAMP_PATTERN, PICTURE_THEMES, type PictureTheme } from '../../shared/images'
import type { ResultImage } from '../../shared/results/result'
import { prototypeResultId } from '../../shared/results/rules'
import { SNAPSHOT_PARTITION } from '../browser/attach-policy'
import { CARD_DATA_DIR } from '../cards/data'
import { cardUrl, createSnapshotCardHandler, CARD_SCHEME, parseCardUrl, projectLabel, snapshotCardRuntime, type SnapshotCardPage } from '../cards/protocol'
import { createPrototypeHandler, PROTOTYPE_PAGE_SIZE, PROTOTYPE_SCHEME, prototypeNavigationAllowed, prototypeUrl, resolvePrototypeFile, type SnapshotPrototypePage } from './prototype-pages'

export type PictureImage = Extract<ResultImage, { status: 'picture' }>

/** The folder of the Card pictures, inside a Project's data folder (src/shared/images.ts). */
export { CARD_PICTURES_DIR }
/** How long the page must be quiet — loaded, no new load started — before its picture is taken. */
export const SNAPSHOT_SETTLE_MS = 1500
/** The most a page lives, from the window's start to its picture; a page that has not given one by then is a failure. */
export const SNAPSHOT_LIMIT_MS = 6000
/** The part of the limit kept for the capture itself: past `limit - reserve` the picture is taken, quiet or not. */
export const SNAPSHOT_CAPTURE_RESERVE_MS = 500
/** How long a page whose picture is over may take to go before the next one may start; then its renderer is stopped. */
export const SNAPSHOT_RELEASE_MS = 1000
/**
 * The least time between two pictures of the same files in the same theme when only the Card's data changed: a Card
 * that writes its data every second is taken again at most this often, and shows its last picture meanwhile.
 */
export const PICTURE_RETAKE_MS = 30_000
/** Failures in a row, for the same files, after which the tile stays drawn until the files change. */
export const SNAPSHOT_FAILURES = 2
/** The size of a Card's page when no Node of the Canvas shows the Card: that of a new Card Node (CARD_SIZE). */
export const CARD_PAGE_SIZE = { width: 360, height: 280 } as const

/**
 * A request of the snapshot page that may go: the files of the scheme of the picture under way — a Card's, or a
 * prototype's — data: and about:blank; nothing on the network.
 */
export function snapshotRequestAllowed(url: string, scheme: typeof CARD_SCHEME | typeof PROTOTYPE_SCHEME = CARD_SCHEME): boolean {
  return url.startsWith(`${scheme}:`) || url.startsWith('data:') || url.startsWith('about:')
}

/** The key the pictures of prototype `file` of `topic` are kept under (PROTOTYPE_PICTURE_KEY_PATTERN, src/shared/images.ts). */
export function prototypePictureKey(topic: string, file: string): string {
  return `prototype_${createHash('sha256').update(`${topic}/${file}`).digest('hex').slice(0, 16)}`
}

/** The Result id of a prototype (src/shared/results/rules.ts, the one assembleResults gives): the key `images` answers its picture by. */
export { prototypeResultId }

/** Whether the snapshot page of the Card at `host` may go to `url`: only to its own files (the same worfy-card host). */
export function snapshotNavigationAllowed(host: string, url: string): boolean {
  const target = parseCardUrl(url)
  return target !== null && target.machineLabel === undefined && `${target.cardId}.${target.projectLabel}` === host
}

const hex8 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

/** The version of a Card its picture shows: 8 hex digits of when its files last changed, 8 of when its data did. */
export function cardPictureStamp(changedAt: number, dataChangedAt: number | null): string {
  return hex8(String(changedAt)) + hex8(dataChangedAt === null ? 'none' : String(dataChangedAt))
}

/** The files part of a stamp: the failures are counted by it, so a change of the data alone does not try again. */
const filesPart = (stamp: string): string => stamp.slice(0, 8)

/** The proxy of the snapshot session: the discard port of this machine, where nothing answers a SOCKS client. */
const DEAD_PROXY = 'socks5://127.0.0.1:9'

/**
 * The kept picture of Card `cardId` in `theme` among `names` that shows the files of `stamp`: of `stamp` itself, else of
 * the same files with older data; null when none. A new picture deletes the older ones (keep), so there is one at most.
 */
function keptOfFiles(names: readonly string[], cardId: string, stamp: string, theme: PictureTheme): string | null {
  const exact = cardPictureName(cardId, stamp, theme)
  if (names.includes(exact)) return exact
  return (
    names.find((name) => {
      const match = CARD_PICTURE_FILE_PATTERN.exec(name)
      return match !== null && match[1] === cardId && match[3] === theme && filesPart(match[2]!) === filesPart(stamp)
    }) ?? null
  )
}

/**
 * Sets `prefers-color-scheme` of the snapshot page to the theme of its picture. The page would follow the system
 * theme otherwise — and a DevTools client's emulation over it — and a dark picture could be drawn light. A page
 * another debugger holds keeps the system's scheme; capture checks worfy's theme again all the same. The prototype
 * viewer (prototype-viewer.ts) sets its page's scheme the same way, to worfy's theme.
 */
export function drawIn(guest: Pick<SnapshotGuest, 'debugger'>, theme: PictureTheme): void {
  try {
    if (!guest.debugger.isAttached()) guest.debugger.attach('1.3')
    guest.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }).catch(() => undefined)
  } catch {
    // Attached elsewhere, or gone meanwhile.
  }
}

/** The part of Electron's Session the snapshot partition needs. */
export interface SnapshotSession {
  setPermissionRequestHandler(handler: (contents: unknown, permission: string, callback: (granted: boolean) => void) => void): void
  setPermissionCheckHandler(handler: () => boolean): void
  webRequest: { onBeforeRequest(listener: (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void): void }
  on(event: 'will-download', listener: (event: unknown, item: { cancel(): void }) => void): void
  protocol: { handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void }
  clearStorageData(): Promise<void>
  setProxy(config: { proxyRules: string; proxyBypassRules: string }): Promise<void>
}

/** A picture as Electron's capturePage gives it. */
export interface CapturedPicture {
  isEmpty(): boolean
  toPNG(): Uint8Array
}

/** The part of Electron's WebContents (the guest of the snapshot <webview>) used here. */
export interface SnapshotGuest {
  readonly session: unknown
  isDestroyed(): boolean
  capturePage(): Promise<CapturedPicture>
  setWindowOpenHandler(handler: () => { action: 'deny' }): void
  setAudioMuted(muted: boolean): void
  setWebRTCIPHandlingPolicy(policy: 'disable_non_proxied_udp'): void
  /** Main's own DevTools client of the page: it sets the page's colour scheme (drawIn). */
  readonly debugger: {
    isAttached(): boolean
    attach(protocolVersion?: string): void
    sendCommand(method: string, params?: object): Promise<unknown>
  }
  forcefullyCrashRenderer(): void
  on(event: 'will-frame-navigate' | 'will-navigate', listener: (details: { url: string; preventDefault(): void }) => void): void
  on(event: 'did-start-loading' | 'did-stop-loading' | 'dom-ready' | 'destroyed', listener: () => void): void
}

/** What a picture needs of the app; tests give their own. */
export interface CardPicturesDeps {
  /** The data folder of a Project and the folder of its Cards; throws for a Project not in the list. */
  folders(projectId: string): { dataDir: string; cardsDir: string }
  /** The size of the Node that shows the Card on the Canvas; null when none does. */
  nodeSize(projectId: string, cardId: string): { width: number; height: number } | null
  /** The Card's data as data.get answers it on the Canvas. */
  cardData(projectId: string, cardId: string): unknown
  /** The workflow as workflow.get answers it on the Canvas. */
  workflow(projectId: string): Promise<unknown>
  /** When the Card's files last changed; null for a Card that is gone. */
  changedAt(projectId: string, cardId: string): Promise<number | null>
  /** worfy's theme now: the one the page is drawn in. */
  theme(): PictureTheme
  /** The session of SNAPSHOT_PARTITION. */
  session(): SnapshotSession
  /**
   * The folder of a Product Session topic of the Project, where its prototypes lie (prototypeTopicFolder,
   * src/main/product/topic.ts); null when there is none to read. Without it no prototype's picture is taken.
   */
  prototypeTopic?(projectId: string, topic: string): Promise<string | null>
  timing?: Partial<SnapshotTiming>
}

export interface SnapshotTiming {
  settleMs: number
  limitMs: number
  reserveMs: number
  releaseMs: number
  retakeMs: number
  now: () => number
}

/** The times the app runs on. */
export const SNAPSHOT_TIMING: Readonly<SnapshotTiming> = {
  settleMs: SNAPSHOT_SETTLE_MS,
  limitMs: SNAPSHOT_LIMIT_MS,
  reserveMs: SNAPSHOT_CAPTURE_RESERVE_MS,
  releaseMs: SNAPSHOT_RELEASE_MS,
  retakeMs: PICTURE_RETAKE_MS,
  now: () => Date.now(),
}

/** What a picture is of: Card `cardId`, or the prototype `file` of a Product Session `topic` (ticket 08). */
export type PictureSubject = { cardId: string } | { prototype: { topic: string; file: string } }

/** What the window asks: the picture of a Card or a prototype at version `stamp` in `theme`. */
export type PictureRequest = { projectId: string; stamp: string; theme: PictureTheme } & PictureSubject

export type StartAnswer =
  | { status: 'page'; token: string; partition: string; src: string; width: number; height: number }
  | { status: 'busy' }
  | { status: 'skip' }
  | { status: 'later'; afterMs: number }

/** One picture under way. */
interface Job {
  projectId: string
  /** What its pictures are kept under: the Card id, or the prototype's key (prototypePictureKey). */
  key: string
  stamp: string
  theme: PictureTheme
  /** The scheme of its page: the only one the snapshot session lets through while it is under way. */
  scheme: typeof CARD_SCHEME | typeof PROTOTYPE_SCHEME
  token: string
  src: string
  /** The Card page the worfy-card handler serves; null for a prototype. */
  card: SnapshotCardPage | null
  /** The topic the worfy-prototype handler serves; null for a Card. */
  prototype: SnapshotPrototypePage | null
  startedAt: number
  guest: SnapshotGuest | null
  ended: boolean
  taken: Promise<boolean>
  end: (taken: boolean, failed: boolean) => void
}

/** The Cards of a Project the list asks about: their id, when their files changed, when their data did. */
export interface CardVersion {
  cardId: string
  changedAt: number
  dataChangedAt: number | null
}

/** The prototypes of a Project the list asks about: their topic, their file and when it last changed. */
export interface PrototypeVersion {
  topic: string
  file: string
  mtimeMs: number
}

/** The version of a prototype its picture shows: when its file last changed; it has no data. */
export const prototypePictureStamp = (mtimeMs: number): string => cardPictureStamp(mtimeMs, null)

export class CardPictures {
  private readonly timing: SnapshotTiming
  private job: Job | null = null
  private guarded = false
  /** Failures in a row, by `<project>/<card>@<files part of the stamp>`. */
  private readonly failures = new Map<string, number>()
  private readonly listeners = new Set<(projectId: string) => void>()
  /** The timers of each picture, cleared when it ends. */
  private readonly timers = new WeakMap<Job, ReturnType<typeof setTimeout>[]>()
  private readonly paths: typeof nativePath

  constructor(
    private readonly deps: CardPicturesDeps,
    paths: typeof nativePath = nativePath,
  ) {
    this.timing = { ...SNAPSHOT_TIMING, ...deps.timing }
    this.paths = paths
  }

  /** Tells `listener` the Project whose pictures changed: one kept, or a Card that gave up. */
  onChange(listener: (projectId: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(projectId: string): void {
    for (const listener of [...this.listeners]) listener(projectId)
  }

  private failureKey(job: Pick<Job, 'projectId' | 'key' | 'stamp'>): string {
    return `${job.projectId}/${job.key}@${filesPart(job.stamp)}`
  }

  /** The folder of a Project's Card pictures. */
  dir(projectId: string): string {
    return this.paths.join(this.deps.folders(projectId).dataDir, CARD_PICTURES_DIR)
  }

  /** When the Card's data last changed; null when it has none. */
  async dataChangedAt(projectId: string, cardId: string): Promise<number | null> {
    const file = this.paths.join(this.deps.folders(projectId).dataDir, CARD_DATA_DIR, `${cardId}.json`)
    return (await lstat(file).catch(() => null))?.mtimeMs ?? null
  }

  /**
   * The picture of each Card of the list: the version it must show and the files kept of that Card's files — of this
   * version, or of older data while the picture of the new data is not taken yet. Pictures of a Card not in the list —
   * gone, or in the trash — are deleted: they go with their Card. The same for each prototype of the list, by its
   * Result id (prototypeResultId): the version of its file, and the picture kept of it; the pictures of a prototype not
   * in the list go too.
   */
  async images(projectId: string, cards: readonly CardVersion[], prototypes: readonly PrototypeVersion[] = []): Promise<Map<string, PictureImage>> {
    const dir = this.dir(projectId)
    const names = await readdir(dir).catch(() => [] as string[])
    const images = new Map<string, PictureImage>()
    const keys = new Set<string>()
    const imageOf = (key: string, stamp: string): PictureImage => {
      keys.add(key)
      const kept = (theme: PictureTheme): string | null => keptOfFiles(names, key, stamp, theme)
      return { status: 'picture', stamp, light: kept('light'), dark: kept('dark'), gaveUp: this.gaveUp(projectId, key, stamp) }
    }
    for (const card of cards) images.set(card.cardId, imageOf(card.cardId, cardPictureStamp(card.changedAt, card.dataChangedAt)))
    for (const prototype of prototypes) {
      images.set(prototypeResultId(prototype.topic, prototype.file), imageOf(prototypePictureKey(prototype.topic, prototype.file), prototypePictureStamp(prototype.mtimeMs)))
    }
    const stale = [...names].filter((name) => {
      const match = CARD_PICTURE_FILE_PATTERN.exec(name)
      return match !== null && !keys.has(match[1]!)
    })
    // A Card that is gone takes its pictures along; a Card the list does not hold right now is taken again if it comes back.
    await Promise.all(stale.map((name) => unlink(this.paths.join(dir, name)).catch(() => undefined)))
    return images
  }

  private gaveUp(projectId: string, cardId: string, stamp: string): boolean {
    return (this.failures.get(`${projectId}/${cardId}@${filesPart(stamp)}`) ?? 0) >= SNAPSHOT_FAILURES
  }

  /** The address of the page main waits to see attach; null while it waits for none. */
  expectedSrc(): string | null {
    const job = this.job
    return job === null || job.ended || job.guest !== null ? null : job.src
  }

  /**
   * Starts the picture the window asks for: `skip` when there is none to take — the window is not on screen, the theme
   * or the version is not the one main sees now, the Card or the prototype gave up or its picture is kept, the prototype
   * is no file of its topic folder to serve — `busy` while another is under way, `later` while the picture of the same
   * files with older data is younger than PICTURE_RETAKE_MS (ask again after `afterMs`), `page` with the address of the
   * page otherwise: a Card's at the size of its Node, a prototype's at 1280×800.
   */
  async start(request: PictureRequest, shown: boolean): Promise<StartAnswer> {
    if (!shown || !PICTURE_STAMP_PATTERN.test(request.stamp) || !PICTURE_THEMES.includes(request.theme) || request.theme !== this.deps.theme()) return { status: 'skip' }
    if (this.job !== null) return { status: 'busy' }
    const label = projectLabel(request.projectId)
    if (label === null) return { status: 'skip' }
    const prototype = 'prototype' in request ? request.prototype : null
    const cardId = 'cardId' in request ? request.cardId : ''
    const src = prototype === null ? cardUrl(request.projectId, cardId) : prototypeUrl(request.projectId, prototype.topic, prototype.file)
    if (src === null) return { status: 'skip' }
    let resolveTaken: (taken: boolean) => void = () => undefined
    const job: Job = {
      projectId: request.projectId,
      key: prototype === null ? cardId : prototypePictureKey(prototype.topic, prototype.file),
      stamp: request.stamp,
      theme: request.theme,
      scheme: prototype === null ? CARD_SCHEME : PROTOTYPE_SCHEME,
      token: randomUUID(),
      src,
      card: prototype === null ? { cardId, projectLabel: label, cardsDir: '', runtime: '' } : null,
      prototype: prototype === null ? null : { projectLabel: label, topic: prototype.topic, topicDir: '' },
      startedAt: this.timing.now(),
      guest: null,
      ended: false,
      taken: new Promise<boolean>((resolve) => (resolveTaken = resolve)),
      end: () => undefined,
    }
    const what = prototype === null ? `Card ${cardId}` : `prototype ${prototype.topic}/${prototype.file}`
    // Taken now: a second call that comes while this one reads is `busy`.
    this.job = job
    try {
      const stamp = prototype === null ? await this.cardStamp(request.projectId, cardId) : await this.prototypeStamp(job, prototype.file)
      const dir = this.dir(request.projectId)
      // Only the files part must be the one main sees: a window a list behind on the data alone (a Card that writes its
      // data often) gets the page all the same, and the picture is of the version main sees now.
      if (stamp === null || filesPart(stamp) !== filesPart(request.stamp)) {
        this.job = null
        return { status: 'skip' }
      }
      job.stamp = stamp
      const kept = keptOfFiles(await readdir(dir).catch(() => [] as string[]), job.key, stamp, request.theme)
      if (kept === cardPictureName(job.key, stamp, request.theme) || this.gaveUp(request.projectId, job.key, stamp)) {
        this.job = null
        return { status: 'skip' }
      }
      // Only the data changed since the kept picture: taken again no sooner than PICTURE_RETAKE_MS after it.
      if (kept !== null) {
        const keptAt = (await lstat(this.paths.join(dir, kept)).catch(() => null))?.mtimeMs ?? 0
        // At most the whole interval: a file time a little ahead of the clock does not make it longer.
        const afterMs = Math.min(this.timing.retakeMs, Math.ceil(keptAt + this.timing.retakeMs - this.timing.now()))
        if (afterMs > 0) {
          this.job = null
          return { status: 'later', afterMs }
        }
      }
      const session = this.guardSession()
      await session.clearStorageData()
      // A Card's page answers its API by itself; a prototype's has none.
      if (job.card !== null) {
        const { cardsDir } = this.deps.folders(request.projectId)
        job.card = { ...job.card, cardsDir, runtime: snapshotCardRuntime(this.deps.cardData(request.projectId, cardId), await this.deps.workflow(request.projectId)) }
      }
    } catch (error) {
      console.warn(`[results] the picture of ${what} could not start`, error)
      this.job = null
      return { status: 'skip' }
    }
    const size = prototype === null ? (this.deps.nodeSize(request.projectId, cardId) ?? CARD_PAGE_SIZE) : PROTOTYPE_PAGE_SIZE
    const timers: ReturnType<typeof setTimeout>[] = []
    job.end = (taken, failed) => {
      if (job.ended) return
      job.ended = true
      for (const timer of timers) clearTimeout(timer)
      if (failed) {
        const key = this.failureKey(job)
        this.failures.set(key, (this.failures.get(key) ?? 0) + 1)
      }
      resolveTaken(taken)
      void this.deps
        .session()
        .clearStorageData()
        .catch(() => undefined)
      // A picture kept is told by capture(), whether its page is still there or not.
      if (failed) this.changed(job.projectId)
      this.release(job)
    }
    // A page that never attaches — the tile left the screen first — ends at the limit, and is no failure of the Card.
    const unattached = setTimeout(() => {
      if (job.guest === null) job.end(false, false)
    }, this.timing.limitMs)
    unattached.unref?.()
    timers.push(unattached)
    this.timers.set(job, timers)
    return { status: 'page', token: job.token, partition: SNAPSHOT_PARTITION, src: job.src, width: Math.round(size.width), height: Math.round(size.height) }
  }

  /** The version of the Card main sees now: its files and its data; null for a Card that is gone. */
  private async cardStamp(projectId: string, cardId: string): Promise<string | null> {
    // Throws for a Project not in the list, before anything of it is read: the picture is then skipped.
    this.deps.folders(projectId)
    const changedAt = await this.deps.changedAt(projectId, cardId)
    return changedAt === null ? null : cardPictureStamp(changedAt, await this.dataChangedAt(projectId, cardId))
  }

  /**
   * The version of the prototype of `job` main sees now: when its file last changed, read without following a link, as
   * the list reads it (sources.ts). Null — no picture — when the topic has no folder to read, or the file is no prototype
   * the page could be served (resolvePrototypeFile). Puts the topic's folder on the job.
   */
  private async prototypeStamp(job: Job, file: string): Promise<string | null> {
    const page = job.prototype
    const topicDir = page === null ? null : ((await this.deps.prototypeTopic?.(job.projectId, page.topic)) ?? null)
    if (page === null || topicDir === null || (await resolvePrototypeFile(topicDir, file)) === null) return null
    const stats = await lstat(this.paths.join(topicDir, file)).catch(() => null)
    if (stats === null || !stats.isFile()) return null
    job.prototype = { ...page, topicDir }
    return prototypePictureStamp(stats.mtimeMs)
  }

  /** Answers once the picture of `token` is taken and kept, or not; false at once for a token of no picture under way. */
  wait(token: string): Promise<boolean> {
    const job = this.job
    return job !== null && job.token === token ? job.taken : Promise.resolve(false)
  }

  /** The page the snapshot session serves now: the Card of the picture under way, null between pictures and for a prototype. */
  page(): SnapshotCardPage | null {
    const job = this.job
    return job === null || job.ended ? null : job.card
  }

  /** The topic whose prototypes the snapshot session serves now: that of the prototype under way, null otherwise. */
  prototypePage(): SnapshotPrototypePage | null {
    const job = this.job
    return job === null || job.ended ? null : job.prototype
  }

  /**
   * A guest web contents was made. True when it is on the snapshot session: it is then guarded here — no window, no
   * navigation off the Card's host, no sound — and, when it is the page of the picture under way, watched until the
   * picture is taken. Its embedder's rules for a Browser do not apply to it.
   */
  guestCreated(guest: SnapshotGuest): boolean {
    if (guest.session !== this.deps.session()) return false
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setAudioMuted(true)
    // WebRTC is seen neither by the CSP nor by the request filter: no UDP but through a proxy, and the page has none.
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const job = this.job
    // A Card's page stays on its own host; a prototype's on its own topic.
    const allowed = (url: string): boolean => {
      if (job?.card) return snapshotNavigationAllowed(`${job.card.cardId}.${job.card.projectLabel}`, url)
      if (job?.prototype) return prototypeNavigationAllowed(job.prototype, url)
      return false
    }
    const stay = (details: { url: string; preventDefault(): void }): void => {
      if (!allowed(details.url)) details.preventDefault()
    }
    guest.on('will-frame-navigate', stay)
    guest.on('will-navigate', stay)
    if (job === null || job.ended || job.guest !== null) {
      // Not the page main waits for: it shows nothing and is stopped.
      guest.forcefullyCrashRenderer()
      return true
    }
    job.guest = guest
    drawIn(guest, job.theme)
    // Again once the document is there: an emulation another DevTools client applies when the page starts (Playwright
    // pins the light scheme in the e2e) would otherwise outlast this one.
    guest.on('dom-ready', () => drawIn(guest, job.theme))
    this.watch(job, guest)
    return true
  }

  /** Waits for the page to load and to be quiet, then takes its picture; ends the picture at the limit at the latest. */
  private watch(job: Job, guest: SnapshotGuest): void {
    const { settleMs, limitMs, reserveMs, now } = this.timing
    const timers = this.timers.get(job) ?? []
    const deadline = job.startedAt + limitMs
    let loaded = false
    let quiet: ReturnType<typeof setTimeout> | null = null
    let capturing = false
    const capture = (): void => {
      if (capturing || job.ended) return
      capturing = true
      void this.capture(job, guest, deadline)
    }
    // A load that starts — a navigation inside the Card — ends the quiet; the wait starts again when it stops.
    guest.on('did-start-loading', () => {
      if (quiet !== null) clearTimeout(quiet)
      quiet = null
    })
    guest.on('did-stop-loading', () => {
      loaded = true
      if (quiet !== null) clearTimeout(quiet)
      quiet = setTimeout(capture, Math.max(0, Math.min(settleMs, deadline - reserveMs - now())))
      timers.push(quiet)
    })
    guest.on('destroyed', () => {
      // The tile left the screen, or the window removed the page: no failure of the Card, unless the picture was due.
      if (!job.ended) job.end(false, false)
    })
    const last = setTimeout(
      () => {
        if (loaded) capture()
        else job.end(false, true)
      },
      Math.max(0, deadline - reserveMs - now()),
    )
    timers.push(last)
  }

  /** Takes the guest's picture, by the deadline at the latest, and keeps it; a failure when none comes or it is empty. */
  private async capture(job: Job, guest: SnapshotGuest, deadline: number): Promise<void> {
    let picture: CapturedPicture | null
    try {
      const late = new Promise<null>((resolve) => {
        const timer = setTimeout(() => resolve(null), Math.max(0, deadline - this.timing.now()))
        timer.unref?.()
      })
      picture = guest.isDestroyed() ? null : await Promise.race([guest.capturePage(), late])
    } catch {
      picture = null
    }
    if (job.ended) return
    // worfy's theme changed while the page was drawn: the picture is not of `job.theme`, and the Card did not fail.
    if (this.deps.theme() !== job.theme) {
      job.end(false, false)
      return
    }
    if (picture === null || picture.isEmpty()) {
      job.end(false, true)
      return
    }
    try {
      await this.keep(job, picture.toPNG())
    } catch (error) {
      console.warn(`[results] the picture of ${job.key} could not be kept`, error)
      job.end(false, true)
      return
    }
    // The tile may have left the screen while the file was written: the job has ended then, but the picture is there.
    this.failures.delete(this.failureKey(job))
    job.end(true, false)
    this.changed(job.projectId)
  }

  /** Writes the picture of the job, then deletes the Card's older pictures of the same theme. */
  private async keep(job: Job, png: Uint8Array): Promise<void> {
    const dir = this.dir(job.projectId)
    await mkdir(dir, { recursive: true })
    const name = cardPictureName(job.key, job.stamp, job.theme)
    const partial = this.paths.join(dir, `.${name}.${job.token}.partial`)
    await writeFile(partial, png)
    await rename(partial, this.paths.join(dir, name))
    const older = (await readdir(dir).catch(() => [] as string[])).filter((each) => {
      const match = CARD_PICTURE_FILE_PATTERN.exec(each)
      return each !== name && match !== null && match[1] === job.key && match[3] === job.theme
    })
    await Promise.all(older.map((each) => unlink(this.paths.join(dir, each)).catch(() => undefined)))
  }

  /** Frees the slot once the page is gone, or after SNAPSHOT_RELEASE_MS, stopping a page that is still there. */
  private release(job: Job): void {
    const free = (): void => {
      if (this.job === job) this.job = null
    }
    const guest = job.guest
    if (guest === null || guest.isDestroyed()) {
      free()
      return
    }
    guest.on('destroyed', free)
    const timer = setTimeout(() => {
      if (!guest.isDestroyed()) {
        try {
          guest.forcefullyCrashRenderer()
        } catch {
          // Gone meanwhile.
        }
      }
      free()
    }, this.timing.releaseMs)
    timer.unref?.()
  }

  /**
   * The walls of the snapshot session, put up once: no permission, no request off the page's own scheme — that of the
   * picture under way — no download, its own worfy-prototype and worfy-card handlers.
   */
  private guardSession(): SnapshotSession {
    const session = this.deps.session()
    if (this.guarded) return session
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    // Between pictures nothing is served; the Card scheme then, as before a prototype was ever taken.
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !snapshotRequestAllowed(details.url, this.job?.scheme ?? CARD_SCHEME) }))
    session.on('will-download', (_event, item) => item.cancel())
    // A proxy that answers nothing, for loopback too: WebRTC, which may only go through a proxy (guestCreated), and a
    // preconnect reach no host the Card chooses. The Card's own files are served by the handler, never through it.
    void session.setProxy({ proxyRules: DEAD_PROXY, proxyBypassRules: '<-loopback>' }).catch(() => undefined)
    session.protocol.handle(PROTOTYPE_SCHEME, createPrototypeHandler(() => this.prototypePage(), { paths: this.paths }))
    session.protocol.handle(CARD_SCHEME, createSnapshotCardHandler(() => this.page()))
    this.guarded = true
    return session
  }
}

let installed: CardPictures | null = null

/** Makes `pictures` the app's: the one the window's <webview> rules ask (installWebPolicy, src/main/window.ts). */
export function installCardPictures(pictures: CardPictures): void {
  installed = pictures
}

/** The app's pictures of the Cards; null before src/main/ipc/results.ts made them. */
export function installedCardPictures(): CardPictures | null {
  return installed
}
