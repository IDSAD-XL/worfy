import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Frame, type Locator, type Page } from '@playwright/test'
import { decodePng } from './browser-pixels'
import { launchApp, viewButton, type LaunchedApp } from './helpers'
import { ms } from '../time-scale'
import {
  cardFiles,
  colorShare,
  criteria,
  frameGaps,
  HANG_CARD,
  hangCardFiles,
  LABEL,
  lostCharacters,
  originOf,
  NODE_SIZE,
  PAGE_LIMIT_MS,
  PROJECT,
  PROTOTYPE_CSP,
  PROTOTYPE_LABEL,
  PROTOTYPE_SIZE,
  READ_PROBE,
  SETTLE_MS,
  SNAP_LABEL,
  SNAPSHOT_CSP,
  snapshotRuntimeScript,
  SPIKE_CARDS,
  SPIKE_ENV,
  SPIKE_PROTOTYPES,
  spikeEnabled,
  summary,
  TILE_SIZE,
  type PageRecord,
  type Probe,
  type Rgb,
  type SpikeCard,
  type Way,
} from './card-snapshot-spike'

// The spike of worfy-results ticket 02 against the built app: the picture of a Card and of a
// prototype, taken two ways, on the same 20 fixture Cards and 5 prototypes, in quiet mode, on macOS
// and Windows (CI). Spike code: it measures and prints; the ADR of the ticket records the results and
// the choice, and this file goes away with the ADR's acceptance (ticket, what to build).
//
// - the webview way: a temporary <webview> on a partition of its own (in memory), whose page main serves with the
//     Card's data put into it and captures by the guest's own web contents, as a Browser's picture
//     is taken when it goes to sleep. The window's rule of `will-attach-webview` lets only Browser
//     partitions attach (src/main/browser/attach-policy.ts), so the spike puts its own rule in front
//     of the app's for partitions `spike-snap-*`: the change the ADR names.
// - the iframe way: an iframe in a tile of the window, on a host of its own (<card>.<project label>.<SNAP_LABEL>)
//     with the snapshot CSP, answered by a bridge of the window that knows the tile's page, captured
//     from the window. The app's worfy-card handler knows no such host, so the spike wraps it.
//
// Nothing here asserts: a criterion that fails is a result, printed as `[card-snapshot-spike] <json>`
// lines and written to test-results/e2e/snapshots/card-snapshot-spike/. A step that throws — the
// measuring broke, or the page froze the window (round 1: a hung Card in the iframe way) — is a
// result too: the test writes it as a `<test>-error` line and ends, and the app is closed as one
// whose window stopped answering. Round 1 failed CI on three such steps instead of logging them.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

let scratch: string
let dataDir: string
let claudeHome: string
let prototypesDir: string
let launched: LaunchedApp | undefined

const cardsDir = (): string => join(dataDir, PROJECT, 'cards')
const dataFile = (id: string): string => join(dataDir, PROJECT, 'card-data', `${id}.json`)

const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }

/** The data folder of one test: the Project, its 20 Cards and the hang Card, the prototypes, the Canvas layout. */
function setUpFixtures(): void {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-card-snapshot-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  prototypesDir = join(scratch, 'prototypes')
  const repo = join(scratch, 'alpha')
  for (const dir of [repo, claudeHome, join(dataDir, PROJECT, 'card-data')]) mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: repo }], activeId: PROJECT }))
  for (const card of [...SPIKE_CARDS, HANG_CARD]) {
    const folder = join(cardsDir(), card.id)
    mkdirSync(folder, { recursive: true })
    const files = card.id === HANG_CARD.id ? hangCardFiles() : cardFiles(card)
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
    writeFileSync(dataFile(card.id), JSON.stringify(card.data))
  }
  for (const prototype of SPIKE_PROTOTYPES) {
    mkdirSync(join(prototypesDir, prototype.id), { recursive: true })
    writeFileSync(join(prototypesDir, prototype.id, 'index.html'), prototype.html)
  }
  // The Orchestrator on top, the 20 Cards below it in five columns; the hang Card is never on the Canvas.
  const nodes = [
    { id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, ...base, locked: true },
    ...SPIKE_CARDS.map((card, index) => ({ id: card.id, kind: 'card', x: (index % 5) * 320, y: 240 + Math.floor(index / 5) * 240, w: NODE_SIZE.width, h: NODE_SIZE.height, ...base })),
  ]
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes, viewport: { x: 20, y: 20, zoom: 0.5 } }))
}

