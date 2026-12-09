// The app-wide web policy of src/main/window.ts over a mocked `electron` module: which windows a
// page may open, which permissions it is granted and where its frames may navigate. These are
// main's own decisions, checked here without the Card iframe's sandbox in front of them: a Card's
// popup reaches main with an empty referrer, so the decision must not depend on who opened it.
import { session, type HandlerDetails, type WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDF_PARTITION, SNAPSHOT_PARTITION, VIEWER_PARTITION } from '../../src/main/browser/attach-policy'
import { installPdfViewers, PdfViewers } from '../../src/main/epic/pdf-viewer'
import { appUrlMatcher } from '../../src/main/ipc/index'
import { installCardPictures, type CardPictures } from '../../src/main/results/card-pictures'
import { installPrototypeViewers, PrototypeViewers } from '../../src/main/results/prototype-viewer'
import { allowSignInNavigation, grantsPermission, installWebPolicy, windowOpenResponse } from '../../src/main/window'
import { APP_URL as INDEX_URL, INDEX_HTML } from '../app-url'

const APP_URL = `${INDEX_URL}#/canvas`
const CARD = 'worfy-card://c1.0a1b2c3d/index.html'

type Listener = (...args: unknown[]) => void

const electron = vi.hoisted(() => ({
  appListeners: new Map<string, ((...args: unknown[]) => void)[]>(),
  permissionHandler: undefined as undefined | ((...args: unknown[]) => void),
  /** One session per partition, as Electron keeps them. */
  partitions: new Map<string, object>(),
}))

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: Listener) => {
      electron.appListeners.set(event, [...(electron.appListeners.get(event) ?? []), listener])
    },
  },
  BrowserWindow: {},
  screen: {},
  session: {
    defaultSession: {
      setPermissionRequestHandler: (handler: Listener) => {
        electron.permissionHandler = handler
      },
    },
    // The session of a Browser partition; its own handlers are pinned in test/unit/window-options.test.ts.
    fromPartition: (partition: string) => {
      let kept = electron.partitions.get(partition)
      if (kept === undefined) {
        kept = { setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined }
        electron.partitions.set(partition, kept)
      }
      return kept
    },
  },
}))

const isAppUrl = appUrlMatcher({ indexHtml: INDEX_HTML })

function details(url: string, referrer: string): HandlerDetails {
  return { url, referrer: { url: referrer, policy: 'no-referrer' }, frameName: '', features: '', disposition: 'new-window' } as HandlerDetails
}

/** A web contents as installWebPolicy sees it: its event listeners and its window-open handler. */
function fakeContents() {
  const listeners = new Map<string, Listener>()
  let openHandler: ((details: HandlerDetails) => unknown) | undefined
  const contents = {
    getType: () => 'window',
    on: (event: string, listener: Listener) => listeners.set(event, listener),
    setWindowOpenHandler: (handler: (details: HandlerDetails) => unknown) => {
      openHandler = handler
    },
  }
  return {
    contents: contents as unknown as WebContents,
    navigate: (navigation: { isMainFrame: boolean; frameUrl: string; url: string }) => {
      const preventDefault = vi.fn()
      listeners.get('will-frame-navigate')?.({ isMainFrame: navigation.isMainFrame, frame: { url: navigation.frameUrl }, url: navigation.url, preventDefault })
      return preventDefault.mock.calls.length === 0
    },
    open: (request: HandlerDetails) => openHandler?.(request),
  }
}

describe('main refuses every new window, whoever asks', () => {
  const cases: [string, HandlerDetails][] = [
    ['a Card opens a web page; its no-referrer policy leaves the referrer empty', details('https://127.0.0.1:9/', '')],
    ['a Card opens about:blank', details('about:blank', '')],
    ['a Card opens another Card', details('worfy-card://c2.0a1b2c3d/index.html', '')],
    ['a page with a Card referrer opens the web', details('https://example.com/', CARD)],
    ['the app window opens a web page', details('https://example.com/', APP_URL)],
    ['the app window opens a file', details('file:///etc/hosts', APP_URL)],
  ]
  for (const [name, request] of cases) {
    it(`denies: ${name}`, () => {
      expect(windowOpenResponse(request)).toEqual({ action: 'deny' })
    })
  }
})

