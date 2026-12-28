import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { launchApp, parkPointer, repoRoot, showSidebarSection, type LaunchedApp } from './helpers'
import { clickMenuItem } from './menu'
import { snapshotThemes } from './snapshots'
import { nodeScript } from '../harness-node'

// The sidebar of variant C (worfy-polish ticket 94) against the built app over two Projects, «orchard» (open) and
// «harbor», whose epic-status answers Epics of their own. The rail shows one section at a time and remembers it; the
// Project switcher at the top mixes the Projects («All Projects») or shows one, which it opens; the Epics follow it,
// the Sessions say that they show the open Project only; both choices outlive a restart. The button that hides the
// sidebar is in the sidebar's strip, and in the toolbar only while the sidebar is collapsed to its rail (ticket 554).
// A third Project, «meadow», has no Epics, a long name, for the pill of the switcher, and a long branch, which its card
// and the switcher's menu cut with an ellipsis and which leaves its name in place (worfy-polish ticket 111).
// Under «All Projects» the Sessions and the ADRs of every Project show too, each under its name, and the Projects are
// cards with their live state (worfy-polish ticket 99): live Sessions of «orchard» and «harbor» in the registry of the
// Claude home, ADRs in both. A Ticket of «harbor» is blocked and waits for the owner, an Ask of its Needs you, so its
// card reads «1 busy · 1 need you» (worfy-project-panel ticket 09): in a narrow sidebar the second part moves whole to
// the next line, without the « · » before it, and each part has a tooltip that says what it counts (worfy-polish ticket 113).
// The Acceptance section (worfy-acceptance ticket 06): Tickets done an hour ago with an unchecked manual item are Ready
// to check; the rail button counts them, the section counts them by Project, and a click opens the Acceptance view on
// the item; its screenshots at 1280 px in both themes go to test-results/worfy-acceptance-06-screens.
// WORFY_SNAPSHOT_DIR, when set, also gets the screenshots of the tickets, each dark and light: the Epics under «All» and
// under one Project, the Sessions, the Projects with the long name in the pill, the open menu (94); the Projects as
// cards, the Sessions and the ADRs of both Projects under «All» (99); the wrapped live line of a card (113).

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const ORCHARD = 'orchard-0000000a'
const HARBOR = 'harbor-0000000b'
const MEADOW = 'meadow-0000000c'
const MEADOW_NAME = 'meadow-field-notebooks'
/** Longer than half a card: it is cut with an ellipsis and leaves the name in place (worfy-polish ticket 111). */
const MEADOW_BRANCH = 'feature/meadow-hedgerow-survey-and-seed-catalogue'
const HOUR = 60 * 60_000
const SIZE = { width: 1280, height: 800 }
const stamp = (ago: number): string => new Date(Date.now() - ago).toISOString().slice(0, 16) + 'Z'

/** The Epics of each Project, by the name of its folder. */
const EPICS: Record<string, string[]> = { orchard: ['orchard-billing', 'orchard-search'], harbor: ['harbor-docks'], meadow: [] }
/** The id and the name of each Project, by the name of its folder. */
const PROJECTS: Record<string, { id: string; name: string }> = { orchard: { id: ORCHARD, name: 'orchard' }, harbor: { id: HARBOR, name: 'harbor' }, meadow: { id: MEADOW, name: MEADOW_NAME } }

let scratch: string
let dataDir: string
let claudeHome: string

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-sidebar-rail-')))
  dataDir = join(scratch, 'data')
  claudeHome = join(scratch, 'claude-home')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const projects = []
  for (const [name, epics] of Object.entries(EPICS)) {
    const repo = join(scratch, name)
    for (const epic of epics) {
      mkdirSync(join(repo, '.scratch', epic, 'issues'), { recursive: true })
      writeFileSync(join(repo, '.scratch', epic, 'spec.md'), `# ${epic}\n`)
    }
    mkdirSync(repo, { recursive: true })
    git(repo, 'init', '-q')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    if (name === 'meadow') git(repo, 'checkout', '-q', '-b', MEADOW_BRANCH)
    // What epic-status answers in this Project's folder: its own Epics, each with a Ticket done an hour ago.
    writeFileSync(
      join(claudeHome, `${name}.json`),
      JSON.stringify({
        ref: 'main',
        epics: epics.map((epic) => ({ epic, hasSpec: true, hasMap: false })),
        tickets: epics.map((epic) => ({ epic, num: 1, slug: 't1', title: '01 — Ticket 1', statusRaw: `done ${stamp(HOUR)}`, state: 'done', statusAt: stamp(HOUR), blockedRaw: '—', blockedNums: [], blockedParsed: true })),
      }),
    )
    const { id, name: shown } = PROJECTS[name] ?? { id: '', name }
    mkdirSync(join(dataDir, id), { recursive: true })
    projects.push({ id, name: shown, path: repo })
  }
  // epic-status runs in the Project's folder: it answers the file named after that folder.
  const script = join(claudeHome, 'bin', 'epic-status')
  writeFileSync(script, nodeScript(`const name = process.cwd().split(/[\\\\/]/).pop(); process.stdout.write(fs.readFileSync(${JSON.stringify(claudeHome)} + '/' + name + '.json', 'utf8'))`))
  chmodSync(script, 0o755)
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects, activeId: ORCHARD }))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

