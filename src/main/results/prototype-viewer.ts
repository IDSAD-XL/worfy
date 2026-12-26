// The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): an HTML prototype of a Product
// Session topic opens inside worfy, in a Dialog over the window that holds a <webview> of its page
// (src/renderer/results/PrototypeViewer.tsx). main serves the page and keeps its walls — those of the snapshot page of
// a picture (ADR-0121, the rights of the snapshot page), with the network over https as a Card on the Canvas has it:
// - the page: the worfy-prototype handler of prototype-pages.ts on a session of its own, VIEWER_PARTITION in memory,
//   serving only the prototype a window has open, under PROTOTYPE_VIEWER_CSP — scripts, no storage (an opaque origin),
//   `connect-src https:`; no runtime and no preload, so no window.worfy;
// - the session lets through only the prototype scheme, data:, about: and https:; downloads are cancelled; every
//   permission request and check is refused;
// - the guest attaches only on VIEWER_PARTITION, at the address of the prototype its window opens, with dialogs off
//   (viewerAttachRefusal, installWebPolicy of src/main/window.ts); it opens no window, never leaves the prototype's
//   address (an anchor inside the page stays), and sends no UDP but through a proxy (WebRTC);
// - Esc pressed with the focus inside the page closes the viewer: the guest is a web contents of its own, so the key
//   never reaches the window; main sees it first (`before-input-event`) and tells the window (`results.prototype.escape`);
// - the page's `prefers-color-scheme` is worfy's theme, and follows a change of it while the viewer is open (drawIn).
// A window may hold several viewers — one over Results and one over Library — each its own record, named by its token.
// They go with the page that opened them: a window that loads again (View ▸ Reload) or whose page crashed keeps its web
// contents, but no dialog of the old page, so its viewers are forgotten as when the window is gone (worfy-polish tickets 500, 503).
// A Linked machine's window opens a prototype of that Machine's Project here too (worfy-results ticket 13): main fetches
// it with `results.file` into a cache folder of this viewer (linked-prototypes.ts), and the same handler, CSP, walls
// and theme serve it from there; the copy goes when the viewer closes, or its window loads again, crashes or is gone.
// The Materials tab of the Epic overview opens a prototype `.html` of the Epic's materials here too (worfy-epic-overview
// ticket 08; ADR-0121, Amendment of 2026-12-09), named by its path: main reads it inside the read boundary of the `epic`
// channels (`material`, src/main/ipc/epic.ts) and serves it at an address that names its viewer, with the files of its
// folder and of the folders under it — the pictures, CSS and scripts it loads — and nothing else, under the same CSP,
// session and walls. A Linked machine's such prototype is fetched with that Machine's `epic.material` into the same cache;
// shortcut: on a Linked machine only the `.html` itself is served, not the files beside it — redo when a Linked
// machine's prototype needs its pictures and CSS, with a channel that carries a file beside it in pieces.
import { randomUUID } from 'node:crypto'
import * as nativePath from 'node:path'
import { machineLabel } from '../../shared/cards/bridge'
import type { PictureTheme } from '../../shared/images'
import { isPrototypeFile } from '../../shared/results/rules'
import { VIEWER_PARTITION } from '../browser/attach-policy'
import { onNewDocument, onPageGone, type NavigatingClient } from '../clients'
import { drawIn } from './card-pictures'
import { cachedMaterialPrototype, dropLinkedPrototype, keepLinkedPrototype, type LinkedMaterialRequest, type LinkedPrototypeRequest } from './linked-prototypes'
import {
  createMaterialPrototypeHandler,
  createPrototypeHandler,
  materialPrototypeUrl,
  parseMaterialPrototypeUrl,
  parsePrototypeUrl,
  PROTOTYPE_FILE_LIMIT_BYTES,
  PROTOTYPE_SCHEME,
  PROTOTYPE_VIEWER_CSP,
  prototypeUrl,
  resolvePrototypeFile,
  type MaterialAddress,
  type MaterialPrototype,
  type PrototypeAddress,
  type SnapshotPrototypePage,
} from './prototype-pages'

/** A request of the viewer's page that may go: its prototype's scheme, data:, about: and https:; nothing else. */
export function viewerRequestAllowed(url: string): boolean {
  return url.startsWith(`${PROTOTYPE_SCHEME}:`) || url.startsWith('data:') || url.startsWith('about:') || url.startsWith('https:')
}

