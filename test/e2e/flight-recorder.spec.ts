import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { projectDirName } from '../../src/main/claude-home/registry'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'
import { launchApp, viewButton, type LaunchedApp } from './helpers'
import { relocatedJsonText } from './relocate-fixture'

// The Run history screen (worfy-flight-recorder ticket 18) in the built app on the fake agent.
//
// The first test shows the night Run of test/fixtures/flight-recorder/night-run/ — its Journal, its
// transcripts as WORFY_CLAUDE_HOME, its gate logs as the Harness home, gh through the fixture's stand-in
// (WORFY_GH) — and two small Runs of the same Project written here: one that stopped on a block, with two refusals
// of the guard in its block «Guard» (worfy-harness-guarantees ticket 10), one whose
// Journal ends without run-stopped (cut-off) and whose block reason is too long for its row; and a Run in the
// Run mode Start window with the Epic forecast at its start, a wait for the window and the actual share at its
// stop (worfy-resource-planner ticket 11); and a Run over a queue of Epics that waited for its busy Orchestrator
// first (worfy-autopilot-queue ticket 18); and a Run with its Orchestrator's transcript, `limits.json` and the actual
// share at its stop, whose block «Where the Limits went» stands under the summary (worfy-limits-ledger ticket 08). The
// fixture is
// copied with its root `/Users/someone/Stuff/CanvasForAI` replaced by a folder of the test, so the transcripts'
// `cwd` lies in the Project and gh runs in a folder that exists. openRunHistory (src/renderer/flight-recorder/
// open.ts) opens the screen through the page's `__worfyRunHistory`, which an init script defines before the
// app's scripts run: the entries of ticket 20 do not exist yet.
//
// The second test runs Autopilot for real on the fake Orchestrator (`orchestrator`: its first turn holds
// until it is interrupted), opens the live Run, appends a Journal line and sees it on the timeline, with the
// «now» line moving on.

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'flight-recorder')
const NIGHT = join(FIXTURES, 'night-run')
const STAND_IN = join(FIXTURES, 'gh-night-run.mjs')
const NIGHT_ROOT = '/Users/someone/Stuff/CanvasForAI'
const NIGHT_RUN = '2026-10-17T22-29-32-707Z-58e783'
const PROJECT = 'CanvasForAI-38cb72ec'
const BLOCKED_RUN = makeRunId(new Date('2026-10-19T09:00:00.000Z'), 'b10c4e')
const CUT_RUN = makeRunId(new Date('2026-10-20T09:00:00.000Z'), 'c07c07')
const PLAN_RUN = makeRunId(new Date('2026-10-21T09:00:00.000Z'), 'f0ca57')
const QUEUE_RUN = makeRunId(new Date('2026-10-18T09:00:00.000Z'), 'a9e0e0')
const LEDGER_RUN = makeRunId(new Date('2026-10-20T12:00:00.000Z'), '1ed9e0')
/** The Orchestrator Session of LEDGER_RUN's Wave, and a Session of the Project outside every Run. */
const LEDGER_SESSION = '1ed9e000-0000-4000-8000-000000000008'
const OUTSIDE_SESSION = '1ed9e000-0000-4000-8000-000000000009'
const LONG_REASON = 'The owner has to choose between the two designs of the Settings window before the implementer goes on with the rest of it'

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-flight-recorder-')))
})
test.afterEach(async () => {
  await removeDir(scratch)
})

/**
 * Copies a folder of the fixture, with the night Run's root replaced in every name and every file: in the
 * files, as JSON spells it (relocatedJsonText), so a Windows root's backslashes keep every line readable.
 */
function copyRelocated(from: string, to: string, root: string): void {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from)) {
    const source = join(from, entry)
    const target = join(to, entry.replaceAll(projectDirName(NIGHT_ROOT), projectDirName(root)))
    if (statSync(source).isDirectory()) copyRelocated(source, target, root)
    else writeFileSync(target, relocatedJsonText(readFileSync(source, 'utf8'), NIGHT_ROOT, root))
  }
}

const line = (event: Record<string, unknown>): string => formatJournalLine(event as JournalEvent)

function writeRun(dataDir: string, run: string, epic: string, events: readonly Record<string, unknown>[]): void {
  writeFileSync(join(dataDir, 'autopilot', `${run}.jsonl`), events.map((event) => line({ run, project: PROJECT, epic, ...event })).join(''))
}

