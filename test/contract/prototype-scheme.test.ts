// The page a prototype's picture is taken from (worfy-results ticket 08; ADR-0121, the rights of the snapshot page):
// src/main/results/prototype-pages.ts — the worfy-prototype scheme of the snapshot session — and the picture engine of
// src/main/results/card-pictures.ts taking a prototype, over a real topic folder, with stand-ins for what only Electron
// has (the snapshot session and the guest web contents).
//
// What the prototype cannot do, each kind refused on its own: another path (another topic, another Project, `..`, an
// absolute path, a deeper file, a link out of the folder), another kind of file, the network, the Card API and storage.
// What the owner sees: the page is laid out at 1280×800; its picture is kept in the Project data folder under the
// prototype's key; a change of the file asks for a new one; each theme has its own.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SNAPSHOT_PARTITION } from '../../src/main/browser/attach-policy'
import { CARD_SCHEME } from '../../src/main/cards/protocol'
import { prototypeTopicFolder } from '../../src/main/product/topic'
import { CardPictures, prototypePictureKey, prototypePictureStamp, prototypeResultId, snapshotRequestAllowed, type CapturedPicture, type SnapshotGuest, type SnapshotSession } from '../../src/main/results/card-pictures'
import {
  createMaterialPrototypeHandler,
  createPrototypeHandler,
  materialPrototypeUrl,
  parseMaterialPrototypeUrl,
  parsePrototypeUrl,
  PROTOTYPE_CSP,
  PROTOTYPE_SCHEME,
  PROTOTYPE_VIEWER_CSP,
  prototypeNavigationAllowed,
  prototypeUrl,
  resolvePrototypeFile,
  type SnapshotPrototypePage,
} from '../../src/main/results/prototype-pages'
import { fullLayout } from '../../src/main/workflow/folder'
import { cardPictureName, CARD_PICTURE_FILE_PATTERN, type PictureTheme } from '../../src/shared/images'
import { removeTestTree } from '../remove'
import { FILE, FOLDER, linkTo, windowsDisk } from '../unit/windows-disk'

const PROJECT = 'demo-0000000a'
const LABEL = '0000000a'
/** The label of a Linked machine (machineLabel, src/shared/cards/bridge.ts). */
const MACHINE = 'f'.repeat(32)
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const BOARD = '<!doctype html><html><head><title>Board</title></head><body><script>document.title = "ran"</script></body></html>'

let scratch: string
let root: string
let topicDir: string
let dataDir: string

const productDir = (): string => join(root, 'docs', 'product')

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-prototype-scheme-')))
  root = join(scratch, 'repo')
  topicDir = join(productDir(), 'look')
  mkdirSync(topicDir, { recursive: true })
  mkdirSync(join(productDir(), 'other'), { recursive: true })
  mkdirSync(join(topicDir, 'sub'), { recursive: true })
  writeFileSync(join(topicDir, 'board.html'), BOARD)
  writeFileSync(join(topicDir, 'second.htm'), '<title>Second</title>')
  writeFileSync(join(topicDir, 'map.md'), '# Look\n')
  writeFileSync(join(topicDir, 'style.css'), 'body{}')
  writeFileSync(join(topicDir, 'notes.txt'), 'private notes')
  writeFileSync(join(topicDir, '.hidden.html'), '<title>Hidden</title>')
  writeFileSync(join(topicDir, 'sub', 'deep.html'), '<title>Deep</title>')
  writeFileSync(join(productDir(), 'other', 'theirs.html'), '<title>Theirs</title>')
  writeFileSync(join(scratch, 'outside.html'), '<title>Outside</title>')
  dataDir = join(scratch, 'data', PROJECT)
  mkdirSync(dataDir, { recursive: true })
})

afterEach(() => removeTestTree(scratch))

/** The directives of a CSP, by name. */
function directives(csp: string): Map<string, string> {
  return new Map(csp.split(';').map((part) => part.trim().split(/\s+/u)).map(([name = '', ...values]) => [name, values.join(' ')]))
}