const launch = (): Promise<LaunchedApp> => launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome } })

async function setWindowSize(launched: LaunchedApp, size: { width: number; height: number }): Promise<void> {
  await launched.app.evaluate(({ BrowserWindow }, wanted) => BrowserWindow.getAllWindows()[0]?.setContentSize(wanted.width, wanted.height), size)
  await expect
    .poll(() => launched.window.evaluate(() => [(globalThis as unknown as { innerWidth: number }).innerWidth, (globalThis as unknown as { innerHeight: number }).innerHeight]))
    .toStrictEqual([size.width, size.height])
}

const sidebar = (window: Page) => window.getByRole('navigation', { name: 'Sidebar' })
const rail = (window: Page) => sidebar(window).getByRole('tablist', { name: 'Sidebar sections' })
/** What a collapsed sidebar folds away: the sections beside the rail. */
const panel = (window: Page) => window.locator('.w-sidebar__sections')
const tab = (window: Page, name: string) => rail(window).getByRole('tab', { name, exact: true })
const epics = (window: Page) => window.getByRole('region', { name: 'Epics', exact: true })
const epicNames = (window: Page): Promise<(string | null)[]> => epics(window).getByTestId('sidebar-epic').evaluateAll((all) => all.map((row) => row.getAttribute('data-epic')))
const switcher = (window: Page) => sidebar(window).getByTestId('project-switcher')
const pick = async (window: Page, name: string): Promise<void> => {
  await switcher(window).click()
  await window.getByRole('menu', { name: 'Sidebar shows' }).getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click()
}

/** The `-webkit-app-region` of an element: `drag` moves the window. */
const appRegion = (locator: Locator): Promise<string> =>
  locator.evaluate((node) => (globalThis as unknown as { getComputedStyle(of: unknown): { getPropertyValue(name: string): string } }).getComputedStyle(node).getPropertyValue('-webkit-app-region'))

/** The screenshots of a ticket (94 unless named), when the run asks for them: copied out of test-results under the ticket's names. */
async function ticketShots(window: Page, name: string, ticket = '94'): Promise<void> {
  // The pointer away from the sidebar: no hover on a row or a tab in the picture.
  await parkPointer(window)
  const shots = await snapshotThemes(window, `sidebar-rail-${ticket}-${name}`)
  const out = process.env.WORFY_SNAPSHOT_DIR
  if (out === undefined || out === '') return
  mkdirSync(out, { recursive: true })
  copyFileSync(shots.dark, join(out, `${ticket}-sidebar-${name}-dark.png`))
  copyFileSync(shots.light, join(out, `${ticket}-sidebar-${name}-light.png`))
}