/** The night Run's Project in a folder of the test, with two small Runs beside the night one. */
function prepareNight() {
  const root = join(scratch, 'CanvasForAI')
  mkdirSync(root, { recursive: true })
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude')
  const harnessHome = join(scratch, 'harness')
  copyRelocated(join(NIGHT, 'data'), dataDir, root)
  copyRelocated(join(NIGHT, 'claude'), claudeHome, root)
  copyRelocated(join(NIGHT, 'harness'), harnessHome, root)
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'CanvasForAI', path: root }], activeId: PROJECT }))
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 20, zoom: 0.8 } }))

  const at = (day: string, hhmm: string) => `2026-10-${day}T${hhmm}:00.000Z`
  writeRun(dataDir, BLOCKED_RUN, 'demo-blocks', [
    { at: at('19', '09:00'), kind: 'run-started', by: 'command' },
    { at: at('19', '09:01'), kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
    { at: at('19', '09:02'), kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('19', '09:02'), kind: 'ticket-status', ticket: '02', state: 'claimed' },
    { at: at('19', '09:40'), kind: 'ticket-status', ticket: '01', state: 'blocked', reason: 'Needs the owner', waits: 'an answer on the API key' },
    // Two refusals of the guard, carried over at the end of a turn (worfy-harness-guarantees ticket 10): the later line
    // holds the earlier refusal, and the block lists them by the time of the refusal.
    { at: at('19', '10:05'), kind: 'guard-deny', session: 'orch-1', rule: 'uncommitted-work', tool: 'Bash', command: 'git reset --hard', refusedAt: at('19', '09:58') },
    { at: at('19', '10:05'), kind: 'guard-deny', session: 'orch-1', rule: 'verification-path', tool: 'Write', command: 'Write .github/workflows/ci.yml', refusedAt: at('19', '09:14'), agent: 'impl-01', ticket: 'demo-blocks/01' },
    { at: at('19', '10:20'), kind: 'ticket-status', ticket: '02', state: 'done' },
    { at: at('19', '10:21'), kind: 'wave-finished', wave: 1, tickets: ['01', '02'] },
    { at: at('19', '10:22'), kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['01'] },
  ])
  writeRun(dataDir, CUT_RUN, 'demo-cut-off', [
    { at: at('20', '09:00'), kind: 'run-started', by: 'tool' },
    { at: at('20', '09:01'), kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
    { at: at('20', '09:02'), kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('20', '09:02'), kind: 'ticket-status', ticket: '02', state: 'claimed' },
    { at: at('20', '09:05'), kind: 'background-tasks', tasks: [{ id: 'a1', type: 'local_agent', description: 'Implement ticket 01' }] },
    { at: at('20', '09:30'), kind: 'ticket-status', ticket: '02', state: 'blocked', reason: LONG_REASON, waits: 'the owner' },
    // The Journal ends here: the app quit in the middle of the Run.
    { at: at('20', '09:50'), kind: 'background-tasks', tasks: [{ id: 'a1', type: 'local_agent', description: 'Implement ticket 01' }] },
  ])

  // A Run over a queue of four Epics that waited for its busy Orchestrator first (worfy-autopilot-queue ticket 18):
  // two Waves 1 of two Epics, an Epic passed over for the owner between them.
  writeRun(dataDir, QUEUE_RUN, 'demo-faults', [
    { at: at('18', '09:00'), kind: 'run-started', by: 'command', epics: ['demo-faults', 'demo-retry', 'demo-guide', 'demo-link'] },
    { at: at('18', '09:00'), kind: 'orchestrator-busy', turn: true, queued: 2, tasks: [{ id: 'b1', type: 'local_bash', description: 'pnpm test' }] },
    { at: at('18', '09:20'), kind: 'orchestrator-free' },
    { at: at('18', '09:21'), kind: 'wave-started', wave: 1, tickets: ['01'] },
    { at: at('18', '09:22'), kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('18', '10:00'), kind: 'ticket-status', ticket: '01', state: 'done' },
    { at: at('18', '10:01'), kind: 'wave-finished', wave: 1, tickets: ['01'] },
    { at: at('18', '10:02'), kind: 'epic-finished', outcome: 'done' },
    { at: at('18', '10:02'), epic: 'demo-retry', kind: 'epic-started', index: 2, of: 4 },
    { at: at('18', '10:02'), epic: 'demo-retry', kind: 'epic-finished', outcome: 'waits-owner', tickets: ['03'] },
    { at: at('18', '10:03'), epic: 'demo-guide', kind: 'epic-started', index: 3, of: 4 },
    { at: at('18', '10:04'), epic: 'demo-guide', kind: 'wave-started', wave: 1, tickets: ['01'] },
    { at: at('18', '10:05'), epic: 'demo-guide', kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('18', '10:50'), epic: 'demo-guide', kind: 'ticket-status', ticket: '01', state: 'done' },
    { at: at('18', '10:51'), epic: 'demo-guide', kind: 'wave-finished', wave: 1, tickets: ['01'] },
    { at: at('18', '10:52'), epic: 'demo-guide', kind: 'run-stopped', reason: 'user-stop' },
  ])

  writeRun(dataDir, PLAN_RUN, 'demo-plan', [
    { at: at('21', '09:00'), kind: 'run-started', by: 'tool', mode: 'start-window' },
    {
      at: at('21', '09:00'),
      kind: 'forecast',
      mode: 'start-window',
      waves: 1,
      tickets: 1,
      uncounted: 0,
      samples: 6,
      low: 0.18,
      high: 0.31,
      fit: null,
      week: { utilization: 0.4, resetsAt: at('25', '09:00') },
      durationP90Ms: 3_600_000,
      durationSamples: 6,
      window: { from: 9, to: 17 },
    },
    { at: at('21', '09:00'), kind: 'start-window', reason: 'outside', until: at('21', '09:30'), text: 'Waits for the Start window' },
    { at: at('21', '09:00'), kind: 'waiting-until', until: at('21', '09:30') },
    { at: at('21', '09:30'), kind: 'resumed' },
    { at: at('21', '09:30'), kind: 'wave-started', wave: 1, tickets: ['01'] },
    { at: at('21', '09:31'), kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('21', '10:20'), kind: 'ticket-status', ticket: '01', state: 'done' },
    { at: at('21', '10:21'), kind: 'wave-finished', wave: 1, tickets: ['01'] },
    { at: at('21', '10:22'), kind: 'run-stopped', reason: 'tickets-done', actual: { share: 0.24, waves: 1, counted: 1 } },
  ])

  // The Limits of a Run (worfy-limits-ledger ticket 08): one model response in its Wave's Session and one just like it
  // in a Session outside the Run, both in the 7-day window of limits.json (30 % used, from 2026-10-18 to 2026-10-25).
  // k is U over the weight of both, so the Run's estimate is half of U, 15 %; its actual is 24 %, so 9 % is not counted.
  writeRun(dataDir, LEDGER_RUN, 'demo-ledger', [
    { at: at('20', '12:00'), kind: 'run-started', by: 'command' },
    { at: at('20', '12:01'), kind: 'wave-started', wave: 1, tickets: ['01'], session: LEDGER_SESSION },
    { at: at('20', '12:02'), kind: 'ticket-status', ticket: '01', state: 'claimed' },
    { at: at('20', '12:40'), kind: 'ticket-status', ticket: '01', state: 'done' },
    { at: at('20', '12:41'), kind: 'wave-finished', wave: 1, tickets: ['01'] },
    { at: at('20', '12:42'), kind: 'run-stopped', reason: 'tickets-done', actual: { share: 0.24, waves: 1, counted: 1 } },
  ])
  const transcript = (session: string, day: string, id: string): string =>
    [
      { type: 'user', message: { role: 'user', content: 'Run the Wave' }, timestamp: at(day, '12:05') },
      {
        type: 'assistant',
        timestamp: at(day, '12:10'),
        message: { type: 'message', role: 'assistant', id, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done' }], usage: { input_tokens: 40_000, output_tokens: 2_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
      },
    ]
      .map((entry) => `${JSON.stringify({ sessionId: session, cwd: root, isSidechain: false, ...entry })}\n`)
      .join('')
  const sessions = join(claudeHome, 'projects', projectDirName(root))
  mkdirSync(sessions, { recursive: true })
  writeFileSync(join(sessions, `${LEDGER_SESSION}.jsonl`), transcript(LEDGER_SESSION, '20', 'msg_ledger_run'))
  writeFileSync(join(sessions, `${OUTSIDE_SESSION}.jsonl`), transcript(OUTSIDE_SESSION, '19', 'msg_ledger_outside'))
  const week = { utilization: 0.3, resetsAt: Date.parse(at('25', '00:00')) / 1000, status: 'allowed', receivedAt: Date.parse(at('21', '00:00')), source: 'sdk' }
  writeFileSync(join(dataDir, 'limits.json'), JSON.stringify({ windows: { seven_day: week } }))

  const log = join(scratch, 'gh.jsonl')
  writeFileSync(log, '')
  const env = {
    WORFY_DATA_DIR: dataDir,
    WORFY_CLAUDE_HOME: claudeHome,
    WORFY_HARNESS_HOME: harnessHome,
    // main's clock in this run (src/main/clock.ts): a day the gate still kept the night Run's logs, so the Run
    // history draws the same rows on every day the test runs. The gate keeps them 31 days (gate-logs.ts): on
    // the machine's clock the Run gets rows «gate logs deleted» from 2026-11-18 on (worfy-polish ticket 121).
    WORFY_NOW: '2026-11-10T12:00:00.000Z',
    WORFY_GH: STAND_IN,
    FR_GH_DIR: join(NIGHT, 'gh'),
    FR_GH_LOG: log,
    FR_GH_FAIL: join(scratch, 'gh-fail'),
    FR_GH_ACCOUNT: 'owner',
    FR_GH_TOKEN: 'token',
    // No token of the developer's shell reaches the stand-in, which logs it.
    GH_TOKEN: '',
  }
  return { env }
}

/** Defines the page's hook before the app's scripts run, loads the window again, and waits for the shell. */
async function withHook(launched: LaunchedApp): Promise<void> {
  await launched.app.context().addInitScript(() => {
    ;(globalThis as unknown as { __worfyRunHistory: object }).__worfyRunHistory = {}
  })
  await launched.window.reload()
  await expect(launched.window.getByTestId('app-shell')).toBeVisible()
  await expect.poll(() => launched.window.evaluate(() => typeof (globalThis as unknown as { __worfyRunHistory?: { open?: unknown } }).__worfyRunHistory?.open)).toBe('function')
}

const openHistory = (window: Page, projectId: string, run?: string) =>
  window.evaluate(([project, id]) => (globalThis as unknown as { __worfyRunHistory: { open: (p: string, r?: string) => Promise<void> } }).__worfyRunHistory.open(project as string, id ?? undefined), [projectId, run ?? null] as const)

interface Shown {
  from: number
  to: number
  fit: boolean
}

async function shown(window: Page): Promise<Shown> {
  const timeline = window.getByTestId('run-history-timeline')
  const [from, to, fit] = await Promise.all([timeline.getAttribute('data-from'), timeline.getAttribute('data-to'), timeline.getAttribute('data-fit')])
  return { from: Number(from), to: Number(to), fit: fit === 'true' }
}

/**
 * Every label drawn on the screen: its rectangle crosses no bar of its row but its own (and, for a block's
 * label, its own Ticket's bar), measured in the window. Answers the number of labels checked.
 */
async function expectLabelsClear(window: Page): Promise<number> {
  const found = await window.evaluate(() => {
    // The page's DOM, typed only as far as this check reads it: the e2e project has no DOM library.
    type Box = { left: number; right: number; top: number; bottom: number }
    type El = { dataset: Record<string, string | undefined>; getBoundingClientRect(): Box; querySelectorAll(selector: string): Iterable<El> }
    const doc = (globalThis as unknown as { document: El }).document
    const crossings: string[] = []
    let labels = 0
    for (const row of doc.querySelectorAll('[data-testid="run-history-row"]')) {
      const bars = [...row.querySelectorAll('[data-testid="run-history-bar"]')]
      for (const label of row.querySelectorAll('[data-testid="run-history-label"]')) {
        labels += 1
        const box = label.getBoundingClientRect()
        const over = (label.dataset.over ?? '').split(' ')
        for (const bar of bars) {
          if (bar.dataset.barKey === label.dataset.labelFor || over.includes(bar.dataset.barKey ?? '')) continue
          const other = bar.getBoundingClientRect()
          if (box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top) crossings.push(`${row.dataset.rowId}: ${label.dataset.labelFor} × ${bar.dataset.barKey}`)
        }
      }
    }
    return { crossings, labels }
  })
  expect(found.crossings).toEqual([])
  return found.labels
}

const EVIDENCE = (name: string) => test.info().outputPath(`18-${name}.png`)

/** The screen in both themes, kept with the test's output for the review. */
async function snapshots(window: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await window.getByTestId('run-history').screenshot({ path: EVIDENCE(`${name}-${scheme}`), animations: 'disabled' })
  }
  await window.emulateMedia({ colorScheme: null })
}

test('openRunHistory shows a Run over the whole main area: header, zoom, rows, labels clear of bars, another Run; Esc back to the Canvas', async () => {
  test.setTimeout(ms(180_000))
  const { env } = prepareNight()
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    await withHook(launched)
    await openHistory(window, PROJECT, NIGHT_RUN)

    // The view `history`, over the whole main area instead of the Canvas.
    const view = window.locator('.w-shell__view[data-view="history"]')
    await expect(view).toBeVisible()
    await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeHidden()
    const [area, main] = [await view.boundingBox(), await window.locator('main.w-shell__content').boundingBox()]
    expect(area).toEqual(main)
    await expect(window.getByTestId('run-history-epic')).toHaveText('worfy-pipeline')
    await expect(window.getByTestId('run-history-duration')).toHaveText('4h 48m')
    await expect(window.getByTestId('run-history-reason')).toHaveText('stopped: blocked-tickets')
    await expect(window.getByTestId('run-history-stage-card')).toHaveCount(3)
    // «Where the Limits went» right under the summary «Where the time went».
    const limits = window.getByTestId('run-history-limits')
    await expect(limits).toBeVisible()
    const [summaryBox, limitsBox] = [await window.getByTestId('run-history-summary').boundingBox(), await limits.boundingBox()]
    expect(limitsBox!.y).toBeGreaterThanOrEqual(summaryBox!.y + summaryBox!.height - 1)
    // The keyboard is on the screen at once: the focus is on the Run picker.
    await expect(window.getByTestId('run-history-choose')).toBeFocused()
    // The `Runs` View button is the one pressed (worfy-flight-recorder ticket 28), in the footer by default (worfy-layout ticket 04).
    await expect(window.locator('[data-view-button][aria-pressed="true"]')).toHaveAttribute('data-view-button', 'history')
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'night-run')

    // «Fit» is the whole Run; Ctrl/Cmd + wheel over the axis zooms in around the pointer.
    const whole = await shown(window)
    expect(whole.fit).toBe(true)
    const axis = (await window.getByTestId('run-history-axis').boundingBox())!
    await window.mouse.move(axis.x + axis.width / 2, axis.y + axis.height - 6)
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
    await window.keyboard.down(modifier)
    await window.mouse.wheel(0, -200)
    await window.keyboard.up(modifier)
    await expect.poll(async () => (await shown(window)).fit).toBe(false)
    const zoomed = await shown(window)
    expect(zoomed.to - zoomed.from).toBeLessThan(whole.to - whole.from)
    expect(zoomed.from).toBeGreaterThan(whole.from)
    expect(zoomed.to).toBeLessThan(whole.to)
    // Shift + wheel moves the stretch, its length kept.
    await window.keyboard.down('Shift')
    await window.mouse.wheel(0, 200)
    await window.keyboard.up('Shift')
    await expect.poll(async () => (await shown(window)).from).toBeGreaterThan(zoomed.from)
    const moved = await shown(window)
    expect(moved.to - moved.from).toBeCloseTo(zoomed.to - zoomed.from, -2)
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await window.getByRole('button', { name: 'Fit', exact: true }).click()
    expect(await shown(window)).toEqual(whole)

    // A drag along the mini-map: the stretch from a quarter to a half of the Run.
    const map = (await window.getByTestId('run-history-minimap').boundingBox())!
    await window.mouse.move(map.x + map.width * 0.25, map.y + map.height / 2)
    await window.mouse.down()
    await window.mouse.move(map.x + map.width * 0.4, map.y + map.height / 2, { steps: 4 })
    await window.mouse.move(map.x + map.width * 0.5, map.y + map.height / 2, { steps: 4 })
    await window.mouse.up()
    await expect.poll(async () => (await shown(window)).fit).toBe(false)
    const dragged = await shown(window)
    const length = whole.to - whole.from
    expect((dragged.from - whole.from) / length).toBeCloseTo(0.25, 1)
    expect((dragged.to - whole.from) / length).toBeCloseTo(0.5, 1)
    await window.getByRole('button', { name: 'Fit', exact: true }).click()

    // «Expand all» opens every row, «Collapse» closes the Tickets: their Stages go.
    const rows = window.getByTestId('run-history-row')
    const atFirst = await rows.count()
    await window.getByRole('button', { name: 'Expand all', exact: true }).click()
    await expect.poll(() => rows.count()).toBeGreaterThan(atFirst)
    await expect(window.locator('[data-testid="run-history-row"][data-kind="agent"]').first()).toBeVisible()
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'night-run-expanded')
    // The retry #2 of impl-07, zoomed onto.
    const retry = window.locator('[data-testid="run-history-row"][data-kind="agent"]', { has: window.getByTestId('run-history-retry') }).first()
    await expect(retry.getByTestId('run-history-retry')).toHaveText('#2')
    await retry.locator('.w-fr-row__tree').click()
    const bar = (await retry.getByTestId('run-history-bar').first().boundingBox())!
    await window.mouse.move(bar.x + bar.width / 2, axis.y + axis.height - 6)
    for (let turn = 0; turn < 6; turn += 1) {
      await window.keyboard.down(modifier)
      await window.mouse.wheel(0, -200)
      await window.keyboard.up(modifier)
    }
    await expect(retry.getByTestId('run-history-label')).toHaveText(/^#2 /)
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'retry')
    await window.getByRole('button', { name: 'Fit', exact: true }).click()
    // No hatched «gate logs deleted» rows here: main's clock is WORFY_NOW of prepareNight, a day the gate still
    // kept the night Run's logs. The screen test draws those rows from night-run-view.json, computed past the
    // 31 days (flight-recorder-view.test.tsx).
    await window.getByRole('button', { name: 'Collapse', exact: true }).click()
    await expect(window.locator('[data-testid="run-history-row"][data-kind="stage"]')).toHaveCount(0)
    await expect(window.locator('[data-testid="run-history-row"][data-kind="ticket"]').first().locator('.w-fr-bar--thin').first()).toBeVisible()

    // Another Run of the Project: the one that stopped on a block.
    await window.getByTestId('run-history-choose').selectOption(BLOCKED_RUN)
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-blocks')
    await expect(window.getByTestId('run-history-by')).toHaveText('Started by a command in a chat')
    // The guard's refusals of the Run: the line after the stop reason and the block under the details, by their time.
    await expect(window.getByTestId('run-history-guard-line')).toHaveText('Guard · 2 refused')
    await expect(window.getByTestId('run-history-guard-count')).toHaveText('Guard · 2 refused')
    const refusals = window.getByTestId('run-history-guard-refusal')
    await expect(refusals).toHaveCount(2)
    await expect(refusals.nth(0).locator('td').nth(1)).toHaveText('impl-01 (demo-blocks/01)')
    // A rule of the removed verification paths (worfy-polish 232) in an old Journal: shown by its id.
    await expect(refusals.nth(0).locator('td').nth(2)).toHaveText('verification-path')
    await expect(refusals.nth(0).locator('td').nth(3)).toHaveText('Write .github/workflows/ci.yml')
    await expect(refusals.nth(1).locator('td').nth(1)).toHaveText('Orchestrator')
    await expect(refusals.nth(1).locator('td').nth(3)).toHaveText('git reset --hard')
    const blocked = window.locator('[data-testid="run-history-row"][data-row-id$="demo-blocks/01"]')
    await expect(blocked.getByTestId('run-history-block')).toHaveText('!')
    const reason = blocked.locator('[data-testid="run-history-label"][data-label-for="block-0"]')
    await expect(reason).toHaveText('Needs the owner · Waits: an answer on the API key')
    // The whole text shows: the chip is as wide as its text.
    expect(await reason.evaluate((label) => (label as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (label as unknown as { clientWidth: number }).clientWidth)).toBe(true)
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'block')

    // The Run whose Journal ends without run-stopped: its open spans are cut off; the long reason has no room.
    await window.getByTestId('run-history-choose').selectOption(CUT_RUN)
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-cut-off')
    await expect(window.getByTestId('run-history-reason')).toHaveText('no stop in the Journal')
    await expect(window.locator('.w-fr-bar.is-cut-off').first()).toBeVisible()
    const long = window.locator('[data-testid="run-history-row"][data-row-id$="demo-cut-off/02"]')
    await expect(long.getByTestId('run-history-block')).toHaveAttribute('title', `${LONG_REASON} · Waits: the owner`)
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'cut-off-long-labels')

    // The Run in the Run mode Start window: the header names the mode and sets the forecast beside the actual;
    // its wait for the window is on the Wait lane, named by its cause (worfy-resource-planner ticket 11).
    await window.getByTestId('run-history-choose').selectOption(PLAN_RUN)
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-plan')
    await expect(window.getByTestId('run-history-mode')).toHaveText('Mode Start window')
    await expect(window.getByTestId('run-history-forecast')).toHaveText('Forecast 18–31% · actual 24%')
    await expect(window.getByTestId('run-history-by')).toHaveText('Started by a Session (autopilot_start)')
    const waitBar = window.locator('[data-testid="run-history-bar"][data-span-id="wait:start-window:1"]').first()
    await expect(waitBar).toBeVisible()
    const waitTitle = (await waitBar.getAttribute('title')) ?? ''
    expect(waitTitle.split('\n')[0]).toBe('Start window')
    expect(waitTitle).toContain('start-window: outside')
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'forecast-and-actual')

    // The Run over a queue of Epics (worfy-autopilot-queue ticket 18): the header names three Epics and «+1»; its
    // wait for the busy Orchestrator is on the Wait lane as «Orchestrator busy»; each Wave is named by its Epic.
    await window.getByTestId('run-history-choose').selectOption(QUEUE_RUN)
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-faults → demo-retry → demo-guide +1')
    await expect(window.locator(`[data-testid="run-history-choose"] option[value="${QUEUE_RUN}"]`)).toHaveText(/ · demo-faults → demo-retry → demo-guide \+1$/)
    const busyBar = window.locator('[data-testid="run-history-bar"][data-span-id="wait:orchestrator-busy:1"]').first()
    await expect(busyBar).toBeVisible()
    const busyTitle = (await busyBar.getAttribute('title')) ?? ''
    expect(busyTitle.split('\n')[0]).toBe('Orchestrator busy')
    expect(busyTitle).toContain('orchestrator-busy: turn; 2 queued; pnpm test')
    await expect(window.locator('[data-testid="run-history-row"][data-row-id="wave:1"]')).toContainText('Wave 1 · demo-faults')
    await expect(window.locator('[data-testid="run-history-row"][data-row-id="wave:2"]')).toContainText('Wave 1 · demo-guide')
    await expect(window.locator('[data-testid="run-history-row"][data-row-id="run"] [data-testid="run-history-note"]')).toHaveCount(3)
    expect(await expectLabelsClear(window)).toBeGreaterThan(0)
    await snapshots(window, 'queue-run')

    // The Run with its Orchestrator's transcript and limits.json (worfy-limits-ledger ticket 08): the total with the
    // Journal's actual, «Not counted», and the tabs.
    await window.getByTestId('run-history-choose').selectOption(LEDGER_RUN)
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-ledger')
    await expect(limits.getByTestId('run-history-limits-total')).toHaveText('≈15% of the week by tokens · actual 24% (journal)')
    await expect(limits.getByTestId('run-history-limits-not-counted')).toHaveText('Not counted (journal − estimate) ≈9%')
    await expect(limits.getByRole('heading')).toContainText('week at 30%')
    await expect(limits.getByRole('tab')).toHaveText(['Tickets', 'Roles', 'Rounds', 'Models', 'Cache losses'])
    await expect(limits.getByTestId('run-history-limits-name')).toHaveText(['Orchestrator · demo-ledger'])
    await limits.getByRole('tab', { name: 'Roles' }).click()
    await expect(limits.getByTestId('run-history-limits-eco')).toContainText('Eco mode')
    await limits.getByRole('tab', { name: 'Models' }).click()
    await expect(limits.getByTestId('run-history-limits-name')).toHaveText(['claude-opus-5-5'])
    await snapshots(window, 'limits')

    // Esc: the Canvas again.
    await window.getByTestId('run-history-timeline').click({ position: { x: 5, y: 5 } })
    await window.keyboard.press('Escape')
    await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeVisible()
    await expect(view).toBeHidden()
  } finally {
    await launched.close()
  }
})