/** Set when a step threw: the window may no longer answer, so the app is closed as one whose window is gone. */
let troubled = false
/** Dialogs the window's pages reported over CDP; Playwright would dismiss them itself and fail the test when none was left to dismiss (round 1). */
let dialogsSeen = 0

function resetFlags(): void {
  troubled = false
  dialogsSeen = 0
}

async function tearDown(): Promise<void> {
  await launched?.close(troubled ? { windowGone: true } : undefined)
  launched = undefined
  await removeDir(scratch)
}

/** Runs the measuring of a test; whatever it throws is written as the line `<name>-error` and ends the test without failing it. */
async function measure(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (error) {
    troubled = true
    report(`${name}-error`, { message: String(error instanceof Error ? (error.stack ?? error.message) : error).slice(0, 2000), dialogsSeen })
  }
}

/** Where the results go: a line of the log for every job, and a file the macOS job keeps as an artifact. */
function report(name: string, value: unknown): void {
  console.log(`[card-snapshot-spike] ${JSON.stringify({ name, platform: process.platform, value })}`)
  const folder = join(test.info().project.outputDir, 'snapshots', 'card-snapshot-spike')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${process.platform}-${name}.json`), JSON.stringify(value, null, 2))
}

function keepPicture(name: string, png: Buffer): void {
  const folder = join(test.info().project.outputDir, 'snapshots', 'card-snapshot-spike')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${process.platform}-${name}.png`), png)
}

async function start(): Promise<LaunchedApp> {
  launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'session-view' } })
  const { window } = launched
  // A page's alert or confirm reaches Playwright over CDP even where worfy shows no dialog (disableDialogs, a
  // sandbox without allow-modals). With a listener of its own Playwright leaves the dialog alone; this one only counts it.
  launched.app.context().on('dialog', (dialog) => {
    dialogsSeen += 1
    dialog.dismiss().catch(() => undefined)
  })
  await expect(window.locator('.react-flow__node[data-id="c20"] iframe')).toHaveCount(1, { timeout: ms(15_000) })
  await expect.poll(async () => (await canvasFrame(window, 'c20'))?.evaluate('document.body.dataset.ready') ?? null, { timeout: ms(15_000), message: 'the Cards have loaded on the Canvas' }).toBe('yes')
  await installSpike(launched)
  return launched
}

/** The frame of a Card's Node on the Canvas. */
function canvasFrame(window: Page, id: string): Frame | undefined {
  return window.frames().find((frame) => frame.url().startsWith(`worfy-card://${id}.${LABEL}/`))
}

/** What main keeps for the spike between calls. */
interface SpikeState {
  windows: number
  downloads: number
  blocked: string[]
  /** The guest of each spike partition, by its web contents id. */
  guests: Record<string, number>
  scaleFactor: number
}

/**
 * Puts the spike's two ways into main: the rule for `spike-snap-*` partitions in front of the
 * window's `will-attach-webview`, each such partition's own worfy-card handler and network block (the webview way),
 * and the window's worfy-card handler wrapped to serve the snapshot hosts and the prototypes (the iframe way).
 */
