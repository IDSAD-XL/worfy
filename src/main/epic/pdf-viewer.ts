// The PDF viewer of the Epic overview (worfy-epic-overview ticket 07, as the result of ticket 01 proposes): a `.pdf` of
// the Epic's materials opens in place, in a <webview> of the Materials tab (src/renderer/epic-overview/MaterialsTab.tsx)
// that Chromium's own PDF viewer draws. Modelled on the prototype viewer (src/main/results/prototype-viewer.ts), with
// its walls:
// - the page: the worfy-pdf handler on a session of its own, PDF_PARTITION in memory, serving only the bytes of the PDF
//   a window has open — read by `epic.pdf.open` inside the read boundary of `epic.material` (src/main/ipc/epic.ts) —
//   at an address that names its viewer, and nothing else; no preload, so no window.worfy;
// - the session lets through only that scheme and what Chromium's PDF viewer loads itself (its extension, chrome:,
//   blob:, data:, about:); downloads are cancelled; every permission request and check is refused;
// - the guest attaches only on PDF_PARTITION, at the address of the PDF its window opens, with no `plugins` attribute
//   and dialogs off (pdfAttachRefusal, installWebPolicy of src/main/window.ts); it opens no window, its main frame never
//   leaves the PDF's address, a frame inside goes only where the session lets it, and it sends no UDP but through a
//   proxy (WebRTC).
// The main window's webPreferences are not changed: Chromium's PDF plugin is made before the `plugins` check (ticket 01).
import { randomUUID } from 'node:crypto'
import type { CustomScheme } from 'electron'
import { PDF_PARTITION } from '../browser/attach-policy'
import type { ViewerHost, ViewerSession } from '../results/prototype-viewer'

/** The scheme the viewer's page is served at: `worfy-pdf://<token>/<name>`. */
export const PDF_SCHEME = 'worfy-pdf'

/** Registered with the app's schemes (src/main/schemes.ts): standard and secure as the prototype's, streamed as a file; no fetch, CORS or CSP bypass. */
export const PDF_SCHEME_PRIVILEGES: CustomScheme = { scheme: PDF_SCHEME, privileges: { standard: true, secure: true, stream: true } }

/** A request of the viewer's page that may go: the PDF's scheme and what Chromium's PDF viewer loads itself; nothing else. */
export function pdfRequestAllowed(url: string): boolean {
  return [`${PDF_SCHEME}:`, 'chrome-extension:', 'chrome:', 'blob:', 'data:', 'about:'].some((scheme) => url.startsWith(scheme))
}

/** `url` without its fragment: `#page=2` is the same PDF. */
const withoutHash = (url: string): string => {
  const at = url.indexOf('#')
  return at === -1 ? url : url.slice(0, at)
}

/** What a navigation event hands over. */
interface PdfNavigation {
  url: string
  isMainFrame?: boolean
  preventDefault(): void
}

/** The part of Electron's WebContents (the guest of the viewer's <webview>) used here. */
export interface PdfGuest {
  /** The window that embeds the <webview>; Electron sets it when it makes the guest. */
  readonly hostWebContents?: { readonly id: number } | null
  setWindowOpenHandler(handler: () => { action: 'deny' }): void
  setWebRTCIPHandlingPolicy(policy: 'disable_non_proxied_udp'): void
  forcefullyCrashRenderer(): void
  on(event: 'will-frame-navigate' | 'will-navigate' | 'will-redirect', listener: (details: PdfNavigation) => void): void
  on(event: 'destroyed', listener: () => void): void
}

/** What the viewer needs of the app; tests give their own. */
export interface PdfViewersDeps {
  /** The session of PDF_PARTITION. */
  session(): ViewerSession
}

/** What the window draws: a <webview> on `partition` at `src`; `token` names the viewer to `close`. */
export interface PdfPage {
  token: string
  partition: string
  src: string
}

/** The viewer a window has open. */
interface OpenPdf {
  host: ViewerHost
  token: string
  src: string
  bytes: Uint8Array
  guest: PdfGuest | null
}

const notFound = (): Response => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

export class PdfViewers {
  /** The open viewers by token: a window may hold several, each its own record. */
  private readonly open = new Map<string, OpenPdf>()
  private readonly watched = new WeakSet<ViewerHost>()
  /** The viewer whose <webview> was just let attach: its guest is the next one made (installWebPolicy). */
  private attachingTo: OpenPdf | null = null
  private guarded = false

