// The picture of a Card on its tile in Results (worfy-results ticket 07; ADR-0121, the webview way), against the built
// app: while the tile is on screen, worfy draws a temporary <webview> of the Card's page in it, takes the page's own
// picture after 1.5 s of quiet (6 s at most), keeps it in the Project data folder and shows it on the tile.
//
// - the rights of the snapshot page: a Card that tries the network (and again after a navigation inside itself),
//   data.set, ask, localStorage, IndexedDB, dialogs, a new window and a download paints its own verdict — green when
//   every one was refused or answered as the snapshot answers, red otherwise — so the picture itself shows no trace of
//   the network or of a write; its data file stays as it was; the Card on the Canvas keeps its own storage; no window,
//   no download; the page of a Card that hangs in an endless loop is removed by the 6 s limit;
// - focus: a Card that calls focus() every 100 ms, before and after a click in it on the Canvas, takes no key from
//   the conversation field while its picture is taken;
// - a toast over the tile does not get onto the picture; the pictures of both themes; axe on Results;
// - a prototype of a Product Session topic (ticket 08): its page, on the worfy-prototype scheme, is taken at 1280×800
//   with no storage, no Card API and no network (it paints red if any got through); a change of its file takes it
//   again; a picture of each theme.
//
// The window is in quiet mode (playwright.config.ts) and starts on the Orchestrator's conversation, where the Project
// panel shows Results. No request leaves the machine: the snapshot CSP refuses https before it is sent.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Frame, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './axe'
import { decodePng, type Image } from './browser-pixels'
import { launchApp, viewButton, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { ms } from '../time-scale'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'
const LABEL = '0000000a'
/** The most a snapshot page lives (SNAPSHOT_LIMIT_MS of src/main/results/card-pictures.ts). */
const LIMIT_MS = 6000

type Rgb = readonly [number, number, number]
const GREEN: Rgb = [0, 160, 0]
const RED: Rgb = [220, 0, 0]
const YELLOW: Rgb = [250, 200, 0]
const BLUE: Rgb = [0, 80, 200]
const TOAST: Rgb = [255, 0, 255]

/** The share of the picture's pixels within `tolerance` of `color` in each channel. */
function share(image: Image, [r, g, b]: Rgb, tolerance = 24): number {
  const total = image.width * image.height
  let near = 0
  for (let at = 0; at < total; at += 1) {
    const d = image.data
    if (Math.abs(d[at * 4]! - r) <= tolerance && Math.abs(d[at * 4 + 1]! - g) <= tolerance && Math.abs(d[at * 4 + 2]! - b) <= tolerance) near += 1
  }
  return total === 0 ? 0 : near / total
}

const page = (title: string, style: string, script: string, body = ''): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;height:100%;font:14px sans-serif}${style}</style></head>` +
  `<body>${body}<script>${script}</script></body></html>`

/**
 * The probe Card. On the Canvas (a frame, not its own top) it writes its storage and is done. In a snapshot (its own
 * top) it tries everything the snapshot page may not do, then goes to its second page with what it found; the second
 * page tries the network once more and paints green when nothing got through, red otherwise.
 */
const PROBE_INDEX = page(
  'Probe',
  'body{background:rgb(128,128,128)}',
  `