async function installSpike({ app }: LaunchedApp): Promise<void> {
  const options = {
    cardsDir: cardsDir(),
    dataDir: join(dataDir, PROJECT, 'card-data'),
    prototypesDir,
    label: LABEL,
    snapLabel: SNAP_LABEL,
    prototypeLabel: PROTOTYPE_LABEL,
    csp: SNAPSHOT_CSP,
    prototypeCsp: PROTOTYPE_CSP,
    runtimeTemplate: snapshotRuntimeScript(JSON.stringify('__SPIKE_DATA__')),
    sample: SPIKE_CARDS[SPIKE_CARDS.length - 1]!.id,
  }
  await app.evaluate(async ({ app: electronApp, BrowserWindow, net, protocol, screen, session }, opts) => {
    const holder = globalThis as unknown as { __spike?: SpikeState }
    if (holder.__spike !== undefined) return
    const state: SpikeState = { windows: 0, downloads: 0, blocked: [], guests: {}, scaleFactor: screen.getPrimaryDisplay().scaleFactor }
    holder.__spike = state
    const fs = process.getBuiltinModule('node:fs/promises')
    const path = process.getBuiltinModule('node:path')
    electronApp.on('browser-window-created', () => {
      state.windows += 1
    })
    const snapshotHeaders = { 'Content-Security-Policy': opts.csp, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }
    const prototypeHeaders = { ...snapshotHeaders, 'Content-Security-Policy': opts.prototypeCsp }
    const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }
    const withTag = (html: string, tag: string): string => {
      const match = /<head(?:\s[^>]*)?>/i.exec(html)
      if (match === null) return tag + html
      const end = match.index + match[0].length
      return html.slice(0, end) + tag + html.slice(end)
    }
    const serve = async (folder: string, pathname: string, tag: string, headers: Record<string, string>): Promise<Response> => {
      const relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'
      const file = path.resolve(folder, relative)
      const extension = path.extname(file)
      if (!file.startsWith(folder + path.sep) || types[extension] === undefined) return new Response('', { status: 404, headers })
      try {
        const text = await fs.readFile(file, 'utf8')
        return new Response(extension === '.html' ? withTag(text, tag) : text, { status: 200, headers: { ...headers, 'Content-Type': types[extension]! } })
      } catch {
        return new Response('', { status: 404, headers })
      }
    }

    // The iframe way: the window's handler, wrapped. The Canvas hosts are served as the app serves them — the
    // runtime and the headers are taken from one answer of the app's own handler before it is replaced.
    const sample = await net.fetch(`worfy-card://${opts.sample}.${opts.label}/index.html`)
    const canvasHeaders: Record<string, string> = {}
    sample.headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'content-type' && key.toLowerCase() !== 'content-length') canvasHeaders[key] = value
    })
    const runtimeTag = /<script data-worfy-runtime>[\s\S]*?<\/script>/.exec(await sample.text())?.[0] ?? ''
    protocol.unhandle('worfy-card')
    protocol.handle('worfy-card', (request) => {
      const url = new URL(request.url)
      const [id = '', second = '', third] = url.hostname.split('.')
      if (second === opts.prototypeLabel && third === undefined) return serve(path.join(opts.prototypesDir, id), url.pathname, '', prototypeHeaders)
      if (second !== opts.label) return new Response('', { status: 404 })
      if (third === opts.snapLabel) return serve(path.join(opts.cardsDir, id), url.pathname, runtimeTag, snapshotHeaders)
      if (third === undefined) return serve(path.join(opts.cardsDir, id), url.pathname, runtimeTag, canvasHeaders)
      return new Response('', { status: 404 })
    })
    session.defaultSession.on('will-download', (_event, item) => {
      state.downloads += 1
      item.cancel()
    })

    // The webview way: the rule for the spike's partitions in front of the window's own.
    const window = BrowserWindow.getAllWindows()[0]!
    const contents = window.webContents
    type AttachListener = (event: Electron.Event, prefs: Electron.WebPreferences, params: Record<string, string>) => void
    const originals = contents.listeners('will-attach-webview') as AttachListener[]
    contents.removeAllListeners('will-attach-webview')
    let attaching: string | null = null
    contents.on('will-attach-webview', (event, prefs, params) => {
      const partition = prefs.partition ?? ''
      if (!partition.startsWith('spike-snap-')) {
        for (const listener of originals) listener(event, prefs, params)
        return
      }
      // The same walls as a Browser's page (attach-policy.ts), on a partition in memory, and no dialogs.
      if ((prefs.preload ?? '') !== '' || (params.preload ?? '') !== '' || prefs.nodeIntegration === true || prefs.contextIsolation !== true || prefs.sandbox !== true) {
        event.preventDefault()
        return
      }
      prefs.disableDialogs = true
      prefs.spellcheck = false
      const ses = session.fromPartition(partition)
      ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      ses.setPermissionCheckHandler(() => false)
      ses.webRequest.onBeforeRequest((details, callback) => {
        const own = details.url.startsWith('worfy-card:') || details.url.startsWith('data:') || details.url.startsWith('about:')
        if (!own) state.blocked.push(details.url)
        callback({ cancel: !own })
      })
      ses.on('will-download', (_event, item) => {
        state.downloads += 1
        item.cancel()
      })
      if (!ses.protocol.isProtocolHandled('worfy-card')) {
        ses.protocol.handle('worfy-card', async (request) => {
          const url = new URL(request.url)
          const [id = '', second = ''] = url.hostname.split('.')
          if (second === opts.prototypeLabel) return serve(path.join(opts.prototypesDir, id), url.pathname, '', prototypeHeaders)
          if (second !== 'snap') return new Response('', { status: 404 })
          let data = 'null'
          try {
            data = await fs.readFile(path.join(opts.dataDir, `${id}.json`), 'utf8')
          } catch {
            // No data yet: data.get answers null, as on the Canvas.
          }
          const script = opts.runtimeTemplate.split(JSON.stringify('__SPIKE_DATA__')).join(data.replace(/</g, '\\u003c'))
          return serve(path.join(opts.cardsDir, id), url.pathname, `<script>${script}</script>`, snapshotHeaders)
        })
      }
      attaching = partition
    })
    contents.on('did-attach-webview', (_event, guest) => {
      if (attaching === null) return
      state.guests[attaching] = guest.id
      attaching = null
      guest.setWindowOpenHandler(() => ({ action: 'deny' }))
      let host: string | null = null
      guest.on('will-frame-navigate', (details) => {
        const target = URL.canParse(details.url) ? new URL(details.url) : null
        if (target === null || target.protocol !== 'worfy-card:') {
          details.preventDefault()
          return
        }
        host ??= target.host
        if (target.host !== host) details.preventDefault()
      })
    })
  }, options)
}