/** `url` without its fragment: an anchor inside the page is the same page. */
const withoutHash = (url: string): string => {
  const at = url.indexOf('#')
  return at === -1 ? url : url.slice(0, at)
}

/** Whether the viewer's page at `src` may go to `url`: only to its own address, an anchor in it included. */
export function viewerNavigationAllowed(src: string, url: string): boolean {
  return withoutHash(url) === withoutHash(src)
}

/** Whether `input` is Esc pressed alone: the key that closes the viewer. */
export function closesViewer(input: { type: string; key: string; alt?: boolean; control?: boolean; meta?: boolean; shift?: boolean }): boolean {
  return input.type === 'keyDown' && input.key === 'Escape' && input.alt !== true && input.control !== true && input.meta !== true && input.shift !== true
}

/** The part of Electron's Session the viewer's partition needs. */
export interface ViewerSession {
  setPermissionRequestHandler(handler: (contents: unknown, permission: string, callback: (granted: boolean) => void) => void): void
  setPermissionCheckHandler(handler: () => boolean): void
  webRequest: { onBeforeRequest(listener: (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void): void }
  on(event: 'will-download', listener: (event: unknown, item: { cancel(): void }) => void): void
  protocol: { handle(scheme: string, handler: (request: Request) => Response | Promise<Response>): void }
}

/** The window that holds a viewer: its web contents, as far as the viewer needs it. */
export interface ViewerHost {
  readonly id: number
  isDestroyed(): boolean
  once(event: 'destroyed', listener: () => void): void
  /** Its navigations and the crash of its page: either leaves the viewers of the old one (onNewDocument, onPageGone of src/main/clients.ts). */
  on?: NavigatingClient['on']
  send(channel: string, ...args: unknown[]): void
}

/** What `before-input-event` hands over of a key. */
export interface ViewerInput {
  type: string
  key: string
  alt?: boolean
  control?: boolean
  meta?: boolean
  shift?: boolean
}

/** The part of Electron's WebContents (the guest of the viewer's <webview>) used here. */
export interface ViewerGuest {
  /** The window that embeds the <webview>; Electron sets it when it makes the guest. */
  readonly hostWebContents?: { readonly id: number } | null
  setWindowOpenHandler(handler: () => { action: 'deny' }): void
  setWebRTCIPHandlingPolicy(policy: 'disable_non_proxied_udp'): void
  readonly debugger: {
    isAttached(): boolean
    attach(protocolVersion?: string): void
    sendCommand(method: string, params?: object): Promise<unknown>
  }
  forcefullyCrashRenderer(): void
  on(event: 'will-frame-navigate' | 'will-navigate' | 'will-redirect', listener: (details: { url: string; preventDefault(): void }) => void): void
  on(event: 'before-input-event', listener: (event: { preventDefault(): void }, input: ViewerInput) => void): void
  on(event: 'dom-ready' | 'destroyed', listener: () => void): void
}

/** What the viewer needs of the app; tests give their own. */
export interface PrototypeViewersDeps {
  /** The session of VIEWER_PARTITION. */
  session(): ViewerSession
  /** The folder of a Product Session topic of the Project (prototypeTopicFolder); null when there is none to read. */
  topicFolder(projectId: string, topic: string): Promise<string | null>
  /** worfy's theme now: the one the page is shown in. */
  theme(): PictureTheme
  /** Calls `listener` whenever worfy's theme changes. */
  onThemeChange(listener: () => void): void
  /** Tells window `host` that Esc was pressed inside the page of its viewer `token`. */
  escape(host: ViewerHost, token: string): void
  /**
   * The prototypes of a Linked machine's Projects (worfy-results ticket 13, linked-prototypes.ts): `fetch` gives the
   * bytes of one from that Machine, or throws with the reason; `cacheDir` is the cache of this Machine's data folder
   * the copy of each open viewer is kept in. Absent — such a prototype is refused.
   */
  linked?: {
    fetch(machine: string, request: LinkedPrototypeRequest): Promise<Uint8Array>
    /**
     * The bytes of a prototype of an Epic's materials on that Machine (worfy-epic-overview ticket 08), or a throw with
     * the reason; absent — such a prototype of a Linked machine is refused.
     */
    fetchMaterial?(machine: string, request: LinkedMaterialRequest): Promise<Uint8Array>
    cacheDir(): string
  }
  /**
   * A prototype of an Epic's materials of a Project of this Machine (worfy-epic-overview ticket 08): the prototype at
   * `path`, read inside the read boundary of the `epic` channels, with the files beside it; throws with the reason when
   * it is none. Absent — such a prototype is refused.
   */
  material?(projectId: string, epic: string, path: string): Promise<MaterialPrototype>
  paths?: typeof nativePath
}

/** What a window asks the viewer to open: a prototype of a Product Session topic, as Results lists it. */
export interface TopicPrototypeRequest {
  projectId: string
  topic: string
  file: string
  machine?: string | undefined
}

/** What a window asks the viewer to open: a prototype of an Epic's materials, by its path (worfy-epic-overview ticket 08). */
export interface MaterialPrototypeRequest {
  projectId: string
  epic: string
  path: string
  machine?: string | undefined
}

/** The last part of `path`, whichever separator the Machine it lies on writes: a Linked machine may be another system. */
const lastPart = (path: string): string => path.split(/[/\\]/u).pop() ?? ''

/** What the window draws: a <webview> on `partition` at `src`; `token` names the viewer to `close` and in `escape`. */
export interface ViewerPage {
  token: string
  partition: string
  src: string
}

/** The viewer a window has open. */
interface OpenViewer {
  host: ViewerHost
  token: string
  src: string
  /**
   * What it serves: the prototype `file` of the topic of `page`, or a prototype of an Epic's materials and the files
   * beside it (`material`).
   */
  serves: { kind: 'topic'; file: string; page: SnapshotPrototypePage } | { kind: 'material'; material: MaterialPrototype }
  guest: ViewerGuest | null
  /** The viewer shows a Linked machine's prototype from the cache folder of its token: removed with the viewer. */
  cached: boolean
}

export class PrototypeViewers {
  /**
   * The open viewers by token. A window may hold several at once — one over Results and one over Library — and each
   * has a record of its own, so a later `show` never replaces an earlier one, whichever answers first. In the order
   * they were kept: the newest copy is the last.
   */
  private readonly open = new Map<string, OpenViewer>()
  /** How many times the page of each watched window left it: a `show` of a page that left meanwhile keeps no viewer. */
  private readonly left = new WeakMap<ViewerHost, number>()
  /** The viewer whose <webview> was just let attach: its guest is the next one made (installWebPolicy). */
  private attachingTo: OpenViewer | null = null
  private guarded = false

