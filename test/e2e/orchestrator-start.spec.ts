import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './axe'
import { canvasReady, launchApp, repoRoot, viewButton, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { conversationStartBudget } from './start-budget'
import { printJoined, SIZE_EXPRESSION } from './terminal-shell'
import { windowsProfileEnv } from '../windows-profile'
import { ms } from '../time-scale'

// The window's start on the Orchestrator's conversation (worfy-project-panel ticket 11): «Open worfy on» =
// Orchestrator, the default of a Machine that chose nothing. Every other e2e launch starts on the Canvas
// (WORFY_OPEN_ON=canvas in test/e2e/launch-env.ts); these tests set WORFY_OPEN_ON=orchestrator, which wins.
//
// The first test starts on the conversation with the Project panel beside it, measures the start — from the start
// of the page load (performance.now() in the renderer, as test/e2e/epic-frame.spec.ts measures the Canvas start) to
// the Orchestrator's message field taking input — against conversationStartBudget (test/e2e/start-budget.ts), checks
// the screen with axe and takes it in both themes. Then a Session of the Project asks a question
// (test/fixtures/agent-scripts/question.jsonl, Claude Code's AskUserQuestion on the fake agent, as in
// test/e2e/session-question.spec.ts), and it is answered from Needs you on the panel's tab Work
// (worfy-project-panel ticket 07): WORFY_AGENT_LOG records that canUseTool answered with the option picked.
//
// The second test is the risk the spec names «Canvas, hidden from the very start»: the Canvas is laid out unseen
// before its first show (AppShell.tsx: data-unshown, inert, aria-hidden, opacity 0), then hidden as any inactive view.
// Its first show, by the Canvas View button, must look as a start on the Canvas would: React Flow fills the main
// area at the camera the Layout keeps (no fitView at open), its Nodes are measured and drawn, the Terminal's xterm.js
// has the size of its Node (not the 80 × 24 it is given before any layout, TerminalNode.tsx) and runs a command, and
// the Browser's page lies over the frame's body and takes the keys. The page is a local fixture
// (test/fixtures/browser/page.html) served on 127.0.0.1, as in test/e2e/browser.spec.ts.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const PROJECT = 'alpha-0000000a'
const DATABASE = 'Which database should the cache use?'
const BROWSER_FIXTURES = join(repoRoot, 'test', 'fixtures', 'browser')

/** The camera the seeded Layout keeps: not the origin, so a Canvas opened anywhere else is told apart. */
const CAMERA = { x: 24, y: 24, zoom: 1 }
/** Narrower than 80 columns and lower than 24 rows: xterm.js at its size before layout would not fit it. */
const TERMINAL = { id: 'term', kind: 'terminal', x: 16, y: 16, w: 400, h: 240 }
const BROWSER = { id: 'web', kind: 'browser', x: 440, y: 16, w: 400, h: 300 }

type Call = { kind: string; toolName?: string; result?: { behavior: string; updatedInput?: { answers?: Record<string, string> } } }
type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> }

interface Box {
  x: number
  y: number
  width: number
  height: number
}

let server: Server
let origin: string
let scratch: string
let dataDir: string
let root: string
let home: string

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const name = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    if (name !== '/page.html') {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(join(BROWSER_FIXTURES, 'page.html')))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

test.afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()))
})

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-orchestrator-start-')))
  dataDir = join(scratch, 'data')
  root = join(scratch, 'alpha')
  home = join(scratch, 'home')
  mkdirSync(root)
  mkdirSync(home)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'alpha', path: root }], activeId: PROJECT }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

/** The start on the conversation over the Project of beforeEach; `env` adds to it. */
const launch = (env: Record<string, string> = {}): Promise<LaunchedApp> => launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_OPEN_ON: 'orchestrator', ...env } })

async function invoke<T>(window: Page, channel: string, input: unknown): Promise<{ ok: boolean; value?: T; error?: string }> {
  return (await window.evaluate(([name, payload]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, payload), [channel, input] as const)) as {
    ok: boolean
    value?: T
    error?: string
  }
}

const sessionView = (window: Page): Locator => window.locator('.w-shell__view[data-view="session"]')
const canvasView = (window: Page): Locator => window.locator('.w-shell__view[data-view="canvas"]')