describe('main grants web permissions to the app renderer only', () => {
  const cases: [string, string, boolean][] = [
    ['the app renderer', APP_URL, true],
    ['a Card', CARD, false],
    ['a web page', 'https://example.com/', false],
    ['another file', 'file:///tmp/other/index.html', false],
    ['a frame with no URL yet', '', false],
    ['about:blank', 'about:blank', false],
  ]
  for (const [name, url, granted] of cases) {
    it(`${granted ? 'grants' : 'refuses'}: ${name}`, () => {
      expect(grantsPermission(url, isAppUrl)).toBe(granted)
    })
  }
})

describe('installWebPolicy puts the decisions on every web contents and the session', () => {
  beforeEach(() => {
    electron.appListeners.clear()
    electron.permissionHandler = undefined
    installWebPolicy(isAppUrl)
  })

  function created() {
    const fake = fakeContents()
    const listeners = electron.appListeners.get('web-contents-created') ?? []
    expect(listeners).toHaveLength(1)
    for (const listener of listeners) listener({}, fake.contents)
    return fake
  }

  it('refuses a window that a Card frame asks for with an empty referrer, and one the window asks for', () => {
    const fake = created()
    expect(fake.open(details('https://127.0.0.1:9/', ''))).toEqual({ action: 'deny' })
    expect(fake.open(details('https://example.com/', APP_URL))).toEqual({ action: 'deny' })
  })

  it('keeps a Card frame on its own origin and the window off Cards', () => {
    const fake = created()
    expect(fake.navigate({ isMainFrame: false, frameUrl: CARD, url: 'worfy-card://c1.0a1b2c3d/page.html' })).toBe(true)
    expect(fake.navigate({ isMainFrame: false, frameUrl: CARD, url: 'worfy-card://c2.0a1b2c3d/index.html' })).toBe(false)
    expect(fake.navigate({ isMainFrame: false, frameUrl: CARD, url: 'https://example.com/' })).toBe(false)
    expect(fake.navigate({ isMainFrame: true, frameUrl: APP_URL, url: CARD })).toBe(false)
    expect(fake.navigate({ isMainFrame: true, frameUrl: '', url: APP_URL })).toBe(true)
  })

  it('lets an Integration’s sign-in window follow the service to any site, and only that window; its new windows stay refused', () => {
    const signIn = created()
    allowSignInNavigation(signIn.contents)
    expect(signIn.navigate({ isMainFrame: true, frameUrl: 'https://auth.example.test/authorize', url: 'https://sso.example.test/login' })).toBe(true)
    expect(signIn.open(details('https://popup.example.test/', 'https://auth.example.test/'))).toEqual({ action: 'deny' })
    const window = created()
    expect(window.navigate({ isMainFrame: true, frameUrl: APP_URL, url: 'https://sso.example.test/login' })).toBe(false)
  })

  it('answers permission requests: the renderer yes, a Card and anything else no', () => {
    const answer = (requestingUrl: string): unknown => {
      const callback = vi.fn()
      electron.permissionHandler?.({}, 'notifications', callback, { requestingUrl })
      expect(callback).toHaveBeenCalledTimes(1)
      return callback.mock.calls[0]?.[0]
    }
    expect(answer(APP_URL)).toBe(true)
    expect(answer(CARD)).toBe(false)
    expect(answer('https://example.com/')).toBe(false)
    expect(answer('')).toBe(false)
  })
})