  constructor(private readonly deps: PrototypeViewersDeps) {}

  /**
   * Opens prototype `file` of `topic` of Project `projectId` in window `host`: the page to draw. Throws when it is no
   * prototype the page could serve — no topic folder, no such `.html` file right in it (resolvePrototypeFile). With
   * `machine`, the Project is that Linked machine's (worfy-results ticket 13): the prototype is fetched from it into the
   * cache folder of this viewer, served from there at an address that names the Machine, and removed with the viewer.
   */
  async show(host: ViewerHost, request: TopicPrototypeRequest | MaterialPrototypeRequest): Promise<ViewerPage> {
    if ('epic' in request) return this.showMaterial(host, request)
    const { projectId, topic, file, machine } = request
    const label = machine === undefined ? null : machineLabel(machine)
    const src = machine !== undefined && label === null ? null : prototypeUrl(projectId, topic, file, label)
    const address = src === null ? null : parsePrototypeUrl(src)
    if (src === null || address === null) throw new Error(`${topic}/${file} is not a prototype`)
    const token = randomUUID()
    const page = this.watch(host)
    let topicDir: string | null
    if (machine === undefined) {
      topicDir = await this.deps.topicFolder(projectId, topic)
    } else {
      const linked = this.deps.linked
      if (linked === undefined) throw new Error('a prototype of a Linked machine is not shown here')
      topicDir = await keepLinkedPrototype(linked.cacheDir(), token, file, await linked.fetch(machine, { projectId, topic, file }))
    }
    const cached = machine !== undefined
    const refuse = async (reason: string): Promise<never> => {
      if (cached) await dropLinkedPrototype(this.deps.linked!.cacheDir(), token)
      throw new Error(reason)
    }
    if (topicDir === null || (await resolvePrototypeFile(topicDir, file, { paths: this.deps.paths })) === null) return refuse(`${topic}/${file} is not a prototype of the Project`)
    if (this.pageLeft(host, page)) return refuse('the window is gone')
    return this.keep({ host, token, src, serves: { kind: 'topic', file, page: { projectLabel: address.projectLabel, machineLabel: address.machineLabel, topic, topicDir } }, guest: null, cached })
  }

