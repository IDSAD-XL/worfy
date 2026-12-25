import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { projectDirName } from '../../src/main/claude-home/registry'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { launchApp, pinWindowClock, viewButton } from './helpers'

// The Work track view (worfy-work-track ticket 09) in the built app: the Runs tab of the toolbar shows Run
// history, the switch shows Work track — the Week by default — a day of its axis opens the Day, the Month
// is cells of days and a cell opens its Day, and Run history still opens from the switch.
//
// The channel `workTrack.read` is a stub in main: its handler is replaced by one that answers made-up work
// for the period asked (several Sessions, a hidden, an archived and a Codex one, Subagents, Autopilot Runs
// with their Waves, gate runs, merged PRs, CI runs, Ticket status changes, transcripts older than 30 days as
// «no data»), so the view is checked apart from the readers of the sources (their contract tests are
// test/contract/work-track-*.test.ts). The screen is kept in both themes with the test's output: the evidence
// of the ticket is chosen from it.
//
// The second test (ticket 10) has one Autopilot Run that is real: its Journal is in the data folder, and the stub
// answers its Run and Wave beside the made-up work. A click on the Wave opens the Span panel, «Open Run» opens
// Run history on that Run; the summary row and the panel are kept in both themes.
//
// The third test (ticket 13) asks the stub for GitHub and git gaps too: the rows of CI runs and status changes
// under the axis are hatched there, a CI run's mark opens its panel, and «Open Run history» of the Command
// palette shows Run history although Work track was the last choice of the Runs tab.
//
// The fourth test (Epic worfy-limits-ledger, ticket 09) leaves the channel `ledger.read` real: fixture transcripts
// of two Sessions, each the Wave Session of a Run of its own Epic, one more Session of no Run, and a limits.json with
// the week at 40%. «Limits by Epic» beside «Hours by Epic» has both Epics and «—», the period's total opens the panel
// «Where the Limits went» with its tabs.
//
// The fifth test (Epic worfy-agent-turn, ticket 10) stubs nothing: the Orchestrator's Session runs on the fake agent
// (permission-interrupt.jsonl: one Bash call that asks, then the turn waits) in «Ask before tools». While its call waits
// for the answer, the Day of Work track, which main follows, has the Orchestrator's lane with that wait hatched and no
// text on the track, and the hatch grows as the window's clock moves on. The fake agent writes no transcript: the
// Session is known by its Node on the Canvas, its wait by worfy's journal of Session states.

const PROJECT = 'CanvasForAI-0e2e0e2e'
const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
let scratch: string

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-work-track-')))
})
test.afterEach(async () => {
  await removeDir(scratch)
})

/** The real Run of the second test: yesterday 03:00–05:00 local, before any made-up work of that day. */
interface RealRun {
  id: string
  epic: string
  start: number
  end: number
}

function prepare(run?: RealRun): Record<string, string> {
  const root = join(scratch, 'CanvasForAI')
  const dataDir = join(scratch, 'data')
  mkdirSync(root, { recursive: true })
  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  if (run !== undefined) {
    const iso = (time: number) => new Date(time).toISOString()
    const events: Record<string, unknown>[] = [
      { at: iso(run.start), kind: 'run-started', by: 'command' },
      { at: iso(run.start + 5 * 60_000), kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
      { at: iso(run.end - 5 * 60_000), kind: 'wave-finished', wave: 1, tickets: ['01', '02'] },
      { at: iso(run.end), kind: 'run-stopped', reason: 'all-tickets-done' },
    ]
    mkdirSync(join(dataDir, 'autopilot'), { recursive: true })
    writeFileSync(join(dataDir, 'autopilot', `${run.id}.jsonl`), events.map((event) => formatJournalLine({ run: run.id, project: PROJECT, epic: run.epic, ...event } as JournalEvent)).join(''))
  }
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: PROJECT, name: 'CanvasForAI', path: root }], activeId: PROJECT }))
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 20, zoom: 0.8 } }))
  return { WORFY_DATA_DIR: dataDir }
}

/**
 * Replaces main's handlers of `workTrack.read` and `workTrack.watch` (followed by nothing) with made-up work for the period asked, the same for the same
 * day whenever it is asked, and the Run `run` with its Wave as the service names them; `holes` adds a stretch
 * of yesterday where GitHub and git did not answer. `pinned`: the stub's now starts at that moment, as the
 * window's clock does (pinWindowClock); the machine's clock otherwise. Runs in main: everything it needs is
 * inside the function.
 */