test('the Runs View button (in the footer by default) opens the Run history of the active Project, the Canvas button leaves it', async () => {
  test.setTimeout(ms(120_000))
  const { env } = prepareNight()
  const launched = await launchApp({ env })
  try {
    const { window } = launched
    const tabs = window.locator('.w-toolbar [role="group"][aria-label="View"]')
    await expect(tabs.getByRole('button')).toHaveText(['Canvas', 'Session'])
    await expect(tabs.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'true')
    const view = window.locator('.w-shell__view[data-view="history"]')
    await expect(view).toBeHidden()

    // The tab opens the screen at the newest Run of the Project: the Run of the Start window.
    await viewButton(window, 'history').click()
    await expect(view).toBeVisible()
    await expect(window.getByTestId('run-history-epic')).toHaveText('demo-plan')
    await expect(window.getByTestId('run-history-choose')).toHaveValue(PLAN_RUN)
    await expect(viewButton(window, 'history')).toHaveAttribute('aria-pressed', 'true')
    await expect(tabs.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'false')

    // The Canvas tab: the screen closes.
    await tabs.getByRole('button', { name: 'Canvas' }).click()
    await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeVisible()
    await expect(view).toBeHidden()
    await expect(tabs.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'true')
  } finally {
    await launched.close()
  }
})