  /**
   * Opens the prototype of an Epic's materials at `path` (worfy-epic-overview ticket 08) in window `host`: read by
   * `material` inside the read boundary of the `epic` channels, or, with `machine`, fetched from that Linked machine
   * into the cache folder of this viewer. Throws when it is no prototype to show.
   */
  private async showMaterial(host: ViewerHost, request: MaterialPrototypeRequest): Promise<ViewerPage> {
    const { projectId, epic, path, machine } = request
    const name = lastPart(path)
    if (!isPrototypeFile(name)) throw new Error(`${path} is not a prototype`)
    const token = randomUUID()
    const page = this.watch(host)
    let material: MaterialPrototype
    if (machine === undefined) {
      if (this.deps.material === undefined) throw new Error('a prototype of an Epic’s materials is not shown here')
      material = await this.deps.material(projectId, epic, path)
    } else {
      const fetchMaterial = this.deps.linked?.fetchMaterial
      if (fetchMaterial === undefined || machineLabel(machine) === null) throw new Error('a prototype of this Linked machine is not shown here')
      const bytes = await fetchMaterial(machine, { projectId, epic, path })
      material = cachedMaterialPrototype(await keepLinkedPrototype(this.deps.linked!.cacheDir(), token, name, bytes), name)
    }
    const cached = machine !== undefined
    const src = materialPrototypeUrl(token, material.name)
    if (src === null || this.pageLeft(host, page)) {
      if (cached) await dropLinkedPrototype(this.deps.linked!.cacheDir(), token)
      throw new Error(src === null ? `${path} is not a prototype` : 'the window is gone')
    }
    return this.keep({ host, token, src, serves: { kind: 'material', material }, guest: null, cached })
  }

  /** Forgets the viewers of `host` whenever its page leaves it: a new document, a crash, the window gone. Answers which page it shows now. */
  private watch(host: ViewerHost): number {
    if (!this.left.has(host)) {
      this.left.set(host, 0)
      const leave = (): void => {
        this.left.set(host, (this.left.get(host) ?? 0) + 1)
        for (const each of [...this.open.values()]) if (each.host === host) this.forget(each)
      }
      host.once('destroyed', leave)
      onNewDocument(host, leave)
      onPageGone(host, leave)
    }
    return this.left.get(host) ?? 0
  }

  /** Whether the page `page` (watch) of `host` is there no more: nobody would draw its viewer, nor close it. */
  private pageLeft(host: ViewerHost, page: number): boolean {
    return host.isDestroyed() || this.left.get(host) !== page
  }

  /** Keeps `viewer` open and its walls up: the page to draw. */
  private keep(viewer: OpenViewer): ViewerPage {
    const { token, src } = viewer
    this.guard()
    this.open.set(token, viewer)
    return { token, partition: VIEWER_PARTITION, src }
  }

  /** Window `host` closed its viewer `token`: its page is served no more. False when it has no such viewer open. */
  close(host: Pick<ViewerHost, 'id'>, token: string): boolean {
    const viewer = this.open.get(token)
    if (viewer === undefined || viewer.host.id !== host.id) return false
    this.forget(viewer)
    return true
  }

  /** The viewer is closed: its page is served no more, and the copy of a Linked machine's prototype goes. */
  private forget(viewer: OpenViewer): void {
    this.open.delete(viewer.token)
    if (viewer.cached && this.deps.linked !== undefined) void dropLinkedPrototype(this.deps.linked.cacheDir(), viewer.token)
  }

  /** An open viewer of window `hostId` at `src` whose page has not come yet; undefined when none. */
  private waiting(hostId: number, src: string): OpenViewer | undefined {
    for (const viewer of this.open.values()) if (viewer.host.id === hostId && viewer.src === src && viewer.guest === null) return viewer
    return undefined
  }

  /**
   * The address a <webview> of window `hostId` asking for `src` may attach at: `src` itself when that window has a
   * viewer open at it whose page has not come yet; null otherwise.
   */
  expectedSrc(hostId: number, src: string): string | null {
    return this.waiting(hostId, src)?.src ?? null
  }

