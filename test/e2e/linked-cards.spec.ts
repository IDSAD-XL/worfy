// Cards of a Linked machine on two built worfy (worfy-link ticket 10; ADR-0052, ADR-0053). A and B
// are linked, and both list one folder as a Project: the same Project id, the same project label,
// and a Card `c1` in each, with another <title>. A shows the Card of B at
// worfy-card://c1.<project label>.<machine label of B>/ — an origin of its own, its files fetched
// from B — and its own Card at the address it always had. A Card of B in A's window asks through
// `session.ask`: the dialog is A's (the screen's Machine), the message goes to B's Orchestrator.
// Bonjour is off and the link server listens on loopback only (launchApp).
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Frame, type Page } from '@playwright/test'
import { launchApp, linkThroughUi, machineIdOf, repoRoot, setProjectsAccess, showSidebarSection, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { ms } from '../time-scale'

test.setTimeout(ms(180_000))

const SHARED = 'shared-0000005c'
const LABEL = '0000005c'

/** Where the snapshots of this ticket are kept in the repository (rules: .scratch/<epic>/evidence/NN-what.png). */
const EVIDENCE = join(repoRoot, '.scratch', 'worfy-link', 'evidence')

/**
 * Takes the light and dark snapshot of `window` (test-results/e2e/snapshots/10-<name>/). With
 * WORFY_EVIDENCE=1 both are also kept as the ticket's evidence `10-<name>-{light,dark}.png`; an
 * ordinary run (gate full) leaves the repository's files alone.
 */
async function evidence(window: Page, name: string): Promise<void> {
  const shots = await snapshotThemes(window, `10-${name}`)
  if (process.env.WORFY_EVIDENCE !== '1') return
  await mkdir(EVIDENCE, { recursive: true })
  await copyFile(shots.light, join(EVIDENCE, `10-${name}-light.png`))
  await copyFile(shots.dark, join(EVIDENCE, `10-${name}-dark.png`))
}

/** A Card page: its title on screen, ready once its script ran; `status` shows what session.ask answered. */
function cardHtml(title: string): string {
  return `<!doctype html><html><head><title>${title}</title><style>
body { font: 14px -apple-system, sans-serif; margin: 12px; color: #1d1d1f; background: #fff; }
h1 { font-size: 16px; margin: 0 0 8px; }
#status { color: #6e6e73; }
</style></head><body><h1 id="title">${title}</h1><p id="status">Ready</p>
<script>document.body.dataset.ready = 'yes'</script></body></html>`
}

function cardNode(id: string, x: number) {
  return { id, kind: 'card', x, y: 120, w: 320, h: 200, hidden: false, locked: false, pinned: false, tags: [], data: {} }
}

/** A data folder that lists the one shared folder as Project SHARED, with Cards c1 and c2 titled for `who`. */
function dataFolder(path: string, shared: string, who: string): string {
  mkdirSync(join(path, SHARED), { recursive: true })
  writeFileSync(join(path, 'projects.json'), JSON.stringify({ projects: [{ id: SHARED, name: 'shared', path: shared }], activeId: SHARED }))
  writeFileSync(join(path, SHARED, 'layout.json'), JSON.stringify({ nodes: [cardNode('c1', 40), cardNode('c2', 400)], viewport: { x: 0, y: 0, zoom: 1 } }))
  for (const [id, title] of [
    ['c1', `Card of ${who}`],
    ['c2', `Other of ${who}`],
  ] as const) {
    mkdirSync(join(path, SHARED, 'cards', id), { recursive: true })
    writeFileSync(join(path, SHARED, 'cards', id, 'index.html'), cardHtml(title))
  }
  return path
}

/** A folder with a committed git repository on branch main. */
function gitRepo(path: string): string {
  mkdirSync(path, { recursive: true })
  const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: path, env: gitEnv })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(path, 'README.md'), '# shared\n')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  return realpathSync.native(path)
}