// The page a Card's picture is taken from (worfy-results ticket 07; ADR-0121; ADR-0078 item 3 as amended).
describe('installWebPolicy: the snapshot page of a Card', () => {
  const SRC = 'worfy-card://c1.0a1b2c3d/index.html'
  let expected: string | null
  let guests: unknown[]

  beforeEach(() => {
    electron.appListeners.clear()
    expected = SRC
    guests = []
    installCardPictures({ expectedSrc: () => expected, guestCreated: (guest: unknown) => (guests.push(guest), true) } as unknown as CardPictures)
    installWebPolicy(isAppUrl)
  })

  /** The window, as installWebPolicy sees it: asks a <webview> on `partition` to attach; answers whether it may, and its preferences. */
  function attach(partition: string, src = SRC) {
    const listeners = new Map<string, Listener>()
    const window = { getType: () => 'window', on: (event: string, listener: Listener) => listeners.set(event, listener), setWindowOpenHandler: () => undefined }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, window)
    const preventDefault = vi.fn()
    const webPreferences: Record<string, unknown> = { contextIsolation: true, sandbox: true, partition }
    listeners.get('will-attach-webview')?.({ preventDefault }, webPreferences, { src, partition })
    return { attached: preventDefault.mock.calls.length === 0, webPreferences }
  }

  it('attaches only the page main waits for, and with no dialogs', () => {
    const attached = attach(SNAPSHOT_PARTITION)
    expect(attached.attached).toBe(true)
    expect(attached.webPreferences.disableDialogs).toBe(true)
    expect(attach(SNAPSHOT_PARTITION, 'worfy-card://c2.0a1b2c3d/index.html').attached).toBe(false)
    expected = null
    expect(attach(SNAPSHOT_PARTITION).attached).toBe(false)
  })

  it('its guest is no Browser: main’s pictures guard it, and the Browser’s window rules are not put on it', () => {
    const setWindowOpenHandler = vi.fn()
    const guest = { getType: () => 'webview', session: sessionOf(SNAPSHOT_PARTITION), on: vi.fn(), setWindowOpenHandler, forcefullyCrashRenderer: vi.fn() }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    expect(guests).toEqual([guest])
    expect(setWindowOpenHandler).not.toHaveBeenCalled()
    expect(guest.forcefullyCrashRenderer).not.toHaveBeenCalled()
  })

  it('a guest on the snapshot session main does not know is stopped', () => {
    installCardPictures({ expectedSrc: () => null, guestCreated: () => false } as unknown as CardPictures)
    const guest = { getType: () => 'webview', session: sessionOf(SNAPSHOT_PARTITION), on: vi.fn(), setWindowOpenHandler: vi.fn(), forcefullyCrashRenderer: vi.fn() }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    expect(guest.forcefullyCrashRenderer).toHaveBeenCalledTimes(1)
  })
})

