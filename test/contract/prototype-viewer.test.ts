// The prototype viewer of main (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): src/main/results/prototype-viewer.ts
// over a real Product Session folder, with stand-ins for what only Electron has — the viewer's session, the window
// that holds the viewer and the guest web contents of its <webview>.
//
// What the page cannot do, each on its own: be another file than the prototype its window opens (another topic, a
// path out of the folder, another kind of file), reach any scheme but its own, data:, about: and https:, get a
// permission or a download, open a window, go away from its address. What the owner sees: Esc inside the page closes
// the viewer, and the page is drawn in worfy's theme, a change of it included.
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIEWER_PARTITION } from '../../src/main/browser/attach-policy'
import { prototypeTopicFolder } from '../../src/main/product/topic'
import { PROTOTYPE_SCHEME, PROTOTYPE_VIEWER_CSP, prototypeUrl } from '../../src/main/results/prototype-pages'
import { closesViewer, PrototypeViewers, viewerNavigationAllowed, viewerRequestAllowed, type ViewerGuest, type ViewerHost, type ViewerSession } from '../../src/main/results/prototype-viewer'
import { fullLayout } from '../../src/main/workflow/folder'
import type { PictureTheme } from '../../src/shared/images'
import { removeTestTree } from '../remove'

const PROJECT = 'demo-0000000a'
const LABEL = '0000000a'
const BOARD = '<!doctype html><html><head><title>Board</title></head><body>board</body></html>'

let scratch: string
let root: string
let topicDir: string

const productDir = (): string => join(root, 'docs', 'product')
const at = (path: string): string => `${PROTOTYPE_SCHEME}://prototypes-${LABEL}/${path}`

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-prototype-viewer-')))
  root = join(scratch, 'repo')
  topicDir = join(productDir(), 'look')
  mkdirSync(join(topicDir, 'sub'), { recursive: true })
  mkdirSync(join(productDir(), 'other'), { recursive: true })
  writeFileSync(join(topicDir, 'board.html'), BOARD)
  writeFileSync(join(topicDir, 'second.html'), '<title>Second</title>')
  writeFileSync(join(topicDir, 'map.md'), '# Look\n')
  writeFileSync(join(topicDir, 'sub', 'deep.html'), '<title>Deep</title>')
  writeFileSync(join(productDir(), 'other', 'theirs.html'), '<title>Theirs</title>')
  writeFileSync(join(scratch, 'outside.html'), '<title>Outside</title>')
})

afterEach(() => removeTestTree(scratch))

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

interface FakeHost extends ViewerHost {
  destroy(): void
}