const group = (window: Page, selector: string) => window.locator(`[data-testid="machine-group"]${selector}`)
const projectButton = (window: Page, groupSelector: string) => group(window, groupSelector).locator(`[data-testid="project-row"][data-project-id="${SHARED}"]`).getByRole('button')

/**
 * How long the first frame of a Card of B may take in A's window. It crosses two running worfy:
 * A's window loads again on B, reads B's Projects, Layout and Card over the link, then A's protocol
 * asks B for the file with cards.file. At rest that is about 0.2 s from the click (5 runs of the
 * three Card specs together); the 5 s default was missed once with several Electron apps of other
 * worktrees running at load ~7. Like epic-frame.spec.ts, the first frame gets 15 s.
 */
const FIRST_FRAME_MS = ms(15_000)

/**
 * The frame of Card `cardId` whose address starts with `origin`, once its page ran its script.
 * When it does not get there, the error says what the frame got: its address and, from A's main,
 * the protocol's answer to that address (a 404 or 502 shows up here, not as an empty frame).
 */
async function cardFrame(launched: LaunchedApp, cardId: string, origin: string, timeout = 5_000): Promise<Frame> {
  const { window, app } = launched
  try {
    await expect(window.frameLocator(`[data-card-id="${cardId}"] iframe`).locator('body[data-ready="yes"]')).toHaveCount(1, { timeout })
  } catch (error) {
    const src = (await window.locator(`[data-card-id="${cardId}"] iframe`).getAttribute('src').catch(() => null)) ?? ''
    const answer = src.startsWith('worfy-card://')
      ? await app.evaluate(async ({ net }, url) => {
          const response = await net.fetch(url)
          return `${response.status} ${(await response.text()).slice(0, 120)}`
        }, src).catch((reason: unknown) => `fetch failed: ${String(reason)}`)
      : 'no Card address'
    throw new Error(`Card ${cardId} at ${src || 'no frame'} did not get ready; the protocol answers: ${answer}`, { cause: error })
  }
  let found: Frame | undefined
  await expect.poll(() => (found = window.frames().find((candidate) => candidate.url().startsWith(`${origin}/`))) !== undefined).toBe(true)
  if (found === undefined) throw new Error(`no frame at ${origin}`)
  return found
}

/** Replaces the message box in main: it records what it was shown and answers with `button`. */
async function answerWith(app: LaunchedApp['app'], button: number): Promise<void> {
  await app.evaluate(({ dialog }, response) => {
    const store = globalThis as { shownDialogs?: unknown[] }
    store.shownDialogs ??= []
    const shown = store.shownDialogs
    dialog.showMessageBox = ((...args: unknown[]) => {
      shown.push(args.at(-1))
      return Promise.resolve({ response, checkboxChecked: false })
    }) as typeof dialog.showMessageBox
  }, button)
}

const shownDialogs = (app: LaunchedApp['app']) => app.evaluate(() => (globalThis as { shownDialogs?: unknown[] }).shownDialogs ?? []) as Promise<{ message: string; detail: string; buttons: string[] }[]>

/** Starts recording, in `window`, every message given to a Session there (a `prompt` agent event). */
async function recordPrompts(window: Page): Promise<void> {
  await window.evaluate(() => {
    const store = globalThis as unknown as { worfy: { on(channel: string, handler: (payload: unknown) => void): number }; prompts: string[] }
    store.prompts = []
    store.worfy.on('agent.event', (payload) => {
      const { event } = payload as { event: { type: string; text?: string } }
      if (event.type === 'prompt' && event.text !== undefined) store.prompts.push(event.text)
    })
  })
}
const prompts = (window: Page) => window.evaluate(() => (globalThis as unknown as { prompts: string[] }).prompts)

/** How one frame navigation went in main: whether main refused it in will-frame-navigate, and how it ended. */
interface NavigationRecord {
  prevented?: boolean
  /** 'committed', or 'failed <net error code>'; absent while the navigation goes on or when it never started. */
  end?: string
}

