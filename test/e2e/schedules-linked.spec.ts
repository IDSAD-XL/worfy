// Schedules in a window on a Linked machine (worfy-schedules ticket 10; Q17 of the grilling, Q3 of the spec, ADR-0066) on
// two built worfy: B keeps a Project with four Schedules and a history. B gives A Read only: A's Schedules view shows B's
// list and the history without a button that changes anything, and B refuses the call of `schedules.pause` itself. Full
// access: Pause is there, and nothing else is; it pauses the Schedule on B, whose own card says "Paused from" a Linked
// machine, and only B has Resume. Whose name that is this spec cannot tell: both worfy run on one computer and so have one
// name (src/main/link/identity.ts); test/contract/schedules-linked.test.ts holds it, with Machines of different names.
//
// Snapshots in both themes: test-results/e2e/snapshots/10-schedules-linked-<what>/. Every Project, Schedule and text is
// invented; no rule has a date before 2099 or after March 2026, so no Schedule is due while the test runs.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { canvasReady, chooseLevel, closeSettings, launchApp, linkThroughUi, machineIdOf, openMachinesSettings, PROJECTS_ACCESS_LABEL, showSidebarSection, viewButton, type LaunchedApp } from './helpers'
import { snapshotThemes } from './snapshots'
import { ms } from '../time-scale'

test.setTimeout(ms(180_000))

const ALPHA = 'alpha-0000000a'
const SHOP = 'shop-0000000b'
const SIZE = { width: 1280, height: 800 }
const AUDIT = '00000000-0000-4000-8000-000000000001'

type Answer = { ok: boolean; value?: unknown; error?: string }
type Bridge = { invoke(channel: string, input?: unknown): Promise<Answer> }

const bridgeCall = (window: Page, channel: string, input?: unknown): Promise<Answer> =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** A data folder whose projects.json lists one Project: a repository of its own under `scratch`. */
function dataFolder(scratch: string, machine: string, id: string, name: string): string {
  const repo = join(scratch, name)
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', repo])
  const dataDir = join(scratch, `${machine}-data`)
  mkdirSync(join(dataDir, 'schedules', 'runs'), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id, name, path: realpathSync.native(repo) }], activeId: id }))
  return dataDir
}

/** A record of schedules.json (src/main/schedules/store.ts); accepted unless `consent` is null. */
function scheduleRecord(n: number, over: Record<string, unknown>): Record<string, unknown> {
  const [prompt, model] = ['Audit the modules.', 'claude-opus-5-5']
  return {
    id: `00000000-0000-4000-8000-00000000000${n}`,
    slug: `schedule-${n}`,
    name: `schedule ${n}`,
    projectId: SHOP,
    vendor: 'claude',
    model,
    modelAlias: null,
    prompt,
    rule: { freq: 'WEEKLY', interval: 1, byDay: ['MO', 'TU', 'WE', 'TH', 'FR'], byHour: [7], byMinute: 40, start: '2099-01-05T07:40', timeZone: 'Europe/Berlin' },
    limits: 'global',
    handledUntil: Date.now(),
    paused: null,
    consent: { fingerprint: createHash('sha256').update(JSON.stringify([prompt, SHOP, 'claude', model])).digest('hex'), acceptedAt: 0, from: { kind: 'form' } },
    ...over,
  }
}

const PLANNED = Date.parse('2026-11-27T06:40:00Z')
const RUN = {
  id: '00000000-0000-4000-8000-000000000101',
  plannedAt: PLANNED,
  kind: 'scheduled',
  startedAt: PLANNED,
  endedAt: PLANNED + 41 * 60_000,
  outcome: { kind: 'done' },
  sessionId: 'session-1',
  nodeId: null,
  worktree: '/projects/shop/.claude/worktrees/a',
  branch: 'schedule/daily-audit/2026-11-27-0740',
  pr: null,
}

const card = (window: Page, name: string): Locator => window.getByRole('article', { name, exact: true })

