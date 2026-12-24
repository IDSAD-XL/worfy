// The pictures of the Cards in main (worfy-results ticket 07; ADR-0121, the webview way): src/main/results/card-pictures.ts over a
// real data folder, with stand-ins for what only Electron has — the session of the snapshot partition and the guest web
// contents of the <webview>. What the owner sees and what the Card cannot do: the picture comes only while the window is
// shown, one at a time, after load and quiet, by the limit; it lies in the Project data folder and nothing else is
// written; the page gets no network, no permission, no window, no download and no navigation off its Card; its storage
// is cleared before and after; two failures leave the tile drawn until the files change.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SNAPSHOT_PARTITION } from '../../src/main/browser/attach-policy'
import { CardPictures, cardPictureStamp, PICTURE_RETAKE_MS, SNAPSHOT_LIMIT_MS, SNAPSHOT_SETTLE_MS, SNAPSHOT_TIMING, snapshotNavigationAllowed, snapshotRequestAllowed, type CapturedPicture, type CardPicturesDeps, type SnapshotGuest, type SnapshotSession } from '../../src/main/results/card-pictures'
import { newestChange } from '../../src/main/results/sources'
import { cardPictureName, cardPictureUrl, type PictureTheme } from '../../src/shared/images'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const PROJECT = 'demo-0000000a'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

type Listener = (...args: unknown[]) => void

interface FakeSession extends SnapshotSession {
  cleared: number
  permission: ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null
  check: (() => boolean) | null
  filter: ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void) | null
  download: ((event: unknown, item: { cancel(): void }) => void) | null
  handler: ((request: Request) => Response | Promise<Response>) | null
  proxy: { proxyRules: string; proxyBypassRules: string } | null
}

function fakeSession(): FakeSession {
  const session: FakeSession = {
    cleared: 0,
    permission: null,
    check: null,
    filter: null,
    download: null,
    handler: null,
    setPermissionRequestHandler: (handler) => (session.permission = handler),
    setPermissionCheckHandler: (handler) => (session.check = handler),
    webRequest: { onBeforeRequest: (listener) => (session.filter = listener) },
    on: (_event, listener) => (session.download = listener),
    protocol: { handle: (_scheme, handler) => (session.handler = handler) },
    proxy: null,
    setProxy: (config) => {
      session.proxy = config
      return Promise.resolve()
    },
    clearStorageData: () => {
      session.cleared += 1
      return Promise.resolve()
    },
  }
  return session
}

interface FakeGuest extends SnapshotGuest {
  emit(event: string, ...args: unknown[]): void
  destroy(): void
  crashed: number
  webrtc: string | null
  /** The commands sent over the guest's debugger, in order. */
  commands: { method: string; params?: object }[]
  open: (() => { action: 'deny' }) | null
  navigate(url: string): boolean
}