// The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06).
describe('installWebPolicy: the page of the prototype viewer', () => {
  const SRC = 'worfy-prototype://prototypes-0a1b2c3d/look/board.html'
  const WINDOW_ID = 7
  const SNAPSHOT_SRC = 'worfy-card://c1.0a1b2c3d/index.html'
  let expected: Map<number, string>
  let guests: unknown[]
  /** The <webview>s main told the viewers it let attach: window id and address. */
  let attaching: [number, string][]

  beforeEach(() => {
    electron.appListeners.clear()
    expected = new Map([[WINDOW_ID, SRC]])
    guests = []
    attaching = []
    installCardPictures({ expectedSrc: () => SNAPSHOT_SRC, guestCreated: () => false } as unknown as CardPictures)
    installPrototypeViewers({
      expectedSrc: (id: number, src: string) => (expected.get(id) === src ? src : null),
      attaching: (id: number, src: string) => attaching.push([id, src]),
      guestCreated: (guest: unknown) => (guests.push(guest), true),
    } as unknown as PrototypeViewers)
    installWebPolicy(isAppUrl, () => ['worfy-browser-test'])
  })

  /** Window `id` asks a <webview> on `partition` at `src` to attach; answers whether it may, and its preferences. */
  function attach(partition: string, src = SRC, id = WINDOW_ID) {
    const listeners = new Map<string, Listener>()
    const window = { id, getType: () => 'window', on: (event: string, listener: Listener) => listeners.set(event, listener), setWindowOpenHandler: () => undefined }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, window)
    const preventDefault = vi.fn()
    const webPreferences: Record<string, unknown> = { contextIsolation: true, sandbox: true, partition }
    listeners.get('will-attach-webview')?.({ preventDefault }, webPreferences, { src, partition, allowpopups: false })
    return { attached: preventDefault.mock.calls.length === 0, webPreferences }
  }

  it('attaches only the prototype the asking window opens, with no dialogs', () => {
    const attached = attach(VIEWER_PARTITION)
    expect(attached.attached).toBe(true)
    expect(attached.webPreferences.disableDialogs).toBe(true)
    expect(attach(VIEWER_PARTITION, 'worfy-prototype://prototypes-0a1b2c3d/look/other.html').attached).toBe(false)
    expect(attach(VIEWER_PARTITION, SRC, WINDOW_ID + 1).attached, 'another window opens no prototype').toBe(false)
    expected.clear()
    expect(attach(VIEWER_PARTITION).attached).toBe(false)
    // Only the one let attach is named to the viewers: its guest, made next, is that viewer's page.
    expect(attaching).toEqual([[WINDOW_ID, SRC]])
  })

  it('the viewer’s page does not attach on the snapshot partition, nor a snapshot or a Browser page on the viewer’s', () => {
    expect(attach(SNAPSHOT_PARTITION).attached, 'the viewer’s address is not the snapshot main waits for').toBe(false)
    expect(attach(VIEWER_PARTITION, SNAPSHOT_SRC).attached, 'the snapshot page on the viewer’s partition').toBe(false)
    expect(attach(VIEWER_PARTITION, 'https://example.com/').attached, 'a Browser page on the viewer’s partition').toBe(false)
  })

  it('its guest is no Browser: the viewers guard it, and the Browser’s window rules are not put on it', () => {
    const setWindowOpenHandler = vi.fn()
    const guest = { getType: () => 'webview', session: sessionOf(VIEWER_PARTITION), on: vi.fn(), setWindowOpenHandler, forcefullyCrashRenderer: vi.fn() }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    expect(guests).toEqual([guest])
    expect(setWindowOpenHandler).not.toHaveBeenCalled()
    expect(guest.forcefullyCrashRenderer).not.toHaveBeenCalled()
  })

  it('a guest on the viewer’s session the viewers do not take is stopped', () => {
    installPrototypeViewers({ expectedSrc: () => null, guestCreated: () => false } as unknown as PrototypeViewers)
    const guest = { getType: () => 'webview', session: sessionOf(VIEWER_PARTITION), on: vi.fn(), setWindowOpenHandler: vi.fn(), forcefullyCrashRenderer: vi.fn() }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    expect(guest.forcefullyCrashRenderer).toHaveBeenCalledTimes(1)
  })
})

