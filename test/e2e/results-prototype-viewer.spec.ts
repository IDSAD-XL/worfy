// The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06), against the built app: a prototype
// of a Product Session topic opens inside worfy, from a tile of Results and from Library, in a Dialog over the window
// with a <webview> of its page on a partition of its own (src/main/results/prototype-viewer.ts).
//
// - the page comes in the window: no new window, no new renderer process but its guest's, and the only requests of
//   its session are those of the prototype itself;
// - what the page may not do is refused: a navigation away (an anchor in the page stays), window.open, a download, a
//   permission, storage, the API of worfy;
// - Esc pressed with the focus inside the page closes the viewer: main catches the key in the guest;
// - «Open in the default program» asks main's question about the file, as before the viewer;
// - the page's colour scheme follows worfy's theme while the viewer is open; snapshots of both themes; axe;
// - a prototype of an Epic's materials opens from the Materials tab of the Epic overview in the same viewer, with the
//   files beside it (worfy-epic-overview ticket 08; the last describe of this file).
//
// The window is in quiet mode (playwright.config.ts) and starts on the Orchestrator's conversation, where the Project
// panel shows Results. No request leaves the machine: the fixture asks for nothing on the network, and every way out
// it tries is refused before a request is sent.
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './axe'
import { canvasReady, launchApp, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'
const VIEWER_PARTITION = 'worfy-prototype-viewer'
const SRC = 'worfy-prototype://prototypes-0000000a/look/board.html'
const RESULT_ID = 'prototype:look/board.html'

/** A prototype of one colour per theme — yellow in the light, blue in the dark — with a section to jump to. */
const BOARD =
  '<!doctype html><html><head><meta charset="utf-8"><title>Board</title>' +
  '<style>html,body{margin:0;height:100%;font:14px sans-serif}body{background:rgb(250,200,0)}@media (prefers-color-scheme: dark){body{background:rgb(0,80,200)}}</style></head>' +
  '<body><h1>Board</h1><p id="section">A section</p><script>document.body.dataset.ready = "yes"</script></body></html>'

let scratch: string
let launched: LaunchedApp | undefined

/** The Project with the prototype `look/board.html` in its Product Session folder, and no Card. */
function setUp(): string {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-prototype-viewer-')))
  const dataDir = join(scratch, 'data')
  const repo = join(scratch, 'alpha')
  mkdirSync(join(repo, 'docs', 'product', 'look'), { recursive: true })
  writeFileSync(join(repo, 'docs', 'product', 'look', 'board.html'), BOARD)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo })
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: repo }], activeId: PROJECT }))
  const base = { hidden: false, locked: false, pinned: false, tags: [], data: {} }
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [{ id: 'orch', kind: 'orchestrator', x: 0, y: 0, w: 360, h: 200, ...base, locked: true }], viewport: { x: 20, y: 20, zoom: 0.5 } }))
  return dataDir
}

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  await removeDir(scratch)
})

interface Watch {
  windows: number
  downloads: number
  requests: string[]
  asked: string[]
  /** Each navigation of its main frame the viewer's page asked for, and whether main's own listener, which runs first, refused it. */
  navigations: { url: string; refused: boolean }[]
}

/**
 * worfy on the Orchestrator's conversation, with counters of new windows, of downloads and of the requests of the
 * viewer's session, and main's question about a file answered Cancel and recorded.
 */