function fakeGuest(session: unknown, capture: () => Promise<CapturedPicture>): FakeGuest {
  const listeners = new Map<string, Listener[]>()
  let destroyed = false
  let attached = false
  const guest: FakeGuest = {
    session,
    crashed: 0,
    open: null,
    isDestroyed: () => destroyed,
    capturePage: capture,
    setWindowOpenHandler: (handler) => (guest.open = handler),
    setAudioMuted: () => undefined,
    webrtc: null,
    setWebRTCIPHandlingPolicy: (policy: string) => (guest.webrtc = policy),
    commands: [],
    debugger: {
      isAttached: () => attached,
      attach: () => {
        attached = true
      },
      sendCommand: (method: string, params?: object) => {
        guest.commands.push({ method, params })
        return Promise.resolve({})
      },
    },
    forcefullyCrashRenderer: () => (guest.crashed += 1),
    on: (event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    emit: (event, ...args) => {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    destroy: () => {
      destroyed = true
      guest.emit('destroyed')
    },
    navigate: (url) => {
      let allowed = true
      guest.emit('will-frame-navigate', { url, preventDefault: () => (allowed = false) })
      return allowed
    },
  } as FakeGuest
  return guest
}

const picture = (bytes: Uint8Array = PNG): CapturedPicture => ({ isEmpty: () => bytes.length === 0, toPNG: () => bytes })

let scratch: string
let dataDir: string
let cardsDir: string
let session: FakeSession
let theme: PictureTheme
let pictures: CardPictures
let changes: string[]

const cardFile = (id: string): string => join(cardsDir, id, 'index.html')
const dataFile = (id: string): string => join(dataDir, 'card-data', `${id}.json`)
const picturesDir = (): string => join(dataDir, 'card-pictures')
const listPictures = (): string[] => readdirSync(picturesDir(), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()

/** The stamp of a Card as main sees it now: its files and its data. */
async function stampOf(id: string): Promise<string> {
  const changedAt = (await newestChange(join(cardsDir, id)))!
  return cardPictureStamp(changedAt, await pictures.dataChangedAt(PROJECT, id))
}

/** Writes every file of the folder, for the test that nothing but the pictures changed. */
function snapshotTree(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files[path] = `${statSync(path).mtimeMs}:${readFileSync(path, 'base64')}`
  }
  return files
}

const TIMING = { settleMs: 40, limitMs: 400, reserveMs: 60, releaseMs: 60, retakeMs: 300 }

function make(overrides: Partial<CardPicturesDeps> = {}): CardPictures {
  // This test's session: a picture of an earlier test that ends late clears its own.
  const own = session
  return new CardPictures({
    folders: (projectId) => {
      if (projectId !== PROJECT) throw new Error(`no Project ${projectId}`)
      return { dataDir, cardsDir }
    },
    nodeSize: (_projectId, cardId) => (cardId === 'c1' ? { width: 300, height: 220 } : null),
    cardData: (_projectId, cardId) => {
      try {
        return JSON.parse(readFileSync(dataFile(cardId), 'utf8')) as unknown
      } catch {
        return null
      }
    },
    workflow: () => Promise.resolve({ epics: [], tickets: [] }),
    changedAt: (_projectId, cardId) => newestChange(join(cardsDir, cardId)),
    theme: () => theme,
    session: () => own,
    timing: TIMING,
    ...overrides,
  })
}

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-card-pictures-')))
  dataDir = join(scratch, 'data', PROJECT)
  cardsDir = join(dataDir, 'cards')
  for (const id of ['c1', 'c2']) {
    mkdirSync(join(cardsDir, id), { recursive: true })
    writeFileSync(cardFile(id), `<!doctype html><title>${id}</title><p>${id}</p>`)
  }
  mkdirSync(join(dataDir, 'card-data'), { recursive: true })
  writeFileSync(dataFile('c1'), JSON.stringify({ n: 1 }))
  session = fakeSession()
  theme = 'light'
  pictures = make()
  changes = []
  pictures.onChange((projectId) => changes.push(projectId))
})

afterEach(() => {
  removeTestTree(scratch)
})

/** Starts the picture of `id`, attaches its page and lets it load; answers the guest and the token. */
async function takeWith(id: string, capture: () => Promise<CapturedPicture>): Promise<{ guest: FakeGuest; token: string; taken: Promise<boolean> }> {
  const answer = await pictures.start({ projectId: PROJECT, cardId: id, stamp: await stampOf(id), theme }, true)
  if (answer.status !== 'page') throw new Error(`no page: ${answer.status}`)
  const guest = fakeGuest(session, capture)
  expect(pictures.guestCreated(guest)).toBe(true)
  const taken = pictures.wait(answer.token)
  guest.emit('did-start-loading')
  guest.emit('did-stop-loading')
  return { guest, token: answer.token, taken }
}