/**
 * Whether the Canvas view is out of sight and out of reach: hidden (display:none), or, before its first layout, laid
 * out unseen — data-unshown, inert, aria-hidden and opacity 0. Playwright counts an element of opacity 0 as visible,
 * so toBeHidden() cannot tell this.
 */
const canvasUnseen = (window: Page): Promise<boolean> =>
  canvasView(window).evaluate((element) => {
    const view = element as unknown as { hasAttribute(name: string): boolean; getAttribute(name: string): string | null }
    if (view.hasAttribute('hidden')) return true
    const { opacity } = (globalThis as unknown as { getComputedStyle(element: unknown): { opacity: string } }).getComputedStyle(element)
    return view.getAttribute('data-unshown') === 'true' && view.hasAttribute('inert') && view.getAttribute('aria-hidden') === 'true' && opacity === '0'
  })

/** The renderer's clock at the next frame: milliseconds since the start of the page load. */
const pageNow = (window: Page): Promise<number> =>
  window.evaluate(() => new Promise<number>((done) => (globalThis as unknown as { requestAnimationFrame(callback: () => void): void; performance: { now(): number } }).requestAnimationFrame(() => done(Math.round((globalThis as unknown as { performance: { now(): number } }).performance.now())))))

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox()
  if (!box) throw new Error('the element has no box')
  return box
}

/** The largest gap between two boxes' edges, in CSS px. */
const boxGap = (a: Box, b: Box): number =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.x + a.width - (b.x + b.width)), Math.abs(a.y + a.height - (b.y + b.height)))

test('the window starts on the Orchestrator\'s conversation with the Project panel, within the start budget; a Session\'s question is answered from Needs you', async () => {
  const log = join(scratch, 'agent.log')
  const launched = await launch({ WORFY_AGENT_SCRIPT: 'question', WORFY_AGENT_LOG: log })
  try {
    const { window } = launched
    const view = sessionView(window).getByTestId('session-view')
    const field = view.getByRole('textbox', { name: 'Message Orchestrator' })

    // ── The start: the conversation takes input; measured before anything else asks the page.
    await expect(field).toBeEnabled({ timeout: ms(20_000) })
    const startMs = await pageNow(window)
    const budget = conversationStartBudget(process.env)
    console.log(`conversation start: ${startMs} ms (budget ${budget} ms)`)
    test.info().annotations.push({ type: 'perf', description: `conversationStart=${startMs}ms budget=${budget}ms` })
    expect(startMs, `the Orchestrator's message field takes input within ${budget} ms of the page load`).toBeLessThanOrEqual(budget)

    // ── The conversation with the Project panel beside it; the Canvas out of sight, the Session View button pressed.
    await expect(sessionView(window)).toBeVisible()
    const panel = view.getByTestId('project-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('tab', { name: /^Work/ })).toHaveAttribute('aria-selected', 'true')
    const conversation = await boxOf(field)
    expect((await boxOf(panel)).x, 'the panel stands right of the conversation').toBeGreaterThanOrEqual(conversation.x + conversation.width)
    expect(await canvasUnseen(window), 'the Canvas is out of sight').toBe(true)
    await expect(viewButton(window, 'session')).toHaveAttribute('aria-pressed', 'true')
    await expect(viewButton(window, 'canvas')).toHaveAttribute('aria-pressed', 'false')

    await expectAccessible(window, 'orchestrator start')
    await snapshotThemes(window, 'orchestrator-start')

    // ── A Session of the Project asks; the Ask stands open in Needs you with the Session's own card, and no toast.
    const created = await invoke<{ sessionId: string }>(window, 'sessions.new', { projectId: PROJECT })
    expect(created.error).toBeUndefined()
    const sessionId = created.value!.sessionId
    expect((await invoke(window, 'agent.send', { sessionId, text: 'set up the cache' })).error).toBeUndefined()
    const ask = panel.getByTestId('needs-you').locator('[data-testid="needs-you-ask"][data-kind="session-question"]')
    await expect(ask).toHaveCount(1, { timeout: ms(15_000) })
    await expect(ask).toHaveAttribute('data-open', 'true')
    const card = ask.getByTestId('question-card')
    await expect(card.getByTestId('question-text')).toHaveText(DATABASE)
    await expect(window.getByTestId('question-toast')).toHaveCount(0)
    // The view stays on the conversation: nothing of the answer goes through the Canvas.
    await expect(viewButton(window, 'session')).toHaveAttribute('aria-pressed', 'true')

    // ── Answered from the panel: the option reaches Claude Code, and the Ask leaves the panel.
    await card.getByTestId('question-option').nth(1).click()
    await card.getByTestId('question-submit').click()
    await expect.poll(() => answersOf(log), { message: 'canUseTool answered AskUserQuestion with the option picked' }).toEqual([{ [DATABASE]: 'SQLite' }])
    await expect(ask).toHaveCount(0)
  } finally {
    await launched.close()
  }
})

/** What canUseTool answered for each AskUserQuestion, in order (WORFY_AGENT_LOG of the fake agent). */
function answersOf(log: string): (Record<string, string> | undefined)[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Call)
    .filter((call) => call.kind === 'permission' && call.toolName === 'AskUserQuestion')
    .map((call) => call.result?.updatedInput?.answers)
}