// ── the live timeline ────────────────────────────────────────────────────────

const DEMO = 'demo-00000018'
const EPIC = 'demo'

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

/** A Project with the Epic `demo` (Ticket 01 ready) in a git repository, and an epic-status that answers it. */
function prepareLive() {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  const repo = join(scratch, 'demo')
  const issues = join(repo, '.scratch', EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# Demo epic\n')
  writeFileSync(join(issues, '01-ticket-1.md'), ['# 01 — Ticket 1', '', 'Type: task', 'Status: open', 'Blocked by: —', '', '## Где в коде', '', '- `src/f1.ts`', ''].join('\n'))
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')
  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(claudeHome, 'epic-status.json')
  const ticket = { epic: EPIC, num: 1, slug: 'ticket-1', title: '01 — Ticket 1', statusRaw: 'open', state: 'open', blockedRaw: '—', blockedNums: [], blockedParsed: true }
  writeFileSync(answer, JSON.stringify({ ref: 'main', epics: [{ epic: EPIC, hasSpec: true, hasMap: false }], tickets: [ticket] }))
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)
  mkdirSync(join(dataDir, DEMO), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: DEMO, name: 'demo', path: repo }], activeId: DEMO }))
  writeFileSync(join(dataDir, DEMO, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 20, zoom: 0.8 } }))
  return { dataDir, env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'orchestrator', WORFY_AGENT_LOG: join(scratch, 'agent.jsonl') } }
}