describe('a picture is taken only when asked for the version and theme main sees, with the window on screen, one at a time', () => {
  it('answers the page of the Card: the snapshot partition, the Card’s own address, the size of its Node', async () => {
    const answer = await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp: await stampOf('c1'), theme: 'light' }, true)
    expect(answer).toMatchObject({ status: 'page', partition: SNAPSHOT_PARTITION, src: 'worfy-card://c1.0000000a/index.html', width: 300, height: 220 })
    expect(pictures.expectedSrc()).toBe('worfy-card://c1.0000000a/index.html')
  })

  it('a Card no Node shows gets the size of a new Card Node', async () => {
    const answer = await pictures.start({ projectId: PROJECT, cardId: 'c2', stamp: await stampOf('c2'), theme: 'light' }, true)
    expect(answer).toMatchObject({ status: 'page', width: 360, height: 280 })
  })

  it('skips while the window is not on screen, for another theme than worfy’s, for a version that is not the Card’s now', async () => {
    const stamp = await stampOf('c1')
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp, theme: 'light' }, false)).toEqual({ status: 'skip' })
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp, theme: 'dark' }, true)).toEqual({ status: 'skip' })
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp: '0'.repeat(16), theme: 'light' }, true)).toEqual({ status: 'skip' })
    expect(await pictures.start({ projectId: PROJECT, cardId: 'gone', stamp, theme: 'light' }, true)).toEqual({ status: 'skip' })
    expect(pictures.expectedSrc()).toBeNull()
  })

  it('one at a time: a second Card waits (`busy`) until the first picture is over', async () => {
    const first = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c2', stamp: await stampOf('c2'), theme: 'light' }, true)).toEqual({ status: 'busy' })
    expect(await first.taken).toBe(true)
    first.guest.destroy()
    expect((await pictures.start({ projectId: PROJECT, cardId: 'c2', stamp: await stampOf('c2'), theme: 'light' }, true)).status).toBe('page')
  })
})

describe('the picture: after load and 1.5 s of quiet, by the limit at the latest, kept in the Project data folder', () => {
  it('takes the guest’s own picture once the page is quiet, and keeps it under the Card’s version and theme', async () => {
    const capture = vi.fn(() => Promise.resolve(picture()))
    const stamp = await stampOf('c1')
    const { taken } = await takeWith('c1', capture)
    expect(capture).not.toHaveBeenCalled()
    expect(await taken).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(listPictures()).toEqual([cardPictureName('c1', stamp, 'light')])
    expect(readFileSync(join(picturesDir(), cardPictureName('c1', stamp, 'light')))).toEqual(PNG)
    expect(changes).toEqual([PROJECT])
    expect((await pictures.images(PROJECT, [{ cardId: 'c1', changedAt: (await newestChange(join(cardsDir, 'c1')))!, dataChangedAt: await pictures.dataChangedAt(PROJECT, 'c1') }])).get('c1')).toEqual({
      status: 'picture',
      stamp,
      light: cardPictureName('c1', stamp, 'light'),
      dark: null,
      gaveUp: false,
    })
  })

  it('a navigation inside the Card starts the quiet again: the picture is of the page it went to', async () => {
    const capture = vi.fn(() => Promise.resolve(picture()))
    const { guest, taken } = await takeWith('c1', capture)
    await new Promise((resolve) => setTimeout(resolve, TIMING.settleMs / 2))
    guest.emit('did-start-loading')
    await new Promise((resolve) => setTimeout(resolve, TIMING.settleMs * 1.5))
    expect(capture).not.toHaveBeenCalled()
    guest.emit('did-stop-loading')
    expect(await taken).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('a page that is never quiet is taken at the limit; one that never loads is a failure there', async () => {
    const capture = vi.fn(() => Promise.resolve(picture()))
    const started = Date.now()
    const busy = await takeWith('c1', capture)
    const loads = setInterval(() => {
      busy.guest.emit('did-start-loading')
      busy.guest.emit('did-stop-loading')
    }, TIMING.settleMs / 4)
    expect(await busy.taken).toBe(true)
    clearInterval(loads)
    expect(Date.now() - started).toBeLessThanOrEqual(TIMING.limitMs + ms(200))
    busy.guest.destroy()

    const answer = await pictures.start({ projectId: PROJECT, cardId: 'c2', stamp: await stampOf('c2'), theme }, true)
    if (answer.status !== 'page') throw new Error(answer.status)
    const silent = fakeGuest(session, capture)
    pictures.guestCreated(silent)
    expect(await pictures.wait(answer.token)).toBe(false)
  })

  it('a hung page whose picture never comes ends at the limit, and its renderer is stopped', async () => {
    const started = Date.now()
    const { guest, taken } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    expect(await taken).toBe(false)
    expect(Date.now() - started).toBeLessThanOrEqual(TIMING.limitMs + ms(200))
    await vi.waitFor(() => expect(guest.crashed).toBe(1), { timeout: ms(2000), interval: 10 })
    expect(readdirSync(dataDir)).not.toContain('card-pictures')
  })

  it('a picture kept after its tile left the screen is told to the list, once (worfy-polish ticket 415)', async () => {
    const { guest, taken } = await takeWith('c1', () =>
      Promise.resolve({
        isEmpty: () => false,
        // The picture is made; the tile leaves while its file is written.
        toPNG: () => {
          guest.destroy()
          return PNG
        },
      }),
    )
    // The window had no page to wait for any more.
    expect(await taken).toBe(false)
    await vi.waitFor(() => expect(changes).toEqual([PROJECT]), { timeout: ms(2000), interval: 10 })
    expect(listPictures()).toEqual([cardPictureName('c1', await stampOf('c1'), 'light')])
    // Kept, so the window is not given the page again: the list is the only one to say it is there.
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp: await stampOf('c1'), theme }, true)).toEqual({ status: 'skip' })
    expect(changes).toEqual([PROJECT])
  })

  it('a new picture of a theme replaces the Card’s older one of that theme, and leaves the other theme’s', async () => {
    const first = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await first.taken).toBe(true)
    first.guest.destroy()
    const oldStamp = await stampOf('c1')
    // A change of the files: taken again at once (a change of the data alone waits, see below).
    writeFileSync(cardFile('c1'), '<!doctype html><title>c1</title><p>two</p>')
    utimesSync(cardFile('c1'), new Date(), new Date(Date.now() + 5000))
    theme = 'dark'
    const dark = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await dark.taken).toBe(true)
    dark.guest.destroy()
    theme = 'light'
    const light = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await light.taken).toBe(true)
    const stamp = await stampOf('c1')
    expect(stamp).not.toBe(oldStamp)
    expect(listPictures()).toEqual([cardPictureName('c1', stamp, 'dark'), cardPictureName('c1', stamp, 'light')].sort())
  })
})