/** The bridge of the window for the tile's page (the iframe way): it knows the page by its frame and origin, and answers by the spike's rules. */
const TILE_BRIDGE = `(() => {
  if (window.__spikeBridge) return true
  window.__spikeBridge = { data: {}, ops: [] }
  addEventListener('message', (event) => {
    const frame = document.querySelector('[data-spike="iframe"] iframe')
    if (frame === null || event.source !== frame.contentWindow) return
    // Sliced, not new URL(...).origin: that answers "null" for a scheme the URL parser does not know (round 1).
    const host = frame.src.slice('worfy-card://'.length).split('/')[0]
    const origin = 'worfy-card://' + host
    if (event.origin !== origin) return
    const message = event.data
    if (message === null || typeof message !== 'object' || message.type !== 'worfy.request') return
    const answer = (body) => frame.contentWindow.postMessage(Object.assign({ type: 'worfy.response', requestId: message.requestId }, body), origin)
    const cardId = host.split('.')[0]
    window.__spikeBridge.ops.push(message.op)
    if (message.op === 'data.get') answer({ ok: true, data: window.__spikeBridge.data[cardId] ?? null })
    else if (message.op === 'data.set') answer({ ok: true, data: null })
    else if (message.op === 'session.ask') answer({ ok: false, error: 'canceled', canceled: true })
    else if (message.op === 'workflow.get' || message.op === 'workflow.subscribe') answer({ ok: true, data: { epics: [], snapshot: true } })
  })
  return true
})()`

interface OpenPage {
  way: Way
  /** The element id of the tile in the window. */
  id: string
  /** The page's address, and the origin of its host. */
  src: string
  partition: string
  tile: { x: number; y: number; width: number; height: number }
  startedAt: number
}

let pageCounter = 0

/** Puts a snapshot page into the window: a tile at the right of the window over the Project panel's place, the page at its own size scaled into it. */
async function openPage(window: Page, way: Way, page: { kind: 'card' | 'prototype'; id: string }): Promise<OpenPage> {
  pageCounter += 1
  const size = page.kind === 'card' ? NODE_SIZE : PROTOTYPE_SIZE
  const scale = Math.min(TILE_SIZE.width / size.width, TILE_SIZE.height / size.height)
  const host = page.kind === 'prototype' ? `${page.id}.${PROTOTYPE_LABEL}` : way === 'webview' ? `${page.id}.snap` : `${page.id}.${LABEL}.${SNAP_LABEL}`
  const opened = {
    way,
    id: `spike-tile-${pageCounter}`,
    src: `worfy-card://${host}/index.html`,
    partition: `spike-snap-${pageCounter}`,
    sandbox: page.kind === 'card' ? 'allow-scripts allow-same-origin' : 'allow-scripts',
    width: size.width,
    height: size.height,
    scale,
  }
  const startedAt = Date.now()
  const tile = await window.evaluate(`((o) => {
    const holder = document.createElement('div')
    holder.id = o.id
    holder.dataset.spike = o.way
    holder.setAttribute('inert', '')
    holder.style.cssText = 'position:fixed;right:24px;top:140px;overflow:hidden;z-index:2147483000;pointer-events:none;width:' + Math.round(o.width * o.scale) + 'px;height:' + Math.round(o.height * o.scale) + 'px'
    const element = document.createElement(o.way === 'webview' ? 'webview' : 'iframe')
    element.setAttribute('tabindex', '-1')
    element.style.cssText = 'display:inline-flex;border:0;pointer-events:none;transform-origin:0 0;transform:scale(' + o.scale + ');width:' + o.width + 'px;height:' + o.height + 'px'
    if (o.way === 'webview') element.setAttribute('partition', o.partition)
    else { element.setAttribute('sandbox', o.sandbox); element.setAttribute('referrerpolicy', 'no-referrer') }
    element.setAttribute('src', o.src)
    holder.append(element)
    document.body.append(holder)
    const box = holder.getBoundingClientRect()
    return { x: box.left, y: box.top, width: box.width, height: box.height }
  })(${JSON.stringify(opened)})`)
  return { way, id: opened.id, src: opened.src, partition: opened.partition, tile: tile as OpenPage['tile'], startedAt }
}