function stubWorkTrack(app: ElectronApplication, run: RealRun | null = null, holes = false, pinned: number | null = null): Promise<void> {
  return app.evaluate(({ ipcMain }, { real, holes, pinned }) => {
    const MIN = 60_000
    const HOUR = 60 * MIN
    const DAY_MS = 24 * HOUR
    const addDays = (time: number, days: number): number => {
      const date = new Date(time)
      return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
    }
    /** A small seeded generator, so a day's work is the same on every read. */
    const random = (seed: string): (() => number) => {
      let state = 7
      for (const char of seed) state = (state * 31 + char.charCodeAt(0)) | 0
      return () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    }
    const union = (intervals: [number, number][]): number => {
      let total = 0
      let end = -Infinity
      for (const [from, to] of [...intervals].sort((a, b) => a[0] - b[0])) {
        if (to <= end) continue
        total += to - Math.max(from, end)
        end = to
      }
      return total
    }
    const two = (value: number): string => String(value).padStart(2, '0')
    const EPICS = ['worfy-work-track', 'worfy-autopilot-queue', 'worfy-evidence', 'worfy-polish']
    const sessions = [
      { id: 'orch-0001', name: 'Orchestrator', vendor: 'claude', hidden: false, archived: false },
      { id: 'bridge-0002', name: 'Bridge to the PC', vendor: 'claude', hidden: false, archived: false },
      { id: 'docs-0003', name: 'Docs pass', vendor: 'claude', hidden: true, archived: false },
      { id: 'old-0004', name: 'Session 0004 · polish-59', vendor: 'claude', hidden: false, archived: true },
      { id: 'codex-0005', name: 'Codex review', vendor: 'codex', hidden: false, archived: false },
    ]

    const since = Date.now()
    const answer = (input: { projectId: string; period: { kind: 'day' | 'week' | 'month'; start: string } }) => {
      const now = pinned === null ? Date.now() : pinned + Date.now() - since
      // The transcripts of more than 30 days ago are deleted: no turns there, «no data» instead.
      const kept = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate() - 30).getTime()
      const start = Date.parse(input.period.start)
      const first = new Date(start)
      const end = input.period.kind === 'day' ? addDays(start, 1) : input.period.kind === 'week' ? addDays(start, 7) : new Date(first.getFullYear(), first.getMonth() + 1, 1).getTime()
      const facts: Record<string, unknown>[] = []
      const fact = (over: Record<string, unknown> & { start: number; end: number | null }) => {
        if (over.start >= now) return
        const until = over.end === null ? null : Math.min(over.end, now)
        facts.push({ outcome: until === null ? null : 'ok', session: null, ...over, start: new Date(over.start).toISOString(), end: until === null ? null : new Date(until).toISOString() })
      }
      if (real !== null && real.start < end && real.end > start) {
        fact({ id: `run:${real.id}`, kind: 'run', start: real.start, end: real.end, epic: real.epic, source: 'journal', title: `Run · ${real.epic}` })
        fact({ id: `wave:${real.id}:1`, kind: 'wave', start: real.start + 5 * MIN, end: real.end - 5 * MIN, session: 'orch-0001', parent: `run:${real.id}`, epic: real.epic, source: 'journal', title: 'Wave 1 · tickets 01, 02' })
      }
      const days: { start: number; workMs: number; prsMerged: number }[] = []
      for (let day = start; day < end; day = addDays(day, 1)) {
        const key = new Date(day).toDateString()
        const rnd = random(key)
        const epics = [EPICS[Math.floor(rnd() * EPICS.length)]!, EPICS[Math.floor(rnd() * EPICS.length)]!]
        const work: [number, number][] = []
        // The Orchestrator works most of the day; the other Sessions now and then.
        for (const [index, session] of sessions.entries()) {
          if (day < kept || (index > 0 && rnd() > 0.45)) continue
          let at = day + (8 + index * 2 + rnd() * 2) * HOUR
          const stop = day + (index === 0 ? 23 : 12 + index * 2 + rnd() * 3) * HOUR
          let turn = 0
          while (at < stop) {
            const length = (4 + rnd() * 40) * MIN
            const epic = epics[Math.floor(rnd() * epics.length)]!
            const ticket = two(1 + Math.floor(rnd() * 14))
            fact({ id: `turn:${key}:${session.id}:${turn}`, kind: 'turn', start: at, end: at + length, session: session.id, epic, ticket, source: session.vendor === 'codex' ? 'codex' : 'transcript', title: 'Session turn' })
            work.push([at, at + length])
            if (index < 2 && rnd() < 0.5) {
              const name = `${rnd() < 0.6 ? 'impl' : 'verify'}-${ticket}`
              const subStart = at + 2 * MIN
              const subEnd = subStart + (15 + rnd() * 70) * MIN
              fact({ id: `sub:${key}:${session.id}:${turn}`, kind: 'subagent', start: subStart, end: subEnd, session: session.id, epic, ticket, source: 'transcript', title: name, outcome: name.startsWith('verify') && rnd() < 0.25 ? 'rejected' : 'ok' })
              work.push([subStart, subEnd])
            }
            at += length + (10 + rnd() * 50) * MIN
            turn += 1
          }
        }
        // An Autopilot Run on some days, with its Waves.
        if (rnd() < 0.55) {
          const runStart = day + (13 + rnd() * 4) * HOUR
          const runEnd = runStart + (2 + rnd() * 4) * HOUR
          const runId = `run:${key}`
          fact({ id: runId, kind: 'run', start: runStart, end: runEnd, epic: epics[0], source: 'journal', title: `Run ${key.slice(-4)}${two(new Date(day).getDate())} · ${epics[0]}` })
          let waveStart = runStart + 5 * MIN
          for (let wave = 1; waveStart < runEnd - 20 * MIN; wave += 1) {
            const waveEnd = Math.min(runEnd - 5 * MIN, waveStart + (50 + rnd() * 70) * MIN)
            fact({ id: `${runId}:wave:${wave}`, kind: 'wave', start: waveStart, end: waveEnd, parent: runId, source: 'journal', title: `Wave ${wave} · tickets ${two(wave * 2 - 1)}, ${two(wave * 2)}` })
            work.push([waveStart, waveEnd])
            waveStart = waveEnd + 10 * MIN
          }
        }
        // Gate runs and merged PRs.
        const gates = 4 + Math.floor(rnd() * 6)
        for (let gate = 0; gate < gates; gate += 1) {
          const at = day + (9 + rnd() * 14) * HOUR
          fact({ id: `gate:${key}:${gate}`, kind: 'gate', start: at, end: at + (3 + rnd() * 12) * MIN, source: 'gate-log', title: `gate ${rnd() < 0.3 ? 'full' : 'fast'}`, outcome: rnd() < 0.12 ? 'failed' : 'ok' })
        }
        let merged = 0
        const prs = 2 + Math.floor(rnd() * 5)
        for (let pr = 0; pr < prs; pr += 1) {
          const at = day + (9 + rnd() * 14) * HOUR
          if (at >= now) continue
          const number = 1400 + Math.floor((day / DAY_MS) % 100) * 5 + pr
          fact({ id: `pr:${number}`, kind: 'pr', start: at - 3 * HOUR, end: at, epic: epics[0], ticket: two(1 + pr), pr: number, source: 'github', title: `PR #${number}` })
          merged += 1
          // Its CI runs before the merge, the first one red now and then; its Ticket claimed, then done at the merge.
          for (let ci = 0; ci < 2; ci += 1) {
            const ciStart = at - (2.5 - ci) * HOUR
            fact({ id: `ci:${number}:${ci}`, kind: 'ci', start: ciStart, end: ciStart + (8 + rnd() * 10) * MIN, epic: epics[0], ticket: two(1 + pr), pr: number, source: 'github', title: 'ci', outcome: ci === 0 && rnd() < 0.35 ? 'failed' : 'ok' })
          }
          fact({ id: `status:${number}:claimed`, kind: 'ticket-status', start: at - 3.5 * HOUR, end: at - 3.5 * HOUR, epic: epics[0], ticket: two(1 + pr), source: 'git', title: `${two(1 + pr)} open → claimed` })
          fact({ id: `status:${number}:done`, kind: 'ticket-status', start: at + 5 * MIN, end: at + 5 * MIN, epic: epics[0], ticket: two(1 + pr), pr: number, source: 'git', title: `${two(1 + pr)} claimed → done` })
        }
        days.push({ start: day, workMs: union(work.map(([from, to]) => [from, Math.min(to, now)] as [number, number]).filter(([from, to]) => to > from)), prsMerged: merged })
      }
      const gaps = start < kept ? [{ source: 'transcript', start: new Date(start).toISOString(), end: new Date(Math.min(kept, end)).toISOString(), why: 'Transcripts are deleted after 30 days (cleanupPeriodDays of Claude Code).' }] : []
      const yesterday = addDays(new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime(), -1)
      if (holes && yesterday < end && yesterday + DAY_MS > start) {
        gaps.push({ source: 'github', start: new Date(yesterday).toISOString(), end: new Date(yesterday + 7 * HOUR).toISOString(), why: 'GitHub did not answer: error connecting to api.github.com' })
        gaps.push({ source: 'git', start: new Date(yesterday).toISOString(), end: new Date(yesterday + 4 * HOUR).toISOString(), why: 'git did not answer: fatal: not a git repository' })
      }
      const workMs = days.reduce((sum, day) => sum + day.workMs, 0)
      const prsMerged = days.reduce((sum, day) => sum + day.prsMerged, 0)
      const value = {
        projectId: input.projectId,
        period: input.period,
        now: new Date(now).toISOString(),
        facts,
        sessions,
        gaps,
        summary: { workMs, byEpic: EPICS.map((epic) => ({ epic, ms: Math.round(workMs / 4) })), prsMerged, runs: facts.filter((each) => each.kind === 'run').length, gaps: [], gapCount: gaps.length, days },
        loading: [],
      }
      return value
    }
    ipcMain.removeHandler('worfy:workTrack.read')
    ipcMain.handle('worfy:workTrack.read', (_event, input: Parameters<typeof answer>[0]) => ({ ok: true, value: answer(input) }))
    // The view asks with `workTrack.watch` (worfy-agent-turn ticket 10): the same made-up work, and main follows nothing.
    ipcMain.removeHandler('worfy:workTrack.watch')
    ipcMain.handle('worfy:workTrack.watch', (_event, input: Parameters<typeof answer>[0]) => ({ ok: true, value: { view: answer(input), live: false } }))
  }, { real: run, holes, pinned })
}