describe('taken again when the files, the data or the theme change; two failures leave the tile drawn until the files change', () => {
  const versionOf = async (id: string) => ({ cardId: id, changedAt: (await newestChange(join(cardsDir, id)))!, dataChangedAt: await pictures.dataChangedAt(PROJECT, id) })

  it('the version a picture must show changes with the Card’s files and with its data; a kept picture is then missing', async () => {
    const first = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await first.taken).toBe(true)
    first.guest.destroy()
    const before = (await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!
    expect(before.light).not.toBeNull()
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 3 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    const afterData = (await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!
    expect(afterData.stamp).not.toBe(before.stamp)
    // A change of the data alone: the picture of the same files stays shown until the new one is taken.
    expect(afterData.light).toBe(before.light)
    writeFileSync(join(cardsDir, 'c1', 'app.js'), 'console.log(1)')
    utimesSync(join(cardsDir, 'c1', 'app.js'), new Date(), new Date(Date.now() + 20_000))
    const afterFiles = (await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!
    expect(afterFiles.stamp.slice(0, 8)).not.toBe(afterData.stamp.slice(0, 8))
    // A change of the files: the picture of the old files is not shown.
    expect(afterFiles.light).toBeNull()
    // The theme: each has its own picture, so a picture of the other theme is missing until it is taken.
    expect(afterFiles.dark).toBeNull()
  })

  it('two failures in a row: gave up, the window is not given the page again; a change of the files tries again', async () => {
    for (let n = 0; n < 2; n += 1) {
      const attempt = await takeWith('c1', () => Promise.resolve(picture(new Uint8Array())))
      expect(await attempt.taken).toBe(false)
      attempt.guest.destroy()
    }
    expect(changes).toEqual([PROJECT, PROJECT])
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(true)
    expect(await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp: await stampOf('c1'), theme }, true)).toEqual({ status: 'skip' })
    // A change of the data alone does not try again: the failures are those of the files.
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 9 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(true)
    writeFileSync(cardFile('c1'), '<!doctype html><title>c1</title><p>new</p>')
    utimesSync(cardFile('c1'), new Date(), new Date(Date.now() + 20_000))
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(false)
    const again = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await again.taken).toBe(true)
  })

  it('a change of the data while the picture is under way does not end it: the picture is kept under the version it started', async () => {
    const stamp = await stampOf('c1')
    let shoot: (value: CapturedPicture) => void = () => undefined
    const attempt = await takeWith('c1', () => new Promise<CapturedPicture>((resolve) => (shoot = resolve)))
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 2 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    await new Promise((resolve) => setTimeout(resolve, TIMING.settleMs * 2))
    shoot(picture())
    expect(await attempt.taken).toBe(true)
    expect(listPictures()).toEqual([cardPictureName('c1', stamp, 'light')])
  })

  it('a picture kept after its tile left the screen ends the row of failures, as any other (worfy-polish ticket 415)', async () => {
    const fail = async () => {
      const attempt = await takeWith('c1', () => Promise.resolve(picture(new Uint8Array())))
      expect(await attempt.taken).toBe(false)
      attempt.guest.destroy()
    }
    await fail()
    const { guest } = await takeWith('c1', () => Promise.resolve({ isEmpty: () => false, toPNG: () => (guest.destroy(), PNG) }))
    await vi.waitFor(() => expect(changes).toEqual([PROJECT, PROJECT]), { timeout: ms(2000), interval: 10 })
    // The data changed, the files did not: the failures are still counted together.
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 2 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    await new Promise((resolve) => setTimeout(resolve, TIMING.retakeMs * 1.5))
    await fail()
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(false)
  })

  it('a change of the data alone is taken again no sooner than the re-take interval after the last picture (`later`)', async () => {
    const first = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await first.taken).toBe(true)
    first.guest.destroy()
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 2 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    const stamp = await stampOf('c1')
    const soon = await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp, theme }, true)
    if (soon.status !== 'later') throw new Error(`not later: ${soon.status}`)
    expect(soon.afterMs).toBeGreaterThan(0)
    expect(soon.afterMs).toBeLessThanOrEqual(TIMING.retakeMs)
    expect(pictures.expectedSrc()).toBeNull()
    // The other theme has no picture of these files yet: it is not held back.
    theme = 'dark'
    expect((await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp, theme: 'dark' }, true)).status).toBe('page')
    theme = 'light'
    await new Promise((resolve) => setTimeout(resolve, TIMING.limitMs + TIMING.releaseMs))
    await new Promise((resolve) => setTimeout(resolve, soon.afterMs))
    const again = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await again.taken).toBe(true)
    expect(listPictures()).toEqual([cardPictureName('c1', stamp, 'light')])
  })

  it('a window that asks with older data of the same files gets the page; the picture is kept under the version main sees', async () => {
    const asked = await stampOf('c1')
    writeFileSync(dataFile('c1'), JSON.stringify({ n: 5 }))
    utimesSync(dataFile('c1'), new Date(), new Date(Date.now() + 10_000))
    const now = await stampOf('c1')
    expect(now.slice(0, 8)).toBe(asked.slice(0, 8))
    const answer = await pictures.start({ projectId: PROJECT, cardId: 'c1', stamp: asked, theme }, true)
    if (answer.status !== 'page') throw new Error(`no page: ${answer.status}`)
    const guest = fakeGuest(session, () => Promise.resolve(picture()))
    pictures.guestCreated(guest)
    const taken = pictures.wait(answer.token)
    guest.emit('did-stop-loading')
    expect(await taken).toBe(true)
    expect(listPictures()).toEqual([cardPictureName('c1', now, 'light')])
  })

  it('worfy’s theme changed before the picture came: it is not kept under the old theme, and is no failure', async () => {
    const attempt = await takeWith('c1', () => {
      theme = 'dark'
      return Promise.resolve(picture())
    })
    expect(await attempt.taken).toBe(false)
    expect(existsSync(picturesDir()) ? listPictures() : []).toEqual([])
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(false)
    expect(changes).toEqual([])
  })

  it('a page that goes before its picture — the tile left the screen — is no failure of the Card', async () => {
    for (let n = 0; n < 3; n += 1) {
      const attempt = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
      attempt.guest.destroy()
      expect(await attempt.taken).toBe(false)
    }
    expect((await pictures.images(PROJECT, [await versionOf('c1')])).get('c1')!.gaveUp).toBe(false)
  })

  it('the pictures of a Card no longer in the list go with it', async () => {
    const first = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await first.taken).toBe(true)
    first.guest.destroy()
    await pictures.images(PROJECT, [await versionOf('c2')])
    expect(listPictures()).toEqual([])
  })
})