/** Opens the Schedules view of `window` unless it shows already (a window loads again when the level changes). */
async function openSchedules(window: Page): Promise<void> {
  const view = window.getByRole('main', { name: 'Schedules' })
  if (!(await view.isVisible())) await viewButton(window, 'schedules').click()
  await expect(view).toBeVisible({ timeout: ms(5_000) })
}

/** The buttons of each card of `names`, in order. */
async function buttonsOf(window: Page, names: readonly string[]): Promise<string[][]> {
  const all: string[][] = []
  for (const name of names) all.push(await card(window, name).getByRole('button').allTextContents())
  return all
}

/** Sets A's level on B in Settings → Machines of B, with the access switch on. */
async function giveAccess(b: LaunchedApp, aId: string, level: 'read' | 'all'): Promise<void> {
  const settings = await openMachinesSettings(b)
  const access = settings.getByRole('switch', { name: PROJECTS_ACCESS_LABEL, exact: true })
  if ((await access.getAttribute('aria-checked')) !== 'true') await access.click()
  await chooseLevel(b.window, settings.getByTestId(`link-machine-access-${aId}`), level)
  await closeSettings(b.window)
}

test("Schedules in a window on a Linked machine: with Read only B's list and history without Pause, and B refuses the call; with Full access Pause pauses on B with the reason «Paused from» a Linked machine, and Resume is B's", async () => {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-schedules-10-')))
  const aData = dataFolder(scratch, 'a', ALPHA, 'alpha')
  const bData = dataFolder(scratch, 'b', SHOP, 'shop')
  const schedulesFile = join(bData, 'schedules', 'schedules.json')
  const names = ['daily-audit', 'issue-triage', 'release-notes', 'spring-report']
  writeFileSync(
    schedulesFile,
    JSON.stringify({
      schedules: [
        scheduleRecord(1, { name: names[0] }),
        scheduleRecord(2, { name: names[1], paused: { kind: 'user' } }),
        scheduleRecord(3, { name: names[2], consent: null }),
        scheduleRecord(4, { name: names[3], rule: { freq: 'DAILY', interval: 1, byHour: [9], byMinute: 0, start: '2026-03-01T09:00', until: '2026-03-31', timeZone: 'Europe/Berlin' } }),
      ],
    }),
  )
  writeFileSync(join(bData, 'schedules', 'runs', `${AUDIT}.json`), JSON.stringify({ runs: [RUN] }))
  const pausedOnB = (): unknown => (JSON.parse(readFileSync(schedulesFile, 'utf8')) as { schedules: { id: string; paused: unknown }[] }).schedules.find(({ id }) => id === AUDIT)?.paused

  const a = await launchApp({ env: { WORFY_DATA_DIR: aData } })
  let b: LaunchedApp | undefined
  try {
    b = await launchApp({ env: { WORFY_DATA_DIR: bData } })
    await canvasReady(b, { size: SIZE })
    await canvasReady(a, { size: SIZE })
    await linkThroughUi(a.window, b.window)
    const aId = await machineIdOf(a.window)
    const bId = await machineIdOf(b.window)

    // Read only: A opens shop of B, and its Schedules view shows B's list.
    await giveAccess(b, aId, 'read')
    await showSidebarSection(a.window, 'Projects')
    const shopRow = a.window.locator(`[data-testid="machine-group"][data-machine-id="${bId}"] [data-testid="project-row"][data-project-id="${SHOP}"]`)
    await expect(shopRow).toContainText('shop', { timeout: ms(20_000) })
    await shopRow.getByRole('button').click()
    await expect(a.window).toHaveURL(new RegExp(`[?&]machine=${bId}`))
    // The window's access is known: the Canvas says it is read-only.
    await expect(a.window.getByTestId('canvas-read-only')).toBeVisible({ timeout: ms(20_000) })
    await openSchedules(a.window)
    await expect(a.window.getByText(/^Schedules run only on .+ while worfy is open there and that machine is awake\.$/)).toBeVisible()
    await expect(a.window.getByText('Schedules run only on this machine')).toHaveCount(0)
    for (const [n, state] of ['Active', 'Paused', 'Needs Accept', 'Finished'].entries()) {
      await expect(card(a.window, names[n]!).getByTestId('schedule-state')).toHaveText(state)
    }
    expect(await buttonsOf(a.window, names)).toEqual([['History'], ['History'], ['History'], ['History']])
    await expect(a.window.getByRole('main', { name: 'Schedules' }).getByRole('button', { name: 'New schedule' })).toHaveCount(0)
    await card(a.window, 'daily-audit').getByRole('button', { name: 'History' }).click()
    await expect(card(a.window, 'daily-audit').getByTestId('run-outcome')).toHaveText(['Done'])
    await expect(card(a.window, 'daily-audit').getByTestId('run-worktree')).toHaveText('worktree kept')
    await expect(card(a.window, 'daily-audit').getByRole('button', { name: 'Remove worktree' })).toHaveCount(0)
    const readShots = await snapshotThemes(a.window, '10-schedules-linked-read-only')
    console.log(`schedules of a Linked machine, Read only: ${readShots.light} ${readShots.dark}`)
    // The call itself, past the interface: B refuses it, and nothing is paused.
    const refused = await bridgeCall(a.window, 'linked.invoke', { machine: bId, channel: 'schedules.pause', input: { id: AUDIT } })
    expect(refused).toMatchObject({ ok: true, value: { ok: false, error: expect.stringMatching(/^Linked machines can only view the Projects of .+: access is read-only$/) as unknown } })
    expect(pausedOnB()).toBeNull()

    // Full access: Pause of the Active one, and no other button comes with it.
    // A window on B loads again when the level changes: the mark goes with the old document.
    await a.window.evaluate(() => void Object.assign(globalThis, { loadedWithReadOnly: true }))
    await giveAccess(b, aId, 'all')
    await expect(async () => {
      expect(await a.window.evaluate(() => 'loadedWithReadOnly' in globalThis)).toBe(false)
    }).toPass({ timeout: ms(20_000) })
    await expect(async () => {
      await openSchedules(a.window)
      expect(await buttonsOf(a.window, names)).toEqual([['Pause', 'History'], ['History'], ['History'], ['History']])
    }).toPass({ timeout: ms(30_000) })
    await card(a.window, 'daily-audit').getByRole('button', { name: 'Pause' }).click()
    const reason = card(a.window, 'daily-audit').getByTestId('schedule-next')
    await expect(reason).toHaveText(/^Paused from .+/)
    await expect(card(a.window, 'daily-audit').getByTestId('schedule-state')).toHaveText('Paused')
    expect(await buttonsOf(a.window, names)).toEqual([['History'], ['History'], ['History'], ['History']])
    const pausedShots = await snapshotThemes(a.window, '10-schedules-linked-paused')
    console.log(`schedules of a Linked machine, paused from it: ${pausedShots.light} ${pausedShots.dark}`)

    // On B: the reason is in the file with the name B lists A under (B's own name too, see above), and B's card has Resume.
    const linked = (await bridgeCall(b.window, 'link.state')).value as { linked: { id: string; name: string }[] }
    const nameOfA = linked.linked.find(({ id }) => id === aId)?.name
    expect(pausedOnB()).toEqual({ kind: 'linked', machine: nameOfA })
    await openSchedules(b.window)
    await expect(card(b.window, 'daily-audit').getByTestId('schedule-next')).toHaveText(`Paused from ${nameOfA}`)
    await expect(reason).toHaveText(`Paused from ${nameOfA}`)
    await card(b.window, 'daily-audit').getByRole('button', { name: 'Resume' }).click()
    await expect(card(b.window, 'daily-audit').getByTestId('schedule-state')).toHaveText('Active')
    // A's window follows B's.
    await expect(card(a.window, 'daily-audit').getByTestId('schedule-state')).toHaveText('Active')
  } finally {
    await a.close()
    await b?.close()
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