async function start(): Promise<LaunchedApp> {
  const dataDir = setUp()
  launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_OPEN_ON: 'orchestrator', WORFY_AGENT_SCRIPT: 'session-view' } })
  await launched.app.evaluate(({ app, dialog, session }, partition) => {
    const watch: Watch = { windows: 0, downloads: 0, requests: [], asked: [], navigations: [] }
    ;(globalThis as unknown as { __viewer: Watch }).__viewer = watch
    app.on('browser-window-created', () => {
      watch.windows += 1
    })
    const viewer = session.fromPartition(partition)
    // Added after main's own web-contents-created listener (installWebPolicy), so main's rule runs first. Electron
    // emits will-frame-navigate first and will-navigate only when no listener refused it
    // (shell/browser/electron_navigation_throttle.cc): main refuses on will-frame-navigate, so that is the event to see.
    app.on('web-contents-created', (_event, contents) => {
      if (contents.session !== viewer) return
      contents.on('will-frame-navigate', (details) => {
        if (details.isMainFrame) watch.navigations.push({ url: details.url, refused: details.defaultPrevented })
      })
    })
    viewer.on('will-download', () => {
      watch.downloads += 1
    })
    // onBeforeRequest is main's own filter; these only watch what went, or was refused, after it.
    viewer.webRequest.onCompleted((details) => {
      watch.requests.push(details.url)
    })
    viewer.webRequest.onErrorOccurred((details) => {
      watch.requests.push(details.url)
    })
    dialog.showMessageBox = ((...args: unknown[]) => {
      watch.asked.push(String((args.at(-1) as { title?: string }).title ?? ''))
      return Promise.resolve({ response: 0, checkboxChecked: false })
    }) as typeof dialog.showMessageBox
  }, VIEWER_PARTITION)
  await expect(panel(launched.window)).toBeVisible({ timeout: ms(20_000) })
  return launched
}

const watched = (app: LaunchedApp): Promise<Watch> => app.app.evaluate(() => (globalThis as unknown as { __viewer: Watch }).__viewer)

const panel = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]').getByTestId('project-panel').first()
const tile = (window: Page): Locator => panel(window).locator(`[data-testid="result-tile"][data-result="${RESULT_ID}"]`)
const viewer = (window: Page): Locator => window.getByTestId('prototype-viewer')
// A prefix match: after an in-page navigation the webview's src attribute carries the new #fragment.
const viewerPage = (window: Page): Locator => viewer(window).locator(`webview[data-testid="prototype-viewer-page"][src^="${SRC}"]`)

/** Runs `code` in the viewer's page, as main can; `{ gone: true }` while there is none. */
function inPage(app: LaunchedApp, code: string): Promise<{ value?: unknown; gone?: true }> {
  return app.app.evaluate(
    async ({ webContents, session }, { code, partition }) => {
      const guest = webContents.getAllWebContents().find((each) => !each.isDestroyed() && each.session === session.fromPartition(partition))
      if (guest === undefined) return { gone: true as const }
      return { value: (await guest.executeJavaScript(code, true)) as unknown }
    },
    { code, partition: VIEWER_PARTITION },
  )
}

/** The address the viewer's page is at now; null while there is none. */
const pageUrl = (app: LaunchedApp): Promise<string | null> =>
  app.app.evaluate(({ webContents, session }, partition) => webContents.getAllWebContents().find((each) => !each.isDestroyed() && each.session === session.fromPartition(partition))?.getURL() ?? null, VIEWER_PARTITION)

/** Waits for the viewer's page to be loaded and its script to have run. */
async function pageReady(app: LaunchedApp): Promise<void> {
  await expect(viewerPage(app.window)).toHaveCount(1, { timeout: ms(15_000) })
  await expect.poll(async () => (await inPage(app, 'document.body?.dataset.ready ?? null').catch(() => ({ value: null }))).value ?? null, { timeout: ms(15_000) }).toBe('yes')
}

/** Waits for the tile's own picture: the snapshot page of ticket 08 has come and gone, so it starts no process meanwhile. */
async function pictureTaken(window: Page): Promise<void> {
  await expect(tile(window).locator('[data-testid="result-picture"] img')).toHaveAttribute('src', /\.light\.png$/u, { timeout: ms(20_000) })
  await expect(window.locator('webview[data-testid="card-snapshot-page"]')).toHaveCount(0, { timeout: ms(10_000) })
}

/** The renderer processes of the app, and those of the viewer's page. */
const renderers = (app: LaunchedApp): Promise<number[]> => app.app.evaluate(({ app }) => app.getAppMetrics().filter((metric) => metric.type === 'Tab').map((metric) => metric.pid))
const viewerProcesses = (app: LaunchedApp): Promise<number[]> =>
  app.app.evaluate(({ webContents, session }, partition) => webContents.getAllWebContents().filter((each) => !each.isDestroyed() && each.session === session.fromPartition(partition)).map((each) => each.getOSProcessId()), VIEWER_PARTITION)