/** The Runs view in both themes, kept with the test's output as `<ticket>-<name>-<theme>.png`. */
async function snapshots(window: Page, name: string, ticket = '09'): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await window.locator('.w-shell__view[data-view="history"]').screenshot({ path: test.info().outputPath(`${ticket}-${name}-${scheme}.png`), animations: 'disabled' })
  }
  await window.emulateMedia({ colorScheme: null })
}

const pressed = (window: Page, group: string) => window.locator(`[role="group"][aria-label="${group}"] [aria-pressed="true"]`)

/**
 * The moment the first test runs at, in the window and in the stub: noon of the 17th of a month by the local
 * clock (worfy-polish ticket 121). The Month then has the Orchestrator's day cells, and the Month before starts
 * more than 30 days back, so it has its «no data» stretch. On the machine's clock both failed on some days: the
 * Month before starts less than 30 days back on the 1st of May, July, October and December and on the 1st to
 * the 3rd of March, and the Month has no worked day yet on the 1st before the stub's first turn.
 *
 * The third test runs at it too. The stub's CI runs of a day come from a generator seeded by the date, and on some
 * days a CI run of another PR starts before yesterday's first CI run ends: that later mark is drawn over the middle
 * of the first, and the click on the first one never lands (on 9 days of 2026, yesterday the 20th or
 * the 21st of November among them). On the 16th of June the first CI run is alone.
 */