/**
 * Starts recording, in main of `app`, every frame navigation of every web contents by its target
 * address. The listeners are added after the app's own will-frame-navigate handler (installed when
 * the contents were created), so `defaultPrevented` is main's verdict. The end comes from
 * did-frame-navigate (committed) or did-fail-provisional-load (a failed navigation: one that never
 * committed, and, as measured on Electron 44.5.1, one that committed an error page too).
 */
async function recordNavigations(app: LaunchedApp['app']): Promise<void> {
  await app.evaluate(({ webContents }) => {
    const store = globalThis as { navigations?: Record<string, NavigationRecord> }
    const log: Record<string, NavigationRecord> = {}
    store.navigations = log
    for (const contents of webContents.getAllWebContents()) {
      contents.on('will-frame-navigate', (details) => {
        log[details.url] = { prevented: details.defaultPrevented }
      })
      contents.on('did-frame-navigate', (_event, url) => {
        log[url] = { ...log[url], end: 'committed' }
      })
      contents.on('did-fail-provisional-load', (_event, code, _description, url) => {
        log[url] = { ...log[url], end: `failed ${code}` }
      })
    }
  })
}

/** What main recorded so far for the navigation to `url` (see recordNavigations). */
const navigationTo = (app: LaunchedApp['app'], url: string) =>
  app.evaluate((_electron, target) => (globalThis as { navigations?: Record<string, NavigationRecord> }).navigations?.[target], url)

/** Scripts that run inside a Card frame: source text, since this file is compiled without the DOM library. */
const REACH_SCRIPT = `(() => {
  const attempt = (action) => { try { action(); return 'reached' } catch (error) { return error.name } }
  const siblings = Array.from({ length: window.parent.frames.length }, (_, index) => window.parent.frames[index]).filter((other) => other !== window)
  return {
    parentDocument: attempt(() => window.parent.document.title),
    topDocument: attempt(() => window.top.document.title),
    siblingCount: siblings.length,
    siblings: siblings.map((other) => attempt(() => other.document.title)),
  }
})()`

const fetchScript = (ownCardOfA: string, otherCardOfB: string) => `(async () => {
  const attempt = async (url) => { try { const response = await fetch(url); return 'status ' + response.status } catch (error) { return error.name } }
  return {
    ownCardOfA: await attempt(${JSON.stringify(ownCardOfA)}),
    otherCardOfB: await attempt(${JSON.stringify(otherCardOfB)}),
    file: await attempt('file:///etc/hosts'),
  }
})()`

/**
 * Widens the frame's document.domain to its host without the card id — the site two Cards of one
 * Project of a Linked machine share — and answers 'set' or the error.
 */
const WIDEN_DOMAIN_SCRIPT = `(() => {
  try { document.domain = location.hostname.split('.').slice(1).join('.'); return 'set' } catch (error) { return error.name + ': ' + error.message }
})()`

const navigateScript = (url: string) => `location.href = ${JSON.stringify(url)}`

const showStatus = (frame: Frame, text: string) => frame.evaluate(`document.getElementById('status').textContent = ${JSON.stringify(text)}`)

