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
// One viewer per window: a window that opens another prototype gives up the first.
import { randomUUID } from 'node:crypto'
import * as nativePath from 'node:path'
import type { PictureTheme } from '../../shared/images'
import { VIEWER_PARTITION } from '../browser/attach-policy'
import { drawIn } from './card-pictures'
import { createPrototypeHandler, parsePrototypeUrl, PROTOTYPE_SCHEME, PROTOTYPE_VIEWER_CSP, prototypeUrl, resolvePrototypeFile, type PrototypeAddress, type SnapshotPrototypePage } from './prototype-pages'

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
  paths?: typeof nativePath
}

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
  file: string
  page: SnapshotPrototypePage
  guest: ViewerGuest | null
}

export class PrototypeViewers {
  private readonly open = new Map<number, OpenViewer>()
  private readonly watched = new WeakSet<ViewerHost>()
  private guarded = false

  constructor(private readonly deps: PrototypeViewersDeps) {}

  /**
   * Opens prototype `file` of `topic` of Project `projectId` in window `host`: the page to draw. Throws when it is no
   * prototype the page could serve — no topic folder, no such `.html` file right in it (resolvePrototypeFile).
   */
  async show(host: ViewerHost, request: { projectId: string; topic: string; file: string }): Promise<ViewerPage> {
    const { projectId, topic, file } = request
    const src = prototypeUrl(projectId, topic, file)
    const address = src === null ? null : parsePrototypeUrl(src)
    if (src === null || address === null) throw new Error(`${topic}/${file} is not a prototype`)
    const topicDir = await this.deps.topicFolder(projectId, topic)
    if (topicDir === null || (await resolvePrototypeFile(topicDir, file, { paths: this.deps.paths })) === null) throw new Error(`${topic}/${file} is not a prototype of the Project`)
    if (host.isDestroyed()) throw new Error('the window is gone')
    this.guard()
    const token = randomUUID()
    this.open.set(host.id, { host, token, src, file, page: { projectLabel: address.projectLabel, topic, topicDir }, guest: null })
    if (!this.watched.has(host)) {
      this.watched.add(host)
      host.once('destroyed', () => this.open.delete(host.id))
    }
    return { token, partition: VIEWER_PARTITION, src }
  }

  /** Window `host` closed its viewer `token`: its page is served no more. False when that viewer is not open. */
  close(host: Pick<ViewerHost, 'id'>, token: string): boolean {
    const viewer = this.open.get(host.id)
    if (viewer === undefined || viewer.token !== token) return false
    this.open.delete(host.id)
    return true
  }

  /** The address a <webview> of window `hostId` may attach at: that of its open viewer, until its page has come. */
  expectedSrc(hostId: number): string | null {
    const viewer = this.open.get(hostId)
    return viewer === undefined || viewer.guest !== null ? null : viewer.src
  }

  /** The page the handler serves for `address`: a prototype some window has open, null for any other. */
  page(address: PrototypeAddress): SnapshotPrototypePage | null {
    for (const viewer of this.open.values()) {
      if (viewer.page.projectLabel === address.projectLabel && viewer.page.topic === address.topic && viewer.file === address.file) return viewer.page
    }
    return null
  }

  /**
   * A guest web contents was made on the viewer's session. It is walled — no window, no WebRTC but through a proxy —
   * and, when it is the page its window's open viewer waits for, kept on its address, given worfy's theme and watched
   * for Esc; true then. Any other is stopped: false.
   */
  guestCreated(guest: ViewerGuest): boolean {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const hostId = guest.hostWebContents?.id
    const viewer = hostId === undefined ? undefined : this.open.get(hostId)
    if (viewer === undefined || viewer.guest !== null) {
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
      if (this.open.get(viewer.host.id) === viewer && !viewer.host.isDestroyed()) this.deps.escape(viewer.host, viewer.token)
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
    session.protocol.handle(PROTOTYPE_SCHEME, createPrototypeHandler((address) => this.page(address), { csp: PROTOTYPE_VIEWER_CSP, paths: this.deps.paths }))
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