// A prototype of the Epic overview's materials in the prototype viewer (worfy-epic-overview ticket 08): the app's
// PrototypeViewers over a stand-in session, with a stand-in reader of the materials. The same walls as any prototype.
describe('installWebPolicy: a prototype of an Epic’s materials in the prototype viewer', () => {
  const WINDOW_ID = 7
  let src: string

  const viewerSession = {
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    webRequest: { onBeforeRequest: () => undefined },
    on: () => undefined,
    protocol: { handle: () => undefined },
  }

  beforeEach(async () => {
    electron.appListeners.clear()
    const viewers = new PrototypeViewers({
      session: () => viewerSession,
      topicFolder: () => Promise.resolve(null),
      theme: () => 'light',
      onThemeChange: () => undefined,
      escape: () => undefined,
      material: () => Promise.resolve({ name: 'board.html', read: () => Promise.resolve(new Uint8Array()) }),
    })
    installPrototypeViewers(viewers)
    installWebPolicy(isAppUrl, () => ['worfy-browser-test'])
    const host = { id: WINDOW_ID, isDestroyed: () => false, once: () => undefined, send: () => undefined }
    src = (await viewers.show(host, { projectId: 'demo-0a1b2c3d', epic: 'demo-shop', path: '/work/shop/.scratch/demo-shop/proto/board.html' })).src
  })

  /** Window `id` asks a <webview> on `partition` at `at` to attach; answers whether it may, and its preferences. */
  function attach(partition: string, at = src, id = WINDOW_ID, params: Record<string, unknown> = {}) {
    const listeners = new Map<string, Listener>()
    const window = { id, getType: () => 'window', on: (event: string, listener: Listener) => listeners.set(event, listener), setWindowOpenHandler: () => undefined }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, window)
    const preventDefault = vi.fn()
    const webPreferences: Record<string, unknown> = { contextIsolation: true, sandbox: true, partition }
    listeners.get('will-attach-webview')?.({ preventDefault }, webPreferences, { src: at, partition, allowpopups: false, ...params })
    return { attached: preventDefault.mock.calls.length === 0, webPreferences }
  }

  /** A guest web contents made on `partition` for window `hostId`, as Electron hands it to `web-contents-created`. */
  function guestOn(partition: string, hostId = WINDOW_ID) {
    const listeners = new Map<string, Listener[]>()
    let openHandler: (() => unknown) | undefined
    const guest = {
      getType: () => 'webview',
      session: sessionOf(partition),
      hostWebContents: { id: hostId },
      on: (event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
      setWindowOpenHandler: (handler: () => unknown) => (openHandler = handler),
      setWebRTCIPHandlingPolicy: vi.fn(),
      debugger: { isAttached: () => true, attach: () => undefined, sendCommand: () => Promise.resolve({}) },
      forcefullyCrashRenderer: vi.fn(),
    }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    return {
      guest,
      open: () => openHandler?.(),
      /** Whether the guest may go to `url`. */
      goes: (url: string) => {
        const preventDefault = vi.fn()
        for (const listener of listeners.get('will-navigate') ?? []) listener({ url, preventDefault })
        return preventDefault.mock.calls.length === 0
      },
    }
  }

  it('attaches only at the address of the prototype its window opens, on the viewer’s partition, with no dialogs and no popups', () => {
    expect(src).toMatch(/^worfy-prototype:\/\/material-[0-9a-f-]{36}\/board\.html$/u)
    expect(attach(VIEWER_PARTITION, src.replace('board.html', 'style.css')).attached, 'a file beside it').toBe(false)
    expect(attach(VIEWER_PARTITION, src, WINDOW_ID + 1).attached, 'another window opens no prototype').toBe(false)
    expect(attach(VIEWER_PARTITION, src, WINDOW_ID, { allowpopups: true }).attached, 'allowpopups').toBe(false)
    expect(attach(PDF_PARTITION).attached, 'the PDF viewer’s partition').toBe(false)
    expect(attach(SNAPSHOT_PARTITION).attached, 'the snapshot partition').toBe(false)
    const attached = attach(VIEWER_PARTITION)
    expect(attached.attached).toBe(true)
    expect(attached.webPreferences.disableDialogs).toBe(true)
    expect(attached.webPreferences.preload, 'no preload, so no window.worfy').toBeUndefined()
    // The guest made next is that viewer's page: it is kept, opens no window and stays on the prototype's address.
    const { guest, open, goes } = guestOn(VIEWER_PARTITION)
    expect(guest.forcefullyCrashRenderer).not.toHaveBeenCalled()
    expect(open()).toEqual({ action: 'deny' })
    expect(goes(`${src}#section`)).toBe(true)
    expect(goes(src.replace('board.html', 'other.html')), 'another file of its folder').toBe(false)
    expect(goes('https://example.com/')).toBe(false)
  })

  it('a guest on the viewer’s session no <webview> was let attach for is stopped, and so is one of another window', () => {
    expect(guestOn(VIEWER_PARTITION).guest.forcefullyCrashRenderer).toHaveBeenCalled()
    expect(attach(VIEWER_PARTITION).attached).toBe(true)
    expect(guestOn(VIEWER_PARTITION, WINDOW_ID + 1).guest.forcefullyCrashRenderer).toHaveBeenCalled()
  })
})