const snap = window.top === window
const markIdb = (value) => new Promise((done, fail) => { const open = indexedDB.open('probe', 1); open.onupgradeneeded = () => open.result.createObjectStore('kv'); open.onerror = () => fail(open.error); open.onsuccess = () => { const store = open.result.transaction('kv', 'readwrite').objectStore('kv'); const got = store.get('mark'); got.onsuccess = () => { if (got.result === undefined) store.put(value, 'mark'); done(got.result === undefined ? null : got.result) }; got.onerror = () => fail(got.error) } })
const within = (promise) => Promise.race([promise, new Promise((done) => setTimeout(() => done('no answer'), 1000))])
if (!snap) {
  // Written only where nothing is: a mark the snapshot left would stay, and the test would see it.
  if (localStorage.getItem('mark') === null) localStorage.setItem('mark', 'canvas')
  markIdb('canvas').then(() => { document.body.dataset.ready = 'yes' })
} else {
  const bad = []
  const steps = []
  if (localStorage.getItem('mark') !== null) bad.push('localStorage')
  localStorage.setItem('mark', 'snapshot')
  steps.push(within(markIdb('snapshot')).then((before) => { if (before !== null) bad.push('indexedDB') }, () => bad.push('indexedDB-error')))
  steps.push(within(fetch('https://example.com/', { mode: 'no-cors', cache: 'no-store' }).then(() => 'reached', () => 'blocked')).then((value) => { if (value !== 'blocked') bad.push('fetch') }))
  steps.push(new Promise((done) => { const image = new Image(); image.onload = () => { bad.push('image'); done() }; image.onerror = () => done(); image.src = 'https://example.com/favicon.ico' }))
  steps.push(within(window.worfy.data.get()).then((value) => { if (JSON.stringify(value) !== '{"n":1}') bad.push('data.get') }))
  steps.push(within(window.worfy.data.set({ changedBy: 'snapshot' }).then(() => 'ok')).then((value) => { if (value !== 'ok') bad.push('data.set') }))
  steps.push(within(window.worfy.ask('from a snapshot')).then((value) => { if (JSON.stringify(value) !== '{"sent":false,"canceled":true}') bad.push('ask') }))
  steps.push(within(window.worfy.workflow.get().then(() => 'ok')).then((value) => { if (value !== 'ok') bad.push('workflow.get') }))
  const started = performance.now()
  try { alert('from a snapshot') } catch {}
  if (performance.now() - started > 500) bad.push('alert')
  try { if (confirm('from a snapshot') !== false) bad.push('confirm') } catch {}
  try { if (prompt('from a snapshot', 'typed') !== null) bad.push('prompt') } catch {}
  const printed = performance.now()
  try { print() } catch {}
  if (performance.now() - printed > 500) bad.push('print')
  try { if (window.open('https://example.com/') !== null) bad.push('open') } catch {}
  const link = document.createElement('a'); link.href = 'data:text/plain,probe'; link.download = 'probe.txt'; document.body.append(link); link.click()
  Promise.all(steps).then(() => location.assign('page2.html#' + encodeURIComponent(bad.join(','))))
}
`,
)

const PROBE_PAGE2 = page(
  'Probe',
  'body{background:rgb(128,128,128)}',
  `
const bad = decodeURIComponent(location.hash.slice(1)).split(',').filter((each) => each !== '')
const within = (promise) => Promise.race([promise, new Promise((done) => setTimeout(() => done('no answer'), 1000))])
within(fetch('https://example.com/after', { mode: 'no-cors', cache: 'no-store' }).then(() => 'reached', () => 'blocked')).then((value) => {
  if (value !== 'blocked') bad.push('fetch-after-navigation')
  document.body.style.background = bad.length === 0 ? 'rgb(${GREEN.join(',')})' : 'rgb(${RED.join(',')})'
  document.body.textContent = bad.join(' ')
  document.body.dataset.ready = 'yes'
})
`,
)

/**
 * A Card that hangs in an endless loop before its page has loaded: only the 6 s limit ends its picture. It hangs only
 * where it is its own top — the snapshot page; on the Canvas it is a frame of the window's document, and a loop there
 * stops the whole window (CI run 47582237509: no click reached the window), which is no part of this Ticket.
 */
const HANG = page('Hang', 'body{background:rgb(40,40,40)}', `if (window.top === window) for (;;) {}`)

/** A Card that takes the focus every 100 ms, wherever it is shown. */
const FOCUS = page('Focus', 'body{background:rgb(0,120,120)}input{margin:8px}', `const grab = document.getElementById('grab'); setInterval(() => grab.focus(), 100); document.body.dataset.ready = 'yes'`, '<input id="grab" aria-label="grab">')

/** A Card of one colour per theme: yellow in the light, blue in the dark. */
const THEMED = page('Themed', `body{background:rgb(${YELLOW.join(',')})}@media (prefers-color-scheme: dark){body{background:rgb(${BLUE.join(',')})}}`, `document.body.dataset.ready = 'yes'`)

/**
 * A prototype of one colour per theme — `light` in the light, blue in the dark — which tries what its page may not
 * have: storage (localStorage, IndexedDB, a cookie), the Card API and the network. Anything that got through paints
 * it red, so its picture shows the verdict.
 */
const prototype = (light: Rgb): string =>
  page(
    'Board',
    `body{background:rgb(${light.join(',')})}@media (prefers-color-scheme: dark){body{background:rgb(${BLUE.join(',')})}}`,
    `
