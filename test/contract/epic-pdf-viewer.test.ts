// The PDF viewer of the Epic overview (worfy-epic-overview ticket 07, as the result of ticket 01 proposes):
// src/main/epic/pdf-viewer.ts with stand-ins for what only Electron has — the viewer's in-memory session, the window
// that holds the viewer and the guest web contents of its <webview>.
//
// What the page cannot do, each on its own: be any other file than the one PDF its window opened (another token, another
// name, a closed viewer, a window gone), reach any scheme but its own and what Chromium's PDF viewer needs, get a
// permission or a download, open a window, take the main frame away from its address.
import { describe, expect, it } from 'vitest'
import { PDF_PARTITION } from '../../src/main/browser/attach-policy'
import { PDF_SCHEME, PDF_SCHEME_PRIVILEGES, pdfRequestAllowed, PdfViewers, type PdfGuest } from '../../src/main/epic/pdf-viewer'
import type { ViewerHost, ViewerSession } from '../../src/main/results/prototype-viewer'

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a])

type Listener = (...args: unknown[]) => void

interface FakeSession extends ViewerSession {
  handlers: Map<string, (request: Request) => Response | Promise<Response>>
  filter: ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void) | null
  permission: ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null
  check: (() => boolean) | null
  download: ((event: unknown, item: { cancel(): void }) => void) | null
}

function fakeSession(): FakeSession {
  const session: FakeSession = {
    handlers: new Map(),
    filter: null,
    permission: null,
    check: null,
    download: null,
    setPermissionRequestHandler: (handler) => (session.permission = handler),
    setPermissionCheckHandler: (handler) => (session.check = handler),
    webRequest: { onBeforeRequest: (listener) => (session.filter = listener) },
    on: (_event, listener) => (session.download = listener),
    protocol: { handle: (scheme, handler) => session.handlers.set(scheme, handler) },
  }
  return session
}

function fakeHost(id: number): ViewerHost & { destroy(): void } {
  let destroyed = false
  const listeners: (() => void)[] = []
  return {
    id,
    isDestroyed: () => destroyed,
    once: (_event, listener) => listeners.push(listener),
    send: () => undefined,
    destroy: () => {
      destroyed = true
      for (const listener of listeners) listener()
    },
  }
}

interface FakeGuest extends PdfGuest {
  navigate(url: string, kind: 'will-navigate' | 'will-frame-navigate' | 'will-redirect', isMainFrame?: boolean): boolean
  openHandler: (() => { action: 'deny' }) | null
  webrtc: string | null
  crashed: number
}

function fakeGuest(host: { id: number } | null): FakeGuest {
  const listeners = new Map<string, Listener[]>()
  const guest: FakeGuest = {
    hostWebContents: host,
    openHandler: null,
    webrtc: null,
    crashed: 0,
    setWindowOpenHandler: (handler) => (guest.openHandler = handler),
    setWebRTCIPHandlingPolicy: (policy) => (guest.webrtc = policy),
    forcefullyCrashRenderer: () => (guest.crashed += 1),
    on: ((event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener])) as PdfGuest['on'],
    navigate: (url, kind, isMainFrame = true) => {
      let allowed = true
      for (const listener of listeners.get(kind) ?? []) listener({ url, isMainFrame, preventDefault: () => (allowed = false) })
      return allowed
    },
  }
  return guest
}

function setup() {
  const session = fakeSession()
  const viewers = new PdfViewers({ session: () => session })
  const host = fakeHost(7)
  return { session, viewers, host }
}

const serve = async (session: FakeSession, url: string): Promise<Response> => session.handlers.get(PDF_SCHEME)!(new Request(url))