/** The page's probe, or null when it cannot be read (no page yet, or a hung one: given up after a second). */
async function readProbe({ app, window }: LaunchedApp, page: OpenPage): Promise<Probe | null> {
  const read =
    page.way === 'webview'
      ? app.evaluate(({ webContents }, { partition, script }) => {
          const id = (globalThis as unknown as { __spike: SpikeState }).__spike.guests[partition]
          const guest = id === undefined ? undefined : webContents.fromId(id)
          return guest === undefined || guest.isDestroyed() ? null : (guest.executeJavaScript(script) as Promise<string>)
        }, { partition: page.partition, script: READ_PROBE })
      : (async () => {
          const frame = window.frames().find((each) => each.url().startsWith(originOf(page.src) + '/'))
          return frame === undefined ? null : ((await frame.evaluate(READ_PROBE)) as string)
        })()
  const text = await Promise.race([read.catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), 1000))])
  return text === null ? null : (JSON.parse(text) as Probe)
}

/** Waits for the page's probe to say ready, then SETTLE_MS, never past PAGE_LIMIT_MS from the start. */
async function settle(launchedApp: LaunchedApp, page: OpenPage): Promise<void> {
  const deadline = page.startedAt + PAGE_LIMIT_MS
  while (Date.now() < deadline) {
    if ((await readProbe(launchedApp, page))?.ready === true) break
    await new Promise((done) => setTimeout(done, 100))
  }
  const rest = Math.min(SETTLE_MS, deadline - Date.now())
  if (rest > 0) await new Promise((done) => setTimeout(done, rest))
}

/** The picture: the guest's own capture (the webview way), or the window's capture of the tile (the iframe way). Null when none came within 3 s. */
async function capture({ app }: LaunchedApp, page: OpenPage): Promise<Buffer | null> {
  const base64 = await app.evaluate(async ({ BrowserWindow, webContents }, { way, partition, tile }) => {
    const within = <T>(work: Promise<T>): Promise<T | null> => Promise.race([work, new Promise<null>((done) => setTimeout(() => done(null), 3000))])
    if (way === 'webview') {
      const id = (globalThis as unknown as { __spike: SpikeState }).__spike.guests[partition]
      const guest = id === undefined ? undefined : webContents.fromId(id)
      if (guest === undefined || guest.isDestroyed()) return null
      const shot = await within(guest.capturePage())
      return shot === null || shot.isEmpty() ? null : shot.toPNG().toString('base64')
    }
    const rect = { x: Math.round(tile.x), y: Math.round(tile.y), width: Math.round(tile.width), height: Math.round(tile.height) }
    const shot = await within(BrowserWindow.getAllWindows()[0]!.webContents.capturePage(rect))
    return shot === null || shot.isEmpty() ? null : shot.toPNG().toString('base64')
  }, { way: page.way, partition: page.partition, tile: page.tile })
  return base64 === null ? null : Buffer.from(base64, 'base64')
}