  /** The <webview> of window `hostId` at `src` was let attach: the guest made next is that viewer's page. */
  attaching(hostId: number, src: string): void {
    this.attachingTo = this.waiting(hostId, src) ?? null
  }

  /**
   * The page the handler serves for `address`: a prototype some window has open, null for any other. Viewers of one
   * prototype share its address, and each of a Linked machine's has a copy of its own: the newest is served.
   */
  page(address: PrototypeAddress): SnapshotPrototypePage | null {
    for (const { serves } of [...this.open.values()].reverse()) {
      if (serves.kind !== 'topic') continue
      const { page } = serves
      if (page.projectLabel === address.projectLabel && (page.machineLabel ?? null) === address.machineLabel && page.topic === address.topic && serves.file === address.file) return page
    }
    return null
  }

  /** The bytes of the file a prototype of an Epic's materials' address names: its viewer's, while it is open; null for any other. */
  materialFile(address: MaterialAddress): Promise<Uint8Array | null> {
    const viewer = this.open.get(address.token)
    if (viewer === undefined || viewer.serves.kind !== 'material') return Promise.resolve(null)
    return viewer.serves.material.read(address.parts, PROTOTYPE_FILE_LIMIT_BYTES)
  }

  /**
   * A guest web contents was made on the viewer's session. It is walled — no window, no WebRTC but through a proxy —
   * and, when it is the page of the viewer whose <webview> was just let attach (attaching), kept on its address, given
   * worfy's theme and watched for Esc; true then. Any other is stopped: false.
   */
  guestCreated(guest: ViewerGuest): boolean {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // The viewer whose <webview> was let attach just now, if it is still open, of this guest's window, and has no page.
    const viewer = this.attachingTo
    this.attachingTo = null
    if (viewer === null || this.open.get(viewer.token) !== viewer || viewer.host.id !== guest.hostWebContents?.id || viewer.guest !== null) {
      guest.forcefullyCrashRenderer()
      return false
    }
    viewer.guest = guest
    const stay = (details: { url: string; preventDefault(): void }): void => {
      if (!viewerNavigationAllowed(viewer.src, details.url)) details.preventDefault()
    }
    guest.on('will-navigate', stay)
    guest.on('will-frame-navigate', stay)
    guest.on('will-redirect', stay)
    guest.on('before-input-event', (event, input) => {
      if (!closesViewer(input)) return
      event.preventDefault()
      if (this.open.get(viewer.token) === viewer && !viewer.host.isDestroyed()) this.deps.escape(viewer.host, viewer.token)
    })
    drawIn(guest, this.deps.theme())
    // Again once the document is there: an emulation another DevTools client applies when the page starts would
    // otherwise outlast this one (as for the snapshot page, card-pictures.ts).
    guest.on('dom-ready', () => drawIn(guest, this.deps.theme()))
    guest.on('destroyed', () => {
      if (viewer.guest === guest) viewer.guest = null
    })
    return true
  }

  /** The walls of the viewer's session and the theme's watch, put up once. */
  private guard(): void {
    if (this.guarded) return
    const session = this.deps.session()
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !viewerRequestAllowed(details.url) }))
    session.on('will-download', (_event, item) => item.cancel())
    const topics = createPrototypeHandler((address) => this.page(address), { csp: PROTOTYPE_VIEWER_CSP, paths: this.deps.paths })
    const materials = createMaterialPrototypeHandler((address) => this.materialFile(address), { csp: PROTOTYPE_VIEWER_CSP })
    // An address of a prototype of an Epic's materials goes to its handler; any other to the topics' one, which serves
    // none of those.
    session.protocol.handle(PROTOTYPE_SCHEME, (request) => (parseMaterialPrototypeUrl(request.url) === null ? topics(request) : materials(request)))
    this.deps.onThemeChange(() => {
      const theme = this.deps.theme()
      for (const viewer of this.open.values()) if (viewer.guest !== null) drawIn(viewer.guest, theme)
    })
    this.guarded = true
  }
}

let installed: PrototypeViewers | null = null

/** Makes `viewers` the app's: the one the window's <webview> rules ask (installWebPolicy, src/main/window.ts). */
export function installPrototypeViewers(viewers: PrototypeViewers): void {
  installed = viewers
}

/** The app's prototype viewers; null before src/main/ipc/results.ts made them. */
export function installedPrototypeViewers(): PrototypeViewers | null {
  return installed
}