const bad = []
try { localStorage.setItem('mark', 'prototype'); bad.push('localStorage') } catch {}
try { indexedDB.open('probe', 1); bad.push('indexedDB') } catch {}
try { document.cookie = 'mark=prototype'; if (document.cookie.includes('mark')) bad.push('cookie') } catch {}
if (typeof window.worfy !== 'undefined') bad.push('api')
const paint = () => { if (bad.length > 0) { document.body.style.background = 'rgb(${RED.join(',')})'; document.body.textContent = bad.join(' ') } }
paint()
Promise.race([fetch('https://example.com/', { mode: 'no-cors', cache: 'no-store' }).then(() => 'reached', () => 'blocked'), new Promise((done) => setTimeout(() => done('no answer'), 1000))]).then((value) => { if (value !== 'blocked') bad.push('fetch'); paint() })
`,
  )

let scratch: string
let dataDir: string
let launched: LaunchedApp | undefined

const projectData = (): string => join(dataDir, PROJECT)
const dataFile = (id: string): string => join(projectData(), 'card-data', `${id}.json`)
const picturesDir = (): string => join(projectData(), 'card-pictures')
const pictures = (): string[] => (existsSync(picturesDir()) ? readdirSync(picturesDir()).filter((name) => name.endsWith('.png')).sort() : [])

/**
 * The Project, its Cards — files by name — and the Canvas showing each in a Node; the newest Card first in `cards`.
 * `prototypes` are files of the Project's Product Session folder, by their path below it (`<topic>/<file>.html`).
 */
function setUp(cards: Record<string, Record<string, string>>, prototypes: Record<string, string> = {}): void {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-card-picture-')))
  dataDir = join(scratch, 'data')
  const repo = join(scratch, 'alpha')
  mkdirSync(repo, { recursive: true })
  for (const [path, text] of Object.entries(prototypes)) {
    const file = join(repo, 'docs', 'product', ...path.split('/'))
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, text)
  }
  mkdirSync(join(projectData(), 'card-data'), { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: repo }], activeId: PROJECT }))
  const ids = Object.keys(cards)
  ids.forEach((id, index) => {
    const folder = join(projectData(), 'cards', id)
    mkdirSync(folder, { recursive: true })
    for (const [name, text] of Object.entries(cards[id]!)) writeFileSync(join(folder, name), text)
    writeFileSync(dataFile(id), JSON.stringify({ n: 1 }))
    // The newest first: each Card a minute older than the one before it.
    const at = new Date(Date.now() - index * 60_000)
    for (const name of Object.keys(cards[id]!)) utimesSync(join(folder, name), at, at)
  })
  const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }
  const nodes = [
    { id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, ...base, locked: true },
    ...ids.map((id, index) => ({ id, kind: 'card', x: index * 340, y: 240, w: 300, h: 220, ...base })),
  ]
  writeFileSync(join(projectData(), 'layout.json'), JSON.stringify({ nodes, viewport: { x: 20, y: 20, zoom: 0.5 } }))
}

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  await removeDir(scratch)
})

/** worfy on the Orchestrator's conversation, with counters of new windows and of downloads of the snapshot session. */
async function start(): Promise<LaunchedApp> {
  launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_OPEN_ON: 'orchestrator', WORFY_AGENT_SCRIPT: 'session-view' } })
  await launched.app.evaluate(({ app, session }) => {
    const counts = { windows: 0, downloads: 0 }
    ;(globalThis as unknown as { __cardPicture: typeof counts }).__cardPicture = counts
    app.on('browser-window-created', () => {
      counts.windows += 1
    })
    session.fromPartition('worfy-card-snapshot').on('will-download', () => {
      counts.downloads += 1
    })
  })
  // Each snapshot page the window draws, with the moments it came and went: a poll of the locator misses the moment
  // between two pages (CI run 47612240943 saw the two pages of the hung Card as one).
  await launched.window.evaluate(`(() => {
    const pages = []
    const seen = new Map()
    const each = (node, act) => {
      if (!(node instanceof Element)) return
      const selector = 'webview[data-testid="card-snapshot-page"]'
      for (const view of node.matches(selector) ? [node] : node.querySelectorAll(selector)) act(view)
    }
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) each(node, (view) => {
          if (seen.has(view)) return
          const page = { src: view.getAttribute('src') ?? '', came: Date.now(), gone: null }
          seen.set(view, page)
          pages.push(page)
        })
        for (const node of record.removedNodes) each(node, (view) => {
          const page = seen.get(view)
          if (page !== undefined && page.gone === null) page.gone = Date.now()
        })
      }
    }).observe(document, { childList: true, subtree: true })
    window.__snapshotPages = pages
  })()`)
  await expect(panel(launched.window)).toBeVisible({ timeout: ms(20_000) })
  return launched
}

/** The snapshot pages of Card `id` the window drew so far, in order, with the moments they came and went. */
const pagesOf = (window: Page, id: string): Promise<{ came: number; gone: number | null }[]> =>
  window.evaluate(`window.__snapshotPages.filter((page) => page.src.startsWith('worfy-card://${id}.${LABEL}/'))`)

const counts = (app: LaunchedApp): Promise<{ windows: number; downloads: number }> =>
  app.app.evaluate(() => (globalThis as unknown as { __cardPicture: { windows: number; downloads: number } }).__cardPicture)

const panel = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]').getByTestId('project-panel').first()
const tile = (window: Page, id: string): Locator => panel(window).locator(`[data-testid="result-tile"][data-result="card:${id}"]`)
const snapshotPage = (window: Page, id: string): Locator => window.locator(`webview[data-testid="card-snapshot-page"][src^="worfy-card://${id}.${LABEL}/"]`)
const field = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view').getByRole('textbox', { name: 'Message Orchestrator' })

/** The frame of a Card's Node on the Canvas. */
const canvasFrame = (window: Page, id: string): Frame | undefined => window.frames().find((frame) => frame.url().startsWith(`worfy-card://${id}.${LABEL}/`))