test('one section at a time on the rail; the switcher mixes the Projects or shows the one it opens; both choices outlive a restart', async () => {
  const first = await launch()
  try {
    const { window } = first
    await setWindowSize(first, SIZE)
    expect(await rail(window).getByRole('tab').evaluateAll((all) => all.map((each) => each.getAttribute('aria-label')))).toEqual(['Assistant', 'Projects', 'Sessions', 'Pull requests', 'Acceptance', 'Pipeline', 'Epics', 'ADR', 'Machines'])
    // The first section a window may start on is shown (the Assistant's stands above it, worfy-assistant ticket 14), the others are hidden.
    await expect(tab(window, 'Projects')).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByRole('region', { name: 'Projects', exact: true })).toBeVisible()
    await expect(epics(window)).toBeHidden()

    // «All Projects»: the Epics of both Projects, the open one's first, each under its name.
    await expect(switcher(window)).toHaveAccessibleName('Sidebar shows: All Projects')
    await tab(window, 'Epics').click()
    await expect(window.getByRole('region', { name: 'Projects', exact: true })).toBeHidden()
    await expect(epics(window).getByTestId('sidebar-epic')).toHaveCount(3)
    expect(await epicNames(window)).toEqual(['orchard-billing', 'orchard-search', 'harbor-docks'])
    await expect(epics(window).getByTestId('sidebar-scope-label')).toHaveText('All Projects')
    await ticketShots(window, 'all')

    // The keyboard walks the rail: ↓ from Epics shows ADR.
    await tab(window, 'Epics').focus()
    await window.keyboard.press('ArrowDown')
    await expect(tab(window, 'ADR')).toBeFocused()
    await expect(tab(window, 'ADR')).toHaveAttribute('aria-selected', 'true')
    await tab(window, 'Sessions').click()
    // The Sessions follow the switcher too (worfy-polish ticket 99): no line that they show the open Project only.
    await expect(window.getByRole('region', { name: 'Sessions', exact: true }).getByTestId('sidebar-scope-label')).toHaveText('All Projects')
    await expect(window.getByRole('region', { name: 'Sessions', exact: true }).getByTestId('sidebar-scope-note')).toHaveCount(0)
    await ticketShots(window, 'sessions-all')

    // One Project — the other one: it opens, and the Epics show it alone.
    await tab(window, 'Epics').click()
    await pick(window, 'harbor')
    await expect(switcher(window)).toHaveAccessibleName('Sidebar shows: harbor')
    await expect(window.locator('.w-toolbar__name')).toHaveText('harbor')
    await expect(epics(window).getByTestId('sidebar-epic')).toHaveCount(1)
    expect(await epicNames(window)).toEqual(['harbor-docks'])
    await expect(epics(window).getByTestId('sidebar-scope-label')).toHaveText('harbor')
    await ticketShots(window, 'one-project')
    await tab(window, 'Sessions').click()
    await expect(window.getByRole('region', { name: 'Sessions', exact: true }).getByTestId('sidebar-scope-note')).toHaveCount(0)
    await tab(window, 'Epics').click()
  } finally {
    await first.close()
  }

  // A restart comes back on the Epics and on one Project.
  const second = await launch()
  try {
    const { window } = second
    await expect(tab(window, 'Epics')).toHaveAttribute('aria-selected', 'true')
    await expect(switcher(window)).toHaveAccessibleName('Sidebar shows: harbor')
    await expect(epics(window).getByTestId('sidebar-epic')).toHaveCount(1)
    await pick(window, 'All Projects')
    await expect(epics(window).getByTestId('sidebar-epic')).toHaveCount(3)
  } finally {
    await second.close()
  }
})