test.describe('the prototype viewer', () => {
  test('opens from Results and from Library inside worfy, refuses what its page may not do, closes on Esc inside it; the second button asks main as before', async () => {
    const app = await start()
    const { window } = app
    await pictureTaken(window)
    const windowsBefore = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
    const before = await renderers(app)

    // From Results: the viewer over the window, named by the prototype and its topic.
    await tile(window).click()
    await expect(viewer(window)).toBeVisible({ timeout: ms(10_000) })
    await expect(window.getByRole('dialog', { name: 'Board look' })).toBeVisible()
    await pageReady(app)

    // No window; no renderer process but the page's own.
    const guests = await viewerProcesses(app)
    expect(guests, 'one page of the viewer').toHaveLength(1)
    const added = (await renderers(app)).filter((pid) => !before.includes(pid))
    expect(added.filter((pid) => !guests.includes(pid)), 'no renderer process but the viewer’s guest').toEqual([])
    expect(await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(windowsBefore)

    // What the page may not do.
    expect((await inPage(app, 'String(typeof window.worfy)')).value, 'no API of worfy').toBe('undefined')
    expect((await inPage(app, `(() => { try { localStorage.setItem('mark', '1'); return 'stored' } catch { return 'refused' } })()`)).value, 'no storage').toBe('refused')
    expect((await inPage(app, `String(window.open('https://example.com/') === null)`)).value, 'window.open is refused').toBe('true')
    expect((await inPage(app, 'Notification.requestPermission()')).value, 'a permission is refused').toBe('denied')
    await inPage(app, `(() => { const link = document.createElement('a'); link.href = 'data:text/plain,probe'; link.download = 'probe.txt'; document.body.append(link); link.click(); return 'clicked' })()`)
    // An anchor inside the page goes; a navigation away does not.
    await inPage(app, `location.hash = 'section'`)
    await expect.poll(() => pageUrl(app), { timeout: ms(5_000) }).toBe(`${SRC}#section`)
    await inPage(app, `location.href = 'https://example.com/'`)
    await expect
      .poll(async () => (await watched(app)).navigations.filter((each) => each.url === 'https://example.com/'), { timeout: ms(5_000), message: 'main saw the navigation away' })
      .toEqual([{ url: 'https://example.com/', refused: true }])
    expect(await pageUrl(app), 'the page stayed on the prototype').toBe(`${SRC}#section`)
    expect((await inPage(app, 'document.body.dataset.ready')).value, 'the same document').toBe('yes')

    const watch = await watched(app)
    expect(watch.windows, 'no new window').toBe(0)
    expect(watch.downloads, 'no download').toBe(0)
    expect(watch.requests.filter((url) => !url.startsWith('worfy-prototype://prototypes-0000000a/look/')), 'only the prototype’s own requests').toEqual([])

    // «Open in the default program»: main's question about the file, answered Cancel; the viewer stays.
    await viewer(window).getByRole('button', { name: 'Open in the default program' }).click()
    await expect.poll(async () => (await watched(app)).asked, { timeout: ms(10_000) }).toEqual(['Open board.html?'])
    await expect(viewer(window)).toBeVisible()

    // Esc with the focus inside the page: main catches it in the guest and the viewer closes.
    await viewerPage(window).click()
    await app.app.evaluate(({ webContents, session }, partition) => {
      const guest = webContents.getAllWebContents().find((each) => !each.isDestroyed() && each.session === session.fromPartition(partition))
      guest?.focus()
      guest?.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      guest?.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    }, VIEWER_PARTITION)
    await expect(viewer(window)).toHaveCount(0, { timeout: ms(10_000) })
    await expect.poll(() => viewerProcesses(app), { timeout: ms(10_000), message: 'the page went with the viewer' }).toEqual([])

    // From Library: the viewer over Library; Close goes back to Library.
    await panel(window).getByRole('button', { name: 'View all' }).click()
    const library = window.getByTestId('library')
    await expect(library).toBeVisible({ timeout: ms(10_000) })
    await library.locator(`[data-testid="library-tile"][data-result="${RESULT_ID}"]`).click()
    await pageReady(app)
    await viewer(window).getByRole('button', { name: 'Close' }).click()
    await expect(viewer(window)).toHaveCount(0, { timeout: ms(10_000) })
    await expect(library).toBeVisible()
    expect((await watched(app)).windows, 'no new window').toBe(0)
  })

  test('the page follows worfy’s theme while the viewer is open; snapshots of both themes; axe', async () => {
    const app = await start()
    const { window } = app
    const dark = async (): Promise<unknown> => (await inPage(app, `matchMedia('(prefers-color-scheme: dark)').matches`)).value
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'light'
    })
    await tile(window).click()
    await pageReady(app)
    await expect.poll(dark, { timeout: ms(5_000) }).toBe(false)

    // worfy turns dark with the viewer open, and back.
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark'
    })
    await expect.poll(dark, { timeout: ms(5_000), message: 'the page turned dark' }).toBe(true)
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'light'
    })
    await expect.poll(dark, { timeout: ms(5_000), message: 'the page turned light again' }).toBe(false)
    await app.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'system'
    })

    // The viewer's own Dialog; the page is another web contents, and a page of the prototype's own.
    await expectAccessible(window, 'the prototype viewer', { include: '[data-testid="prototype-viewer"]', exclude: '[data-testid="prototype-viewer-page"]' })
    await snapshotThemes(window, 'results-prototype-viewer')
  })
})