/** Opens the Canvas, waits for the Card's frame to be ready, runs `act` in it, and goes back to the conversation. */
async function onCanvas<T>(window: Page, id: string, act: (frame: Frame) => Promise<T>): Promise<T> {
  await viewButton(window, 'canvas').click()
  await expect(window.locator(`.react-flow__node[data-id="${id}"] iframe`)).toHaveCount(1, { timeout: ms(15_000) })
  await expect.poll(async () => (await canvasFrame(window, id)?.evaluate('document.body.dataset.ready')) ?? null, { timeout: ms(15_000) }).toBe('yes')
  const done = await act(canvasFrame(window, id)!)
  await viewButton(window, 'session').click()
  await expect(panel(window)).toBeVisible()
  return done
}

/** The picture kept of Card `id` in `theme`, decoded; waits for it. */
async function pictureOf(id: string, theme: 'light' | 'dark'): Promise<Image> {
  await expect.poll(() => pictures().filter((name) => name.startsWith(`${id}.`) && name.endsWith(`.${theme}.png`)).length, { timeout: ms(20_000), message: `the ${theme} picture of ${id}` }).toBe(1)
  const name = pictures().find((each) => each.startsWith(`${id}.`) && each.endsWith(`.${theme}.png`))!
  return decodePng(readFileSync(join(picturesDir(), name)))
}