// worfy-windows ticket 18 for a prototype, as for a Card: on Windows realpath of a link to \\host\share makes the
// system contact that host with the user's credentials, so the links on the way to the file are read first and such a
// file never reaches realpath. The disk is a model (test/unit/windows-disk.ts) under path.win32: the case runs anywhere.
describe('a prototype behind a link to a network share is refused before realpath', () => {
  it('the link is read, realpath is never asked about it and no host is contacted; a plain file does go to realpath', async () => {
    const disk = windowsDisk({
      'C:\\topic': FOLDER,
      'C:\\topic\\remote.html': linkTo('\\\\worfy-no-such-host\\share\\x.html'),
      'C:\\topic\\plain.html': FILE,
    })
    const real = vi.fn(async (path: string) => path)
    expect(await resolvePrototypeFile('C:\\topic', 'remote.html', { paths: win32, links: disk.links, real })).toBeNull()
    expect(real).not.toHaveBeenCalled()
    expect(disk.contacts).toEqual([])
    expect(disk.calls).toContain('readlink C:\\topic\\remote.html')

    // The same call for a plain file of the topic gets past the links to realpath of the folder and of the file.
    await resolvePrototypeFile('C:\\topic', 'plain.html', { paths: win32, links: disk.links, real })
    expect(real.mock.calls).toEqual([['C:\\topic'], ['C:\\topic\\plain.html']])
    expect(disk.contacts).toEqual([])
  })
})