const PINNED = new Date(2026, 5, 17, 12).getTime()

test('Runs → Work track: the Week, a day of it, the Month and a day of it; Run history still opens', async () => {
  const launched = await launchApp({ env: prepare() })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    await stubWorkTrack(app, null, false, PINNED)
    await expect(window.getByTestId('app-shell')).toBeVisible()
    await pinWindowClock(window, PINNED)

    // The Runs tab shows Run history first, with the switch above it.
    await viewButton(window, 'history').click()
    await expect(window.getByTestId('run-history')).toBeVisible()
    await expect(pressed(window, 'Runs view')).toHaveText('Run history')

    // Work track: the Week ending today, the lanes by Session.
    await window.getByRole('button', { name: 'Work track' }).click()
    const track = window.getByTestId('work-track')
    await expect(track).toBeVisible()
    await expect(window.getByTestId('run-history')).toBeHidden()
    await expect(pressed(window, 'Period')).toHaveText('Week')
    await expect(window.getByTestId('work-track-day')).toHaveCount(7)
    await expect(track.locator('[data-lane-id="runs"]')).toBeVisible()
    await expect(track.locator('[data-lane-id="session:orch-0001"]')).toBeVisible()
    await expect(track.locator('[data-lane-id="gate"]')).toBeVisible()
    await expect(window.getByTestId('work-track-span').first()).toBeVisible()
    await snapshots(window, 'week')

    // A day of the axis opens its Day: hours on the axis, the bars of that day.
    const yesterday = window.getByTestId('work-track-day').nth(5)
    const name = (await yesterday.getAttribute('aria-label'))!.replace(/^Open /u, '')
    await yesterday.click()
    await expect(pressed(window, 'Period')).toHaveText('Day')
    await expect(window.getByTestId('work-track-period')).toContainText(name)
    await expect(window.getByTestId('work-track-span').first()).toBeVisible()
    await window.getByRole('button', { name: 'Show the Subagents of Orchestrator' }).click()
    await expect(track.locator('[data-lane-id^="subagent:orch-0001"]').first()).toBeVisible()
    await window.locator('[role="group"][aria-label="Density"]').getByRole('button', { name: 'comfortable' }).click()
    await snapshots(window, 'day')
    await window.locator('[role="group"][aria-label="Density"]').getByRole('button', { name: 'compact' }).click()

    // The Month: cells of days; a cell opens its Day.
    await window.locator('[role="group"][aria-label="Period"]').getByRole('button', { name: 'Month' }).click()
    await expect(pressed(window, 'Period')).toHaveText('Month')
    await expect(window.getByTestId('work-track-month-day').first()).toBeVisible()
    await expect(window.getByTestId('work-track-span')).toHaveCount(0)
    const cell = track.locator('[data-lane-id="session:orch-0001"] [data-testid="work-track-day-cell"]').first()
    await expect(cell).toBeVisible()
    await snapshots(window, 'month')

    // The Month before reaches past the 30 days of the transcripts: «no data», hatched, with its reason.
    await window.getByRole('button', { name: 'Earlier' }).click()
    const gap = track.locator('[data-lane-id="session:orch-0001"] [data-testid="work-track-gap"]')
    await expect(gap).toBeVisible()
    await expect(gap).toHaveAttribute('title', /^No data · Claude Code transcripts\nTranscripts are deleted after 30 days/u)
    await snapshots(window, 'month-before')
    await window.getByRole('button', { name: 'Later' }).click()
    await expect(cell).toBeVisible()
    const day = await cell.getAttribute('data-day')
    await cell.click()
    await expect(pressed(window, 'Period')).toHaveText('Day')
    await expect(window.getByTestId('work-track-period')).toContainText(` ${day} `)

    // Run history is still there, one switch away.
    await window.getByRole('button', { name: 'Run history' }).click()
    await expect(window.getByTestId('run-history')).toBeVisible()
    await expect(window.getByTestId('run-history')).toContainText('This Project has no Autopilot Runs yet.')
    await expect(track).toBeHidden()
  } finally {
    await launched.close()
  }
})

