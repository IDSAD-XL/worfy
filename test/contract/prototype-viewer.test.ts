// The prototype viewer of main (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): src/main/results/prototype-viewer.ts
// over a real Product Session folder, with stand-ins for what only Electron has — the viewer's session, the window
// that holds the viewer and the guest web contents of its <webview>.
//
// What the page cannot do, each on its own: be another file than the prototype its window opens (another topic, a
// path out of the folder, another kind of file), reach any scheme but its own, data:, about: and https:, get a
// permission or a download, open a window, go away from its address. What the owner sees: Esc inside the page closes
// the viewer, and the page is drawn in worfy's theme, a change of it included. A Linked machine's prototype (ticket 13)
// is fetched into a cache folder of its viewer, served from there under the same walls, and removed with the viewer.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIEWER_PARTITION } from '../../src/main/browser/attach-policy'
import { materialPrototype, type EpicDeps } from '../../src/main/ipc/epic'
import { FILE_CHUNK_BYTES } from '../../src/main/link/file-chunks'
import { prototypeTopicFolder } from '../../src/main/product/topic'
import { clearLinkedPrototypes, fetchLinkedMaterialPrototype, fetchLinkedPrototype } from '../../src/main/results/linked-prototypes'
import { PROTOTYPE_SCHEME, PROTOTYPE_VIEWER_CSP, prototypeUrl } from '../../src/main/results/prototype-pages'
import { closesViewer, PrototypeViewers, viewerNavigationAllowed, viewerRequestAllowed, type ViewerGuest, type ViewerHost, type ViewerSession } from '../../src/main/results/prototype-viewer'
import { fullLayout, type ProjectLayout } from '../../src/main/workflow/folder'
import { machineLabel } from '../../src/shared/cards/bridge'
import type { PictureTheme } from '../../src/shared/images'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

// The reader of an Epic's materials (src/main/ipc/epic.ts) is a module of the app's channels: Electron's own parts
// it names are not used here.
vi.mock('electron', () => ({ session: {}, shell: {}, dialog: {}, BrowserWindow: {} }))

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
  /** The window loads its page again (View ▸ Reload, a broken link): a new document, the same web contents. */
  reload(): void
  /** The page of the window crashed: the web contents stays, its page is gone until the window loads again. */
  crash(): void
  /** A load of the window's main frame that ended with `errorCode` before its commit. */
  failLoad(errorCode: number): void
}