type Bridge = { invoke(channel: string, input: unknown): Promise<{ ok: boolean; error?: string }> }
const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** Replaces Electron's powerSaveBlocker in main by one that does nothing, so the Run never keeps the Mac awake. */
async function quietPower(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ powerSaveBlocker }) => {
    powerSaveBlocker.start = () => 1
    powerSaveBlocker.stop = () => true
    powerSaveBlocker.isStarted = () => false
  })
}

test('the live timeline: a line appended to the Journal while the screen is open shows on it, and the now line moves on', async () => {
  test.setTimeout(ms(120_000))
  const { dataDir, env } = prepareLive()
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await quietPower(app)
    await withHook(launched)
    // Before the first Run the Project has none to show.
    await openHistory(window, DEMO)
    await expect(window.getByTestId('run-history')).toContainText('This Project has no Autopilot Runs yet.')
    await snapshots(window, 'empty')
    expect(await bridgeCall(window, 'autopilot.start', { projectId: DEMO, epic: EPIC })).toMatchObject({ ok: true })
    const journals = join(dataDir, 'autopilot')
    await expect.poll(() => readdirSync(journals).length).toBe(1)
    const file = join(journals, readdirSync(journals)[0]!)
    const run = readdirSync(journals)[0]!.replace(/\.jsonl$/, '')
    await expect.poll(() => readFileSync(file, 'utf8')).toContain('"wave-started"')

    await openHistory(window, DEMO, run)
    await expect(window.getByTestId('run-history-reason')).toHaveText('running')
    const now = window.getByTestId('run-history-now')
    await expect(now).toBeVisible()
    const before = Number(await now.getAttribute('data-at'))
    await expect(window.locator('[data-testid="run-history-row"][data-kind="wait"]')).toHaveCount(0)

    // The Limits refused a Session: a Wait opens on the Wait lane and stretches to now.
    appendFileSync(file, line({ at: new Date().toISOString(), run, project: DEMO, epic: EPIC, kind: 'limits-hit', window: 'five_hour', resetsAt: null }))
    await expect(window.locator('[data-testid="run-history-row"][data-kind="wait"]')).toHaveCount(1, { timeout: ms(30_000) })
    await expect.poll(async () => Number(await now.getAttribute('data-at')), { timeout: ms(30_000) }).toBeGreaterThan(before)
    await expect(window.locator('[data-testid="run-history-row"][data-kind="wait"]')).toContainText('RUNNING')
    // The fake agent writes no transcript: for work still running that is «not found yet», not «deleted».
    await expect(window.getByTestId('run-history')).toContainText('transcript not found yet')
    await snapshots(window, 'live')

    await window.keyboard.press('Escape')
    await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeVisible()
    expect(await bridgeCall(window, 'autopilot.forceStop', { projectId: DEMO })).toMatchObject({ ok: true })
  } finally {
    await launched.close()
  }
})