test('Work track: the summary of the period; a Wave of a Run → its panel → «Open Run» → Run history of that Run', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const start = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 3).getTime()
  const run: RealRun = { id: makeRunId(new Date(start), 'a10b10'), epic: 'worfy-work-track', start, end: start + 2 * 3_600_000 }
  const launched = await launchApp({ env: prepare(run) })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    await stubWorkTrack(app, run)
    await expect(window.getByTestId('app-shell')).toBeVisible()

    await viewButton(window, 'history').click()
    await window.getByRole('button', { name: 'Work track' }).click()
    const track = window.getByTestId('work-track')
    await expect(track).toBeVisible()

    // The summary of the Week: hours by Epic and the four numbers.
    const summary = window.getByTestId('work-track-summary')
    await expect(summary).toBeVisible()
    await expect(summary.getByTestId('work-track-epic-hours')).toHaveCount(4)
    await expect(summary.getByTestId('work-track-total')).toHaveText(/^\d+\.\d h$/u)
    await expect(summary.getByTestId('work-track-runs')).not.toHaveText('0')

    // Yesterday's Day, the Wave of the Run: the panel says what it is and where it comes from.
    await window.getByTestId('work-track-day').nth(5).click()
    await expect(window.getByTestId('work-track-span').first()).toBeVisible()
    await expect(window.getByTestId('work-track-panel')).toHaveCount(0)
    await track.locator(`[data-span-id="wave:${run.id}:1"]`).click()
    const panel = window.getByTestId('work-track-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading')).toHaveText('Wave 1 · tickets 01, 02')
    await expect(panel.getByTestId('work-track-panel-source')).toContainText('Source: Run journals.')
    await expect(panel.getByRole('button', { name: 'Open PR' })).toBeDisabled()
    await snapshots(window, 'panel', '10')
    await window.emulateMedia({ colorScheme: 'light' })
    await summary.screenshot({ path: test.info().outputPath('10-summary-light.png'), animations: 'disabled' })
    await window.emulateMedia({ colorScheme: 'dark' })
    await summary.screenshot({ path: test.info().outputPath('10-summary-dark.png'), animations: 'disabled' })
    await window.emulateMedia({ colorScheme: null })

    // Esc closes the panel and leaves the Runs tab on screen; the Wave opens it again.
    await window.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(track).toBeVisible()
    await track.locator(`[data-span-id="wave:${run.id}:1"]`).click()

    // «Open Run»: Run history on that Run, read from its Journal.
    await panel.getByRole('button', { name: 'Open Run' }).click()
    await expect(window.getByTestId('run-history')).toBeVisible()
    await expect(track).toBeHidden()
    await expect(window.getByTestId('run-history-choose')).toHaveAttribute('data-value', run.id)
    await expect(window.getByTestId('run-history-epic')).toHaveText(run.epic)
  } finally {
    await launched.close()
  }
})