test('the button that collapses the sidebar is in its strip; collapsed, the rail stays with its icons in their column, and the toolbar has the button that opens it; ⌘B does both', async () => {
  const launched = await launch()
  try {
    const { window } = launched
    const toolbar = window.locator('.w-toolbar')
    await expect(sidebar(window).getByRole('button', { name: 'Collapse sidebar' })).toBeVisible()
    await expect(toolbar.getByRole('button', { name: /sidebar/ })).toHaveCount(0)

    const place = async (locator: Locator) => {
      const found = await locator.boundingBox()
      if (found === null) throw new Error('no box')
      return found
    }
    const open = await place(tab(window, 'Projects'))
    const switcherRow = await place(sidebar(window).locator('.w-sidebar__switcher'))
    await ticketShots(window, 'rail-open', '554')
    await sidebar(window).getByRole('button', { name: 'Collapse sidebar' }).click()
    await expect(panel(window)).toBeHidden()
    await expect(sidebar(window)).toHaveAttribute('data-collapsed', '')
    await expect(switcher(window)).toHaveCount(0)
    // The icons stay in their column, no further up than the switcher's row was high.
    const collapsed = await place(tab(window, 'Projects'))
    expect(collapsed.x).toBeCloseTo(open.x, 0)
    expect(open.y - collapsed.y).toBeGreaterThanOrEqual(0)
    expect(open.y - collapsed.y).toBeLessThanOrEqual(switcherRow.height)
    // The toolbar runs across the window, the rail stands under it down to the footer, the main area beside it.
    const [bar, side, main, foot] = [await place(toolbar), await place(sidebar(window)), await place(window.locator('.w-shell__content')), await place(window.getByTestId('footer'))]
    expect(bar).toMatchObject({ x: 0, y: 0 })
    expect(bar.width).toBeCloseTo(foot.width, 0)
    expect(side).toMatchObject({ x: 0, width: 48 })
    expect(side.y).toBeCloseTo(bar.height, 0)
    expect(side.y + side.height).toBeCloseTo(foot.y, 0)
    expect(main.x).toBeCloseTo(48, 0)
    await ticketShots(window, 'rail-collapsed', '554')
    // The focus was on the button that went away: it is on the one that opens the sidebar.
    await expect(toolbar.getByRole('button', { name: 'Expand sidebar' })).toBeFocused()

    await toolbar.getByRole('button', { name: 'Expand sidebar' }).click()
    await expect(panel(window)).toBeVisible()
    await expect(toolbar.getByRole('button', { name: /sidebar/ })).toHaveCount(0)
    // The toolbar's button went away with the press: the focus is on the one in the sidebar's strip, not on <body>.
    await expect(sidebar(window).getByRole('button', { name: 'Collapse sidebar' })).toBeFocused()
    // And the keyboard alone does both: Enter collapses the sidebar and Enter opens it.
    await window.keyboard.press('Enter')
    await expect(toolbar.getByRole('button', { name: 'Expand sidebar' })).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(sidebar(window).getByRole('button', { name: 'Collapse sidebar' })).toBeFocused()

    // View ▸ Toggle Sidebar, the item behind ⌘B.
    await clickMenuItem(launched.app, 'view.sidebar')
    await expect(panel(window)).toBeHidden()
    await expect(toolbar.getByRole('button', { name: 'Expand sidebar' })).toBeVisible()

    // The arrows walk the icons and open nothing; Enter opens the section there, and the focus stays on its icon.
    await tab(window, 'Epics').focus()
    await window.keyboard.press('ArrowDown')
    await expect(tab(window, 'ADR')).toBeFocused()
    await expect(panel(window)).toBeHidden()
    await window.keyboard.press('Enter')
    await expect(window.getByRole('region', { name: 'ADR', exact: true })).toBeVisible()
    await expect(tab(window, 'ADR')).toBeFocused()
    await expect(tab(window, 'ADR')).toHaveAttribute('aria-expanded', 'true')
    // A press on the icon of the open section collapses the sidebar.
    await tab(window, 'ADR').click()
    await expect(panel(window)).toBeHidden()
    await expect(tab(window, 'ADR')).toHaveAttribute('aria-expanded', 'false')
  } finally {
    await launched.close()
  }
})