test('A shows the Card of B from B, its own Card as before; a file change on B reloads the frame in A; session.ask asks on A and sends on B; Card B reaches nothing of A', async () => {
  const scratch = realpathSync.native(await mkdtemp(join(tmpdir(), 'worfy-link-10-cards-')))
  const shared = gitRepo(join(scratch, 'shared'))
  const aData = dataFolder(join(scratch, 'a-data'), shared, 'A')
  const bData = dataFolder(join(scratch, 'b-data'), shared, 'B')
  const a = await launchApp({ env: { WORFY_DATA_DIR: aData } })
  let b: LaunchedApp | undefined
  try {
    b = await launchApp({ env: { WORFY_DATA_DIR: bData, WORFY_AGENT_SCRIPT: 'orchestrator' } })
    await linkThroughUi(a.window, b.window)
    const bId = await machineIdOf(b.window)
    await setProjectsAccess(b, true)
    const ownOrigin = `worfy-card://c1.${LABEL}`

    // A's own Project: its own Card, at the address it always had.
    const ownCard = await cardFrame(a, 'c1', ownOrigin)
    expect(await ownCard.evaluate("document.getElementById('title').textContent")).toBe('Card of A')
    expect(await ownCard.evaluate('location.origin')).toBe(ownOrigin)
    await ownCard.evaluate("localStorage.setItem('who', 'A')")

    await showSidebarSection(a.window, 'Projects')
    // A opens the Project of B: the Card of B, from B, at an address with B's machine label.
    await projectButton(a.window, `[data-machine-id="${bId}"]`).click()
    await expect(a.window).toHaveURL(new RegExp(`[?&]machine=${bId}`))
    const frameSrc = await a.window.locator('[data-card-id="c1"] iframe').getAttribute('src')
    const linkedOrigin = /^(worfy-card:\/\/c1\.0000005c\.[0-9a-f]{32})\/index\.html$/.exec(frameSrc ?? '')?.[1]
    expect(linkedOrigin, frameSrc ?? 'no src').toBeDefined()
    if (linkedOrigin === undefined) return
    let cardOfB = await cardFrame(a, 'c1', linkedOrigin, FIRST_FRAME_MS)
    expect(await cardOfB.evaluate("document.getElementById('title').textContent")).toBe('Card of B')
    await expect(a.window.locator('[data-card-id="c1"]').getByTestId('card-title')).toHaveText('Card of B')
    expect(await cardOfB.evaluate('location.origin')).toBe(linkedOrigin)
    expect(linkedOrigin).not.toBe(ownOrigin)
    // Not the storage of the own Card with the same ids: another origin.
    expect(await cardOfB.evaluate("localStorage.getItem('who')")).toBeNull()
    // The runtime of A, put in by A: the Card API is there.
    expect(await cardOfB.evaluate('Object.keys(window.worfy).join()')).toBe('data,ask,workflow')
    await evidence(a.window, 'card-of-linked-machine')

    // A file change of the Card on B reloads the frame in A within a second. The watch is up once a
    // first rewrite has reloaded the frame; then the change is timed.
    await writeFile(join(bData, SHARED, 'cards', 'c1', 'index.html'), cardHtml('Card of B, watched'))
    await expect(a.window.frameLocator('[data-card-id="c1"] iframe').locator('#title')).toHaveText('Card of B, watched')
    const started = Date.now()
    await writeFile(join(bData, SHARED, 'cards', 'c1', 'index.html'), cardHtml('Card of B v2'))
    await expect(a.window.frameLocator('[data-card-id="c1"] iframe').locator('#title')).toHaveText('Card of B v2', { timeout: ms(1_000) })
    expect(Date.now() - started).toBeLessThanOrEqual(ms(1_000))
    cardOfB = await cardFrame(a, 'c1', linkedOrigin)

    // session.ask from the Card of B in A's window: the dialog on A once, never on B; "Cancel" sends
    // nothing and begins the pause of that Card on B, "Send" in the other Card of B reaches the
    // Orchestrator of B.
    await expect(a.window.getByTestId('orchestrator-node').getByTestId('orchestrator-state')).toHaveText('idle', { timeout: ms(30_000) })
    await recordPrompts(b.window)
    await answerWith(b.app, 0)
    await answerWith(a.app, 1)
    expect(await cardOfB.evaluate("window.worfy.ask('Do not send this one')")).toEqual({ sent: false, canceled: true })
    await showStatus(cardOfB, 'Canceled: nothing was sent')
    const [canceled] = await shownDialogs(a.app)
    expect(canceled?.buttons).toEqual(['Send', 'Cancel'])
    expect(canceled?.message).toBe('A Card wants to send a message to the Orchestrator.')
    expect(canceled?.detail).toBe('Card: Card of B v2\n\nMessage from Card "Card of B v2" (c1):\n\nDo not send this one')

    await answerWith(a.app, 0)
    await expect(cardOfB.evaluate("window.worfy.ask('Nor this one')")).rejects.toThrow(/asked too soon after a Cancel/)
    expect(await shownDialogs(a.app)).toHaveLength(1)
    const otherOfB = `worfy-card://c2.${LABEL}${linkedOrigin.slice(`worfy-card://c1.${LABEL}`.length)}/index.html`
    const otherFrame = await cardFrame(a, 'c2', otherOfB.slice(0, -'/index.html'.length))
    expect(await otherFrame.evaluate("window.worfy.ask('Is ticket 07 done?')")).toEqual({ sent: true })
    await showStatus(otherFrame, 'Sent to the Orchestrator')
    expect(await shownDialogs(a.app)).toHaveLength(2)
    expect(await shownDialogs(b.app)).toEqual([])
    const bWindow = b.window
    await expect.poll(() => prompts(bWindow), { timeout: ms(10_000) }).toEqual(['Message from Card "Other of B" (c2):\n\nIs ticket 07 done?'])
    await evidence(a.window, 'card-of-linked-machine-sent')

    // Card B reaches neither the window, nor another Card, nor the own Card of A with the same ids.
    const reach = (await cardOfB.evaluate(REACH_SCRIPT)) as { parentDocument: string; topDocument: string; siblingCount: number; siblings: string[] }
    expect(reach.parentDocument).toBe('SecurityError')
    expect(reach.topDocument).toBe('SecurityError')
    expect(reach.siblingCount).toBeGreaterThan(0)
    expect(reach.siblings.every((result) => result === 'SecurityError')).toBe(true)
    expect(await cardOfB.evaluate(fetchScript(`${ownOrigin}/index.html`, otherOfB))).toEqual({ ownCardOfA: 'TypeError', otherCardOfB: 'TypeError', file: 'TypeError' })
    // Both Cards of B share the site <project label>.<machine label> and try to meet there through
    // document.domain: a sandboxed iframe may not set it, so both are refused and they stay apart.
    for (const frame of [otherFrame, cardOfB]) expect(await frame.evaluate(WIDEN_DOMAIN_SCRIPT)).toMatch(/^SecurityError: .*sandboxed/)
    const afterWidening = (await cardOfB.evaluate(REACH_SCRIPT)) as { siblings: string[] }
    expect(afterWidening.siblings.every((result) => result === 'SecurityError')).toBe(true)

    // Navigating to the own Card of A or to another Card of B: main stops it, the Card stays.
    await recordNavigations(a.app)
    for (const target of [`${ownOrigin}/index.html`, otherOfB]) {
      await cardOfB.evaluate(navigateScript(target))
      // Waits for main's verdict on this navigation, not for a span of time: will-frame-navigate
      // fires in A's main whether main refuses the navigation or lets it through, before anything
      // of the target loads. Let through, `prevented` is false and the test fails here at once,
      // however long the page would take over the link. A refused navigation never starts: neither
      // did-frame-navigate nor did-fail-provisional-load follows it (Electron 44), so a recorded
      // end can only be a commit that should not have happened.
      await expect.poll(() => navigationTo(a.app, target), { message: target, timeout: ms(10_000) }).toBeDefined()
      const navigation = await navigationTo(a.app, target)
      expect(navigation?.prevented, `${target}: ${JSON.stringify(navigation)}`).toBe(true)
      expect(navigation?.end, target).not.toBe('committed')
      const frames = a.window.frames().filter((candidate) => candidate.url().startsWith(`${linkedOrigin}/`))
      expect(frames, target).toHaveLength(1)
      expect(await frames[0]?.evaluate("document.getElementById('title').textContent"), target).toBe('Card of B v2')
      expect(a.window.frames().some((candidate) => candidate.url().startsWith(`${ownOrigin}/`))).toBe(false)
    }

    // Back to A's own Project: its own Card again, from A, with its own storage.
    await projectButton(a.window, '[data-state="this"]').click()
    await expect(a.window).not.toHaveURL(/[?&]machine=/)
    const ownAgain = await cardFrame(a, 'c1', ownOrigin)
    expect(await ownAgain.evaluate("document.getElementById('title').textContent")).toBe('Card of A')
    expect(await ownAgain.evaluate("localStorage.getItem('who')")).toBe('A')
  } finally {
    await a.close()
    await b?.close()
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