// ── The Terminal: as test/e2e/terminal.spec.ts reads and types into it.

/** What the terminal shows; xterm.js draws spaces as no-break spaces. */
async function screenText(node: Locator): Promise<string> {
  return (await node.locator('.xterm-rows').innerText()).replace(/\u00a0/g, ' ').replace(/ +$/gm, '')
}

/** Types a command into the terminal and waits until the screen matches `expected`. */
async function run(window: Page, node: Locator, command: string, expected: RegExp): Promise<void> {
  await node.getByTestId('terminal-screen').click()
  await window.keyboard.type(command)
  await window.keyboard.press('Enter')
  await expect.poll(() => screenText(node), { timeout: ms(10_000) }).toMatch(expected)
}

/** The size of the pty, as the shell prints it. */
async function printSize(window: Page, node: Locator): Promise<{ cols: number; rows: number }> {
  await run(window, node, `echo "first-size=${SIZE_EXPRESSION}"`, /first-size=\d+x\d+/)
  const last = [...(await screenText(node)).matchAll(/first-size=(\d+)x(\d+)/g)].at(-1)
  if (!last) throw new Error('no size on the screen')
  return { cols: Number(last[1]), rows: Number(last[2]) }
}

// ── The Browser: as test/e2e/browser.spec.ts and browser-focus.spec.ts read and type into its page.

/** Runs `code` in the one Browser page (the guest of a <webview>); null while there is none. */
async function inGuest<T>(launched: LaunchedApp, code: string): Promise<T | null> {
  return launched.app.evaluate(async ({ webContents }, script) => {
    const guests = webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview' && !contents.isDestroyed())
    if (guests.length !== 1) return null
    return (await guests[0]!.executeJavaScript(script)) as T
  }, code)
}

interface GuestState {
  url: string
  ready: string | undefined
  /** What is typed in the field the test puts on the page; null without the field. */
  typed: string | null
  /** The id of the page's element with the keyboard focus. */
  active: string
}

const guestState = (launched: LaunchedApp): Promise<GuestState | null> =>
  inGuest<GuestState>(launched, "({ url: location.href, ready: document.body?.dataset.ready, typed: document.getElementById('field')?.value ?? null, active: document.activeElement?.id ?? '' })")

/** A field fixed at the page's top left (in its own CSS px). */
const FIELD = { x: 40, y: 40, w: 220, h: 28 }
const putField = (launched: LaunchedApp): Promise<unknown> =>
  inGuest(
    launched,
    `(() => { const field = document.createElement('input'); field.id = 'field'; field.style.cssText = 'position:fixed;left:${FIELD.x}px;top:${FIELD.y}px;width:${FIELD.w}px;height:${FIELD.h}px;box-sizing:border-box;'; document.body.append(field); return true })()`,
  )

/** Types `text` into the one Browser page as key presses of its own web contents: Playwright's keys do not reach a <webview> guest. */
const typeInGuest = (launched: LaunchedApp, text: string): Promise<void> =>
  launched.app.evaluate(({ webContents }, chars) => {
    const [guest] = webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview')
    for (const char of chars) {
      guest!.sendInputEvent({ type: 'keyDown', keyCode: char })
      guest!.sendInputEvent({ type: 'char', keyCode: char })
      guest!.sendInputEvent({ type: 'keyUp', keyCode: char })
    }
  }, text)