test('the top as the owner chose: the wordmark after the traffic lights, the button at the right edge, the switcher across the sidebar with a long name whole; the open menu lists every Project', async () => {
  const launched = await launch()
  try {
    const { window } = launched
    await setWindowSize(launched, SIZE)
    await pick(window, MEADOW_NAME)
    await expect(switcher(window)).toHaveAccessibleName(`Sidebar shows: ${MEADOW_NAME}`)
    // Next to the wordmark the toolbar names the Project alone.
    await expect(window.locator('.w-toolbar__name')).toHaveText(MEADOW_NAME)
    const box = async (locator: Locator) => {
      const found = await locator.boundingBox()
      if (found === null) throw new Error('no box')
      return found
    }
    const nav = await box(sidebar(window))
    const strip = await box(sidebar(window).locator('.w-sidebar__titlebar'))
    const wordmark = await box(sidebar(window).getByTestId('sidebar-wordmark'))
    const hide = await box(sidebar(window).getByRole('button', { name: 'Collapse sidebar' }))
    const pill = await box(switcher(window))
    await expect(sidebar(window).getByTestId('sidebar-wordmark')).toHaveText('worfy')
    // Row 1: 92 px for the traffic lights (macOS), the wordmark, the button 8 px from the right edge.
    if (process.platform === 'darwin') expect(wordmark.x - nav.x).toBeCloseTo(92, 0)
    expect(nav.x + nav.width - 1 - (hide.x + hide.width)).toBeCloseTo(8, 0)
    expect(hide.y + hide.height).toBeLessThanOrEqual(strip.y + strip.height)
    // Row 2: the switcher under the strip, as wide as the sidebar less its padding; the long name whole, the chevron at the end.
    expect(pill.y).toBeGreaterThanOrEqual(strip.y + strip.height)
    expect(pill.width).toBeCloseTo(nav.width - 1 - 16, 0)
    // Whole, and long: wider than the room for a name in the pill of round 1 (150 px less its icon, chevron and padding).
    const name = await switcher(window).locator('.w-project-switcher__name').evaluate((each) => ({ scroll: each.scrollWidth, client: each.clientWidth }))
    expect(name.scroll).toBeLessThanOrEqual(name.client)
    expect(name.scroll).toBeGreaterThan(110)
    const chevron = await box(switcher(window).locator('.w-project-switcher__chevron'))
    expect(chevron.width).toBeCloseTo(9, 0)
    expect(pill.x + pill.width - (chevron.x + chevron.width)).toBeLessThan(12)
    // The strip drags the window, its button does not; the switcher's row is no drag area.
    expect(await appRegion(sidebar(window).locator('.w-sidebar__titlebar'))).toBe('drag')
    expect(await appRegion(sidebar(window).getByRole('button', { name: 'Collapse sidebar' }))).toBe('no-drag')
    expect(await appRegion(switcher(window))).not.toBe('drag')
    await showSidebarSection(window, 'Projects')
    await ticketShots(window, 'projects-long-name')

    await switcher(window).click()
    const menu = window.getByRole('menu', { name: 'Sidebar shows' })
    await expect(menu.getByRole('menuitemradio')).toHaveCount(4)
    await expect(menu.getByRole('menuitemradio', { name: new RegExp(`^${MEADOW_NAME}`) })).toHaveAttribute('aria-checked', 'true')
    // The long branch takes at most half of its item, so the name keeps the rest (worfy-polish ticket 111).
    const meadowItem = menu.locator(`[data-project="${MEADOW}"]`)
    const item = await box(meadowItem)
    const itemName = await box(meadowItem.locator('.w-project-switcher__label'))
    const itemBranch = await box(meadowItem.locator('.w-project-switcher__detail'))
    expect(itemName.width).toBeGreaterThan(0)
    expect(itemBranch.width).toBeLessThanOrEqual(item.width / 2 + 1)
    await ticketShots(window, 'menu-open')
    await expect(menu).toBeVisible()
  } finally {
    await launched.close()
  }
})

/** A live Session in the registry of the Claude home: the test runner's own process, so it counts as running. */
function writeLiveSession(file: number, sessionId: string, cwd: string, status: 'busy' | 'idle', name: string): void {
  mkdirSync(join(claudeHome, 'sessions'), { recursive: true })
  writeFileSync(join(claudeHome, 'sessions', `${file}.json`), JSON.stringify({ pid: process.pid, sessionId, cwd, status, name, entrypoint: 'cli', kind: 'interactive' }))
}

/** An ADR of the Project in folder `name`. */
function writeAdr(name: string, file: string, title: string): void {
  mkdirSync(join(scratch, name, 'docs', 'adr'), { recursive: true })
  writeFileSync(join(scratch, name, 'docs', 'adr', file), `# ${title}\n\nDate: 2026-11-10. Status: accepted.\n`)
}

const ORCHARD_SESSION = '0a0a0a0a-1111-4111-8111-000000000001'
const HARBOR_BUSY = '0b0b0b0b-2222-4222-8222-000000000002'
const HARBOR_IDLE = '0b0b0b0b-3333-4333-8333-000000000003'