  constructor(private readonly deps: PdfViewersDeps) {}

  /**
   * Opens the PDF `bytes`, named `name`, in window `host`: the page to draw. The caller read them inside the boundary;
   * from here on the handler serves them, and only them, at the address of this viewer until it closes.
   */
  show(host: ViewerHost, pdf: { name: string; bytes: Uint8Array }): PdfPage {
    if (host.isDestroyed()) throw new Error('the window is gone')
    const token = randomUUID()
    const src = `${PDF_SCHEME}://${token}/${encodeURIComponent(pdf.name)}`
    this.guard()
    this.open.set(token, { host, token, src, bytes: pdf.bytes, guest: null })
    if (!this.watched.has(host)) {
      this.watched.add(host)
      host.once('destroyed', () => {
        for (const viewer of [...this.open.values()]) if (viewer.host === host) this.open.delete(viewer.token)
      })
    }
    return { token, partition: PDF_PARTITION, src }
  }

  /** Window `host` closed its viewer `token`: its PDF is served no more. False when it has no such viewer open. */
  close(host: Pick<ViewerHost, 'id'>, token: string): boolean {
    const viewer = this.open.get(token)
    if (viewer === undefined || viewer.host.id !== host.id) return false
    this.open.delete(token)
    return true
  }

  /** What the handler answers `url`: the PDF of the open viewer whose address it is, 404 for anything else. */
  serve(url: string): Response {
    for (const viewer of this.open.values()) {
      if (withoutHash(url) !== viewer.src) continue
      return new Response(new Uint8Array(viewer.bytes), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
    }
    return notFound()
  }

  /** An open viewer of window `hostId` at `src` whose page has not come yet; undefined when none. */
  private waiting(hostId: number, src: string): OpenPdf | undefined {
    for (const viewer of this.open.values()) if (viewer.host.id === hostId && viewer.src === src && viewer.guest === null) return viewer
    return undefined
  }

  /** The address a <webview> of window `hostId` asking for `src` may attach at: `src` when that window waits for it; else null. */
  expectedSrc(hostId: number, src: string): string | null {
    return this.waiting(hostId, src)?.src ?? null
  }

  /** The <webview> of window `hostId` at `src` was let attach: the guest made next is that viewer's page. */
  attaching(hostId: number, src: string): void {
    this.attachingTo = this.waiting(hostId, src) ?? null
  }

  /**
   * A guest web contents was made on the viewer's session. It is walled — no window, no WebRTC but through a proxy —
   * and, when it is the page of the viewer whose <webview> was just let attach (attaching), its main frame is kept on
   * the PDF's address and its frames where the session lets them; true then. Any other is stopped: false.
   */
  guestCreated(guest: PdfGuest): boolean {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }))
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    const viewer = this.attachingTo
    this.attachingTo = null
    if (viewer === null || this.open.get(viewer.token) !== viewer || viewer.host.id !== guest.hostWebContents?.id || viewer.guest !== null) {
      guest.forcefullyCrashRenderer()
      return false
    }
    viewer.guest = guest
    const stay = (details: PdfNavigation): void => {
      // Chromium's viewer draws the PDF in a frame of its own; the page itself stays at the PDF's address.
      const allowed = details.isMainFrame === false ? pdfRequestAllowed(details.url) : withoutHash(details.url) === withoutHash(viewer.src)
      if (!allowed) details.preventDefault()
    }
    guest.on('will-navigate', stay)
    guest.on('will-frame-navigate', stay)
    guest.on('will-redirect', stay)
    guest.on('destroyed', () => {
      if (viewer.guest === guest) viewer.guest = null
    })
    return true
  }

  /** The walls of the viewer's session and its handler, put up once. */
  private guard(): void {
    if (this.guarded) return
    const session = this.deps.session()
    session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    session.setPermissionCheckHandler(() => false)
    session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !pdfRequestAllowed(details.url) }))
    session.on('will-download', (_event, item) => item.cancel())
    session.protocol.handle(PDF_SCHEME, (request) => this.serve(request.url))
    this.guarded = true
  }
}

let installed: PdfViewers | null = null

/** Makes `viewers` the app's: the one the window's <webview> rules ask (installWebPolicy, src/main/window.ts). */
export function installPdfViewers(viewers: PdfViewers): void {
  installed = viewers
}

/** The app's PDF viewers; null before src/main/ipc/epic.ts made them. */
export function installedPdfViewers(): PdfViewers | null {
  return installed
}