function fakeHost(id: number): FakeHost {
  let destroyed = false
  const listeners: (() => void)[] = []
  const navigations = new Map<string, Listener[]>()
  const emit = (event: string, ...args: unknown[]): void => {
    for (const listener of navigations.get(event) ?? []) listener(...args)
  }
  return {
    id,
    isDestroyed: () => destroyed,
    once: (_event, listener) => listeners.push(listener),
    on: ((event: string, listener: Listener) => navigations.set(event, [...(navigations.get(event) ?? []), listener])) as NonNullable<ViewerHost['on']>,
    send: () => undefined,
    destroy: () => {
      destroyed = true
      for (const listener of listeners) listener()
    },
    reload: () => emit('did-navigate'),
    crash: () => emit('render-process-gone'),
    failLoad: (errorCode) => emit('did-fail-provisional-load', {}, errorCode, '', '', true),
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
  /**
   * Window `host` draws a <webview> at `src`, as installWebPolicy lets it (src/main/window.ts): refused — null — unless
   * the window has a viewer at `src` waiting for its page; let attach, its guest is made next.
   */
  const attach = (host: FakeHost, src: string): FakeGuest | null => {
    if (viewers.expectedSrc(host.id, src) === null) return null
    viewers.attaching(host.id, src)
    const guest = fakeGuest(host)
    return viewers.guestCreated(guest) ? guest : null
  }
  const BOARD_SRC = at('look/board.html')
  const SECOND_SRC = at('look/second.html')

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
    expect(viewers.expectedSrc(1, BOARD_SRC)).toBeNull()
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

  // Round 2 of the review: a window shows a viewer over Results and another over Library (⇧⌘L while the first is open).
  it('a window may hold two viewers at once: each is served, closes on its own Esc, follows the theme, and closes alone', async () => {
    const host = fakeHost(1)
    const first = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const firstGuest = attach(host, first.src)
    const second = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'second.html' })
    const secondGuest = attach(host, second.src)
    expect(firstGuest, 'the first page attached').not.toBeNull()
    expect(secondGuest, 'the second page attached').not.toBeNull()
    expect((await get(first.src)).status).toBe(200)
    expect((await get(second.src)).status).toBe(200)

    // Esc inside the first page closes the first viewer, not the second.
    expect(firstGuest!.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
    expect(escapes).toEqual([{ host: 1, token: first.token }])
    theme = 'dark'
    themeChanged!()
    expect(firstGuest!.schemes.at(-1), 'the first page follows the theme').toBe('dark')
    expect(secondGuest!.schemes.at(-1), 'the second page follows the theme').toBe('dark')

    expect(viewers.close(host, first.token)).toBe(true)
    expect((await get(first.src)).status).toBe(404)
    expect((await get(second.src)).status).toBe(200)
    expect(secondGuest!.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
    expect(escapes).toEqual([
      { host: 1, token: first.token },
      { host: 1, token: second.token },
    ])
    // Another window cannot close this window's viewer.
    expect(viewers.close(fakeHost(2), second.token)).toBe(false)
  })

  // Round 2 of the review: the first viewer is closed before main answers its `show`, and a second one opens; main
  // answers the second first.
  it('a show answered after a later one never replaces it: the later viewer keeps its page when the earlier one is closed', async () => {
    const gate: { release: (() => void) | null } = { release: null }
    const slow = new PrototypeViewers({
      session: () => session,
      topicFolder: async (_projectId, topic) => {
        const folder = await prototypeTopicFolder(fullLayout(root), topic)
        if (gate.release === null && topic === 'look') await new Promise<void>((resolve) => (gate.release = resolve))
        return folder
      },
      theme: () => theme,
      onThemeChange: () => undefined,
      escape: () => undefined,
    })
    const host = fakeHost(1)
    const showingFirst = slow.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    await vi.waitFor(() => expect(gate.release).not.toBeNull())
    const second = await slow.show(host, { projectId: PROJECT, topic: 'look', file: 'second.html' })
    gate.release!()
    const first = await showingFirst
    // The window had closed the first before it was answered: it closes it now.
    expect(slow.close(host, first.token)).toBe(true)
    expect(slow.expectedSrc(1, second.src), 'the second viewer still waits for its page').toBe(second.src)
    slow.attaching(1, second.src)
    const guest = fakeGuest(host)
    expect(slow.guestCreated(guest), 'the second page attaches').toBe(true)
    expect((await get(second.src)).status).toBe(200)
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
    expect(viewers.expectedSrc(1, BOARD_SRC)).toBeNull()
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect(viewers.expectedSrc(1, page.src)).toBe(page.src)
    expect(viewers.expectedSrc(1, SECOND_SRC), 'another prototype').toBeNull()
    expect(viewers.expectedSrc(2, page.src), 'another window opens nothing').toBeNull()
    expect(attach(host, page.src)).not.toBeNull()
    expect(viewers.expectedSrc(1, page.src), 'its page has come').toBeNull()
  })

  it('the guest: no window, no WebRTC but through a proxy, and no navigation away from its address — an anchor in it yes', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = attach(host, page.src)!
    expect(guest).not.toBeNull()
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

  it('a guest no open viewer waits for is stopped: none let attach, a second one, one of another window or of none', async () => {
    const host = fakeHost(1)
    const stray = fakeGuest(host)
    expect(viewers.guestCreated(stray)).toBe(false)
    expect(stray.crashed).toBe(1)
    expect(stray.openHandler!()).toEqual({ action: 'deny' })
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    // Shown, but no <webview> was let attach: a guest made now is not its page.
    const early = fakeGuest(host)
    expect(viewers.guestCreated(early)).toBe(false)
    expect(early.crashed).toBe(1)
    expect(attach(host, page.src)).not.toBeNull()
    const second = fakeGuest(host)
    expect(viewers.guestCreated(second)).toBe(false)
    expect(second.crashed).toBe(1)
    const other = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'second.html' })
    viewers.attaching(1, other.src)
    const foreign = fakeGuest({ id: 2 })
    expect(viewers.guestCreated(foreign), 'a guest of another window').toBe(false)
    expect(foreign.crashed).toBe(1)
    viewers.attaching(1, other.src)
    const orphan = fakeGuest(null)
    expect(viewers.guestCreated(orphan)).toBe(false)
    expect(orphan.crashed).toBe(1)
  })

  it('Esc pressed inside the page closes the viewer: main takes it and tells the window; other keys go to the page', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = attach(host, page.src)!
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
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const guest = attach(host, page.src)!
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

  // worfy-polish ticket 500: a reload keeps the window's web contents, so `destroyed` does not come.
  it('a window that loaded again has no viewer of its old page: nothing served, nothing attached, and Esc closes the one opened after', async () => {
    const host = fakeHost(1)
    const old = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const oldGuest = attach(host, old.src)!
    // A load that stopped before its commit leaves the page up, with its viewer.
    host.failLoad(-3)
    expect((await get(old.src)).status).toBe(200)

    host.reload()
    oldGuest.emit('destroyed')
    expect((await get(old.src)).status).toBe(404)
    expect(viewers.expectedSrc(1, old.src)).toBeNull()
    expect(attach(host, old.src)).toBeNull()
    oldGuest.press({ type: 'keyDown', key: 'Escape' })
    expect(escapes).toEqual([])

    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect(page.src).toBe(old.src)
    expect((await get(page.src)).status).toBe(200)
    const guest = attach(host, page.src)!
    expect(guest.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
    expect(escapes).toEqual([{ host: 1, token: page.token }])
  })

  // worfy-polish ticket 503: no document follows a crash until the window loads again, and `destroyed` does not come.
  it('a window whose page crashed has no viewer of it: nothing served, nothing attached, and its web contents opens one after', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    host.crash()
    expect((await get(page.src)).status).toBe(404)
    expect(attach(host, page.src)).toBeNull()
    host.reload()
    const after = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    expect((await get(after.src)).status).toBe(200)
  })

  it('a <webview> let attach just before its window loaded again gets no page', async () => {
    const host = fakeHost(1)
    const page = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    viewers.attaching(1, page.src)
    host.reload()
    const late = fakeGuest(host)
    expect(viewers.guestCreated(late)).toBe(false)
    expect(late.crashed).toBe(1)
  })

  it('a window that loads again leaves the viewers of another window as they are', async () => {
    const host = fakeHost(1)
    const other = fakeHost(2)
    await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    const theirs = await viewers.show(other, { projectId: PROJECT, topic: 'look', file: 'board.html' })
    host.reload()
    expect((await get(theirs.src)).status).toBe(200)
    expect(attach(other, theirs.src)).not.toBeNull()
  })

  // worfy-results ticket 13: a Linked machine's window opens a prototype of that Machine's Project in this viewer.
  describe('a prototype of a Linked machine', () => {
    const MACHINE = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
    const LINKED = '<!doctype html><title>Linked board</title><body>from the other Machine</body>'
    let cache: string
    let fetched: { machine: string; projectId: string; topic: string; file: string }[]
    let answer: () => Promise<Uint8Array>

    beforeEach(() => {
      cache = join(scratch, 'worfy-data', 'linked-prototypes')
      fetched = []
      answer = () => Promise.resolve(Buffer.from(LINKED))
      viewers = new PrototypeViewers({
        session: () => session,
        topicFolder: (_projectId, topic) => prototypeTopicFolder(fullLayout(root), topic),
        theme: () => theme,
        onThemeChange: (listener) => (themeChanged = listener),
        escape: (host, token) => escapes.push({ host: host.id, token }),
        linked: {
          fetch: (machine, request) => {
            fetched.push({ machine, ...request })
            return answer()
          },
          cacheDir: () => cache,
        },
      })
    })

    const open = (host: FakeHost) => viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html', machine: MACHINE })
    const cached = (): string[] => (existsSync(cache) ? readdirSync(cache) : [])

    it('fetches it from that Machine, keeps it in the cache folder of the viewer, and serves the copy at an address naming the Machine, under the viewer’s CSP', async () => {
      const host = fakeHost(1)
      const page = await open(host)
      expect(fetched).toEqual([{ machine: MACHINE, projectId: PROJECT, topic: 'look', file: 'board.html' }])
      expect(page.partition).toBe(VIEWER_PARTITION)
      expect(page.src).toBe(prototypeUrl(PROJECT, 'look', 'board.html', machineLabel(MACHINE)))
      expect(cached()).toEqual([page.token])
      expect(readFileSync(join(cache, page.token, 'board.html'), 'utf8')).toBe(LINKED)
      const served = await get(page.src)
      expect(served.headers.get('content-security-policy')).toBe(PROTOTYPE_VIEWER_CSP)
      expect(await served.text()).toBe(LINKED)
      // This Machine's prototype at the same path is not what it opened: not served.
      expect((await get(at('look/board.html'))).status).toBe(404)
      // The same walls: it attaches only at its own address, is drawn in worfy's theme, and stays there.
      const guest = attach(host, page.src)!
      expect(guest.schemes).toEqual(['light'])
      expect(guest.navigate(at('look/board.html'))).toBe(false)
    })

    it('the copy goes when the viewer closes, and when its window is gone; no file of the prototype is left', async () => {
      const host = fakeHost(1)
      const page = await open(host)
      expect(viewers.close(host, page.token)).toBe(true)
      await vi.waitFor(() => expect(cached()).toEqual([]), { timeout: ms(2000), interval: 10 })
      expect((await get(page.src)).status).toBe(404)
      const again = await open(host)
      expect(cached()).toEqual([again.token])
      host.destroy()
      await vi.waitFor(() => expect(cached()).toEqual([]), { timeout: ms(2000), interval: 10 })
      expect((await get(again.src)).status).toBe(404)
    })

    // worfy-polish ticket 500: the person opens it, the window loads again, an agent there changes the file, and the
    // person opens it once more.
    it('after the window loaded again the prototype opens in its new version; the copy of the old page is gone', async () => {
      const host = fakeHost(1)
      const old = await open(host)
      const oldGuest = attach(host, old.src)!
      host.reload()
      oldGuest.emit('destroyed')
      await vi.waitFor(() => expect(cached()).toEqual([]), { timeout: ms(2000), interval: 10 })
      expect((await get(old.src)).status).toBe(404)

      answer = () => Promise.resolve(Buffer.from('<title>New version</title>'))
      const page = await open(host)
      expect(await (await get(page.src)).text()).toBe('<title>New version</title>')
      expect(cached()).toEqual([page.token])
      expect(attach(host, page.src)!.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
      expect(escapes).toEqual([{ host: 1, token: page.token }])
    })

    it('a prototype still on its way when the window loads again is not opened, and no copy of it stays', async () => {
      const host = fakeHost(1)
      let arrive!: (bytes: Uint8Array) => void
      answer = () => new Promise((resolve) => (arrive = resolve))
      const opening = open(host)
      const refused = expect(opening).rejects.toThrow('the window is gone')
      host.reload()
      arrive(Buffer.from(LINKED))
      await refused
      expect(cached()).toEqual([])
      expect(viewers.expectedSrc(1, prototypeUrl(PROJECT, 'look', 'board.html', machineLabel(MACHINE))!)).toBeNull()
    })

    it('a prototype still on its way when the page of its window crashes is not opened, and no copy stays, of one open before either (worfy-polish ticket 503)', async () => {
      const host = fakeHost(1)
      await open(host)
      let arrive!: (bytes: Uint8Array) => void
      answer = () => new Promise((resolve) => (arrive = resolve))
      const refused = expect(open(host)).rejects.toThrow('the window is gone')
      host.crash()
      arrive(Buffer.from(LINKED))
      await refused
      await vi.waitFor(() => expect(cached()).toEqual([]), { timeout: ms(2000), interval: 10 })
    })

    // worfy-polish ticket 500: the two viewers have one address, so the page of either gets the copy that came last.
    it.each([
      ['two windows', 2],
      ['one window', 1],
    ])('two viewers of one prototype, in %s: the newest copy is served, each closes on its own Esc, and closing one leaves the other', async (_where, second) => {
      const host = fakeHost(1)
      const other = second === 1 ? host : fakeHost(second)
      const text = async (src: string): Promise<string> => (await get(src)).text()
      const first = await open(host)
      const firstGuest = attach(host, first.src)!
      answer = () => Promise.resolve(Buffer.from('<title>New version</title>'))
      const later = await open(other)
      expect(later.src).toBe(first.src)
      expect(await text(later.src)).toBe('<title>New version</title>')
      const laterGuest = attach(other, later.src)!
      expect(laterGuest.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
      expect(firstGuest.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
      expect(escapes).toEqual([
        { host: second, token: later.token },
        { host: 1, token: first.token },
      ])

      // The later one closed: the first is served its own copy again.
      expect(viewers.close(other, later.token)).toBe(true)
      expect(await text(first.src)).toBe(LINKED)
      // The first one closed: the later is served as it was.
      const again = await open(other)
      expect(viewers.close(host, first.token)).toBe(true)
      expect(await text(again.src)).toBe('<title>New version</title>')
      await vi.waitFor(() => expect(cached()).toEqual([again.token]), { timeout: ms(2000), interval: 10 })
      expect(viewers.close(other, again.token)).toBe(true)
      expect((await get(again.src)).status).toBe(404)
    })

    it('this Machine’s prototype and a Linked machine’s at the same path are two pages, each served its own bytes', async () => {
      const host = fakeHost(1)
      const own = await viewers.show(host, { projectId: PROJECT, topic: 'look', file: 'board.html' })
      const linked = await open(host)
      expect(own.src).not.toBe(linked.src)
      expect(await (await get(own.src)).text()).toBe(BOARD)
      expect(await (await get(linked.src)).text()).toBe(LINKED)
    })

    it('opens nothing and keeps nothing when the Machine gives no prototype, the machine id is no Machine’s, or the name is no prototype', async () => {
      answer = () => Promise.reject(new Error('the Linked machine has no such prototype'))
      await expect(open(fakeHost(1))).rejects.toThrow('the Linked machine has no such prototype')
      answer = () => Promise.resolve(Buffer.from(LINKED))
      await expect(viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'board.html', machine: 'not-a-machine' })).rejects.toThrow('is not a prototype')
      await expect(viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'map.md', machine: MACHINE })).rejects.toThrow('is not a prototype')
      await expect(viewers.show(fakeHost(1), { projectId: PROJECT, topic: '..', file: 'board.html', machine: MACHINE })).rejects.toThrow('is not a prototype')
      const gone = fakeHost(1)
      gone.destroy()
      await expect(open(gone)).rejects.toThrow('the window is gone')
      expect(cached()).toEqual([])
      // Asked only where the address could be made: the first open and the one whose window went meanwhile.
      expect(fetched).toHaveLength(2)
    })

    it('fetchLinkedPrototype asks results.file by the Project, the prototype’s Result id and its part — no path — and takes only an .html', async () => {
      const calls: { channel: string; input: unknown }[] = []
      let extension = '.html'
      const deps = {
        machines: () => Promise.resolve([{ id: MACHINE }]),
        call: (_machine: string, channel: string, input: unknown) => {
          calls.push({ channel, input })
          return Promise.resolve({ ok: true as const, value: { status: 'file', extension, size: LINKED.length, mtimeMs: 1, base64: Buffer.from(LINKED).toString('base64') } })
        },
      }
      expect(Buffer.from(await fetchLinkedPrototype(deps, MACHINE, { projectId: PROJECT, topic: 'look', file: 'board.html' })).toString()).toBe(LINKED)
      expect(calls).toEqual([{ channel: 'results.file', input: { projectId: PROJECT, resultId: 'prototype:look/board.html', part: 'prototype', offset: 0, length: FILE_CHUNK_BYTES } }])
      extension = '.js'
      await expect(fetchLinkedPrototype(deps, MACHINE, { projectId: PROJECT, topic: 'look', file: 'board.html' })).rejects.toThrow('sent no prototype')
      await expect(fetchLinkedPrototype(deps, 'not-a-machine', { projectId: PROJECT, topic: 'look', file: 'board.html' })).rejects.toThrow('no such Linked machine')
    })

    it('the cache is cleared at the start of worfy: clearLinkedPrototypes removes it whole', async () => {
      await open(fakeHost(1))
      expect(cached()).toHaveLength(1)
      await clearLinkedPrototypes(cache)
      expect(existsSync(cache)).toBe(false)
      // A cache that is not there is no error.
      await clearLinkedPrototypes(cache)
    })
  })

  // worfy-epic-overview ticket 08 (ADR-0121, Amendment of 2026-12-09): a prototype `.html` of an Epic's materials opens
  // in this viewer, read inside the read boundary of the `epic` channels (src/main/ipc/epic.ts) — the commit of main in
  // Full mode, the Workflow folder in Silent mode — and the files beside it are served to its page, nothing else.
  describe('a prototype of an Epic’s materials', () => {
    const EPIC = 'demo-shop'
    const DOT = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const MAIN_BOARD = '<!doctype html><title>Proto</title><link rel="stylesheet" href="style.css"><img src="img/dot.png">'
    let layout: ProjectLayout
    let epicDeps: EpicDeps

    const git = (...args: string[]): string =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' })
    const write = (path: string, data: string | Buffer): void => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, data)
    }
    const materialViewers = (): PrototypeViewers =>
      new PrototypeViewers({
        session: () => session,
        topicFolder: (_projectId, topic) => prototypeTopicFolder(fullLayout(root), topic),
        theme: () => theme,
        onThemeChange: (listener) => (themeChanged = listener),
        escape: (host, token) => escapes.push({ host: host.id, token }),
        material: (projectId, epic, path) => {
          expect([projectId, epic]).toEqual([PROJECT, EPIC])
          return materialPrototype(root, path, epicDeps)
        },
      })
    const open = (host: FakeHost, path: string) => viewers.show(host, { projectId: PROJECT, epic: EPIC, path })
    /** The address of the file `rel` beside the prototype of viewer `src`. */
    const beside = (src: string, rel: string): string => `${src.slice(0, src.lastIndexOf('/'))}/${rel}`

    beforeEach(() => {
      epicDeps = { layout: () => Promise.resolve(layout), model: () => Promise.resolve(null), home: join(scratch, 'home') }
      mkdirSync(join(scratch, 'home'), { recursive: true })
    })

    describe('Full mode: the commit of main', () => {
      const protoDir = (): string => join(root, '.scratch', EPIC, 'proto')

      beforeEach(() => {
        layout = fullLayout(root)
        write(join(root, '.scratch', EPIC, 'spec.md'), '# demo-shop\n\n[proto](proto/board.html)\n')
        write(join(protoDir(), 'board.html'), MAIN_BOARD)
        write(join(protoDir(), 'style.css'), 'body{color:rgb(1,2,3)}')
        write(join(protoDir(), 'img', 'dot.png'), DOT)
        write(join(protoDir(), '.hidden.css'), 'body{}')
        write(join(protoDir(), 'notes.md'), '# not a prototype\n')
        write(join(root, '.scratch', EPIC, 'secret.css'), 'beside the folder, not in it')
        symlinkSync(join(scratch, 'outside.html'), join(protoDir(), 'link-out.html'))
        git('init', '-q', '-b', 'work')
        git('add', '-A')
        git('commit', '-q', '-m', 'the Epic')
        git('update-ref', 'refs/remotes/origin/main', git('rev-parse', 'HEAD').trim())
        // The checkout moves on: main's files are what is served.
        write(join(protoDir(), 'board.html'), '<title>the checkout’s edit</title>')
        write(join(protoDir(), 'only-here.css'), 'not in main')
        write(join(protoDir(), 'only-here.html'), '<title>not in main</title>')
        viewers = materialViewers()
      })

      it('opens a prototype of the Epic folder from main on the viewer’s partition, at an address of its own viewer', async () => {
        const page = await open(fakeHost(1), join(protoDir(), 'board.html'))
        expect(page.partition).toBe(VIEWER_PARTITION)
        expect(page.src).toBe(`${PROTOTYPE_SCHEME}://material-${page.token}/board.html`)
        const served = await get(page.src)
        expect(served.status).toBe(200)
        expect(served.headers.get('content-type')).toBe('text/html; charset=utf-8')
        expect(served.headers.get('content-security-policy')).toBe(PROTOTYPE_VIEWER_CSP)
        expect(await served.text()).toBe(MAIN_BOARD)
        // A prototype of the Product Session folder, a material too.
        const product = await open(fakeHost(1), join(topicDir, 'board.html'))
        expect(await (await get(product.src)).text()).toBe(BOARD)
      })

      it('the picture and the CSS beside it are served from main; `..`, an absolute path, a file outside its folder and one only the checkout has are not', async () => {
        const page = await open(fakeHost(1), join(protoDir(), 'board.html'))
        const dot = await get(beside(page.src, 'img/dot.png'))
        expect(dot.status).toBe(200)
        expect(dot.headers.get('content-type')).toBe('image/png')
        expect(Buffer.from(await dot.arrayBuffer())).toEqual(DOT)
        expect(await (await get(beside(page.src, 'style.css'))).text()).toBe('body{color:rgb(1,2,3)}')
        for (const rel of ['..%2Fsecret.css', '%2e%2e%2fsecret.css', '../secret.css', '..%2F..%2Fspec.md', `${encodeURIComponent(join(root, '.scratch', EPIC, 'secret.css'))}`, '.hidden.css', 'only-here.css', 'missing.css', 'link-out.html']) {
          const refused = await get(beside(page.src, rel))
          expect(refused.status, rel).toBe(404)
          expect(refused.headers.get('content-security-policy'), rel).toBe(PROTOTYPE_VIEWER_CSP)
        }
      })

      it('opens nothing that is no prototype of main inside the boundary: another kind of file, a link, a file only the checkout has, a path outside', async () => {
        for (const path of [join(protoDir(), 'notes.md'), join(protoDir(), 'link-out.html'), join(protoDir(), 'only-here.html'), join(scratch, 'outside.html'), 'proto/board.html']) {
          await expect(open(fakeHost(1), path), path).rejects.toThrow()
        }
        expect(viewers.expectedSrc(1, `${PROTOTYPE_SCHEME}://material-x/board.html`)).toBeNull()
      })

      it('serves nothing once the viewer is closed or its window is gone, and one viewer’s address never serves another’s files', async () => {
        const host = fakeHost(1)
        const first = await open(host, join(protoDir(), 'board.html'))
        const second = await open(host, join(topicDir, 'board.html'))
        // The Product Session prototype's viewer does not serve the Epic folder's picture, nor the other way round.
        expect((await get(beside(second.src, 'img/dot.png'))).status).toBe(404)
        expect(viewers.close(host, first.token)).toBe(true)
        expect((await get(first.src)).status).toBe(404)
        expect((await get(beside(first.src, 'style.css'))).status).toBe(404)
        expect((await get(second.src)).status).toBe(200)
        host.destroy()
        expect((await get(second.src)).status).toBe(404)
      })

      it('has the walls of the viewer: its session’s requests, no window, no navigation away — not even to a file beside it — and Esc', async () => {
        const host = fakeHost(1)
        const page = await open(host, join(protoDir(), 'board.html'))
        for (const url of [page.src, beside(page.src, 'img/dot.png'), 'https://api.example.com/v1']) expect(allowed(url), url).toBe(true)
        for (const url of ['http://example.com/', 'ws://example.com/', 'file:///etc/hosts']) expect(allowed(url), url).toBe(false)
        expect(viewers.expectedSrc(2, page.src), 'another window opens nothing').toBeNull()
        const guest = attach(host, page.src)!
        expect(guest).not.toBeNull()
        expect(guest.openHandler!()).toEqual({ action: 'deny' })
        expect(guest.webrtc).toBe('disable_non_proxied_udp')
        expect(guest.navigate(`${page.src}#section`)).toBe(true)
        for (const url of [beside(page.src, 'style.css'), beside(page.src, 'other.html'), 'https://example.com/', at('look/board.html')]) expect(guest.navigate(url), url).toBe(false)
        expect(guest.schemes).toEqual(['light'])
        expect(guest.press({ type: 'keyDown', key: 'Escape' })).toBe(true)
        expect(escapes).toEqual([{ host: 1, token: page.token }])
      })

      it('the Results viewer’s prototypes are as they were: a topic’s file still serves no file beside it', async () => {
        writeFileSync(join(topicDir, 'style.css'), 'body{}')
        const page = await viewers.show(fakeHost(1), { projectId: PROJECT, topic: 'look', file: 'board.html' })
        expect((await get(page.src)).status).toBe(200)
        expect((await get(at('look/style.css'))).status).toBe(404)
      })
    })

    describe('Silent mode: the Workflow folder', () => {
      const workflow = (): string => join(scratch, 'workflow')
      const lookDir = (): string => join(workflow(), 'product', 'look')

      beforeEach(() => {
        layout = { root, mode: 'silent', workflowFolder: workflow(), ticketsRoot: join(workflow(), '.scratch'), repos: [], workspace: null, reason: null, failed: false }
        write(join(lookDir(), 'board.html'), MAIN_BOARD)
        write(join(lookDir(), 'style.css'), 'body{color:rgb(4,5,6)}')
        write(join(lookDir(), 'img', 'dot.png'), DOT)
        write(join(workflow(), 'product', 'other', 'theirs.css'), 'another topic')
        write(join(workflow(), '.scratch', EPIC, 'flow.html'), '<title>Flow</title>')
        write(join(root, 'src', 'page.html'), '<title>a file of the repository</title>')
        writeFileSync(join(scratch, 'secret.png'), DOT)
        symlinkSync(join(scratch, 'secret.png'), join(lookDir(), 'link-out.png'))
        symlinkSync(join(workflow(), 'product', 'other', 'theirs.css'), join(lookDir(), 'alias.css'))
        symlinkSync(join(scratch, 'outside.html'), join(lookDir(), 'link-out.html'))
        viewers = materialViewers()
      })

      it('opens a prototype of the Workflow folder — the Product Session folder and the Epic folder — and serves the files beside it', async () => {
        const page = await open(fakeHost(1), join(lookDir(), 'board.html'))
        expect(await (await get(page.src)).text()).toBe(MAIN_BOARD)
        expect(Buffer.from(await (await get(beside(page.src, 'img/dot.png'))).arrayBuffer())).toEqual(DOT)
        expect(await (await get(beside(page.src, 'style.css'))).text()).toBe('body{color:rgb(4,5,6)}')
        const flow = await open(fakeHost(1), join(workflow(), '.scratch', EPIC, 'flow.html'))
        expect(await (await get(flow.src)).text()).toBe('<title>Flow</title>')
      })

      it('a link beside it that leads out of its folder is refused — out of the Workflow folder, or to another topic — and so is `..`', async () => {
        const page = await open(fakeHost(1), join(lookDir(), 'board.html'))
        for (const rel of ['link-out.png', 'alias.css', '..%2Fother%2Ftheirs.css', '../other/theirs.css']) {
          expect((await get(beside(page.src, rel))).status, rel).toBe(404)
        }
      })

      it('opens nothing outside the Workflow folder — the repository included — nor a link out', async () => {
        for (const path of [join(root, 'src', 'page.html'), join(lookDir(), 'link-out.html'), join(scratch, 'outside.html')]) {
          await expect(open(fakeHost(1), path), path).rejects.toThrow()
        }
      })
    })

    describe('on a Linked machine', () => {
      const MACHINE = '7a2d3b4c-5e6f-4a71-8b8c-0d1e2f3a4b5c'
      const LINKED = '<!doctype html><title>Linked proto</title>'
      const PATH = 'C:\\work\\shop\\.scratch\\demo-shop\\proto\\board.html'
      let cache: string
      let fetched: unknown[]

      beforeEach(() => {
        cache = join(scratch, 'worfy-data', 'linked-prototypes')
        fetched = []
        viewers = new PrototypeViewers({
          session: () => session,
          topicFolder: () => Promise.resolve(null),
          theme: () => theme,
          onThemeChange: (listener) => (themeChanged = listener),
          escape: (host, token) => escapes.push({ host: host.id, token }),
          material: () => Promise.reject(new Error('read on this Machine')),
          linked: {
            fetch: () => Promise.reject(new Error('no topic prototype here')),
            fetchMaterial: (machine, request) => {
              fetched.push({ machine, ...request })
              return Promise.resolve(Buffer.from(LINKED))
            },
            cacheDir: () => cache,
          },
        })
      })

      it('fetches the prototype from that Machine into the cache folder of the viewer, serves the copy alone, and removes it with the viewer', async () => {
        const host = fakeHost(1)
        const page = await viewers.show(host, { projectId: PROJECT, epic: EPIC, path: PATH, machine: MACHINE })
        expect(fetched).toEqual([{ machine: MACHINE, projectId: PROJECT, epic: EPIC, path: PATH }])
        expect(page.src).toBe(`${PROTOTYPE_SCHEME}://material-${page.token}/board.html`)
        expect(readdirSync(cache)).toEqual([page.token])
        expect(readFileSync(join(cache, page.token, 'board.html'), 'utf8')).toBe(LINKED)
        expect(await (await get(page.src)).text()).toBe(LINKED)
        // shortcut of the ticket: the files beside it stay on that Machine.
        expect((await get(beside(page.src, 'style.css'))).status).toBe(404)
        expect(viewers.close(host, page.token)).toBe(true)
        await vi.waitFor(() => expect(readdirSync(cache)).toEqual([]), { timeout: ms(2000), interval: 10 })
        expect((await get(page.src)).status).toBe(404)
      })

      it('a window that loads again while the prototype is on its way gets no viewer of it, and no copy stays', async () => {
        const host = fakeHost(1)
        const opening = viewers.show(host, { projectId: PROJECT, epic: EPIC, path: PATH, machine: MACHINE })
        const refused = expect(opening).rejects.toThrow('the window is gone')
        host.reload()
        await refused
        expect(existsSync(cache) ? readdirSync(cache) : []).toEqual([])
      })

      it('opens nothing for a name that is no prototype, and keeps nothing', async () => {
        await expect(viewers.show(fakeHost(1), { projectId: PROJECT, epic: EPIC, path: 'C:\\work\\notes.md', machine: MACHINE })).rejects.toThrow(/not a prototype/u)
        expect(fetched).toEqual([])
        expect(existsSync(cache) ? readdirSync(cache) : []).toEqual([])
      })

      it('fetchLinkedMaterialPrototype asks that Machine’s epic.material for the file, and takes only its text', async () => {
        const calls: { machine: string; channel: string; input: unknown }[] = []
        let value: unknown = { path: PATH, text: LINKED, version: null, readOnly: 'x', pending: null, undo: false }
        const deps = {
          machines: () => Promise.resolve([{ id: MACHINE }]),
          call: (machine: string, channel: string, input: unknown) => {
            calls.push({ machine, channel, input })
            return Promise.resolve({ ok: true as const, value })
          },
        }
        const request = { projectId: PROJECT, epic: EPIC, path: PATH }
        expect(Buffer.from(await fetchLinkedMaterialPrototype(deps, MACHINE, request)).toString()).toBe(LINKED)
        expect(calls).toEqual([{ machine: MACHINE, channel: 'epic.material', input: request }])
        value = { path: PATH }
        await expect(fetchLinkedMaterialPrototype(deps, MACHINE, request)).rejects.toThrow(/outside the contract/u)
        await expect(fetchLinkedMaterialPrototype(deps, 'another-machine', request)).rejects.toThrow('no such Linked machine')
        const refusing = { ...deps, call: () => Promise.resolve({ ok: false as const, error: 'outside the Tickets root' }) }
        await expect(fetchLinkedMaterialPrototype(refusing, MACHINE, request)).rejects.toThrow('outside the Tickets root')
      })
    })
  })
})