test('«All Projects» lists the Sessions and the ADRs of both Projects, each under its name; the Projects are cards with their live state; a click in the other Project opens it', async () => {
  writeLiveSession(9001, ORCHARD_SESSION, join(scratch, 'orchard'), 'busy', 'Billing review')
  writeLiveSession(9002, HARBOR_BUSY, join(scratch, 'harbor'), 'busy', 'Dock schedule')
  writeLiveSession(9003, HARBOR_IDLE, join(scratch, 'harbor'), 'idle', 'Crane notes')
  writeAdr('orchard', '0001-billing-in-cents.md', 'Billing in cents')
  writeAdr('harbor', '0001-one-queue-per-dock.md', 'One queue per dock')
  writeAdr('harbor', '0002-tides-from-a-file.md', 'Tides from a file')
  // A Ticket of harbor in work, blocked and waiting for the owner: an Ask, so harbor's card counts it in «need you» (09).
  const harborModel = join(claudeHome, 'harbor.json')
  const model = JSON.parse(readFileSync(harborModel, 'utf8')) as { tickets: object[] }
  model.tickets.push({ epic: 'harbor-docks', num: 2, slug: 't2', title: '02 — Ticket 2', statusRaw: 'blocked', state: 'blocked', statusAt: stamp(HOUR), blockedRaw: '—', blockedNums: [], blockedParsed: true, waits: 'owner' })
  writeFileSync(harborModel, JSON.stringify(model))
  const launched = await launch()
  try {
    const { window } = launched
    await setWindowSize(launched, SIZE)
    const card = (id: string) => window.locator(`[data-testid="project-row"][data-project-id="${id}"] [data-testid="project-pulse"]`)

    // The Projects: a card of two lines each, the live state under the name and the branch.
    await expect(card(ORCHARD)).toHaveText('1 busy')
    await expect(card(HARBOR)).toHaveText('1 busy·1 need you')
    await expect(card(MEADOW)).toHaveText('quiet')
    // The long branch of meadow: one line, cut inside the card, at most half of it; the name keeps the rest (worfy-polish ticket 111).
    const meadow = window.locator(`[data-testid="project-row"][data-project-id="${MEADOW}"] button`)
    const branch = meadow.getByTitle(MEADOW_BRANCH, { exact: true })
    await expect(branch).toHaveText(MEADOW_BRANCH)
    const layout = await meadow.evaluate((button) => {
      const rect = (element: typeof button | null) => {
        if (element === null) throw new Error('no element')
        const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
        return { left, right, top, bottom, width, height }
      }
      const shown = button.querySelector('.w-row__trailing .w-mono')
      return {
        card: rect(button),
        name: rect(button.querySelector('.w-row__label')),
        branch: rect(shown),
        cut: shown === null ? false : shown.scrollWidth > shown.clientWidth,
      }
    })
    expect(layout.name.width).toBeGreaterThan(0)
    expect(layout.branch.height).toBeLessThanOrEqual(18)
    expect(layout.branch.width).toBeLessThanOrEqual(layout.card.width / 2)
    expect(layout.cut).toBe(true)
    expect(layout.branch.left).toBeGreaterThanOrEqual(layout.card.left)
    expect(layout.branch.right).toBeLessThanOrEqual(layout.card.right)
    expect(layout.branch.top).toBeGreaterThanOrEqual(layout.card.top)
    expect(layout.branch.bottom).toBeLessThanOrEqual(layout.card.bottom)
    await ticketShots(window, 'projects-cards', '99')

    // The live line wraps a part that does not fit to the next line, whole and without the « · » before it (113).
    const harborParts = card(HARBOR).locator('[data-pulse]')
    await expect(harborParts.nth(0)).toHaveAttribute('aria-description', '1 Session is in a turn')
    await expect(harborParts.nth(1)).toHaveAttribute('aria-description', '1 Ask waits for you in Needs you of the Project panel')
    // The sidebar narrowed by just enough that «1 busy · 1 need you» no longer fits on one line, each part still does.
    await card(HARBOR).evaluate((line) => {
      const items = [...line.querySelectorAll('[data-pulse]')].map((part) => part.parentElement)
      const width = (element: { getBoundingClientRect(): { width: number } } | null | undefined) => element?.getBoundingClientRect().width ?? 0
      // The row starts one separator left of the clipping box, so it has that much more room than the box.
      const room = width(items[0]?.parentElement)
      const needed = Math.max(...items.map(width))
      const root = line.ownerDocument.documentElement
      const sidebar = Number.parseFloat((globalThis as unknown as { getComputedStyle(of: unknown): { getPropertyValue(name: string): string } }).getComputedStyle(root).getPropertyValue('--sidebar-width'))
      root.style.setProperty('--sidebar-width', `${Math.floor(sidebar - (room - needed) + 1)}px`)
    })
    const wrapped = await card(HARBOR).evaluate((line) => {
      type Box = { left: number; right: number; top: number; bottom: number; height: number }
      const box = (element: { getBoundingClientRect(): Box } | null | undefined): Box => {
        if (element === null || element === undefined) throw new Error('no element')
        const { left, right, top, bottom, height } = element.getBoundingClientRect()
        return { left, right, top, bottom, height }
      }
      const parts = [...line.querySelectorAll('[data-pulse]')]
      const separator = line.querySelector('[data-pulse-separator]')
      const clip = parts[0]?.parentElement?.parentElement?.parentElement
      return {
        card: box(line.closest('button')),
        clip: box(clip),
        parts: parts.map((part) => ({ ...box(part), text: part.textContent, cut: part.scrollWidth > part.clientWidth })),
        separator: box(separator),
      }
    })
    const [busyPart, waitsPart] = wrapped.parts
    if (busyPart === undefined || waitsPart === undefined) throw new Error('two parts expected')
    expect([busyPart.text, waitsPart.text]).toEqual(['1 busy', '1 need you'])
    // Two lines: the second part below the first, both whole and inside the card.
    expect(waitsPart.top).toBeGreaterThanOrEqual(busyPart.bottom)
    for (const part of wrapped.parts) {
      expect(part.cut).toBe(false)
      expect(part.left).toBeGreaterThanOrEqual(wrapped.clip.left - 0.5)
      expect(part.right).toBeLessThanOrEqual(wrapped.clip.right + 0.5)
      expect(part.bottom).toBeLessThanOrEqual(wrapped.card.bottom)
    }
    // The « · » before «1 need you» lies left of the clipping box: no line starts with it.
    expect(wrapped.separator.right).toBeLessThanOrEqual(wrapped.clip.left + 0.5)
    // The card grew by one line of the live line and the gap between the lines: 14 + 2 px.
    expect(Math.round(wrapped.card.height)).toBe(44 + 16)
    await ticketShots(window, 'projects-wrapped', '113')
    // The pointer resting on a part shows what it counts.
    await harborParts.nth(1).hover()
    await expect(window.getByRole('tooltip')).toHaveText('1 Ask waits for you in Needs you of the Project panel')
    await parkPointer(window)
    await expect(window.getByRole('tooltip')).toHaveCount(0)
    await card(HARBOR).evaluate((line) => line.ownerDocument.documentElement.style.removeProperty('--sidebar-width'))

    // The rail button of the Sessions counts the busy Sessions of both Projects, in the tone of work.
    const badge = tab(window, 'Sessions').getByTestId('sidebar-rail-badge')
    await expect(badge).toHaveText('2')
    await expect(badge).toHaveAttribute('data-tone', 'working')

    // The Sessions: the open Project's first, then harbor's, each under its name.
    await tab(window, 'Sessions').click()
    const sessions = window.getByRole('region', { name: 'Sessions', exact: true })
    await expect(sessions.getByTestId('sidebar-session')).toHaveCount(3)
    expect(await sessions.getByTestId('sidebar-sessions-project').evaluateAll((all) => all.map((group) => group.getAttribute('data-project')))).toEqual([ORCHARD, HARBOR])
    // Both harbor Sessions share the test's pid, so their order follows the folder listing: compared without it.
    const harborNames = sessions.locator(`[data-testid="sidebar-session"][data-project="${HARBOR}"] [data-testid="sidebar-session-name"]`)
    await expect.poll(async () => (await harborNames.allTextContents()).sort()).toEqual(['Crane notes', 'Dock schedule'])
    await expect(sessions.getByTestId('sidebar-sessions-live')).toHaveText('3 live')
    await expect(sessions.getByTestId('sidebar-scope-note')).toHaveCount(0)
    await ticketShots(window, 'sessions-all', '99')

    // The ADRs: orchard's, then harbor's, read once for the other Project.
    await tab(window, 'ADR').click()
    const adrs = window.getByRole('region', { name: 'ADR', exact: true })
    await expect(adrs.getByTestId('sidebar-adr')).toHaveCount(3)
    expect(await adrs.getByTestId('sidebar-adr-project').evaluateAll((all) => all.map((group) => group.getAttribute('data-project')))).toEqual([ORCHARD, HARBOR])
    await expect(adrs.getByTestId('adr-count')).toHaveText('3')
    await ticketShots(window, 'adr-all', '99')

    // A click on an ADR of harbor opens harbor, then the ADR.
    await adrs.locator(`[data-testid="sidebar-adr"][data-project="${HARBOR}"][data-path="docs/adr/0002-tides-from-a-file.md"]`).click()
    await expect(window.locator('.w-toolbar__name')).toHaveText('harbor')
    await expect(window.getByTestId('adr-panel')).toHaveAttribute('data-path', 'docs/adr/0002-tides-from-a-file.md')
    await window.keyboard.press('Escape')
    await expect(window.getByTestId('adr-panel')).toHaveCount(0)
    // harbor is open now: its ADRs first.
    await expect.poll(() => adrs.getByTestId('sidebar-adr-project').evaluateAll((all) => all.map((group) => group.getAttribute('data-project')))).toEqual([HARBOR, ORCHARD])

    // A click on the Session of orchard, another Project now, opens orchard.
    await tab(window, 'Sessions').click()
    await expect.poll(() => sessions.getByTestId('sidebar-sessions-project').evaluateAll((all) => all.map((group) => group.getAttribute('data-project')))).toEqual([HARBOR, ORCHARD])
    await sessions.locator(`[data-testid="sidebar-session"][data-project="${ORCHARD}"]`).click()
    await expect(window.locator('.w-toolbar__name')).toHaveText('orchard')

    // Under one Project the Sessions show the open one alone, and the badge counts its own.
    await pick(window, 'orchard')
    await expect(sessions.getByTestId('sidebar-session')).toHaveCount(1)
    await expect(badge).toHaveText('1')
  } finally {
    await launched.close()
  }
})