test('Work track: CI runs and Ticket status changes under the axis, GitHub and git gaps hatched; a CI run → its panel; «Open Run history» of the palette after Work track → Run history (ticket 13)', async () => {
  const launched = await launchApp({ env: prepare() })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    await stubWorkTrack(app, null, true, PINNED)
    await expect(window.getByTestId('app-shell')).toBeVisible()
    await pinWindowClock(window, PINNED)

    await viewButton(window, 'history').click()
    await window.getByRole('button', { name: 'Work track' }).click()
    const track = window.getByTestId('work-track')
    await expect(track).toBeVisible()

    // The Week: the rows of CI runs and of status changes under the axis, each with its marks.
    const ciRow = track.locator('[data-testid="work-track-mark-row"][data-row-id="ci"]')
    const statusRow = track.locator('[data-testid="work-track-mark-row"][data-row-id="ticket-status"]')
    await expect(ciRow).toContainText('CI runs')
    await expect(statusRow).toContainText('Ticket status')
    await expect(ciRow.getByTestId('work-track-ci').first()).toBeVisible()
    await expect(statusRow.getByTestId('work-track-status').first()).toBeVisible()
    // Yesterday's stretch where GitHub and git did not answer: hatched on their rows, with the source and why.
    await expect(ciRow.getByTestId('work-track-gap')).toHaveAttribute('title', /^No data · GitHub\nGitHub did not answer/u)
    await expect(statusRow.getByTestId('work-track-gap')).toHaveAttribute('title', /^No data · git log of the Ticket files\ngit did not answer/u)
    await snapshots(window, 'marks-week', '13')

    // Yesterday's Day: a CI run's mark opens its panel.
    await window.getByTestId('work-track-day').nth(5).click()
    await expect(pressed(window, 'Period')).toHaveText('Day')
    await expect(ciRow.getByTestId('work-track-gap')).toBeVisible()
    await expect(statusRow.getByTestId('work-track-gap')).toBeVisible()
    await ciRow.getByTestId('work-track-ci').first().click()
    const panel = window.getByTestId('work-track-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading')).toHaveText('ci')
    await expect(panel.getByTestId('work-track-panel-what')).toHaveText('CI run')
    await expect(panel.getByTestId('work-track-panel-source')).toContainText('Source: GitHub.')
    await snapshots(window, 'marks-day', '13')
    await window.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // The Month has no marks.
    await window.locator('[role="group"][aria-label="Period"]').getByRole('button', { name: 'Month' }).click()
    await expect(window.getByTestId('work-track-month-day').first()).toBeVisible()
    await expect(track.getByTestId('work-track-marks')).toHaveCount(0)

    // Work track was the last choice of the Runs tab; the palette's «Open Run history» shows Run history all the same.
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Open Run history')
    await expect(window.getByTestId('palette-option').first()).toContainText('Open Run history')
    await window.keyboard.press('Enter')
    await expect(window.getByTestId('run-history')).toBeVisible()
    await expect(track).toBeHidden()
    await expect(pressed(window, 'Runs view')).toHaveText('Run history')
  } finally {
    await launched.close()
  }
})

/** A Run of the ledger's test: one Wave, sent to `session`, from 5 minutes after the start to 5 minutes before the end. */
interface LedgerRun extends RealRun {
  session: string
}

function ledgerJournal(dataDir: string, run: LedgerRun): void {
  const iso = (time: number) => new Date(time).toISOString()
  const events: Record<string, unknown>[] = [
    { at: iso(run.start), kind: 'run-started', by: 'command' },
    { at: iso(run.start + 5 * 60_000), kind: 'wave-started', wave: 1, tickets: ['01'], session: run.session },
    { at: iso(run.end - 5 * 60_000), kind: 'wave-finished', wave: 1, tickets: ['01'] },
    { at: iso(run.end), kind: 'run-stopped', reason: 'all-tickets-done' },
  ]
  mkdirSync(join(dataDir, 'autopilot'), { recursive: true })
  writeFileSync(join(dataDir, 'autopilot', `${run.id}.jsonl`), events.map((event) => formatJournalLine({ run: run.id, project: PROJECT, epic: run.epic, ...event } as JournalEvent)).join(''))
}