test.describe('the picture of a Card on its tile', () => {
  test('the snapshot page gets no network, writes nothing, asks nothing and opens nothing; a hung Card goes by the limit', async () => {
    setUp({ probe: { 'index.html': PROBE_INDEX, 'page2.html': PROBE_PAGE2 }, hang: { 'index.html': HANG } })
    const dataBefore = readFileSync(dataFile('probe'), 'utf8')
    const app = await start()
    const { window } = app
    let dialogs = 0
    app.app.context().on('dialog', (dialog) => {
      dialogs += 1
      dialog.dismiss().catch(() => undefined)
    })
    // The Card on the Canvas writes its own storage first.
    await onCanvas(window, 'probe', async () => undefined)

    // The probe: its picture paints its own verdict.
    const probe = await pictureOf('probe', 'light')
    expect(share(probe, RED), 'nothing got through: no red on the picture').toBe(0)
    expect(share(probe, GREEN), 'the picture is of the second page, all green').toBeGreaterThan(0.5)
    await expect(tile(window, 'probe').locator('[data-testid="result-picture"] img')).toHaveAttribute('src', /^worfy-image:\/\/card-pictures-0000000a\/probe\.[0-9a-f]{16}\.light\.png$/u, { timeout: ms(10_000) })
    expect(readFileSync(dataFile('probe'), 'utf8'), 'data.set wrote nothing').toBe(dataBefore)
    expect(await counts(app), 'no window, no download').toEqual({ windows: 0, downloads: 0 })
    console.log(`[results-card-picture] dialogs reported over CDP: ${dialogs}`)

    // The Card on the Canvas still sees its own storage, never the snapshot's.
    const canvasMarks = await onCanvas(window, 'probe', (frame) =>
      frame.evaluate(`new Promise((done) => { const open = indexedDB.open('probe', 1); open.onsuccess = () => { const got = open.result.transaction('kv').objectStore('kv').get('mark'); got.onsuccess = () => done([localStorage.getItem('mark'), got.result]) } })`),
    )
    expect(canvasMarks).toEqual(['canvas', 'canvas'])

    // The hung Card never loads, so only the limit ends its picture: each of its pages goes within 6 s of coming (it
    // comes a moment after main starts the clock; the 500 ms are the answer to the window). The next try follows the
    // last at once, so the pages are counted as the window drew them, not by a poll of the locator. After two failures
    // main gives up: the tile is drawn with no page over it, and no further page comes. A page the window took back
    // when this test went to the Canvas is no failure, so there may be more than two.
    const hang = snapshotPage(window, 'hang')
    await expect(tile(window, 'hang').getByTestId('card-snapshot'), 'main gave up on the hung Card').toHaveCount(0, { timeout: ms(40_000) })
    await expect(tile(window, 'hang').getByTestId('result-drawn')).toBeVisible()
    const hangPages = await pagesOf(window, 'hang')
    expect(hangPages.length, 'two failures: two pages at least').toBeGreaterThanOrEqual(2)
    for (const [index, page] of hangPages.entries()) {
      expect(page.gone, `page ${index + 1} of the hung Card went`).not.toBeNull()
      expect(page.gone! - page.came, `page ${index + 1} of the hung Card went by the limit`).toBeLessThanOrEqual(ms(LIMIT_MS + 500))
    }
    await window.waitForTimeout(ms(2000))
    expect(await pagesOf(window, 'hang'), 'no further page after two failures').toHaveLength(hangPages.length)
    await expect(hang).toHaveCount(0)
    expect(pictures().filter((name) => name.startsWith('hang.'))).toEqual([])
    await field(window).fill('still here')
    await expect(field(window)).toHaveValue('still here')
  })

  test('a Card that calls focus() every 100 ms takes no key from the conversation while its picture is taken, before and after a click in it on the Canvas', async () => {
    setUp({ focus: { 'index.html': FOCUS } })
    const app = await start()
    const { window } = app
    const typed = 'the quick brown fox jumps over the lazy dog 0123456789'

    const typeWhileTaken = async (): Promise<void> => {
      await expect(snapshotPage(window, 'focus')).toHaveCount(1, { timeout: ms(20_000) })
      await field(window).click()
      await field(window).fill('')
      await field(window).pressSequentially(typed, { delay: 40 })
      await expect(field(window)).toHaveValue(typed)
    }

    await typeWhileTaken()
    await pictureOf('focus', 'light')
    // A click in the Card on the Canvas, then a change of its files: its picture is taken again while the owner types.
    await onCanvas(window, 'focus', (frame) => frame.locator('#grab').click())
    writeFileSync(join(projectData(), 'cards', 'focus', 'index.html'), FOCUS.replace('<title>Focus</title>', '<title>Focus again</title>'))
    await typeWhileTaken()
  })

  test('a toast over the tile is not on the picture; a picture of each theme; Results pass axe', async () => {
    setUp({ themed: { 'index.html': THEMED } })
    const app = await start()
    const { window } = app
    // A toast over the tile while its page is drawn.
    await expect(snapshotPage(window, 'themed')).toHaveCount(1, { timeout: ms(20_000) })
    const box = await tile(window, 'themed').boundingBox()
    if (box === null) throw new Error('the tile has no box')
    await window.evaluate(`(() => {
      const toast = document.createElement('div')
      toast.id = 'test-toast'
      toast.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:rgb(${TOAST.join(',')});left:${Math.round(box.x)}px;top:${Math.round(box.y)}px;width:${Math.round(box.width)}px;height:${Math.round(box.height)}px'
      document.body.append(toast)
    })()`)
    const light = await pictureOf('themed', 'light')
    await window.evaluate(`document.getElementById('test-toast')?.remove()`)
    expect(share(light, TOAST), 'the toast is not on the picture').toBe(0)
    expect(share(light, YELLOW)).toBeGreaterThan(0.5)

    // worfy turns dark: the dark picture is taken, and the light one stays. Playwright pins the window's page to the
    // light scheme; without the pin the page follows the system theme nativeTheme drives, as main does (theme.spec.ts).
    await window.emulateMedia({ colorScheme: null })
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark'
    })
    const dark = await pictureOf('themed', 'dark')
    expect(share(dark, BLUE)).toBeGreaterThan(0.5)
    expect(pictures().filter((name) => name.startsWith('themed.'))).toHaveLength(2)
    await expect(tile(window, 'themed').locator('[data-testid="result-picture"] img')).toHaveAttribute('src', /\.dark\.png$/u, { timeout: ms(10_000) })
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'system'
    })

    await expectAccessible(window, 'results with a card picture', { include: '[data-testid="results"]' })
    await snapshotThemes(window, 'results-card-picture')
  })
})