describe('the rights of the snapshot page (Q58)', () => {
  it('no network: only the Card’s own files, data: and about: go; https, http, ws and file are cancelled', async () => {
    await takeWith('c1', () => Promise.resolve(picture()))
    const verdict = (url: string): boolean => {
      let cancel: boolean | null = null
      session.filter!({ url }, (response) => (cancel = response.cancel))
      return cancel === false
    }
    expect(verdict('worfy-card://c1.0000000a/page2.html')).toBe(true)
    expect(verdict('data:text/plain,x')).toBe(true)
    expect(verdict('about:blank')).toBe(true)
    for (const url of ['https://example.com/', 'http://127.0.0.1:9/', 'wss://example.com/', 'file:///etc/hosts', 'worfy-image://attachments/a.png']) expect(verdict(url)).toBe(false)
    expect(snapshotRequestAllowed('https://example.com/')).toBe(false)
  })

  it('navigation only inside the Card’s own host: a second page of the Card yes, another Card, the web, a Card of a Linked machine no', async () => {
    const { guest } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    expect(guest.navigate('worfy-card://c1.0000000a/page2.html')).toBe(true)
    expect(guest.navigate('worfy-card://c2.0000000a/index.html')).toBe(false)
    expect(guest.navigate('https://example.com/')).toBe(false)
    expect(guest.navigate(`worfy-card://c1.0000000a.${'a'.repeat(32)}/index.html`)).toBe(false)
    expect(snapshotNavigationAllowed('c1.0000000a', 'about:blank')).toBe(false)
  })

  it('no window, no permission, no download', async () => {
    const { guest } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    expect(guest.open?.()).toEqual({ action: 'deny' })
    let granted: boolean | null = null
    session.permission!(null, 'notifications', (answer) => (granted = answer))
    expect(granted).toBe(false)
    expect(session.check!()).toBe(false)
    const item = { cancel: vi.fn() }
    session.download!({}, item)
    expect(item.cancel).toHaveBeenCalledTimes(1)
  })

  it('the page is drawn in the theme of its picture, not in whatever scheme the system or a debugger left on it', async () => {
    const scheme = (theme: string) => ({ method: 'Emulation.setEmulatedMedia', params: { features: [{ name: 'prefers-color-scheme', value: theme }] } })
    theme = 'dark'
    const { guest } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    // Set as the guest is made, and again when its document is ready: another client's emulation applied in between
    // (CI run 47625534658: the dark picture was drawn light) does not last to the picture.
    expect(guest.debugger.isAttached()).toBe(true)
    expect(guest.commands).toEqual([scheme('dark')])
    guest.emit('dom-ready')
    expect(guest.commands).toEqual([scheme('dark'), scheme('dark')])
  })

  it('no WebRTC past the CSP and the request filter, which do not see it: UDP only through a proxy, and there is none', async () => {
    const { guest } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    expect(guest.webrtc).toBe('disable_non_proxied_udp')
    // A proxy that answers nothing: TURN over TCP and preconnect reach no host the Card chooses, loopback included.
    expect(session.proxy).toEqual({ proxyRules: 'socks5://127.0.0.1:9', proxyBypassRules: '<-loopback>' })
  })

  it('its storage lives until the picture ends: cleared before the page comes and after it goes', async () => {
    const { taken } = await takeWith('c1', () => Promise.resolve(picture()))
    expect(session.cleared).toBe(1)
    expect(await taken).toBe(true)
    expect(session.cleared).toBe(2)
  })

  it('a guest on the snapshot session that main did not wait for is stopped; a guest of another session is not its business', async () => {
    const stray = fakeGuest(session, () => Promise.resolve(picture()))
    expect(pictures.guestCreated(stray)).toBe(true)
    expect(stray.crashed).toBe(1)
    expect(stray.open?.()).toEqual({ action: 'deny' })
    expect(pictures.guestCreated(fakeGuest({}, () => Promise.resolve(picture())))).toBe(false)
  })

  it('the page is served the Card’s own files with its data, between pictures nothing', async () => {
    const before = await session.handler?.(new Request('worfy-card://c1.0000000a/index.html'))
    expect(before).toBeUndefined()
    const { taken, guest } = await takeWith('c1', () => new Promise<CapturedPicture>(() => undefined))
    const page = await session.handler!(new Request('worfy-card://c1.0000000a/index.html'))
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('{"n":1}')
    expect((await session.handler!(new Request('worfy-card://c2.0000000a/index.html'))).status).toBe(404)
    guest.destroy()
    await taken
    expect((await session.handler!(new Request('worfy-card://c1.0000000a/index.html'))).status).toBe(404)
  })

  it('the picture is served to this Machine’s window from the Project data folder; a Linked machine is never given it', async () => {
    const stamp = await stampOf('c1')
    const { taken } = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await taken).toBe(true)
    const { appSharedImageStore, cardPictureImageStore } = await import('../../src/main/images/stores')
    const { createImageHandler } = await import('../../src/main/images/protocol')
    const projects = { ids: () => [PROJECT], dataDirOf: () => dataDir }
    const serve = createImageHandler((store) => cardPictureImageStore(store, projects))
    const name = cardPictureName('c1', stamp, 'light')
    const served = await serve({ url: cardPictureUrl(PROJECT, name)!, method: 'GET' })
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG)
    // The whole file, not a copy at a pinned address (`?width=` with `?v=` or a commit): the window keeps none of it.
    expect(served.headers.get('cache-control')).toBe('no-store')
    // Only the names of the store: not the Card's data, not a path out of the folder.
    expect((await serve({ url: `worfy-image://card-pictures-0000000a/${encodeURIComponent('../card-data/c1.json')}`, method: 'GET' })).status).toBe(404)
    expect(cardPictureImageStore('card-pictures-0000000b', projects)).toBeNull()
    // The stores a Linked machine may ask for over the link hold no Card picture.
    expect(appSharedImageStore('card-pictures-0000000a')).toBeNull()
  })

  it('writes nothing but the picture: the Card’s files and data stay as they were', async () => {
    const cards = snapshotTree(cardsDir)
    const data = snapshotTree(join(dataDir, 'card-data'))
    const { taken } = await takeWith('c1', () => Promise.resolve(picture()))
    expect(await taken).toBe(true)
    expect(snapshotTree(cardsDir)).toEqual(cards)
    expect(snapshotTree(join(dataDir, 'card-data'))).toEqual(data)
    expect(readdirSync(dataDir).sort()).toEqual(['card-data', 'card-pictures', 'cards'])
  })
})

describe('the limits the ticket names, as the app runs them', () => {
  it('1.5 s of quiet, 6 s at most with 0.5 s of it for the capture, a re-take for the data no sooner than 30 s', () => {
    expect(SNAPSHOT_SETTLE_MS).toBe(1500)
    expect(SNAPSHOT_LIMIT_MS).toBe(6000)
    expect(PICTURE_RETAKE_MS).toBe(30_000)
    // The engine of the app runs on these, not on numbers of its own.
    expect(SNAPSHOT_TIMING).toMatchObject({ settleMs: 1500, limitMs: 6000, reserveMs: 500, retakeMs: 30_000 })
  })
})