/**
 * The transcript of a Session of the Project in the Claude home: a prompt at `start`, then `responses` model responses
 * 10 minutes apart, each reading `cached` tokens from the prompt cache. Only numbers and a word of text.
 */
function ledgerTranscript(claudeHome: string, root: string, session: string, start: number, responses: number, cached: number): void {
  const at = (time: number) => new Date(time).toISOString()
  const lines: Record<string, unknown>[] = [{ type: 'user', sessionId: session, cwd: root, timestamp: at(start), isSidechain: false, message: { role: 'user', content: 'go on' } }]
  for (let index = 1; index <= responses; index += 1) {
    const usage = { input_tokens: 50, output_tokens: 2_000, cache_read_input_tokens: cached, cache_creation_input_tokens: 4_000, cache_creation: { ephemeral_5m_input_tokens: 4_000, ephemeral_1h_input_tokens: 0 } }
    const message = { type: 'message', role: 'assistant', id: `msg-${session.slice(0, 4)}-${index}`, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'done' }], usage }
    lines.push({ type: 'assistant', sessionId: session, cwd: root, timestamp: at(start + index * 10 * 60_000), isSidechain: false, requestId: `req-${session.slice(0, 4)}-${index}`, message })
  }
  const folder = join(claudeHome, 'projects', projectDirName(root))
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, `${session}.jsonl`), lines.map((line) => `${JSON.stringify(line)}\n`).join(''))
}

test('Work track: «Limits by Epic» from fixture transcripts of two Epics and limits.json; its total → «Where the Limits went» (worfy-limits-ledger ticket 09)', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const hour = (at: number) => new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), at).getTime()
  const alpha: LedgerRun = { id: makeRunId(new Date(hour(3)), 'a10b11'), epic: 'worfy-alpha', start: hour(3), end: hour(5), session: 'aaaa0001-0000-4000-8000-00000000000a' }
  const beta: LedgerRun = { id: makeRunId(new Date(hour(6)), 'a10b12'), epic: 'worfy-beta', start: hour(6), end: hour(8), session: 'bbbb0002-0000-4000-8000-00000000000b' }
  const loose = 'cccc0003-0000-4000-8000-00000000000c'
  const env = prepare()
  const dataDir = env.WORFY_DATA_DIR!
  ledgerJournal(dataDir, alpha)
  ledgerJournal(dataDir, beta)
  // The week is at 40% and resets in 3 days: the window began 4 days ago, before every response of the test.
  const now = Date.now()
  writeFileSync(join(dataDir, 'limits.json'), JSON.stringify({ windows: { seven_day: { utilization: 0.4, resetsAt: Math.floor((now + 3 * 86_400_000) / 1000), status: null, receivedAt: now - 60_000, source: 'usage' } } }))

  const launched = await launchApp({ env })
  try {
    const { window, app, claudeHome } = launched
    // The Project's root as the app has it: prepare() names it so.
    const root = join(scratch, 'CanvasForAI')
    // worfy-alpha's Wave Session answers six times, worfy-beta's three times, a Session of no Run twice.
    ledgerTranscript(claudeHome, root, alpha.session, alpha.start + 5 * 60_000, 6, 100_000)
    ledgerTranscript(claudeHome, root, beta.session, beta.start + 5 * 60_000, 3, 100_000)
    ledgerTranscript(claudeHome, root, loose, hour(10), 2, 100_000)

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    await stubWorkTrack(app)
    await expect(window.getByTestId('app-shell')).toBeVisible()
    await viewButton(window, 'history').click()
    await window.getByRole('button', { name: 'Work track' }).click()
    await expect(window.getByTestId('work-track')).toBeVisible()

    // Beside «Hours by Epic»: both Epics, the heavier first, and the Session of no Run as «—» last.
    const summary = window.getByTestId('work-track-summary')
    await expect(summary.getByTestId('work-track-epic-hours').first()).toBeVisible()
    const limits = summary.getByTestId('work-track-limits')
    await expect(limits.getByRole('heading')).toHaveText('Limits by Epic · estimate from tokens')
    const epics = limits.getByTestId('work-track-epic-limits')
    await expect(epics).toHaveCount(3)
    await expect(epics.nth(0)).toHaveText(/^worfy-alpha≈\d/u)
    await expect(epics.nth(1)).toHaveText(/^worfy-beta≈\d/u)
    await expect(epics.nth(2)).toHaveText(/^—≈\d/u)
    // Every response of the window is this Project's and in this Week: the Week took all of the 40%.
    const total = limits.getByTestId('work-track-limits-total')
    await expect(total).toHaveText(/^≈40%of the week · cache losses ≈/u)

    // The total opens the period's panel with its tabs.
    await total.click()
    const panel = window.getByTestId('work-track-limits-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByTestId('work-track-limits-title')).toContainText("Where the Limits went · ")
    await expect(panel.getByTestId('work-track-limits-title')).toContainText("estimate from tokens at this window's rate (week at 40%)")
    await expect(panel.getByRole('tab')).toHaveText(['Tickets', 'Roles', 'Rounds', 'Models', 'Vendors', 'Cache losses'])
    await expect(panel.getByTestId('work-track-limits-row').first()).toBeVisible()
    await snapshots(window, 'limits', 'll-09')
    await panel.getByRole('tab', { name: 'Vendors' }).click()
    await expect(panel.getByTestId('work-track-limits-row')).toHaveCount(1)
    await expect(panel.getByTestId('work-track-limits-row').first()).toContainText('Claude Code')
    await panel.getByRole('tab', { name: 'Roles' }).click()
    await expect(panel.getByTestId('work-track-limits-eco')).toContainText('Eco mode')

    // Esc closes the panel and leaves Work track on screen.
    await window.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(window.getByTestId('work-track')).toBeVisible()
  } finally {
    await launched.close()
  }
})