// worfy-epic-overview ticket 08 (ADR-0121, Amendment of 2026-12-09): a prototype of an Epic's materials — here a file of
// the Epic folder, read from a commit of main — opens from the Materials tab of the Epic overview in this same viewer, and
// its page loads the CSS and the picture beside it. The Project is a temporary git repository with a local bare origin;
// `bin/epic-status` in a temporary WORFY_CLAUDE_HOME answers with its one Epic. Nothing reaches GitHub or the network.
const EPIC = 'ep'
const EPIC_PROJECT = 'ovw-0000e008'
/** A PNG of one pixel. */
const DOT_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const PROTO =
  '<!doctype html><html><head><meta charset="utf-8"><title>Proto</title><link rel="stylesheet" href="look.css"></head>' +
  '<body><h1>Proto</h1><img id="dot" src="img/dot.png" alt="dot"><script>addEventListener("load", () => { document.body.dataset.ready = "yes" })</script></body></html>'

/** git for the fixture, without GIT_* variables of a surrounding hook. */
function gitIn(cwd: string, ...args: string[]): void {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, stdio: 'ignore' })
}

/** The Project with Epic `ep`, whose spec links the prototype `proto/board.html` of the Epic folder, with its CSS and picture beside it. */
function setUpEpic(): { dataDir: string; claudeHome: string } {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-prototype-epic-')))
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const tickets = [{ epic: EPIC, num: 1, slug: 't1', title: 'Ticket 1', statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true }]
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets }))
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, catScript(answer))
  chmodSync(script, 0o755)

  const repo = join(scratch, 'ovw')
  const folder = join(repo, '.scratch', EPIC)
  mkdirSync(join(folder, 'issues'), { recursive: true })
  mkdirSync(join(folder, 'proto', 'img'), { recursive: true })
  writeFileSync(join(folder, 'spec.md'), `# ${EPIC}: checkout\n\nStatus: open\n\n## Problem\n\nThe till is slow: see [the prototype](proto/board.html).\n`)
  writeFileSync(join(folder, 'issues', '01-t1.md'), '# 01: Ticket 1\n\nStatus: open\n')
  writeFileSync(join(folder, 'proto', 'board.html'), PROTO)
  writeFileSync(join(folder, 'proto', 'look.css'), 'body{background:rgb(10,120,30)}')
  writeFileSync(join(folder, 'proto', 'img', 'dot.png'), DOT_PNG)
  gitIn(repo, 'init', '-q')
  gitIn(repo, 'add', '.')
  gitIn(repo, 'commit', '-q', '-m', 'init')
  // Full mode reads origin/main: a local bare origin, so the overview is read from a commit of main, not the folder.
  const origin = join(scratch, 'origin.git')
  gitIn(scratch, 'clone', '-q', '--bare', repo, origin)
  gitIn(repo, 'remote', 'add', 'origin', origin)
  gitIn(repo, 'fetch', '-q', 'origin')
  mkdirSync(join(dataDir, EPIC_PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: EPIC_PROJECT, name: 'ovw', path: repo }], activeId: EPIC_PROJECT }))
  writeFileSync(join(dataDir, EPIC_PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 40, y: 60, zoom: 1 } }))
  return { dataDir, claudeHome }
}