// The PDF viewer of the Epic overview (worfy-epic-overview ticket 07): the app's PdfViewers over a stand-in session.
describe('installWebPolicy: the PDF viewer', () => {
  const WINDOW_ID = 7
  const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
  let viewers: PdfViewers
  let src: string

  /** A stand-in of the PDF viewer's session: what its walls need, doing nothing. */
  const pdfSession = {
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    webRequest: { onBeforeRequest: () => undefined },
    on: () => undefined,
    protocol: { handle: () => undefined },
  }

  beforeEach(() => {
    electron.appListeners.clear()
    viewers = new PdfViewers({ session: () => pdfSession })
    installPdfViewers(viewers)
    installWebPolicy(isAppUrl, () => ['worfy-browser-test'])
    const host = { id: WINDOW_ID, isDestroyed: () => false, once: () => undefined, send: () => undefined }
    src = viewers.show(host, { name: 'paper.pdf', bytes: PDF }).src
  })

  /** Window `id` asks a <webview> on `partition` at `at` to attach; answers whether it may, and its preferences. */
  function attach(partition: string, at = src, id = WINDOW_ID, params: Record<string, unknown> = {}) {
    const listeners = new Map<string, Listener>()
    const window = { id, getType: () => 'window', on: (event: string, listener: Listener) => listeners.set(event, listener), setWindowOpenHandler: () => undefined }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, window)
    const preventDefault = vi.fn()
    const webPreferences: Record<string, unknown> = { contextIsolation: true, sandbox: true, partition }
    listeners.get('will-attach-webview')?.({ preventDefault }, webPreferences, { src: at, partition, allowpopups: false, ...params })
    return { attached: preventDefault.mock.calls.length === 0, webPreferences }
  }

  /** A guest web contents made on `partition` for window `hostId`, as Electron hands it to `web-contents-created`. */
  function guestOn(partition: string, hostId = WINDOW_ID) {
    const listeners = new Map<string, Listener[]>()
    let openHandler: (() => unknown) | undefined
    const guest = {
      getType: () => 'webview',
      session: sessionOf(partition),
      hostWebContents: { id: hostId },
      on: (event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
      setWindowOpenHandler: (handler: () => unknown) => (openHandler = handler),
      setWebRTCIPHandlingPolicy: vi.fn(),
      forcefullyCrashRenderer: vi.fn(),
    }
    for (const listener of electron.appListeners.get('web-contents-created') ?? []) listener({}, guest)
    return {
      guest,
      open: () => openHandler?.(),
      /** Whether the main frame of the guest may go to `url`. */
      goes: (url: string) => {
        const preventDefault = vi.fn()
        for (const listener of listeners.get('will-navigate') ?? []) listener({ url, isMainFrame: true, preventDefault })
        return preventDefault.mock.calls.length === 0
      },
    }
  }

  it('attaches only the PDF the asking window opens, with no dialogs, and names it to the viewers', () => {
    expect(attach(PDF_PARTITION, `${src}x`).attached, 'another address').toBe(false)
    expect(attach(PDF_PARTITION, src, WINDOW_ID + 1).attached, 'another window opens no PDF').toBe(false)
    expect(attach(PDF_PARTITION, src, WINDOW_ID, { plugins: true }).attached, 'the plugins attribute').toBe(false)
    const attached = attach(PDF_PARTITION)
    expect(attached.attached).toBe(true)
    expect(attached.webPreferences.disableDialogs).toBe(true)
    // The guest made next is that viewer's page: it is kept, gets no window and stays on the PDF.
    const { guest, open, goes } = guestOn(PDF_PARTITION)
    expect(guest.forcefullyCrashRenderer).not.toHaveBeenCalled()
    expect(open()).toEqual({ action: 'deny' })
    expect(goes(`${src}#page=2`)).toBe(true)
    expect(goes('https://example.com/')).toBe(false)
  })

  it('the PDF’s page does not attach on another viewer’s partition, nor a Browser page on the PDF’s', () => {
    expect(attach(VIEWER_PARTITION).attached).toBe(false)
    expect(attach(SNAPSHOT_PARTITION).attached).toBe(false)
    expect(attach(PDF_PARTITION, 'https://example.com/a.pdf').attached).toBe(false)
  })

  it('a guest on the PDF session no <webview> was let attach for is stopped, and so is one of another window', () => {
    expect(guestOn(PDF_PARTITION).guest.forcefullyCrashRenderer).toHaveBeenCalled()
    expect(attach(PDF_PARTITION).attached).toBe(true)
    expect(guestOn(PDF_PARTITION, WINDOW_ID + 1).guest.forcefullyCrashRenderer).toHaveBeenCalled()
  })
})

/** The session the mocked electron keeps for a partition. */
function sessionOf(partition: string): unknown {
  return (vi.mocked(session).fromPartition as unknown as (name: string) => unknown)(partition)
}