function fakeHost(id: number): FakeHost {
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

interface FakeGuest extends ViewerGuest {
  emit(event: string, ...args: unknown[]): void
  /** Whether a navigation of `kind` to `url` goes ahead. */
  navigate(url: string, kind?: 'will-navigate' | 'will-frame-navigate' | 'will-redirect'): boolean
  /** Presses a key in the page; whether main took it (preventDefault). */
  press(input: { type: string; key: string; alt?: boolean; control?: boolean; meta?: boolean; shift?: boolean }): boolean
  openHandler: (() => { action: 'deny' }) | null
  webrtc: string | null
  crashed: number
  schemes: string[]
}

function fakeGuest(host: { id: number } | null): FakeGuest {
  const listeners = new Map<string, Listener[]>()
  const guest: FakeGuest = {
    hostWebContents: host,
    openHandler: null,
    webrtc: null,
    crashed: 0,
    schemes: [],
    setWindowOpenHandler: (handler) => (guest.openHandler = handler),
    setWebRTCIPHandlingPolicy: (policy) => (guest.webrtc = policy),
    debugger: {
      isAttached: () => true,
      attach: () => undefined,
      sendCommand: (_method: string, params?: object) => {
        const features = (params as { features: { value: string }[] }).features
        guest.schemes.push(features[0]!.value)
        return Promise.resolve({})
      },
    },
    forcefullyCrashRenderer: () => (guest.crashed += 1),
    on: ((event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener])) as ViewerGuest['on'],
    emit: (event, ...args) => {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    navigate: (url, kind = 'will-navigate') => {
      let allowed = true
      guest.emit(kind, { url, preventDefault: () => (allowed = false) })
      return allowed
    },
    press: (input) => {
      let taken = false
      guest.emit('before-input-event', { preventDefault: () => (taken = true) }, input)
      return taken
    },
  }
  return guest
}

describe('the prototype viewer of main', () => {
  let session: FakeSession
  let theme: PictureTheme
  let themeChanged: (() => void) | null
  let escapes: { host: number; token: string }[]
  let viewers: PrototypeViewers

  beforeEach(() => {
    session = fakeSession()
    theme = 'light'
    themeChanged = null
    escapes = []
    viewers = new PrototypeViewers({
      session: () => session,
      topicFolder: (_projectId, topic) => prototypeTopicFolder(fullLayout(root), topic),
      theme: () => theme,
      onThemeChange: (listener) => (themeChanged = listener),
      escape: (host, token) => escapes.push({ host: host.id, token }),
    })
  })

  const get = (url: string): Promise<Response> => Promise.resolve(session.handlers.get(PROTOTYPE_SCHEME)!({ url, method: 'GET' } as Request))
  const allowed = (url: string): boolean => {
    let cancel = true
    session.filter!({ url }, (response) => (cancel = response.cancel))
    return !cancel
  }

  it('opens a prototype of the Project on the viewer’s partition at its own address', async () => {
    const page = await viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect(page.partition).toBe(VIEWER_PARTITION)
    expect(page.src).toBe(prototypeUrl(PROJECT, 'look', 'board.html'))
    expect(page.token).toMatch(/\S/u)
  })

  it('opens nothing that is no prototype of the topic folder: another kind of file, a deeper one, a link out, a missing topic or file', async () => {
    symlinkSync(join(scratch, 'outside.html'), join(topicDir, 'linked.html'))
    for (const [topic, file] of [
      ['look', 'map.md'],
      ['look', 'sub/deep.html'],
      ['look', '../other/theirs.html'],
      ['look', 'linked.html'],
      ['look', 'missing.html'],
      ['missing', 'board.html'],
      ['..', 'board.html'],
    ]) {
      await expect(viewers.show(fakeHost(1), { projectId: PROJECT, topic: topic!, file: file! }), `${topic}/${file}`).rejects.toThrow(/not a prototype/)
    }
    expect(viewers.expectedSrc(1)).toBeNull()
  })

  it('serves only the prototype a window has open, under the viewer’s CSP; nothing once it is closed or its window is gone', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const served = await get(page.src)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-security-policy')).toBe(PROTOTYPE_VIEWER_CSP)
    expect(await served.text()).toBe(BOARD)
    // Not another prototype of the same topic, nor of another topic, nor another kind of file.
    for (const path of ['look/second.html', 'other/theirs.html', 'look/map.md', 'look/sub%2Fdeep.html', 'look/..%2Fother%2Ftheirs.html']) {
      const refused = await get(at(path))
      expect(refused.status, path).toBe(404)
      expect(refused.headers.get('content-security-policy'), path).toBe(PROTOTYPE_VIEWER_CSP)
    }
    expect(viewers.close(host, 'another token')).toBe(false)
    expect(viewers.close(host, page.token)).toBe(true)
    expect((await get(page.src)).status).toBe(404)

    const again = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect((await get(again.src)).status).toBe(200)
    host.destroy()
    expect((await get(again.src)).status).toBe(404)
  })

  it('a window holds one viewer: opening another prototype gives up the first', async () => {
    const host = fakeHost(1)
    const first = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'second.html' })
    expect((await get(first.src)).status).toBe(404)
    expect((await get(at('look/second.html'))).status).toBe(200)
    expect(viewers.close(host, first.token)).toBe(false)
  })

  it('the session: no permission, no download, and only the prototype scheme, data:, about: and https: go', async () => {
    await viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const granted = vi.fn()
    session.permission!({}, 'notifications', granted)
    session.permission!({}, 'media', granted)
    expect(granted.mock.calls).toEqual([[false], [false]])
    expect(session.check!()).toBe(false)
    const item = { cancel: vi.fn() }
    session.download!({}, item)
    expect(item.cancel).toHaveBeenCalledTimes(1)
    for (const url of [at('look/board.html'), 'data:image/png;base64,AAAA', 'about:blank', 'https://api.example.com/v1']) expect(allowed(url), url).toBe(true)
    for (const url of ['http://example.com/', 'ws://example.com/', 'wss://example.com/', 'file:///etc/hosts', 'worfy-card://c1.0000000a/index.html', 'worfy-image://card-pictures-0000000a/x.png', 'blob:null/1']) {
      expect(allowed(url), url).toBe(false)
    }
    expect(viewerRequestAllowed('https:')).toBe(true)
  })

  it('a <webview> attaches only at the address of the prototype its own window opens, and only until its page has come', async () => {
    const host = fakeHost(1)
    expect(viewers.expectedSrc(1)).toBeNull()
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect(viewers.expectedSrc(1)).toBe(page.src)
    expect(viewers.expectedSrc(2), 'another window opens nothing').toBeNull()
    expect(viewers.guestCreated(fakeGuest(host))).toBe(true)
    expect(viewers.expectedSrc(1), 'its page has come').toBeNull()
  })

  it('the guest: no window, no WebRTC but through a proxy, and no navigation away from its address — an anchor in it yes', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = fakeGuest(host)
    expect(viewers.guestCreated(guest)).toBe(true)
    expect(guest.openHandler!()).toEqual({ action: 'deny' })
    expect(guest.webrtc).toBe('disable_non_proxied_udp')
    for (const kind of ['will-navigate', 'will-frame-navigate', 'will-redirect'] as const) {
      expect(guest.navigate(page.src, kind), kind).toBe(true)
      expect(guest.navigate(`${page.src}#section`, kind), `${kind} to an anchor`).toBe(true)
      for (const url of [at('look/second.html'), at('other/theirs.html'), 'https://example.com/', 'about:blank', 'data:text/html,hi', 'worfy-card://c1.0000000a/index.html']) {
        expect(guest.navigate(url, kind), `${kind} to ${url}`).toBe(false)
      }
    }
    expect(viewerNavigationAllowed(page.src, `${page.src}?x=1`)).toBe(false)
    expect(guest.crashed).toBe(0)
  })

  it('a guest no open viewer waits for is stopped: of a window with none, a second one, one with no window', async () => {
    const host = fakeHost(1)
    const stray = fakeGuest(host)
    expect(viewers.guestCreated(stray)).toBe(false)
    expect(stray.crashed).toBe(1)
    expect(stray.openHandler!()).toEqual({ action: 'deny' })
    await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect(viewers.guestCreated(fakeGuest(host))).toBe(true)
    const second = fakeGuest(host)
    expect(viewers.guestCreated(second)).toBe(false)
    expect(second.crashed).toBe(1)
    const orphan = fakeGuest(null)
    expect(viewers.guestCreated(orphan)).toBe(false)
    expect(orphan.crashed).toBe(1)
  })

  it('Esc pressed inside the page closes the viewer: main takes it and tells the window; other keys go to the page', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = fakeGuest(host)
    viewers.guestCreated(guest)
    expect(guest.press({ type: 'keyUp', key: 'Escape' })).toBe(false)
    expect(guest.press({ type: 'keyDown', key: 'a' })).toBe(false)
    expect(guest.press({ type: 'keyDown', key: 'Escape', meta: true })).toBe(false)
    expect(guest.press({ type: 'keyDown', key: 'Escape', shift: true })).toBe(false)
    expect(escapes).toEqual([])
    expect(guest.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
    expect(escapes).toEqual([{ host: 1, token: page.token }])
    // Closed: Esc is still not the page's, but there is no viewer to close.
    viewers.close(host, page.token)
    guest.press({ type: 'keyDown', key: 'Escape' })
    expect(escapes).toHaveLength(1)
    expect(closesViewer({ type: 'keyDown', key: 'Escape', control: true })).toBe(false)
    expect(closesViewer({ type: 'keyDown', key: 'Escape', alt: true })).toBe(false)
  })

  it('the page is drawn in worfy’s theme, again when its document is there, and follows a change of the theme while open', async () => {
    const host = fakeHost(1)
    await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = fakeGuest(host)
    viewers.guestCreated(guest)
    expect(guest.schemes).toEqual(['light'])
    guest.emit('dom-ready')
    expect(guest.schemes).toEqual(['light', 'light'])
    theme = 'dark'
    themeChanged!()
    expect(guest.schemes).toEqual(['light', 'light', 'dark'])
    // A page that is gone is not drawn again.
    guest.emit('destroyed')
    theme = 'light'
    themeChanged!()
    expect(guest.schemes).toEqual(['light', 'light', 'dark'])
  })

  it('the walls are put up once, whatever the number of viewers', async () => {
    const handle = vi.spyOn(session.protocol, 'handle')
    await viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'board.html' })
    await viewers.show(fakeHost(2), { projectId: PROJECT, topic: 'look', file: 'second.html' })
    expect(handle).toHaveBeenCalledTimes(1)
    expect((await get(at('look/board.html'))).status).toBe(200)
    expect((await get(at('look/second.html'))).status).toBe(200)
  })
})