/**
 * The share of pixels in `box` (CSS px of the window) that have the fixture page's cream background, from main's
 * capturePage() of the window: Playwright's screenshot (CDP) drops the last CSS px of a <webview> page, capturePage
 * shows what the window shows.
 */
async function creamShare(launched: LaunchedApp, box: Box): Promise<number> {
  return launched.app.evaluate(async ({ BrowserWindow }, rect) => {
    const window = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes('/renderer/index.html'))
    if (!window) throw new Error('no worfy window')
    const area = { x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.floor(rect.width) - 1, height: Math.floor(rect.height) - 1 }
    const bitmap = (await window.webContents.capturePage(area)).toBitmap()
    let cream = 0
    // BGRA; the page's background is #fdf6e3.
    for (let at = 0; at + 3 < bitmap.length; at += 4) {
      if (Math.abs(bitmap[at]! - 0xe3) <= 6 && Math.abs(bitmap[at + 1]! - 0xf6) <= 6 && Math.abs(bitmap[at + 2]! - 0xfd) <= 6) cream += 1
    }
    return cream / (bitmap.length / 4)
  }, box)
}

/** The tag of the element under a point of the window: `webview` for a Browser's page. */
const hitAt = (window: Page, point: { x: number; y: number }): Promise<string | null> =>
  window.evaluate((at) => {
    const element = (globalThis as unknown as { document: { elementFromPoint(x: number, y: number): { tagName: string } | null } }).document.elementFromPoint(at.x, at.y)
    return element === null ? null : element.tagName.toLowerCase()
  }, point)