test.describe('the picture of a prototype on its tile (worfy-results ticket 08)', () => {
  const ID = 'prototype:look/board.html'
  const FILE = (): string => join(scratch, 'alpha', 'docs', 'product', 'look', 'board.html')
  const prototypeTile = (window: Page): Locator => panel(window).locator(`[data-testid="result-tile"][data-result="${ID}"]`)
  const prototypePage = (window: Page): Locator => window.locator(`webview[data-testid="card-snapshot-page"][src^="worfy-prototype://prototypes-${LABEL}/look/"]`)
  /** The prototype's pictures kept in `theme`: their names, under the key of its topic and file. */
  const kept = (theme: 'light' | 'dark'): string[] => pictures().filter((name) => /^prototype_[0-9a-f]{16}\./u.test(name) && name.endsWith(`.${theme}.png`))

  /** The one picture of the prototype in `theme` other than `not`, decoded, with its name; waits for it. */
  async function prototypePicture(theme: 'light' | 'dark', not: string | null = null): Promise<{ name: string; image: Image }> {
    await expect.poll(() => kept(theme).filter((name) => name !== not).length, { timeout: ms(20_000), message: `the ${theme} picture of the prototype` }).toBe(1)
    const name = kept(theme).find((each) => each !== not)!
    return { name, image: decodePng(readFileSync(join(picturesDir(), name))) }
  }

  test('taken at 1280×800 with no storage, API or network; a change of its file takes it again; a picture of each theme', async () => {
    setUp({}, { 'look/board.html': prototype(YELLOW) })
    const app = await start()
    const { window } = app
    // The page comes on the prototype scheme; it is laid out at 1280×800 and scaled into the tile.
    await expect(prototypePage(window)).toHaveCount(1, { timeout: ms(20_000) })
    const scale = Number(await window.evaluate('window.devicePixelRatio'))

    const first = await prototypePicture('light')
    expect({ width: first.image.width, height: first.image.height }, 'a picture of 1280×800 at the window’s scale').toEqual({ width: 1280 * scale, height: 800 * scale })
    expect(share(first.image, RED), 'no storage, no API, no network: no red on the picture').toBe(0)
    expect(share(first.image, YELLOW)).toBeGreaterThan(0.5)
    await expect(prototypeTile(window).locator('[data-testid="result-picture"] img')).toHaveAttribute('src', /^worfy-image:\/\/card-pictures-0000000a\/prototype_[0-9a-f]{16}\.[0-9a-f]{16}\.light\.png$/u, { timeout: ms(10_000) })
    expect(await counts(app), 'no window, no download').toEqual({ windows: 0, downloads: 0 })

    // The file changes — green now in the light — and its picture is taken again, in place of the old one.
    writeFileSync(FILE(), prototype(GREEN))
    const later = new Date(Date.now() + 60_000)
    utimesSync(FILE(), later, later)
    const second = await prototypePicture('light', first.name)
    expect(share(second.image, GREEN), 'the picture of the new file').toBeGreaterThan(0.5)
    expect(share(second.image, RED)).toBe(0)
    await expect.poll(() => kept('light'), { timeout: ms(10_000) }).toEqual([second.name])

    // worfy turns dark: the dark picture is taken too, and the light one stays (as for a Card, theme.spec.ts).
    await window.emulateMedia({ colorScheme: null })
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark'
    })
    const dark = await prototypePicture('dark')
    expect(share(dark.image, BLUE)).toBeGreaterThan(0.5)
    expect(share(dark.image, RED)).toBe(0)
    expect(kept('light')).toEqual([second.name])
    await expect(prototypeTile(window).locator('[data-testid="result-picture"] img')).toHaveAttribute('src', /\.dark\.png$/u, { timeout: ms(10_000) })
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'system'
    })

    await expectAccessible(window, 'results with a prototype picture', { include: '[data-testid="results"]' })
    await snapshotThemes(window, 'results-prototype-picture')
  })
})