test.describe('a prototype of an Epic’s materials', () => {
  test('opens from the Materials tab inside worfy, loads the CSS and the picture beside it, and Esc inside its page closes it', async () => {
    test.setTimeout(ms(120_000))
    const { dataDir, claudeHome } = setUpEpic()
    launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })
    const app = launched
    const { window } = app
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const overview = window.locator(`[data-testid="epic-overview"][data-epic="${EPIC}"]`)
    await canvasReady(app, { size: { width: 1400, height: 900 }, visible: [frame], timeout: ms(30_000) })
    const windowsBefore = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)

    // The overview from the palette, its Materials tab, the prototype of the Epic folder.
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill(`epic overview ${EPIC}`)
    await window.locator(`[data-testid="palette-option"][data-command="epic-overview:${EPIC}"]`).click()
    await expect(overview).toBeVisible({ timeout: ms(30_000) })
    await overview.getByRole('tab', { name: 'Materials' }).click()
    await overview.getByRole('button', { name: `.scratch/${EPIC}/proto/board.html`, exact: true }).click()

    // The viewer over the window, named by the prototype and its Epic; its page at an address of its own viewer.
    await expect(window.getByRole('dialog', { name: `board.html ${EPIC}` })).toBeVisible({ timeout: ms(10_000) })
    const page = viewer(window).locator('webview[data-testid="prototype-viewer-page"][src^="worfy-prototype://material-"]')
    await expect(page).toHaveCount(1, { timeout: ms(15_000) })
    await expect.poll(async () => (await inPage(app, 'document.body?.dataset.ready ?? null').catch(() => ({ value: null }))).value ?? null, { timeout: ms(15_000) }).toBe('yes')

    // The CSS and the picture beside it came from main; the page keeps the walls of any prototype.
    expect((await inPage(app, 'getComputedStyle(document.body).backgroundColor')).value, 'the CSS beside it').toBe('rgb(10, 120, 30)')
    expect((await inPage(app, `document.getElementById('dot').naturalWidth`)).value, 'the picture beside it').toBe(1)
    expect((await inPage(app, 'String(typeof window.worfy)')).value, 'no API of worfy').toBe('undefined')
    expect((await inPage(app, `(() => { try { localStorage.setItem('mark', '1'); return 'stored' } catch { return 'refused' } })()`)).value, 'no storage').toBe('refused')
    expect((await inPage(app, `String(window.open('https://example.com/') === null)`)).value, 'window.open is refused').toBe('true')
    expect(await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 'no new window').toBe(windowsBefore)

    // Esc with the focus inside the page: main catches it in the guest, the viewer closes and the overview stays.
    await page.click()
    await app.app.evaluate(({ webContents, session }, partition) => {
      const guest = webContents.getAllWebContents().find((each) => !each.isDestroyed() && each.session === session.fromPartition(partition))
      guest?.focus()
      guest?.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
      guest?.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    }, VIEWER_PARTITION)
    await expect(viewer(window)).toHaveCount(0, { timeout: ms(10_000) })
    await expect.poll(() => viewerProcesses(app), { timeout: ms(10_000), message: 'the page went with the viewer' }).toEqual([])
    await expect(overview).toBeVisible()
  })
})