describe('the PDF viewer', () => {
  it('answers a <webview> on its own partition at an address of its scheme that names the viewer', () => {
    const { viewers, host } = setup()
    const page = viewers.show(host, { name: 'paper one.pdf', bytes: PDF })
    expect(page.partition).toBe(PDF_PARTITION)
    expect(page.src).toBe(`${PDF_SCHEME}://${page.token}/paper%20one.pdf`)
    expect(PDF_SCHEME_PRIVILEGES).toMatchObject({ scheme: PDF_SCHEME, privileges: { standard: true, secure: true } })
  })

  it('serves that one PDF, and nothing else: another token, another name, a closed viewer, a window gone', async () => {
    const { session, viewers, host } = setup()
    const page = viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    const answer = await serve(session, page.src)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('application/pdf')
    expect(new Uint8Array(await answer.arrayBuffer())).toStrictEqual(PDF)
    expect((await serve(session, `${page.src}#page=2`)).status).toBe(200)
    for (const url of [`${PDF_SCHEME}://${page.token}/other.pdf`, `${PDF_SCHEME}://0f4e2a6c-1111-4222-8333-944445555666/paper.pdf`, `${PDF_SCHEME}://${page.token}/x/paper.pdf`, `${PDF_SCHEME}://${page.token}/`]) {
      expect((await serve(session, url)).status, url).toBe(404)
    }
    expect(viewers.close(fakeHost(8), page.token)).toBe(false)
    expect(viewers.close(host, page.token)).toBe(true)
    expect((await serve(session, page.src)).status).toBe(404)
    const again = viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    host.destroy()
    expect((await serve(session, again.src)).status).toBe(404)
  })

  it('walls its session: only its scheme and what Chromium’s PDF viewer needs, no permission, no download', async () => {
    const { session, viewers, host } = setup()
    viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    for (const url of [`${PDF_SCHEME}://x/paper.pdf`, 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', 'about:blank', 'blob:chrome-extension://x/1']) expect(pdfRequestAllowed(url), url).toBe(true)
    for (const url of ['https://example.com/', 'http://localhost:1/', 'file:///etc/hosts', 'worfy-card://c1/index.html', 'ws://example.com/']) expect(pdfRequestAllowed(url), url).toBe(false)
    let cancel: boolean | null = null
    session.filter!({ url: 'https://example.com/' }, (response) => (cancel = response.cancel))
    expect(cancel).toBe(true)
    let granted: boolean | null = null
    session.permission!(null, 'media', (value) => (granted = value))
    expect(granted).toBe(false)
    expect(session.check!()).toBe(false)
    let cancelled = false
    session.download!(null, { cancel: () => (cancelled = true) })
    expect(cancelled).toBe(true)
  })

  it('lets attach only the PDF its window opens, once; the guest opens no window and its page stays on the address', () => {
    const { viewers, host } = setup()
    const page = viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    expect(viewers.expectedSrc(8, page.src)).toBeNull()
    expect(viewers.expectedSrc(host.id, `${page.src}x`)).toBeNull()
    expect(viewers.expectedSrc(host.id, page.src)).toBe(page.src)
    viewers.attaching(host.id, page.src)
    const guest = fakeGuest(host)
    expect(viewers.guestCreated(guest)).toBe(true)
    expect(guest.openHandler!()).toStrictEqual({ action: 'deny' })
    expect(guest.webrtc).toBe('disable_non_proxied_udp')
    expect(viewers.expectedSrc(host.id, page.src)).toBeNull()
    expect(guest.navigate(`${page.src}#page=3`, 'will-navigate')).toBe(true)
    expect(guest.navigate('https://example.com/', 'will-navigate')).toBe(false)
    expect(guest.navigate('https://example.com/', 'will-redirect')).toBe(false)
    expect(guest.navigate('https://example.com/', 'will-frame-navigate', true)).toBe(false)
    // The viewer of Chromium draws the PDF in a frame of its own.
    expect(guest.navigate('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', 'will-frame-navigate', false)).toBe(true)
    expect(guest.navigate('https://example.com/', 'will-frame-navigate', false)).toBe(false)
  })

  it('keeps the main frame on the PDF’s own address: not a page of data:, not another file of its token, not chrome:', () => {
    const { viewers, host } = setup()
    const page = viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    viewers.attaching(host.id, page.src)
    const guest = fakeGuest(host)
    expect(viewers.guestCreated(guest)).toBe(true)
    for (const url of ['data:text/html,<script>alert(1)</script>', `${PDF_SCHEME}://${page.token}/other.pdf`, 'chrome://settings/', 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', 'about:blank']) {
      for (const kind of ['will-navigate', 'will-frame-navigate', 'will-redirect'] as const) expect(guest.navigate(url, kind, true), `${kind} ${url}`).toBe(false)
    }
    expect(guest.navigate(page.src, 'will-navigate')).toBe(true)
  })

  it('stops the guest of another window, even at the address its own window opens', () => {
    const { viewers, host } = setup()
    const page = viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    viewers.attaching(host.id, page.src)
    const foreign = fakeGuest({ id: host.id + 1 })
    expect(viewers.guestCreated(foreign)).toBe(false)
    expect(foreign.crashed).toBe(1)
    // The viewer still waits for its own page.
    expect(viewers.expectedSrc(host.id, page.src)).toBe(page.src)
  })

  it('stops a guest no viewer let attach', () => {
    const { viewers, host } = setup()
    viewers.show(host, { name: 'paper.pdf', bytes: PDF })
    const stray = fakeGuest(host)
    expect(viewers.guestCreated(stray)).toBe(false)
    expect(stray.crashed).toBe(1)
  })
})