/** A Ticket file of `epic` 01 (slug `t1`, as epic-status answers it), done, with one unchecked manual item. */
function manualTicket(project: string, epic: string, check: string): void {
  writeFileSync(
    join(scratch, project, '.scratch', epic, 'issues', '01-t1.md'),
    ['# 01 — Ticket 1', '', 'Type: task', `Status: done ${stamp(HOUR)}`, 'Blocked by: —', '', '## Done when', '', '- [x] Unit test', `- [ ] (manual) ${check}`, '', '## Result', '', 'text', ''].join('\n'),
  )
}

test('the Acceptance section: the rail badge counts Ready to check, the section counts by Project, a click opens the view on the item', async () => {
  manualTicket('orchard', 'orchard-billing', 'Pay an invoice twice → the second is refused')
  manualTicket('harbor', 'harbor-docks', 'Book a dock → the calendar shows it')
  const launched = await launch()
  try {
    const { window } = launched
    await setWindowSize(launched, SIZE)
    // The badge shows while another section is open: two checks, one in each Project.
    await expect(tab(window, 'Projects')).toHaveAttribute('aria-selected', 'true')
    await expect(tab(window, 'Acceptance').getByTestId('sidebar-rail-badge')).toHaveText('2')
    await expect(tab(window, 'Acceptance')).toHaveAttribute('aria-description', '2 checks ready to check')

    await tab(window, 'Acceptance').click()
    const section = window.getByRole('region', { name: 'Acceptance', exact: true })
    await expect(section.getByTestId('acceptance-section-project')).toHaveText(['orchard', 'harbor'])
    const rows = section.getByTestId('acceptance-section-row')
    await expect(rows).toHaveText([/Ready to check\s*1/, /Ready to check\s*1/])
    await parkPointer(window)
    const screens = join(repoRoot, 'test-results', 'worfy-acceptance-06-screens')
    mkdirSync(screens, { recursive: true })
    const shots = await snapshotThemes(window, 'acceptance-06-section-1280')
    for (const scheme of ['light', 'dark'] as const) copyFileSync(shots[scheme], join(screens, `sidebar-acceptance-1280-${scheme}.png`))

    // A click on harbor's row: the view, on harbor's item, with the open Project left as it was.
    await rows.nth(1).click()
    await expect(window.locator('[data-view="acceptance"]')).toBeVisible()
    await expect(window.locator('[data-testid="acceptance-row"][data-selected="true"]')).toHaveAttribute('data-key', `${HARBOR}\nharbor-docks\n1\n2`)
    await expect(window.getByTestId('acceptance-pane')).toContainText('Book a dock')
    await expect(window.locator('.w-toolbar__name')).toHaveText('orchard')
    // The Canvas is hidden now (parkPointer needs it): the pointer goes to the empty foot of the item pane.
    await window.mouse.move(SIZE.width - 8, SIZE.height - 8)
    const view = await snapshotThemes(window, 'acceptance-06-view-1280')
    for (const scheme of ['light', 'dark'] as const) copyFileSync(view[scheme], join(screens, `sidebar-acceptance-view-1280-${scheme}.png`))
  } finally {
    await launched.close()
  }
})