test('Work track Day live: a Session on the fake agent waits for permission — its lane comes hatched, and the hatch grows (worfy-agent-turn ticket 10)', async () => {
  const project = 'alpha-0e2e0a10'
  const root = join(scratch, 'alpha')
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  mkdirSync(root, { recursive: true })
  mkdirSync(claudeHome, { recursive: true })
  mkdirSync(join(dataDir, project), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: project, name: 'alpha', path: root }], activeId: project }))
  const launched = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'permission-interrupt' } })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 1000))
    // The window's clock runs as the machine's, and the test can move it on.
    await pinWindowClock(window, Date.now())

    // The Orchestrator's Session asks before tools; its first call waits for the answer.
    const node = window.getByTestId('orchestrator-node')
    await expect(node.getByTestId('orchestrator-state')).toHaveText('idle')
    await node.locator('.w-orchestrator__header').dblclick()
    const session = window.locator('.w-shell__view[data-view="session"]').getByTestId('session-view')
    await expect(session.getByTestId('session-state')).toHaveText('idle')
    await session.getByTestId('picker-permissions').click()
    await window.getByTestId('picker-permissions-list').getByRole('option', { name: 'Ask before tools' }).click()
    await expect(session.getByTestId('picker-permissions')).toHaveAttribute('data-value', 'default')
    const field = session.getByRole('textbox', { name: 'Message Orchestrator' })
    await field.fill('clean up')
    await field.press('Enter')
    await expect(session.getByTestId('permission-card')).toHaveAttribute('data-resolution', 'open')

    // The Day of Work track: main follows it, and the Orchestrator's lane has the wait hatched, with no text.
    await viewButton(window, 'history').click()
    await window.getByRole('button', { name: 'Work track' }).click()
    await window.locator('[role="group"][aria-label="Period"]').getByRole('button', { name: 'Day' }).click()
    await expect(pressed(window, 'Period')).toHaveText('Day')
    const lane = window.locator('[data-testid="work-track-lane"][data-lane-title="Orchestrator"]')
    const wait = lane.getByTestId('work-track-wait')
    await expect(wait).toHaveCount(1)
    await expect(wait).toHaveAttribute('title', /^Waits for you · permission\n.+ – now · /u)
    await expect(lane.locator('.w-wt-track')).toHaveText('')
    await expect(window.getByTestId('work-track-now')).toBeVisible()
    await snapshots(window, 'live-day', 'agent-turn-10')

    // A minute later the open wait reaches the new «now»: it grows on the lane with no new answer of main.
    /** The width of the hatch, in percent of the Day, as its style sets it. */
    const width = async (): Promise<number> => Number(/width:\s*([\d.]+)%/u.exec((await wait.getAttribute('style')) ?? '')?.[1] ?? Number.NaN)
    const before = await width()
    await window.clock.fastForward(60_000)
    await expect.poll(width).toBeGreaterThan(before)
  } finally {
    await launched.close()
  }
})