describe('the prototype scheme serves only the .html files of the topic of the picture under way', () => {
  let page: SnapshotPrototypePage | null
  const handler = () => createPrototypeHandler(() => page)
  const get = (url: string, method = 'GET') => handler()({ url, method })
  const at = (path: string): string => `${PROTOTYPE_SCHEME}://prototypes-${LABEL}/${path}`

  beforeEach(() => {
    page = { projectLabel: LABEL, topic: 'look', topicDir }
  })

  it('a prototype of the topic as it lies — no runtime, so no Card API — under the prototype CSP; another of the same topic too', async () => {
    const url = prototypeUrl(PROJECT, 'look', 'board.html')
    expect(url).toBe(at('look/board.html'))
    const answer = await get(url!)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-security-policy')).toBe(PROTOTYPE_CSP)
    expect(answer.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
    // Byte for byte the file: no script of worfy's is put in, so the page has no window.worfy.
    const body = await answer.text()
    expect(body).toBe(BOARD)
    expect(body).not.toContain('data-worfy')
    expect((await get(at('look/second.htm'))).status).toBe(200)
    expect((await get(at('look/board.html'), 'HEAD')).status).toBe(200)
    expect((await get(at('look/board.html'), 'POST')).status).toBe(405)
  })

  it('another path is refused: another topic or Project, `..`, an absolute path, a deeper file, a hidden one, and anything between pictures', async () => {
    expect((await get(at('other/theirs.html'))).status).toBe(404)
    // Not even when the topic of the picture has a file of that name: an address of another topic is never served.
    writeFileSync(join(topicDir, 'theirs.html'), '<title>Ours</title>')
    expect((await get(at('other/theirs.html'))).status).toBe(404)
    expect((await get(`${PROTOTYPE_SCHEME}://prototypes-0000000b/look/board.html`)).status).toBe(404)
    expect((await get(`${PROTOTYPE_SCHEME}://${LABEL}/look/board.html`)).status).toBe(404)
    expect((await get(at('look/..%2Fother%2Ftheirs.html'))).status).toBe(404)
    expect((await get(at('look/%2E%2E/other/theirs.html'))).status).toBe(404)
    expect((await get(at('look/../other/theirs.html'))).status).toBe(404)
    expect((await get(at(`look/${encodeURIComponent(join(scratch, 'outside.html'))}`))).status).toBe(404)
    expect((await get(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}//${join(scratch, 'outside.html').replace(/^\/+/u, '')}`)).status).toBe(404)
    expect((await get(at('look/sub/deep.html'))).status).toBe(404)
    expect((await get(at('look/sub%2Fdeep.html'))).status).toBe(404)
    expect((await get(at('look/.hidden.html'))).status).toBe(404)
    expect((await get(at('look/missing.html'))).status).toBe(404)
    page = null
    const between = await get(at('look/board.html'))
    expect(between.status).toBe(404)
    expect(between.headers.get('content-security-policy')).toBe(PROTOTYPE_CSP)
  })

  it('a link out of the topic folder is refused, and so is a link named .html to another kind of file in it', async () => {
    symlinkSync(join(scratch, 'outside.html'), join(topicDir, 'linked.html'))
    symlinkSync(join(productDir(), 'other', 'theirs.html'), join(topicDir, 'theirs.html'))
    symlinkSync(join(topicDir, 'notes.txt'), join(topicDir, 'notes.html'))
    expect((await get(at('look/linked.html'))).status).toBe(404)
    expect((await get(at('look/theirs.html'))).status).toBe(404)
    expect((await get(at('look/notes.html'))).status).toBe(404)
  })

  it('another kind of file is refused, even in the topic folder', async () => {
    for (const name of ['map.md', 'style.css', 'notes.txt', 'sub']) expect((await get(at(`look/${name}`))).status, name).toBe(404)
    expect(prototypeUrl(PROJECT, 'look', 'map.md')).toBeNull()
    expect(prototypeUrl(PROJECT, 'look', '../other/theirs.html')).toBeNull()
    expect(prototypeUrl(PROJECT, '..', 'board.html')).toBeNull()
  })

  it('no network: connect none, images and fonts only data:, no https anywhere; the session lets only this scheme through', () => {
    const csp = directives(PROTOTYPE_CSP)
    expect(csp.get('connect-src')).toBe("'none'")
    expect(csp.get('img-src')).toBe("'self' data:")
    expect(csp.get('font-src')).toBe("'self' data:")
    expect(csp.get('frame-src')).toBe("'none'")
    expect(csp.get('form-action')).toBe("'none'")
    expect(PROTOTYPE_CSP).not.toMatch(/https?:/u)
    for (const url of ['https://example.com/', 'http://127.0.0.1:8080/', 'ws://example.com/', 'file:///etc/hosts', `${CARD_SCHEME}://c1.${LABEL}/index.html`]) {
      expect(snapshotRequestAllowed(url, PROTOTYPE_SCHEME), url).toBe(false)
    }
    expect(snapshotRequestAllowed(at('look/board.html'), PROTOTYPE_SCHEME)).toBe(true)
    // A Card's page is not let reach a prototype either.
    expect(snapshotRequestAllowed(at('look/board.html'))).toBe(false)
  })

  it('no storage: the sandbox keeps scripts and nothing else — no allow-same-origin, so the origin is opaque; no popups, modals or downloads', () => {
    expect(directives(PROTOTYPE_CSP).get('sandbox')!.split(' ')).toEqual(['allow-scripts'])
  })

  it('a navigation stays in the topic: another prototype of it yes; another topic, Project, the web or a Card no', () => {
    const current = { projectLabel: LABEL, topic: 'look', topicDir }
    expect(prototypeNavigationAllowed(current, at('look/second.htm'))).toBe(true)
    expect(prototypeNavigationAllowed(current, at('other/theirs.html'))).toBe(false)
    expect(prototypeNavigationAllowed(current, `${PROTOTYPE_SCHEME}://prototypes-0000000b/look/board.html`)).toBe(false)
    expect(prototypeNavigationAllowed(current, 'https://example.com/')).toBe(false)
    expect(prototypeNavigationAllowed(current, `${CARD_SCHEME}://c1.${LABEL}/index.html`)).toBe(false)
    // The same topic of a Linked machine's Project at the same path (worfy-results ticket 13): another page.
    expect(prototypeNavigationAllowed(current, `${PROTOTYPE_SCHEME}://prototypes-${LABEL}.${MACHINE}/look/second.htm`)).toBe(false)
    expect(parsePrototypeUrl(at('look/board.html'))).toEqual({ projectLabel: LABEL, machineLabel: null, topic: 'look', file: 'board.html' })
  })

  // A prototype of a Linked machine's Project in the viewer (worfy-results ticket 13): its address names the Machine.
  it('the address of a Linked machine’s prototype names the Machine after the Project; nothing else in the host is one', () => {
    const linked = prototypeUrl(PROJECT, 'look', 'board.html', MACHINE)
    expect(linked).toBe(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}.${MACHINE}/look/board.html`)
    expect(parsePrototypeUrl(linked!)).toEqual({ projectLabel: LABEL, machineLabel: MACHINE, topic: 'look', file: 'board.html' })
    expect(prototypeUrl(PROJECT, 'look', 'board.html', 'not-a-label')).toBeNull()
    for (const host of [`prototypes-${LABEL}.${MACHINE}.${MACHINE}`, `prototypes-${LABEL}.short`, `prototypes-${LABEL}.${MACHINE.toUpperCase()}x`]) {
      expect(parsePrototypeUrl(`${PROTOTYPE_SCHEME}://${host}/look/board.html`)).toBeNull()
    }
  })

  it('the snapshot page never serves a Linked machine’s prototype, though its topic is the one under way', async () => {
    const handler = createPrototypeHandler(() => ({ projectLabel: LABEL, topic: 'look', topicDir }))
    expect((await handler({ url: at('look/board.html'), method: 'GET' })).status).toBe(200)
    expect((await handler({ url: prototypeUrl(PROJECT, 'look', 'board.html', MACHINE)!, method: 'GET' })).status).toBe(404)
  })

  // The prototype viewer (worfy-results ticket 12): the same handler with the viewer's CSP.
  it('the viewer’s CSP is item 3 of ticket 12: the snapshot’s with connect-src https: and nothing else changed', () => {
    expect(PROTOTYPE_VIEWER_CSP).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src https:; frame-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'; sandbox allow-scripts",
    )
    const viewer = directives(PROTOTYPE_VIEWER_CSP)
    const snapshot = directives(PROTOTYPE_CSP)
    expect([...viewer.keys()]).toEqual([...snapshot.keys()])
    expect([...viewer.keys()].filter((name) => viewer.get(name) !== snapshot.get(name))).toEqual(['connect-src'])
    expect(viewer.get('connect-src')).toBe('https:')
    expect(viewer.get('sandbox')!.split(' ')).toEqual(['allow-scripts'])
  })

  it('a handler with the viewer’s CSP serves the prototype under it, and refuses a path out of the topic or another kind of file under it too', async () => {
    const viewer = createPrototypeHandler(() => page, { csp: PROTOTYPE_VIEWER_CSP })
    const served = await viewer({ url: at('look/board.html'), method: 'GET' })
    expect(served.status).toBe(200)
    expect(served.headers.get('content-security-policy')).toBe(PROTOTYPE_VIEWER_CSP)
    expect(await served.text()).toBe(BOARD)
    for (const path of ['other/theirs.html', 'look/..%2Fother%2Ftheirs.html', 'look/sub%2Fdeep.html', 'look/map.md', 'look/notes.txt', 'look/style.css']) {
      const refused = await viewer({ url: at(path), method: 'GET' })
      expect(refused.status, path).toBe(404)
      expect(refused.headers.get('content-security-policy'), path).toBe(PROTOTYPE_VIEWER_CSP)
    }
    // The snapshot's handler keeps its own CSP.
    expect((await get(at('look/board.html'))).headers.get('content-security-policy')).toBe(PROTOTYPE_CSP)
  })

  it('the topic folder is found only as a folder of its own in the Product Session folder', async () => {
    const layout = fullLayout(root)
    expect(await prototypeTopicFolder(layout, 'look')).toBe(join(productDir(), 'look'))
    expect(await prototypeTopicFolder(layout, '..')).toBeNull()
    expect(await prototypeTopicFolder(layout, 'missing')).toBeNull()
    symlinkSync(join(scratch, 'repo', 'docs', 'product', 'other'), join(productDir(), 'linked'))
    expect(await prototypeTopicFolder(layout, 'linked')).toBeNull()
    expect(await prototypeTopicFolder({ ...layout, failed: true }, 'look')).toBeNull()
  })
})

type Listener = (...args: unknown[]) => void

interface FakeSession extends SnapshotSession {
  cleared: number
  handlers: Map<string, (request: Request) => Response | Promise<Response>>
  filter: ((details: { url: string }, callback: (response: { cancel: boolean }) => void) => void) | null
}

function fakeSession(): FakeSession {
  const session: FakeSession = {
    cleared: 0,
    handlers: new Map(),
    filter: null,
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    webRequest: { onBeforeRequest: (listener) => (session.filter = listener) },
    on: () => undefined,
    protocol: { handle: (scheme, handler) => session.handlers.set(scheme, handler) },
    setProxy: () => Promise.resolve(),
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
  navigate(url: string): boolean
}

function fakeGuest(session: unknown, capture: () => Promise<CapturedPicture>): FakeGuest {
  const listeners = new Map<string, Listener[]>()
  let destroyed = false
  const guest = {
    session,
    isDestroyed: () => destroyed,
    capturePage: capture,
    setWindowOpenHandler: () => undefined,
    setAudioMuted: () => undefined,
    setWebRTCIPHandlingPolicy: () => undefined,
    debugger: { isAttached: () => true, attach: () => undefined, sendCommand: () => Promise.resolve({}) },
    forcefullyCrashRenderer: () => undefined,
    on: (event: string, listener: Listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    emit: (event: string, ...args: unknown[]) => {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    destroy: () => {
      destroyed = true
      guest.emit('destroyed')
    },
    navigate: (url: string) => {
      let allowed = true
      guest.emit('will-navigate', { url, preventDefault: () => (allowed = false) })
      return allowed
    },
  } as unknown as FakeGuest
  return guest
}

const picture = (): CapturedPicture => ({ isEmpty: () => false, toPNG: () => PNG })

describe('the picture of a prototype, taken the way a Card’s is', () => {
  let session: FakeSession
  let theme: PictureTheme
  let pictures: CardPictures

  const make = (withTopics = true): CardPictures =>
    new CardPictures({
      folders: () => ({ dataDir, cardsDir: join(dataDir, 'cards') }),
      nodeSize: () => null,
      cardData: () => null,
      workflow: () => Promise.resolve(null),
      changedAt: () => Promise.resolve(null),
      theme: () => theme,
      session: () => session,
      ...(withTopics ? { prototypeTopic: (_projectId: string, topic: string) => prototypeTopicFolder(fullLayout(root), topic) } : {}),
      timing: { settleMs: 20, limitMs: 400, reserveMs: 60, releaseMs: 60, retakeMs: 300 },
    })

  /** When a file last changed, not following a link, as the list reads it. */
  const statMtime = (path: string): number => lstatSync(path).mtimeMs
  /** The version of a prototype file main sees now. */
  const fileStamp = (file = 'board.html'): string => prototypePictureStamp(statMtime(join(topicDir, file)))
  const request = (file = 'board.html', stamp = fileStamp(file)) => ({ projectId: PROJECT, prototype: { topic: 'look', file }, stamp, theme })
  const kept = (): string[] => {
    try {
      return readdirSync(join(dataDir, 'card-pictures')).filter((name) => CARD_PICTURE_FILE_PATTERN.test(name)).sort()
    } catch {
      return []
    }
  }

  beforeEach(() => {
    session = fakeSession()
    theme = 'light'
    pictures = make()
  })

  /** Starts the picture of the prototype, attaches its page and lets it load; answers the guest and whether it was taken. */
  async function take(file = 'board.html'): Promise<{ guest: FakeGuest; taken: boolean }> {
    const answer = await pictures.start(request(file), true)
    if (answer.status !== 'page') throw new Error(`no page: ${answer.status}`)
    const guest = fakeGuest(session, () => Promise.resolve(picture()))
    expect(pictures.guestCreated(guest)).toBe(true)
    guest.emit('did-start-loading')
    guest.emit('did-stop-loading')
    const taken = await pictures.wait(answer.token)
    guest.destroy()
    return { guest, taken }
  }

  it('the page is laid out at 1280×800 on the snapshot partition, at the prototype’s address, which main waits to see attach', async () => {
    const answer = await pictures.start(request(), true)
    expect(answer).toMatchObject({ status: 'page', partition: SNAPSHOT_PARTITION, src: `${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`, width: 1280, height: 800 })
    expect(pictures.expectedSrc()).toBe(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`)
    // The session serves the prototype now, and no Card.
    const served = await session.handlers.get(PROTOTYPE_SCHEME)!(new Request(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`))
    expect(served.status).toBe(200)
    expect(await served.text()).toBe(BOARD)
    expect(pictures.page()).toBeNull()
  })

  it('while a prototype is taken, the session cancels any request but its own scheme’s: the network and a Card’s files too', async () => {
    await pictures.start(request(), true)
    const cancel = (url: string): boolean => {
      let cancelled = false
      session.filter!({ url }, (response) => (cancelled = response.cancel))
      return cancelled
    }
    expect(cancel(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`)).toBe(false)
    expect(cancel('https://example.com/')).toBe(true)
    expect(cancel(`${CARD_SCHEME}://c1.${LABEL}/index.html`)).toBe(true)
  })

  it('its page may not leave its topic', async () => {
    await pictures.start(request(), true)
    const guest = fakeGuest(session, () => Promise.resolve(picture()))
    pictures.guestCreated(guest)
    expect(guest.navigate(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/second.htm`)).toBe(true)
    expect(guest.navigate(`${PROTOTYPE_SCHEME}://prototypes-${LABEL}/other/theirs.html`)).toBe(false)
    expect(guest.navigate('https://example.com/')).toBe(false)
  })

  it('the picture is kept in the Project data folder under the prototype’s key; the list has it by the Result id', async () => {
    const stamp = fileStamp()
    expect((await take()).taken).toBe(true)
    const key = prototypePictureKey('look', 'board.html')
    expect(kept()).toEqual([cardPictureName(key, stamp, 'light')])
    expect(readFileSync(join(dataDir, 'card-pictures', cardPictureName(key, stamp, 'light')))).toEqual(PNG)
    const images = await pictures.images(PROJECT, [], [{ topic: 'look', file: 'board.html', mtimeMs: statMtime(join(topicDir, 'board.html')) }])
    expect(images.get(prototypeResultId('look', 'board.html'))).toEqual({ status: 'picture', stamp, light: cardPictureName(key, stamp, 'light'), dark: null, gaveUp: false })
    // Taken: not asked again for this version.
    expect(await pictures.start(request(), true)).toEqual({ status: 'skip' })
  })

  it('a change of the file asks for a new picture, which replaces the old one', async () => {
    await take()
    const before = fileStamp()
    const later = new Date(Date.now() + 60_000)
    writeFileSync(join(topicDir, 'board.html'), BOARD.replace('Board', 'Board v2'))
    utimesSync(join(topicDir, 'board.html'), later, later)
    const after = fileStamp()
    expect(after).not.toBe(before)
    const images = await pictures.images(PROJECT, [], [{ topic: 'look', file: 'board.html', mtimeMs: statMtime(join(topicDir, 'board.html')) }])
    expect(images.get(prototypeResultId('look', 'board.html'))).toMatchObject({ stamp: after, light: null })
    // The old version is not main's any more.
    expect(await pictures.start(request('board.html', before), true)).toEqual({ status: 'skip' })
    expect((await take()).taken).toBe(true)
    expect(kept()).toEqual([cardPictureName(prototypePictureKey('look', 'board.html'), after, 'light')])
  })

  it('each theme has its own picture: worfy turned dark asks for the dark one and keeps the light', async () => {
    await take()
    expect(await pictures.start({ ...request(), theme: 'dark' }, true)).toEqual({ status: 'skip' })
    theme = 'dark'
    expect((await take()).taken).toBe(true)
    expect(kept().map((name) => CARD_PICTURE_FILE_PATTERN.exec(name)![3])).toEqual(['dark', 'light'])
  })

  it('no picture of a file the page could not be served: a link out of the folder, another kind of file, a missing one; nor without the topics', async () => {
    symlinkSync(join(scratch, 'outside.html'), join(topicDir, 'linked.html'))
    expect(await pictures.start(request('linked.html', prototypePictureStamp(statMtime(join(topicDir, 'linked.html')))), true)).toEqual({ status: 'skip' })
    expect(await pictures.start(request('map.md', prototypePictureStamp(statMtime(join(topicDir, 'map.md')))), true)).toEqual({ status: 'skip' })
    expect(await pictures.start(request('missing.html', '0'.repeat(16)), true)).toEqual({ status: 'skip' })
    pictures = make(false)
    expect(await pictures.start(request(), true)).toEqual({ status: 'skip' })
    expect(pictures.expectedSrc()).toBeNull()
  })

  it('the pictures of a prototype no longer in the list go with it; a Card’s name never holds a prototype’s key', async () => {
    await take()
    expect(kept()).toHaveLength(1)
    await pictures.images(PROJECT, [], [])
    expect(kept()).toEqual([])
    expect(prototypePictureKey('look', 'board.html')).toMatch(/^prototype_[0-9a-f]{16}$/u)
  })
})

// A prototype of an Epic's materials in the viewer (worfy-epic-overview ticket 08; ADR-0121, Amendment of 2026-12-09):
// its address names the viewer, and the path below it is a file of the prototype's folder or of a folder under it.
describe('the address of a prototype of the Epic’s materials, and the files beside it', () => {
  const TOKEN = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0'
  const at = (path: string): string => `${PROTOTYPE_SCHEME}://material-${TOKEN}/${path}`

  it('names the viewer in its host and the prototype by its file name; nothing that is no prototype gets one', () => {
    expect(materialPrototypeUrl(TOKEN, 'board.html')).toBe(at('board.html'))
    expect(materialPrototypeUrl(TOKEN, 'Look & feel.htm')).toBe(at('Look%20%26%20feel.htm'))
    for (const [token, name] of [
      [TOKEN, 'notes.md'],
      [TOKEN, '.hidden.html'],
      [TOKEN, 'sub/board.html'],
      [TOKEN, '..'],
      ['not-a-token', 'board.html'],
      [TOKEN.toUpperCase(), 'board.html'],
    ] as const) {
      expect(materialPrototypeUrl(token, name), `${token} ${name}`).toBeNull()
    }
  })

  it('a file beside the prototype or in a folder under it is a path; `..`, an absolute path, a hidden file and any other address are not', () => {
    expect(parseMaterialPrototypeUrl(at('board.html'))).toEqual({ token: TOKEN, parts: ['board.html'] })
    expect(parseMaterialPrototypeUrl(at('img/dot.png?v=2#top'))).toEqual({ token: TOKEN, parts: ['img', 'dot.png'] })
    expect(parseMaterialPrototypeUrl(at('css/look%20one.css'))).toEqual({ token: TOKEN, parts: ['css', 'look one.css'] })
    for (const url of [
      // `..` encoded so that the URL keeps it, a slash or a backslash inside one part: a way out of the folder.
      at('%2e%2e%2fsecret.md'),
      at('..%2Fsecret.md'),
      at('img%2F..%2F..%2Fsecret.md'),
      at('%2Fetc%2Fhosts'),
      at('C:%5CUsers%5Cx.html'),
      at('img%5Cdot.png'),
      at('a%00.css'),
      // A hidden file or folder, an empty part, the folder itself.
      at('.env'),
      at('.git/config'),
      at('img//dot.png'),
      at(''),
      // Another host, scheme, port or user.
      `${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`,
      `${PROTOTYPE_SCHEME}://material-${TOKEN.toUpperCase()}/board.html`,
      `${PROTOTYPE_SCHEME}://material-x/board.html`,
      `${PROTOTYPE_SCHEME}://material-${TOKEN}:81/board.html`,
      `${PROTOTYPE_SCHEME}://user@material-${TOKEN}/board.html`,
      `https://material-${TOKEN}/board.html`,
      'not a url',
    ]) {
      expect(parseMaterialPrototypeUrl(url), url).toBeNull()
    }
    // The URL parser itself works `..` and `.` out before the address is read: what is left is a path inside the folder.
    expect(parseMaterialPrototypeUrl(at('img/../../board.html'))).toEqual({ token: TOKEN, parts: ['board.html'] })
    expect(parseMaterialPrototypeUrl(at('a/'.repeat(17) + 'x.css')), 'deeper than the limit').toBeNull()
  })

  it('serves the file the viewer gives, under the viewer’s CSP and the type of its kind; another kind, no file, another method or address — no', async () => {
    const files = new Map<string, Uint8Array>([
      ['board.html', Buffer.from(BOARD)],
      ['img/dot.png', PNG],
      ['style.css', Buffer.from('body{color:red}')],
      ['notes.zip', Buffer.from('PK')],
    ])
    const asked: string[] = []
    const handler = createMaterialPrototypeHandler(
      (address) => {
        asked.push(address.parts.join('/'))
        return Promise.resolve(address.token === TOKEN ? (files.get(address.parts.join('/')) ?? null) : null)
      },
      { csp: PROTOTYPE_VIEWER_CSP },
    )
    const get = (url: string, method = 'GET') => handler({ url, method })
    for (const [path, type, bytes] of [
      ['board.html', 'text/html; charset=utf-8', Buffer.from(BOARD)],
      ['img/dot.png', 'image/png', PNG],
      ['style.css', 'text/css; charset=utf-8', Buffer.from('body{color:red}')],
    ] as const) {
      const served = await get(at(path))
      expect(served.status, path).toBe(200)
      expect(served.headers.get('content-type'), path).toBe(type)
      expect(served.headers.get('content-security-policy'), path).toBe(PROTOTYPE_VIEWER_CSP)
      expect(served.headers.get('x-content-type-options'), path).toBe('nosniff')
      expect(Buffer.from(await served.arrayBuffer()), path).toEqual(Buffer.from(bytes))
    }
    asked.length = 0
    // A kind the page has no use for is not asked for at all; a file the viewer does not give is a 404.
    expect((await get(at('notes.zip'))).status).toBe(404)
    expect((await get(at('Makefile'))).status).toBe(404)
    expect(asked).toEqual([])
    expect((await get(at('missing.css'))).status).toBe(404)
    expect((await get(`${PROTOTYPE_SCHEME}://material-0f1e2d3c-4b5a-4968-8776-000000000000/board.html`)).status).toBe(404)
    for (const url of [at('%2e%2e%2fsecret.md'), at('.env'), `${PROTOTYPE_SCHEME}://prototypes-${LABEL}/look/board.html`]) {
      const refused = await get(url)
      expect(refused.status, url).toBe(404)
      expect(refused.headers.get('content-security-policy'), url).toBe(PROTOTYPE_VIEWER_CSP)
    }
    expect((await get(at('board.html'), 'POST')).status).toBe(405)
    const head = await get(at('board.html'), 'HEAD')
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
  })
})