test('the Canvas is laid out unseen behind the conversation, then hidden; its first show draws React Flow at the kept camera, a Terminal of its Node\'s size and a Browser that takes the keys', async () => {
  const pageUrl = `${origin}/page.html`
  const base = { hidden: false, locked: false, pinned: false, tags: [] }
  writeFileSync(
    join(dataDir, PROJECT, 'layout.json'),
    JSON.stringify({ nodes: [{ ...base, ...TERMINAL, data: {} }, { ...base, ...BROWSER, data: { url: pageUrl } }], viewport: CAMERA }),
  )
  // The Terminal's shell as in test/e2e/terminal.spec.ts: /bin/sh with a HOME of its own, so no rc file of the machine
  // decides what it prints; on Windows PowerShell with the profile folders of the test.
  const launched = await launch({ SHELL: '/bin/sh', HOME: home, ...windowsProfileEnv(join(scratch, 'profile')) })
  try {
    const { window } = launched
    await expect(sessionView(window).getByTestId('session-view').getByRole('textbox', { name: 'Message Orchestrator' })).toBeEnabled({ timeout: ms(20_000) })
    expect(await canvasUnseen(window), 'the Canvas is out of sight').toBe(true)

    // ── Laid out unseen, then hidden as any inactive view: no data-unshown left, display:none.
    const canvas = canvasView(window)
    await expect(canvas).toHaveAttribute('hidden', '', { timeout: ms(15_000) })
    await expect(canvas).not.toHaveAttribute('data-unshown')
    await expect(canvas).toBeHidden()
    // The page of the Browser loads behind the conversation.
    await expect.poll(async () => (await guestState(launched))?.ready, { timeout: ms(15_000), message: 'the fixture page has loaded' }).toBe('yes')

    // ── The first show.
    await viewButton(window, 'canvas').click()
    await expect(viewButton(window, 'canvas')).toHaveAttribute('aria-pressed', 'true')
    await expect(canvas).toBeVisible()
    await expect(sessionView(window)).toBeHidden()
    await canvasReady({ window })

    // React Flow fills the main area, at the camera the Layout keeps.
    const area = await boxOf(window.locator('main.w-shell__content'))
    const viewBox = await boxOf(canvas)
    const flowBox = await boxOf(canvas.locator('.react-flow'))
    expect(viewBox.width * viewBox.height, 'the Canvas view has a size').toBeGreaterThan(0)
    expect(boxGap(viewBox, area), 'the Canvas view is the main area').toBeLessThanOrEqual(1)
    expect(boxGap(flowBox, viewBox), 'React Flow fills the Canvas view').toBeLessThanOrEqual(1)
    const transform = await canvas.locator('.react-flow__viewport').evaluate((element) => (globalThis as unknown as { getComputedStyle(element: unknown): { transform: string } }).getComputedStyle(element).transform)
    expect(transform, 'the camera the Layout keeps').toBe(`matrix(${CAMERA.zoom}, 0, 0, ${CAMERA.zoom}, ${CAMERA.x}, ${CAMERA.y})`)

    // The Nodes are measured and drawn where the camera puts them, at their own size.
    for (const seeded of [TERMINAL, BROWSER]) {
      const node = canvas.locator(`.react-flow__node[data-id="${seeded.id}"]`)
      await expect(node).toBeVisible()
      const box = await boxOf(node)
      const wanted = { x: flowBox.x + CAMERA.x + seeded.x * CAMERA.zoom, y: flowBox.y + CAMERA.y + seeded.y * CAMERA.zoom, width: seeded.w * CAMERA.zoom, height: seeded.h * CAMERA.zoom }
      expect(boxGap(box, wanted), `${seeded.kind} Node: ${JSON.stringify(box)} against ${JSON.stringify(wanted)}`).toBeLessThanOrEqual(1)
    }

    // ── The Terminal: xterm.js fills its Node's screen and fits inside it, the pty has that size, a command runs.
    const terminal = canvas.locator(`[data-testid="terminal-node"][data-node-id="${TERMINAL.id}"]`)
    await expect(terminal).toHaveAttribute('data-state', 'running', { timeout: ms(15_000) })
    const size = await printSize(window, terminal)
    expect(size, 'not the size xterm.js is given before any layout').not.toEqual({ cols: 80, rows: 24 })
    const host = await boxOf(terminal.getByTestId('terminal-screen'))
    const screen = await boxOf(terminal.locator('.xterm-screen'))
    const cell = { width: screen.width / size.cols, height: screen.height / size.rows }
    expect(screen.x + screen.width, 'the columns fit the Node').toBeLessThanOrEqual(host.x + host.width + 1)
    expect(screen.y + screen.height, 'the rows fit the Node').toBeLessThanOrEqual(host.y + host.height + 1)
    // The screen's padding (8 px left, 4 px top) and the scrollbar's room, then at most one column or row short.
    expect(screen.width, `the columns fill the Node: ${size.cols} × ${cell.width.toFixed(1)} px in ${host.width} px`).toBeGreaterThan(host.width - 8 - 16 - 2 * cell.width)
    expect(screen.height, `the rows fill the Node: ${size.rows} × ${cell.height.toFixed(1)} px in ${host.height} px`).toBeGreaterThan(host.height - 4 - 2 * cell.height)
    await run(window, terminal, printJoined('first-', 'show'), /^first-show$/m)

    // ── The Browser: its page lies over the frame's body, is painted there, and takes a click and the keys.
    const frameBody = canvas.locator(`.react-flow__node[data-id="${BROWSER.id}"] [data-testid="browser-frame-body"]`)
    const body = await boxOf(frameBody)
    // The page is drawn by the Browser layer (src/renderer/canvas/overlays/BrowserLayer.tsx), not inside the Node.
    expect(boxGap(await boxOf(window.locator(`webview[data-browser-id="${BROWSER.id}"]`)), body), 'the <webview> lies on the frame body').toBeLessThanOrEqual(1)
    expect(await hitAt(window, { x: body.x + body.width / 2, y: body.y + body.height / 2 }), 'the page lies under the pointer').toBe('webview')
    await expect.poll(() => creamShare(launched, body), { timeout: ms(10_000), message: 'the page is painted over the frame body' }).toBeGreaterThan(0.6)
    await putField(launched)
    // Right after a show Chromium may give the first click to the window at the <webview> instead of the page
    // (worfy-polish ticket 174): the click is tried again until the page has it.
    await expect(async () => {
      await window.mouse.click(body.x + FIELD.x + 20, body.y + FIELD.y + FIELD.h / 2)
      expect((await guestState(launched))?.active).toBe('field')
    }).toPass({ timeout: ms(10_000) })
    await typeInGuest(launched, 'typed after the first show')
    await expect.poll(async () => (await guestState(launched))?.typed, { message: 'the keys reach the page' }).toBe('typed after the first show')

    await snapshotThemes(window, 'orchestrator-start-canvas')
  } finally {
    await launched.close()
  }
})