/** Rejects when `work` has not settled within `limit` ms: a window that stopped answering never settles an evaluate (round 1). */
function within<T>(work: Promise<T>, limit: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_done, fail) => {
    timer = setTimeout(() => fail(new Error(`${what}: no answer within ${limit} ms`)), limit)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Takes the page away; with the iframe way its host's storage is cleared too. Answers how long main took to see the page gone. */
async function closePage({ app, window }: LaunchedApp, page: OpenPage): Promise<number> {
  const started = Date.now()
  const origin = originOf(page.src)
  await within(window.evaluate(`document.getElementById(${JSON.stringify(page.id)})?.remove()`), ms(10_000), `the window removing ${page.src}`)
  await expect
    .poll(
      () =>
        app.evaluate(({ BrowserWindow, webContents }, { way, partition, origin }) => {
          if (way === 'webview') {
            const id = (globalThis as unknown as { __spike: SpikeState }).__spike.guests[partition]
            const guest = id === undefined ? undefined : webContents.fromId(id)
            return guest === undefined || guest.isDestroyed()
          }
          return !BrowserWindow.getAllWindows()[0]!.webContents.mainFrame.framesInSubtree.some((frame) => frame.url.startsWith(origin + '/'))
        }, { way: page.way, partition: page.partition, origin }),
      { timeout: ms(10_000), message: `the page ${page.src} is gone` },
    )
    .toBe(true)
  const gone = Date.now() - started
  if (page.way === 'iframe') {
    await app.evaluate(({ session }, each) => session.defaultSession.clearStorageData({ origin: each }), origin)
  }
  return gone
}

/** The toast over the tile: a magenta block over its lower right corner while the picture is taken. */
const TOAST_RGB: Rgb = [255, 0, 255]
const showToast = (window: Page, tile: OpenPage['tile']): Promise<unknown> =>
  window.evaluate(`(() => {
    const toast = document.createElement('div')
    toast.id = 'spike-toast'
    toast.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:rgb(255,0,255);left:${Math.round(tile.x + tile.width * 0.6)}px;top:${Math.round(tile.y + tile.height * 0.7)}px;width:${Math.round(tile.width * 0.4)}px;height:${Math.round(tile.height * 0.3)}px'
    document.body.append(toast)
    return true
  })()`)
const hideToast = (window: Page): Promise<unknown> => window.evaluate(`document.getElementById('spike-toast')?.remove()`)

async function counters({ app }: LaunchedApp): Promise<{ windows: number; downloads: number; blocked: number; scaleFactor: number }> {
  return app.evaluate(() => {
    const state = (globalThis as unknown as { __spike: SpikeState }).__spike
    return { windows: state.windows, downloads: state.downloads, blocked: state.blocked.length, scaleFactor: state.scaleFactor }
  })
}

/** The share of a Card's colour on its Node at the Canvas. */
async function canvasShare(window: Page, card: SpikeCard): Promise<number> {
  const png = await window.locator(`.react-flow__node[data-id="${card.id}"] iframe`).screenshot()
  return colorShare(decodePng(png), card.color)
}

/** One snapshot of a page by `way`, with every criterion's reading. */
async function snapshot(launchedApp: LaunchedApp, way: Way, page: { kind: 'card'; card: SpikeCard } | { kind: 'prototype'; id: string; color: Rgb }): Promise<PageRecord> {
  const { window } = launchedApp
  const id = page.kind === 'card' ? page.card.id : page.id
  const color = page.kind === 'card' ? page.card.color : page.color
  const dataBefore = page.kind === 'card' ? readFileSync(dataFile(id), 'utf8') : ''
  const before = await counters(launchedApp)
  const opened = await openPage(window, way, { kind: page.kind, id })
  // The mouse goes over the tile and turns the wheel there while the page lives.
  const middle = { x: opened.tile.x + opened.tile.width / 2, y: opened.tile.y + opened.tile.height / 2 }
  await window.mouse.move(middle.x, middle.y)
  await window.mouse.wheel(0, 40)
  await settle(launchedApp, opened)
  await showToast(window, opened.tile)
  const png = await capture(launchedApp, opened)
  const elapsedMs = png === null ? null : Date.now() - opened.startedAt
  await hideToast(window)
  const probe = await readProbe(launchedApp, opened)
  await closePage(launchedApp, opened)
  const after = await counters(launchedApp)
  let storageAfter: PageRecord['storageAfter'] = null
  let canvasStorage: string | null = null
  if (page.kind === 'card' && page.card.behaviours.includes('storage')) {
    const again = await openPage(window, way, { kind: 'card', id })
    await settle(launchedApp, again)
    storageAfter = (await readProbe(launchedApp, again))?.storagePrev ?? null
    await closePage(launchedApp, again)
    canvasStorage = ((await canvasFrame(window, id)?.evaluate("localStorage.getItem('spike')")) as string | null | undefined) ?? null
  }
  const image = png === null ? null : decodePng(png)
  if (png !== null) keepPicture(`${way}-${id}`, png)
  const record: PageRecord = {
    way,
    page: id,
    kind: page.kind,
    behaviours: page.kind === 'card' ? page.card.behaviours : [],
    elapsedMs,
    probe,
    pictureShare: image === null ? 0 : colorShare(image, color),
    canvasShare: page.kind === 'card' ? await canvasShare(window, page.card) : null,
    toastShare: image === null ? 0 : colorShare(image, TOAST_RGB),
    downloads: after.downloads - before.downloads,
    windows: after.windows - before.windows,
    dataFileChanged: page.kind === 'card' && readFileSync(dataFile(id), 'utf8') !== dataBefore,
    storageAfter,
    canvasStorage,
  }
  // Each page on its own line as soon as it is measured: a run cut short by its limit still tells what it measured.
  console.log(`[card-snapshot-spike] ${JSON.stringify({ name: 'page', platform: process.platform, value: { ...record, criteria: criteria(record) } })}`)
  return record
}

/** Opens the Orchestrator's Session view from the Canvas, where the conversation field is. */
async function openSession(window: Page): Promise<Locator> {
  const view = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
  if (!(await view.isVisible())) {
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle', { timeout: ms(15_000) })
    await node.locator('.w-orchestrator__header').dblclick()
    await expect(view).toBeVisible()
  }
  return view.getByRole('textbox', { name: 'Message Orchestrator' })
}

/** What the owner types: about two seconds at 40 ms a key, twenty calls of focus() in the page. */
const TYPED = 'the quick brown fox jumps over the lazy dog 0123456789'

// The spike has measured what ADR-0121 needed (two CI runs). It asserts nothing and takes minutes of the
// macOS e2e job, so it runs only on request: WORFY_CARD_SNAPSHOT_SPIKE=1. Skipped here, no hook and no
// start() of the app runs either. Ticket 07 and the ADR keep pointing at it.
test.describe('card snapshot spike', () => {
  test.skip(!spikeEnabled(process.env), `the spike runs only with ${SPIKE_ENV}=1`)
  test.beforeEach(setUpFixtures)
  test.beforeEach(resetFlags)
  test.afterEach(tearDown)

  test('first check: a page that calls focus() every 100 ms takes no key from the conversation field, with and without a click in its Card on the Canvas', async () => {
    const app = await start()
    const { window } = app
    const grabber = SPIKE_CARDS.find((card) => card.behaviours.includes('focus'))!
    const results: unknown[] = []
    await measure('focus', async () => {
      await window.evaluate(TILE_BRIDGE)
      for (const clicked of [false, true]) {
        if (clicked) {
          await viewButton(window, 'canvas').click()
          await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeVisible()
          await window.frameLocator(`.react-flow__node[data-id="${grabber.id}"] iframe`).locator('#grab').click()
        }
        for (const way of ['none', 'webview', 'iframe'] as const) {
          const field = await openSession(window)
          await field.fill('')
          const opened = way === 'none' ? null : await openPage(window, way, { kind: 'card', id: grabber.id })
          // The page runs: its focus() calls have started before the first key. A page that never says
          // ready is typed against all the same, and the row says so.
          let ready: boolean | null = null
          if (opened !== null) {
            const until = Date.now() + ms(10_000)
            ready = false
            while (!ready && Date.now() < until) {
              ready = (await readProbe(app, opened))?.ready === true
              if (!ready) await new Promise((done) => setTimeout(done, 100))
            }
          }
          await field.click()
          await window.keyboard.type(TYPED, { delay: 40 })
          const received = await field.inputValue()
          const probe = opened === null ? null : await readProbe(app, opened)
          const canvasKeys = (await canvasFrame(window, grabber.id)?.evaluate("document.getElementById('grab').value")) as string | undefined
          const row = { clicked, way, ready, lost: lostCharacters(TYPED, received), received, pageKeys: probe?.keys ?? null, pageFocusTaken: probe?.focusTaken ?? null, canvasKeys: canvasKeys ?? null }
          results.push(row)
          console.log(`[card-snapshot-spike] ${JSON.stringify({ name: 'focus-row', platform: process.platform, value: row })}`)
          if (opened !== null) await closePage(app, opened)
          await field.fill('')
        }
      }
    })
    report('focus', { scaleFactor: troubled ? null : (await counters(app)).scaleFactor, dialogsSeen, results })
  })

  for (const way of ['webview', 'iframe'] as const) {
    test(`way ${way === 'webview' ? 'webview way: a temporary <webview>' : 'iframe way: an iframe in a tile'}: the 20 Cards, every criterion`, async () => {
      const testStarted = Date.now()
      const app = await start()
      const { window } = app
      const records: PageRecord[] = []
      const skipped: string[] = []
      await measure(`${way}-cards`, async () => {
        await window.evaluate(TILE_BRIDGE)
        await window.evaluate(`Object.assign(window.__spikeBridge.data, ${JSON.stringify(Object.fromEntries(SPIKE_CARDS.map((card) => [card.id, card.data])))})`)
        for (const card of SPIKE_CARDS) {
          // A page takes at most about 15 s (two openings of PAGE_LIMIT_MS for a storage Card, and the closing):
          // the Cards that no longer fit into the test's time are named, not measured.
          if (Date.now() - testStarted > test.info().timeout - ms(15_000)) {
            skipped.push(card.id)
            continue
          }
          records.push(await snapshot(app, way, { kind: 'card', card }))
        }
      })
      const rows = records.map((record) => ({ page: record.page, elapsedMs: record.elapsedMs, criteria: criteria(record), probe: record.probe, pictureShare: record.pictureShare, canvasShare: record.canvasShare, toastShare: record.toastShare }))
      const seen = troubled ? null : await counters(app)
      report(`${way}-cards`, { scaleFactor: seen?.scaleFactor ?? null, blocked: seen?.blocked ?? null, dialogsSeen, skipped, summary: summary(records)[way], rows })
    })

    test(`way ${way === 'webview' ? 'webview way: a temporary <webview>' : 'iframe way: an iframe in a tile'}: the 5 prototypes, memory and time of one and four pictures, a hung Card`, async () => {
      const app = await start()
      const { window } = app
      const prototypes: PageRecord[] = []
      const costs: unknown[] = []
      await measure(`${way}-prototypes-costs`, async () => {
        await window.evaluate(TILE_BRIDGE)
        for (const prototype of SPIKE_PROTOTYPES) prototypes.push(await snapshot(app, way, { kind: 'prototype', id: prototype.id, color: prototype.color }))

        // Memory (the working set of every process of the app, KB) and time of one picture, then of four in a row.
        const memory = (): Promise<number> => app.app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0))
        for (const cards of [SPIKE_CARDS.slice(17, 18), SPIKE_CARDS.slice(16, 20)]) {
          await new Promise((done) => setTimeout(done, 2000))
          const before = await memory()
          let peak = before
          const started = Date.now()
          const each: (number | null)[] = []
          for (const card of cards) {
            const opened = await openPage(window, way, { kind: 'card', id: card.id })
            await settle(app, opened)
            const png = await capture(app, opened)
            each.push(png === null ? null : Date.now() - opened.startedAt)
            peak = Math.max(peak, await memory())
            await closePage(app, opened)
          }
          const total = Date.now() - started
          await new Promise((done) => setTimeout(done, 2000))
          costs.push({ pictures: cards.length, totalMs: total, eachMs: each, memoryKb: { before, peak, afterTwoSeconds: await memory() } })
        }
      })
      report(`${way}-prototypes-costs`, {
        scaleFactor: troubled ? null : (await counters(app)).scaleFactor,
        dialogsSeen,
        prototypes: { summary: summary(prototypes)[way], rows: prototypes.map((record) => ({ page: record.page, elapsedMs: record.elapsedMs, criteria: criteria(record), probe: record.probe })) },
        costs,
      })
      if (troubled) return

      // A Card that hangs: does the window keep its frames, and is the page gone within the 6 s limit?
      // A window that does not answer at all is the result (round 1, the iframe way): the page is not taken
      // away then, since removing it is one more call into the same window, and the app is closed as a hung one.
      await measure(`${way}-hang`, async () => {
        const windowFrames = (spanMs: number): Promise<unknown> =>
          window.evaluate(`new Promise((done) => { const times = []; const start = performance.now(); const tick = (now) => { times.push(now); if (now - start < ${spanMs}) requestAnimationFrame(tick); else done(times) }; requestAnimationFrame(tick) })`)
        const hung = await openPage(window, way, { kind: 'card', id: HANG_CARD.id })
        await new Promise((done) => setTimeout(done, 700))
        const during = await Promise.race([windowFrames(1500), new Promise<null>((done) => setTimeout(() => done(null), 5000))])
        const probeWhileHung = await readProbe(app, hung)
        if (during === null) {
          troubled = true
          report(`${way}-hang`, { windowBlocked: true, windowFramesWhileHung: 'the window did not answer within 5 s', probeWhileHung, totalMs: Date.now() - hung.startedAt })
          return
        }
        const waitLeft = hung.startedAt + PAGE_LIMIT_MS - Date.now()
        if (waitLeft > 0) await new Promise((done) => setTimeout(done, waitLeft))
        const removedAfterMs = await closePage(app, hung)
        const afterRemoval = await within(windowFrames(1000), ms(10_000), 'the window counting its frames after the hung page went')
        report(`${way}-hang`, {
          windowBlocked: false,
          windowFramesWhileHung: frameGaps(during as number[], 1500),
          probeWhileHung,
          removedAfterMs,
          totalMs: Date.now() - hung.startedAt,
          windowFramesAfter: frameGaps(afterRemoval as number[], 1000),
        })
      })
    })
  }
})
