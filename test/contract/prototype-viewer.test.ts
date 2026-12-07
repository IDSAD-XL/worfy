// The prototype viewer of main (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): src/main/results/prototype-viewer.ts
// over a real Product Session folder, with stand-ins for what only Electron has — the viewer's session, the window
// that holds the viewer and the guest web contents of its <webview>.
//
// What the page cannot do, each on its own: be another file than the prototype its window opens (another topic, a
// path out of the folder, another kind of file), reach any scheme but its own, data:, about: and https:, get a
// permission or a download, open a window, go away from its address. What the owner sees: Esc inside the page closes
// the viewer, and the page is drawn in worfy's theme, a change of it included. A Linked machine's prototype (ticket 13)
// is fetched into a cache folder of its viewer, served from there under the same walls, and removed with the viewer.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIEWER_PARTITION } from '../../src/main/browser/attach-policy'
import { FILE_CHUNK_BYTES } from '../../src/main/link/file-chunks'
import { prototypeTopicFolder } from '../../src/main/product/topic'
import { clearLinkedPrototypes, fetchLinkedPrototype } from '../../src/main/results/linked-prototypes'
import { PROTOTYPE_SCHEME, PROTOTYPE_VIEWER_CSP, prototypeUrl } from '../../src/main/results/prototype-pages'
import { closesViewer, PrototypeViewers, viewerNavigationAllowed, viewerRequestAllowed, type ViewerGuest, type ViewerHost, type ViewerSession } from '../../src/main/results/prototype-viewer'
import { fullLayout } from '../../src/main/workflow/folder'
import { machineLabel } from '../../src/shared/cards/bridge'
import type { PictureTheme } from '../../src/shared/images'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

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
})
