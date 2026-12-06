// The app-wide web policy of src/main/window.ts over a mocked `electron` module: which windows a
// page may open, which permissions it is granted and where its frames may navigate. These are
// main's own decisions, checked here without the Card iframe's sandbox in front of them: a Card's
// popup reaches main with an empty referrer, so the decision must not depend on who opened it.
import { session, type HandlerDetails, type WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SNAPSHOT_PARTITION } from '../../src/main/browser/attach-policy'
import { appUrlMatcher } from '../../src/main/ipc/index'
import { installCardPictures, type CardPictures } from '../../src/main/results/card-pictures'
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

/** The session the mocked electron keeps for a partition. */
function sessionOf(partition: string): unknown {
  return (vi.mocked(session).fromPartition as unknown as (name: string) => unknown)(partition)
}
