import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { AUTOPILOT_RUNNING_HINT } from '../../src/main/actions/launch'
import { openRun } from '../../src/main/autopilot/journal'
import { SELF_PROJECT_MESSAGE, STOP_TEXT } from '../../src/main/autopilot/run'
import { budgetStopText, localDayStart, nextLocalDayStart } from '../../src/shared/autopilot/budget'
import { RESUME_MARGIN_MS } from '../../src/shared/autopilot/resume-at'
import { defaultProjectSettings } from '../../src/shared/projects/action-templates'
import { hourText, nextWindowStart, windowWaitText } from '../../src/shared/autopilot/run-mode'
import { autopilotStatusLine } from '../../src/shared/ipc/autopilot'
import { launchApp, repoRoot } from './helpers'
import { catScript } from '../harness-node'
import { ms } from '../time-scale'
import { startAutopilot } from './autopilot-start'

// The hints' phrase (DISPLAY_STAYS_ON in src/renderer/canvas/actions/AutopilotAction.tsx), written
// out: the renderer module is not loaded into the Playwright process.
const DISPLAY_STAYS_ON = 'The display stays on until the run ends'

// Autopilot on an Epic frame (worfy-daily tickets 04, 05 and 32, ADR-0024, ADR-0034: the run's
// keep-awake is one 'prevent-display-sleep' blocker, and the hints say so) in the built app on the fake
// agent, which records every message it gets (WORFY_AGENT_LOG) and never calls the model. The first
// test plays `orchestrator`: its first turn holds until it is interrupted, so the run stays in Wave 1
// until the test stops it. The second plays `autopilot-limits`, whose Wave turn the Limits refuse,
// so the run waits for their reset. Electron's powerSaveBlocker is replaced in main before the run
// starts, so the test never keeps the Mac awake; the replacement records what the run asked for.
//
// The Project is a git repository in a temporary folder with the Epic `demo`: 01 and 02 ready, 03
// after both. A second Project points at this worktree, worfy's own repository: on this
// development build Autopilot refuses it.

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

/** Every file under `dir` with its bytes (base64), by path; for "nothing was written there". */
function files(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    out[path.slice(dir.length + 1)] = readFileSync(path).toString('base64')
  }
  return out
}

const PROJECT = 'demo-000000a4'
const SELF = 'worfy-5e1f0000'
const EPIC = 'demo'

type Bridge = { invoke(channel: string, input?: unknown): Promise<{ ok: boolean; value?: unknown; error?: string }> }

let scratch: string

function git(cwd: string, ...args: string[]): string {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], { cwd, env, encoding: 'utf8' }).trim()
}

const TICKETS = [
  { num: 1, blocked: [] as number[] },
  { num: 2, blocked: [] as number[] },
  { num: 3, blocked: [1, 2] },
]
const nn = (num: number): string => String(num).padStart(2, '0')

function ticketFile({ num, blocked }: (typeof TICKETS)[number]): string {
  const blockers = blocked.length ? blocked.map(nn).join(', ') : '—'
  return [`# ${nn(num)} — Ticket ${num}`, '', 'Type: task', 'Status: open', `Blocked by: ${blockers}`, '', '## Где в коде', '', `- \`src/f${num}.ts\``, ''].join('\n')
}

/** The messages the fake agent got, in order. */
function messages(log: string): string[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; text?: string })
    .filter((call) => call.kind === 'message')
    .map((call) => call.text ?? '')
}

/** The kinds of the lines of the only run journal in the data folder. */
function journalKinds(dataDir: string): string[] {
  const dir = join(dataDir, 'autopilot')
  if (!existsSync(dir)) return []
  const files = readdirSync(dir)
  if (files.length !== 1) return [`${files.length} journals`]
  return readFileSync(join(dir, files[0]!), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const event = JSON.parse(line) as { kind: string; reason?: string; wave?: number }
      return [event.kind, event.wave ?? event.reason].filter((part) => part !== undefined).join(' ')
    })
}

const bridgeCall = (window: Page, channel: string, input?: unknown) =>
  window.evaluate(([name, value]) => (globalThis as unknown as { worfy: Bridge }).worfy.invoke(name as string, value), [channel, input] as const)

/** The Epic frame's header in both themes, kept with the test's output for the F-SPEC review. */
async function snapshots(window: Page, header: Locator, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await header.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`) })
  }
  await window.emulateMedia({ colorScheme: null })
}

/**
 * The Epic frame's header with the open "⋯" menu under it (the menu lives in document.body, out of
 * the header), in both themes, kept with the test's output for the F-SPEC review.
 */
async function menuSnapshots(window: Page, header: Locator, name: string): Promise<void> {
  const menu = window.getByRole('menu')
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    const [a, b] = [(await header.boundingBox())!, (await menu.boundingBox())!]
    const x = Math.min(a.x, b.x) - 8
    const y = Math.min(a.y, b.y) - 8
    const clip = { x, y, width: Math.max(a.x + a.width, b.x + b.width) + 8 - x, height: Math.max(a.y + a.height, b.y + b.height) + 8 - y }
    await window.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`), clip })
  }
  await window.emulateMedia({ colorScheme: null })
}

/** Chooses Force stop under "⋯" of the frame (worfy-week ticket 18). */
async function forceStop(window: Page, frame: Locator): Promise<void> {
  await frame.getByTestId('action-autopilot-more').click()
  await window.getByTestId('action-force-stop-autopilot').click()
}

type Box = { x: number; y: number; width: number; height: number }

const intersects = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/**
 * The status line lies inside the Epic's header and over nothing: not over the header's buttons or
 * the Epic's title, and not over the Orchestrator Node, which this layout places over the frame.
 */
async function expectStatusClear(window: Page, header: Locator, status: Locator): Promise<void> {
  const line = (await status.boundingBox())!
  const room = (await header.boundingBox())!
  expect(line.y, 'the status line starts inside the header').toBeGreaterThanOrEqual(room.y)
  expect(line.y + line.height, 'the status line ends inside the header').toBeLessThanOrEqual(room.y + room.height)
  const others: [string, Locator][] = [
    ['the Orchestrator Node', window.getByTestId('orchestrator-node')],
    ['the Epic title', header.locator('h2')],
    ...(await header.locator('button').all()).map((button, i): [string, Locator] => [`header button ${i}`, button]),
  ]
  for (const [name, locator] of others) {
    const box = await locator.boundingBox()
    if (box !== null) expect(intersects(line, box), `the status line is clear of ${name}`).toBe(false)
  }
}

/**
 * The Project in a temporary folder: a git repository with the Epic, an epic-status that answers its
 * Tickets, and worfy's data folder with the Project (and worfy's own repository as a second one).
 */
function prepare() {
  const dataDir = join(scratch, 'data')
  const claudeHome = join(scratch, 'claude-home')
  const log = join(scratch, 'agent.jsonl')
  const repo = join(scratch, 'demo')

  const issues = join(repo, '.scratch', EPIC, 'issues')
  mkdirSync(issues, { recursive: true })
  writeFileSync(join(repo, '.scratch', EPIC, 'spec.md'), '# Demo epic\n')
  for (const ticket of TICKETS) writeFileSync(join(issues, `${nn(ticket.num)}-ticket-${ticket.num}.md`), ticketFile(ticket))
  git(repo, 'init', '-q')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'init')

  mkdirSync(join(claudeHome, 'bin'), { recursive: true })
  const answer = join(claudeHome, 'epic-status.json')
  writeFileSync(
    answer,
    JSON.stringify({
      ref: 'main',
      epics: [{ epic: EPIC, hasSpec: true, hasMap: false }],
      tickets: TICKETS.map(({ num, blocked }) => ({
        epic: EPIC,
        num,
        slug: `ticket-${num}`,
        title: `${nn(num)} — Ticket ${num}`,
        statusRaw: 'open',
        state: 'open',
        blockedRaw: blocked.length ? blocked.map(nn).join(', ') : '—',
        blockedNums: blocked,
        blockedParsed: true,
      })),
    }),
  )
  writeFileSync(join(claudeHome, 'bin', 'epic-status'), catScript(answer))
  chmodSync(join(claudeHome, 'bin', 'epic-status'), 0o755)

  mkdirSync(join(dataDir, PROJECT), { recursive: true })
  writeFileSync(
    join(dataDir, 'projects.json'),
    JSON.stringify({
      projects: [
        { id: PROJECT, name: 'demo', path: repo },
        { id: SELF, name: 'worfy', path: repoRoot },
      ],
      activeId: PROJECT,
    }),
  )
  writeFileSync(join(dataDir, PROJECT, 'layout.json'), JSON.stringify({ nodes: [], viewport: { x: 20, y: 20, zoom: 0.8 } }))

  return { dataDir, claudeHome, log, repo, statusBefore: git(repo, 'status', '--porcelain'), claudeHomeBefore: files(claudeHome) }
}

/** Replaces Electron's powerSaveBlocker in main by one that records the calls, so the test never keeps the Mac awake; answers the reader of the record. */
async function recordPower(app: ElectronApplication): Promise<() => Promise<string[]>> {
  await app.evaluate(({ powerSaveBlocker }) => {
    const calls: string[] = []
    const started = new Set<number>()
    let next = 100
    ;(globalThis as unknown as { power: string[] }).power = calls
    powerSaveBlocker.start = (type) => {
      next += 1
      started.add(next)
      calls.push(`start ${type}`)
      return next
    }
    powerSaveBlocker.stop = (id) => {
      started.delete(id)
      calls.push('stop')
      return true
    }
    powerSaveBlocker.isStarted = (id) => started.has(id)
  })
  return () => app.evaluate(() => [...(globalThis as unknown as { power: string[] }).power])
}

test.beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-e2e-autopilot-')))
})

test.afterEach(async () => {
  await removeDir(scratch)
})

test('Autopilot on an Epic: starts Wave 1, shows its state, refuses Run wave meanwhile, and stops on Stop', async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  // `orchestrator` with the Wave's turn held until the test releases it (wait_release "turn"), not
  // until an interrupt: the graceful Stop (worfy-week ticket 18) lets the turn end by itself.
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  const fixture = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'orchestrator.jsonl'), 'utf8').split('\n').filter(Boolean)
  const held = fixture.map((line) => (line.includes('"wait_interrupt"') ? '{"fake":"wait_release","name":"turn"}' : line))
  writeFileSync(join(scripts, 'autopilot-graceful.jsonl'), `${held.join('\n')}\n`)
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-graceful', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const autopilot = frame.getByTestId('action-autopilot')
    const stop = frame.getByTestId('action-stop-autopilot')
    const status = frame.getByTestId('autopilot-status')
    const runWave = frame.getByTestId('action-run-wave')
    await expect(autopilot).toBeVisible()
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    // Before a run: active, no status line.
    await expect(autopilot).toHaveAttribute('aria-disabled', 'false')
    await expect(autopilot).toHaveText('Autopilot')
    // The hint ends with the Run mode and the Epic forecast (worfy-resource-planner ticket 06): the
    // default mode with nothing chosen and the budget off, no past Waves here, and no usage known.
    await expect(autopilot).toHaveAttribute(
      'title',
      `Run the Waves of ${EPIC} one after another, without a person. ${DISPLAY_STAYS_ON}. Mode: Fastest (Settings → Autopilot). This Epic: 2 Waves, 3 Tickets left. Not enough data for a forecast: fewer than 5 past Waves with fresh Limits. Used now: unknown`,
    )
    await expect(status).toHaveCount(0)
    await snapshots(window, header, 'autopilot-idle')

    // On worfy's own repository this development build refuses, with the reason.
    const self = await bridgeCall(window, 'autopilot.start', { projectId: SELF, epic: 'worfy-daily' })
    expect(self).toEqual({ ok: false, error: `autopilot.start failed: ${SELF_PROJECT_MESSAGE}` })

    // Start: Wave 1 goes to the Orchestrator, now unattended.
    await startAutopilot(autopilot)
    await expect(status).toHaveText('Wave 1 · running')
    await expect(status).toHaveAttribute('title', `Wave 1 · running. ${DISPLAY_STAYS_ON}`)
    await expectStatusClear(window, header, status)
    await expect(stop).toHaveText('Stop autopilot')
    await expect(autopilot).toHaveCount(0)
    await expect.poll(() => messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await snapshots(window, header, 'autopilot-running')

    // A second start, and "Run wave" by hand, are refused while the run goes on.
    const twice = await bridgeCall(window, 'autopilot.start', { projectId: PROJECT, epic: EPIC })
    expect(twice).toMatchObject({ ok: false, error: expect.stringContaining('Autopilot is already running') as unknown as string })
    await runWave.click()
    await expect(runWave).toHaveAttribute('data-error', AUTOPILOT_RUNNING_HINT)
    expect(messages(log)).toHaveLength(1)

    // "⋯" right of Stop opens the menu with Force stop, focused; Esc closes it and gives the focus back.
    const more = frame.getByTestId('action-autopilot-more')
    await expect(more).toHaveAttribute('aria-label', `More Autopilot actions for ${EPIC}`)
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.click()
    const menu = window.getByRole('menu', { name: `Autopilot over ${EPIC}` })
    await expect(menu).toBeVisible()
    await expect(window.getByTestId('action-force-stop-autopilot')).toBeFocused()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    // The menu sits under "⋯", its right edge on the button's.
    const [moreBox, menuBox] = [(await more.boundingBox())!, (await menu.boundingBox())!]
    expect(menuBox.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height)
    expect(Math.abs(menuBox.x + menuBox.width - (moreBox.x + moreBox.width))).toBeLessThanOrEqual(1)
    await menuSnapshots(window, header, 'autopilot-menu')
    await window.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(more).toBeFocused()

    // Stop is graceful (worfy-week ticket 18): the run takes no new Ticket and tells the
    // Orchestrator so; STOP_TEXT waits behind the Wave's running turn. Nothing is interrupted.
    await expect(stop).toHaveAttribute('title', `Stop Autopilot over ${EPIC}: takes no new Tickets; the Tickets in work finish (merge or blocked)`)
    await stop.click()
    await expect(stop).toHaveText('Stopping…')
    await expect(stop).toHaveAttribute('aria-disabled', 'true')
    await expect(stop).toHaveAttribute('title', `Autopilot over ${EPIC} is stopping: no new Tickets; it waits for the Tickets in work. Force stop is under ⋯`)
    await expect(status).toHaveText('stopping')
    await expect(more).toBeVisible()
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'run-stopping 1'])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await expectStatusClear(window, header, status)
    await snapshots(window, header, 'autopilot-stopping')
    // The Wave's turn ends by itself: STOP_TEXT goes as the next turn, and its end ends the run.
    await app.evaluate(() => (globalThis as unknown as { worfyFakeRelease: (name: string) => void }).worfyFakeRelease('turn'))
    await expect(status).toHaveText('stopped: user stop')
    await expect(status).toHaveAttribute('title', 'stopped: user stop')
    await expect(autopilot).toHaveText('Autopilot')
    // Nothing to force any more: "⋯" keeps Run all accepted (worfy-autopilot-queue ticket 17) and Run history
    // (worfy-flight-recorder ticket 20).
    await more.click()
    await expect(window.getByRole('menuitem')).toHaveText(['Run all accepted', 'Run history'])
    await window.keyboard.press('Escape')
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`, STOP_TEXT])
    expect(journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'run-stopping 1', 'run-stopped user-stop'])
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    await expectStatusClear(window, header, status)
    await snapshots(window, header, 'autopilot-stopped')

    // worfy wrote nothing into the repository, and nothing into the Claude home the run read.
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

/** The run id of the run journal that is not among `known`, the one a new run wrote. */
function newJournal(dataDir: string, known: readonly string[]): string {
  const runs = readdirSync(join(dataDir, 'autopilot')).map((name) => name.replace(/\.jsonl$/, '')).filter((run) => !known.includes(run))
  if (runs.length !== 1) throw new Error(`expected one new journal, found ${runs.length}`)
  return runs[0]!
}

/** A part of the window in both themes as evidence of worfy-flight-recorder ticket 20, kept with the test's output. */
async function evidence(window: Page, target: Locator, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await target.screenshot({ path: test.info().outputPath(`20-${name}-${scheme}.png`) })
  }
  await window.emulateMedia({ colorScheme: null })
}

/**
 * The contrast of the text of `target` with the first opaque background under it (WCAG 2), in the
 * theme on screen; a translucent background is left out, which only makes the number lower.
 */
async function contrast(target: Locator): Promise<number> {
  // The page's own types: this project compiles the e2e tests without the DOM library.
  type Styled = { parentElement: Styled | null }
  return target.evaluate((element: Styled) => {
    const style = (each: Styled) => (globalThis as unknown as { getComputedStyle(of: Styled): { color: string; backgroundColor: string } }).getComputedStyle(each)
    const rgb = (value: string): [number, number, number, number] => {
      const parts = value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1]
    }
    const luminance = ([r, g, b]: [number, number, number, number]): number => {
      const channel = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
    }
    let back: Styled | null = element
    let fill = rgb('rgba(0, 0, 0, 0)')
    while (back !== null) {
      fill = rgb(style(back).backgroundColor)
      if (fill[3] === 1) break
      back = back.parentElement
    }
    const [a, b] = [luminance(rgb(style(element).color)), luminance(fill)]
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  })
}

/** The Run history screen is on, at `run`; Esc takes the window back to the Canvas. */
async function expectHistoryAt(window: Page, run: string): Promise<void> {
  await expect(window.getByTestId('run-history')).toBeVisible()
  await expect(window.getByTestId('run-history-choose')).toHaveAttribute('data-value', run)
  await expect(window.getByTestId('run-history-epic')).toHaveText(EPIC)
  await window.keyboard.press('Escape')
  await expect(window.getByTestId('run-history')).toBeHidden()
}

test('the stop of a Run: a toast with its count that stays; "Open history", "History" by the status line, "Run history" under "⋯" and "Open Run history" in the palette open Run history of the active Project (worfy-flight-recorder ticket 20)', async () => {
  const { dataDir, claudeHome, log } = prepare()
  // `orchestrator` with the Wave's turn held until the test releases it, as in the graceful Stop above.
  // The next run's Session reads the script again: by then it is `orchestrator` as it is, whose first
  // turn holds until Force stop interrupts it; its third turn holds the same way, should the run keep
  // the Session.
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  const script = join(scripts, 'autopilot-graceful.jsonl')
  const fixture = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'orchestrator.jsonl'), 'utf8').split('\n').filter(Boolean)
  const interruptible = fixture.toSpliced(fixture.findIndex((line) => line.includes('msg_orch_3')) + 1, 0, '{"fake":"wait_interrupt"}')
  const held = fixture.map((line) => (line.includes('"wait_interrupt"') ? '{"fake":"wait_release","name":"turn"}' : line))
  writeFileSync(script, `${held.join('\n')}\n`)
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-graceful', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await recordPower(app)
    // The window's timers from here on run on a clock the test can move; time still flows by itself.
    await window.clock.install()

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    const history = frame.getByTestId('autopilot-history')
    const more = frame.getByTestId('action-autopilot-more')
    const toast = window.getByTestId('run-stopped-toast')
    await expect(frame.getByTestId('action-autopilot')).toHaveAttribute('aria-disabled', 'false')

    // The Run: Wave 1 (01, 02) goes; while its turn holds, 01 is done and 02 blocked; Stop, and the turn ends.
    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText('Wave 1 · running')
    const run = newJournal(dataDir, [])
    await expect(history).toHaveCount(0)
    const answer = join(claudeHome, 'epic-status.json')
    const statuses = JSON.parse(readFileSync(answer, 'utf8')) as { tickets: { num: number; state: string; statusRaw: string }[] }
    const setState = (num: number, state: string) => {
      for (const ticket of statuses.tickets) if (ticket.num === num) Object.assign(ticket, { state, statusRaw: state })
      writeFileSync(answer, JSON.stringify(statuses))
    }
    setState(1, 'done')
    setState(2, 'blocked')
    await frame.getByTestId('action-stop-autopilot').click()
    await expect(status).toHaveText('stopping')
    await app.evaluate(() => (globalThis as unknown as { worfyFakeRelease: (name: string) => void }).worfyFakeRelease('turn'))
    await expect(status).toHaveText('stopped: user stop')

    // The toast: the reason, the Wave's Tickets done and blocked at the stop, the duration; "Open history".
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-kind', 'action')
    await expect(toast.locator('.w-toast__text')).toHaveText(/^Run stopped: user-stop · 1 done, 1 blocked · \d+ (s|min)$/)
    await expect(toast.getByRole('button', { name: 'Open history' })).toBeVisible()
    // A minute later it is still there: it has no time of its own.
    await window.clock.fastForward('01:00')
    await expect(toast).toBeVisible()
    await evidence(window, toast, 'toast')
    for (const scheme of ['light', 'dark'] as const) {
      await window.emulateMedia({ colorScheme: scheme })
      expect(await contrast(toast.locator('.w-toast__text')), `toast text, ${scheme}`).toBeGreaterThanOrEqual(4.5)
      expect(await contrast(toast.getByRole('button', { name: 'Open history' })), `Open history, ${scheme}`).toBeGreaterThanOrEqual(4.5)
      expect(await contrast(history), `History, ${scheme}`).toBeGreaterThanOrEqual(4.5)
    }
    await window.emulateMedia({ colorScheme: null })

    // Another Project in the window: the toast is the demo Project's and does not show there, and the
    // palette's Run history is that Project's own (none).
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Switch to project worfy')
    await window.keyboard.press('Enter')
    const subtitle = window.locator('.w-toolbar__subtitle')
    await expect(subtitle).toHaveAttribute('title', /^worfy · /)
    await expect(toast).toHaveCount(0)
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Open Run history')
    await expect(window.getByTestId('palette-option').first()).toContainText('Open Run history')
    await evidence(window, window.getByTestId('command-palette'), 'palette')
    await window.keyboard.press('Enter')
    await expect(window.getByTestId('run-history')).toContainText('This Project has no Autopilot Runs yet.')
    await window.keyboard.press('Escape')
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Switch to project demo')
    await window.keyboard.press('Enter')
    await expect(subtitle).toHaveAttribute('title', /^demo · /)
    await expect(toast).toBeVisible()

    // "Open history": the screen at this Run; the toast closes.
    await toast.getByRole('button', { name: 'Open history' }).click()
    await expectHistoryAt(window, run)
    await expect(toast).toHaveCount(0)

    // "History" right of the status line goes to the same Run.
    await expect(history).toHaveText('History')
    await expectStatusClear(window, header, status)
    await evidence(window, header, 'status-history')
    await history.click()
    await expectHistoryAt(window, run)

    // "Run history" under "⋯", with no run going: the screen with the Runs of this Epic. "Run all accepted" stands
    // before it with no run (worfy-autopilot-queue ticket 17).
    await more.click()
    await expect(window.getByRole('menuitem')).toHaveText(['Run all accepted', 'Run history'])
    await menuSnapshots(window, header, '20-menu')
    await window.getByTestId('action-run-history').click()
    await expect(window.getByTestId('run-history')).toContainText(`Epic filter: ${EPIC}`)
    await expectHistoryAt(window, run)

    // "Open Run history" in the palette: the newest Run of the active Project.
    await window.keyboard.press('ControlOrMeta+k')
    await window.getByTestId('palette-input').fill('Open Run history')
    await window.keyboard.press('Enter')
    await expectHistoryAt(window, run)

    // The next run, over 02 open again: "History" goes with its start; its own stop has a toast of its own.
    setState(2, 'open')
    writeFileSync(script, `${interruptible.join('\n')}\n`)
    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText('Wave 1 · running')
    await expect(history).toHaveCount(0)
    const next = newJournal(dataDir, [run])
    await forceStop(window, frame)
    await expect(status).toHaveText('stopped: user force stop')
    await expect(toast).toHaveCount(1)
    await expect(toast.locator('.w-toast__text')).toHaveText(/^Run stopped: user-force-stop · 0 done, 0 blocked · \d+ (s|min)$/)
    // A newer Run of another Epic in the history: the newest Run is not this one, so "Open history" and
    // "History" open the Run they name, not the newest.
    const later = await openRun({ project: PROJECT, epic: 'other' }, { env: { WORFY_DATA_DIR: dataDir }, now: () => new Date(Date.now() + 3_600_000) })
    await later.append({ kind: 'run-stopped', reason: 'user-stop' })
    await toast.getByRole('button', { name: 'Open history' }).click()
    await window.getByTestId('run-history-choose').click()
    await expect(window.getByTestId('run-history-choose-list').getByRole('option')).toHaveCount(3)
    await window.keyboard.press('Escape')
    await expect(window.getByTestId('run-history-choose-list')).toBeHidden()
    await expectHistoryAt(window, next)
    await history.click()
    await expectHistoryAt(window, next)
  } finally {
    await launched.close()
  }
})

test('Autopilot waits for the Limits after a refusal: the status line says until when; Stop waits for the reset, Force stop cancels the wait', async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  // The fake agent's script refuses the Wave's turn by the Limits, with a reset two hours from now
  // (the fixture's reset time is a fixed one in the past).
  const reset = Math.floor(Date.now() / 1000) + 2 * 3600
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  const fixture = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'autopilot-limits.jsonl'), 'utf8')
  const lines = fixture.split('\n').filter(Boolean).map((line) => {
    const value = JSON.parse(line) as { type?: string; rate_limit_info?: { status?: string; resetsAt?: number } }
    if (value.type === 'rate_limit_event' && value.rate_limit_info?.status === 'rejected') value.rate_limit_info.resetsAt = reset
    return JSON.stringify(value)
  })
  writeFileSync(join(scripts, 'autopilot-limits.jsonl'), `${lines.join('\n')}\n`)

  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-limits', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    const stop = frame.getByTestId('action-stop-autopilot')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    const resumesAt = reset * 1000 + RESUME_MARGIN_MS
    const line = autopilotStatusLine({ status: 'waiting', wave: 1, reason: null, resumesAt })
    expect(line).toMatch(/^waiting for limits · resumes \d{2}:\d{2}$/)
    await expect(status).toHaveText(line!)
    await expect(status).toHaveAttribute('title', `${line!}. ${DISPLAY_STAYS_ON}`)
    await expect(status).toHaveAttribute('data-status', 'waiting')
    // The line is shown whole: the time is not cut off.
    expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    // ...and covers nothing: it stays in the header, clear of its buttons and of the Orchestrator Node.
    await expectStatusClear(window, header, status)
    // Still a run: Stop is offered, keep-awake is held, and the Orchestrator got only the Wave.
    await expect(stop).toHaveText('Stop autopilot')
    expect(await power()).toEqual(['start prevent-display-sleep'])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    expect(journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'limits-hit', 'waiting-until'])
    await snapshots(window, header, 'autopilot-waiting')

    // Stop during the wait is graceful (worfy-week ticket 18): the run keeps waiting, now stopping;
    // nothing goes before the reset, when STOP_TEXT would go with the continuation.
    await stop.click()
    await expect(stop).toHaveText('Stopping…')
    await expect(status).toHaveText(line!)
    await expect(status).toHaveAttribute('data-status', 'waiting')
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'limits-hit', 'waiting-until', 'run-stopping 1'])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await snapshots(window, header, 'autopilot-waiting-stopping')
    // Force stop does not wait for the reset: the wait is cancelled, no continuation goes out.
    await forceStop(window, frame)
    await expect(status).toHaveText('stopped: user force stop')
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    await expect
      .poll(() => journalKinds(dataDir))
      .toEqual(['run-started', 'forecast', 'wave-started 1', 'limits-hit', 'waiting-until', 'run-stopping 1', 'run-stopped user-force-stop', 'orchestrator-returned'])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    // worfy wrote nothing into the repository, and nothing into the Claude home the run read.
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test('Autopilot with Auto-continue on waits to retry after an API 500: the status line says which retry and when; Force stop cancels the wait (worfy-retry ticket 04)', async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  // Auto-continue on for the Project, as the Modes menu writes it. The first pause is about a
  // minute: the test is over long before it.
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ autoContinue: { [PROJECT]: true } }))
  const scripts = join(repoRoot, 'test', 'fixtures', 'agent-scripts')
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-retry-500', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText(/^API error · retry 1\/5 · \d{2}:\d{2}$/)
    await expect(status).toHaveAttribute('data-status', 'waiting')
    const line = (await status.textContent())!
    await expect(status).toHaveAttribute('title', `${line}. ${DISPLAY_STAYS_ON}`)
    // The line is shown whole and covers nothing.
    expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expectStatusClear(window, header, status)
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'turn-retry'])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await snapshots(window, header, 'autopilot-retry-waiting')

    // Force stop cancels the wait: no continuation goes out.
    await forceStop(window, frame)
    await expect(status).toHaveText('stopped: user force stop')
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'turn-retry', 'run-stopped user-force-stop', 'orchestrator-returned'])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test("Autopilot keeps the daily budget of the Limits: today's share used before Wave 1, the status line and its tooltip say why and until when; Stop ends the wait at once", async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  writeFileSync(join(scripts, 'autopilot-limits.jsonl'), readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'autopilot-limits.jsonl')))
  // The budget on, the default 15 % kept. An earlier run of today began at 30 % of the week, and
  // the week stands at 40 % now: 10 % used today against a share of (1 − 0.15 − 0.30) / 7 days.
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ autopilotBudget: { enabled: true } }))
  const now = Date.now()
  const earlier = Math.max(localDayStart(now), now - 60_000)
  const weekReset = now + 6.5 * 86_400_000
  const journalEnv = { WORFY_DATA_DIR: dataDir }
  const before = await openRun({ project: PROJECT, epic: EPIC }, { env: journalEnv, now: () => new Date(earlier) })
  const reading = (utilization: number, at: number) => ({ utilization, receivedAt: new Date(at).toISOString(), resetsAt: new Date(weekReset).toISOString() })
  await before.append({ kind: 'wave-started', wave: 1, tickets: ['01'], limits: { five_hour: null, seven_day: reading(0.3, earlier) } })
  await before.append({ kind: 'run-stopped', reason: 'user-stop' })
  writeFileSync(
    join(dataDir, 'limits.json'),
    JSON.stringify({ windows: { seven_day: { utilization: 0.4, resetsAt: Math.floor(weekReset / 1000), status: null, receivedAt: now, source: 'usage' } } }),
  )
  const journals = (): string[] => readdirSync(join(dataDir, 'autopilot')).filter((name) => name !== `${before.run}.jsonl`)
  /** The kinds of the lines of this test's run (not the earlier one), with the reason of run-stopped. */
  const kinds = (): string[] => {
    const [file] = journals()
    if (file === undefined) return []
    return readFileSync(join(dataDir, 'autopilot', file), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { kind: string; reason?: string })
      .map((event) => [event.kind, event.reason].filter((part) => part !== undefined).join(' '))
  }

  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-limits', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    const until = nextLocalDayStart(now)
    const line = autopilotStatusLine({ status: 'waiting', wave: 1, reason: null, resumesAt: until, waitingFor: 'daily-share' })
    expect(line).toMatch(/^today's share used · resumes \d{2}:\d{2}$/)
    await expect(status).toHaveText(line!)
    await expect(status).toHaveAttribute('data-status', 'waiting')
    // The tooltip says why in a sentence, with the same time.
    await expect(status).toHaveAttribute('title', budgetStopText('daily-share', until))
    expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expectStatusClear(window, header, status)
    // No Wave went: the Orchestrator got no message, and the journal says why the run waits.
    await expect.poll(kinds).toEqual(['run-started', 'forecast', 'budget-stop', 'waiting-until'])
    expect(messages(log)).toEqual([])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await snapshots(window, header, 'autopilot-budget-waiting')

    // Stop during the budget wait does not wait for the next day: one run-stopped, user-stop.
    await frame.getByTestId('action-stop-autopilot').click()
    await expect(status).toHaveText('stopped: user stop')
    await expect.poll(kinds).toContain('run-stopped user-stop')
    expect(kinds().slice(0, 6)).toEqual(['run-started', 'forecast', 'budget-stop', 'waiting-until', 'run-stopping user-stop', 'run-stopped user-stop'])
    expect(kinds().filter((kind) => kind.startsWith('run-stopped'))).toEqual(['run-stopped user-stop'])
    expect(journals()).toHaveLength(1)
    expect(messages(log)).toEqual([])
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

/** What the fake agent was asked besides messages: here, a close() while background tasks lived. */
function closes(log: string): unknown[] {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string })
    .filter((call) => call.kind === 'close')
}

test('Autopilot in the Run mode Start window: outside the window the status line and its tooltip say until when, the journal says why; Stop ends the wait at once (worfy-resource-planner ticket 05)', async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  writeFileSync(join(scripts, 'autopilot-limits.jsonl'), readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'autopilot-limits.jsonl')))
  // The default mode is Start window, with a window of four hours that opens in two: the button starts in it.
  const now = Date.now()
  const from = (new Date(now).getHours() + 2) % 24
  const window_ = { from, to: (from + 4) % 24 }
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ autopilotRun: { mode: 'start-window', windowFrom: window_.from, windowTo: window_.to } }))
  /** The kinds of the lines of the run, with the reason of start-window and run-stopped. */
  const kinds = (): string[] => {
    const [file] = readdirSync(join(dataDir, 'autopilot'))
    if (file === undefined) return []
    return readFileSync(join(dataDir, 'autopilot', file), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { kind: string; reason?: string; mode?: string })
      .map((event) => [event.kind, event.reason ?? event.mode].filter((part) => part !== undefined).join(' '))
  }

  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-limits', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    const until = nextWindowStart(now, window_)
    const line = autopilotStatusLine({ status: 'waiting', wave: 0, reason: null, resumesAt: until, waitingFor: 'start-window', windowReason: 'outside' })
    expect(line).toBe(`outside start window · resumes ${hourText(from)}`)
    await expect(status).toHaveText(line!)
    await expect(status).toHaveAttribute('data-status', 'waiting')
    // The tooltip says why in a sentence: the window and the time the run goes on.
    await expect(status).toHaveAttribute('title', windowWaitText({ reason: 'outside', window: window_, until }))
    expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expectStatusClear(window, header, status)
    // No Wave went: the Orchestrator got no message, and the journal says why the run waits.
    await expect.poll(kinds).toEqual(['run-started start-window', 'forecast start-window', 'start-window outside', 'waiting-until'])
    // Both lines name the window's next start, by the test's clock.
    const [file] = readdirSync(join(dataDir, 'autopilot'))
    const lines = readFileSync(join(dataDir, 'autopilot', file!), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { kind: string; until?: string })
    expect(lines.filter((line) => line.until !== undefined).map((line) => [line.kind, line.until])).toEqual([
      ['start-window', new Date(until).toISOString()],
      ['waiting-until', new Date(until).toISOString()],
    ])
    expect(messages(log)).toEqual([])
    expect(await power()).toEqual(['start prevent-display-sleep'])
    await snapshots(window, header, 'autopilot-start-window-waiting')

    // Stop during the wait for the window ends the run at once: one run-stopped, user-stop.
    await frame.getByTestId('action-stop-autopilot').click()
    await expect(status).toHaveText('stopped: user stop')
    await expect.poll(kinds).toContain('run-stopped user-stop')
    expect(kinds()).toEqual(['run-started start-window', 'forecast start-window', 'start-window outside', 'waiting-until', 'run-stopping user-stop', 'run-stopped user-stop'])
    expect(messages(log)).toEqual([])
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test('the hint of Autopilot: the Epic forecast of five past Waves, with the recommendation in Budget-aware, the warning in Fastest and the window line in Start window (worfy-resource-planner ticket 06)', async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  // Five past Waves of one Ticket, an hour each, each 10 % of the week with fresh numbers at both ends.
  const now = Date.now()
  const weekReset = now + 3 * 86_400_000 + 30 * 60_000
  let clock = now - 20 * 3_600_000
  const past = await openRun({ project: PROJECT, epic: EPIC }, { env: { WORFY_DATA_DIR: dataDir }, now: () => new Date(clock) })
  const reading = (utilization: number) => ({ five_hour: null, seven_day: { utilization, receivedAt: new Date(clock).toISOString(), resetsAt: new Date(weekReset).toISOString() } })
  for (let wave = 1; wave <= 5; wave += 1) {
    await past.append({ kind: 'wave-started', wave, tickets: ['01'], limits: reading((wave - 1) / 10) })
    clock += 3_600_000
    await past.append({ kind: 'wave-finished', wave, tickets: ['01'], limits: reading(wave / 10) })
    clock += 3_600_000
  }
  await past.append({ kind: 'run-stopped', reason: 'user-stop' })
  // The week stands at 75 % now, the number fresh; no 5-hour window (the owner's subscription has none).
  writeFileSync(
    join(dataDir, 'limits.json'),
    JSON.stringify({ windows: { seven_day: { utilization: 0.75, resetsAt: Math.floor(weekReset / 1000), status: null, receivedAt: now, source: 'usage' } } }),
  )
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ autopilotRun: { mode: 'budget-aware' } }))
  const journalsBefore = readdirSync(join(dataDir, 'autopilot'))

  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const autopilot = frame.getByTestId('action-autopilot')
    await expect(autopilot).toHaveAttribute('aria-disabled', 'false')
    // Left: Wave 1 of 01 and 02, Wave 2 of 03; 10 % a Ticket by the samples, 30 % in all.
    const head = `Run the Waves of ${EPIC} one after another, without a person. ${DISPLAY_STAYS_ON}`
    const forecast = 'This Epic: 2 Waves, 3 Tickets left, usually about 30% of the week. Used now: 75%, resets in 3 d 0 h'

    // Budget-aware: 1 − 15 % − 75 % = 10 % free, under the 20 % of Wave 1.
    await expect(autopilot).toHaveAttribute('title', `${head}. Mode: Budget-aware (Settings → Autopilot). ${forecast}. Recommended: no Wave now, all 2 after the reset`)
    await snapshots(window, header, 'autopilot-forecast-budget-aware')

    // Fastest: 25 % free to the full week, Wave 1 fits, both do not.
    expect(await bridgeCall(window, 'appSettings.set', { autopilotRun: { mode: 'fastest' } })).toMatchObject({ ok: true })
    await expect(autopilot).toHaveAttribute('title', `${head}. Mode: Fastest (Settings → Autopilot). ${forecast}. Only 1 of 2 Waves fits before the reset: then the run waits for the Limits`)

    // Start window, the budget off: the warning, then the window and the p90 of the Waves' hour.
    expect(await bridgeCall(window, 'appSettings.set', { autopilotRun: { mode: 'start-window' } })).toMatchObject({ ok: true })
    await expect(autopilot).toHaveAttribute(
      'title',
      `${head}. Mode: Start window (Settings → Autopilot). ${forecast}. Only 1 of 2 Waves fits before the reset: then the run waits for the Limits. Start window 23:00–07:00: a Wave usually takes up to 1 h 0 min`,
    )

    // Showing the forecast starts nothing and writes nothing: no run, no journal, no message.
    expect(readdirSync(join(dataDir, 'autopilot'))).toEqual(journalsBefore)
    expect(messages(log)).toEqual([])
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test("the hint of Autopilot on a Project whose Orchestrator runs on Codex: the forecast of Codex's past Waves over Codex's live weekly window, marked wide, not Claude's week (worfy-multi-vendor ticket 38)", async () => {
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  writeFileSync(join(dataDir, PROJECT, 'settings.json'), JSON.stringify({ ...defaultProjectSettings('plugin'), defaultVendor: 'codex' }))
  const now = Date.now()
  const weekReset = now + 3 * 86_400_000 + 30 * 60_000
  // Codex Plus as the fake answers the app's poll: the 5-hour window at 12 %, the weekly one at 40 % (no account
  // name, no id: the fake's snapshot of account/rateLimits/read only).
  const scripts = mkdtempSync(join(scratch, 'codex-scripts-'))
  const plus = { limitId: 'codex', limitName: null, planType: 'plus', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: Math.floor((now + 2 * 3_600_000) / 1000) }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Math.floor(weekReset / 1000) } }
  const accountPlus = readFileSync(join(repoRoot, 'test', 'fixtures', 'codex-scripts', 'account-plus.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const step = JSON.parse(line) as { expect: string; result?: unknown }
      return JSON.stringify(step.expect === 'account/rateLimits/read' ? { ...step, result: { rateLimits: plus } } : step)
    })
  writeFileSync(join(scripts, 'account-plus-now.jsonl'), `${accountPlus.join('\n')}\n`)
  const codexHome = join(scratch, 'codex-home')
  mkdirSync(codexHome, { recursive: true })
  // Five past Waves on Codex of one Ticket, an hour each, each 10 % of the weekly window with fresh numbers at both ends.
  let clock = now - 20 * 3_600_000
  const past = await openRun({ project: PROJECT, epic: EPIC, vendor: 'codex' }, { env: { WORFY_DATA_DIR: dataDir }, now: () => new Date(clock) })
  const windows = (week: number) => ({
    windows: [
      { vendor: 'codex', id: 'primary', label: '5h', usedPercent: 10, windowMinutes: 300, resetsAt: new Date(clock + 3_600_000 * 2).toISOString(), receivedAt: new Date(clock).toISOString(), state: 'ok' as const, source: 'read' },
      { vendor: 'codex', id: 'secondary', label: 'weekly', usedPercent: week, windowMinutes: 10080, resetsAt: new Date(weekReset).toISOString(), receivedAt: new Date(clock).toISOString(), state: 'ok' as const, source: 'read' },
    ],
  })
  for (let wave = 1; wave <= 5; wave += 1) {
    await past.append({ kind: 'wave-started', wave, tickets: ['01'], limits: windows(wave * 10 - 10) })
    clock += 3_600_000
    await past.append({ kind: 'wave-finished', wave, tickets: ['01'], limits: windows(wave * 10) })
    clock += 3_600_000
  }
  await past.append({ kind: 'run-stopped', reason: 'user-stop' })
  // Claude's week at 75 %: a hint by Claude's window would say "Used now: 75%" and that no Wave fits.
  writeFileSync(
    join(dataDir, 'limits.json'),
    JSON.stringify({ windows: { seven_day: { utilization: 0.75, resetsAt: Math.floor(weekReset / 1000), status: null, receivedAt: now, source: 'usage' } } }),
  )
  writeFileSync(join(dataDir, 'app-settings.json'), JSON.stringify({ autopilotRun: { mode: 'budget-aware' } }))
  const journalsBefore = readdirSync(join(dataDir, 'autopilot'))

  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_LOG: log, CODEX_HOME: codexHome, WORFY_CODEX_SCRIPT: 'account-plus-now', WORFY_CODEX_SCRIPTS: scripts }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const autopilot = frame.getByTestId('action-autopilot')
    await expect(autopilot).toHaveAttribute('aria-disabled', 'false')
    const head = `Run the Waves of ${EPIC} one after another, without a person. ${DISPLAY_STAYS_ON}`
    // Left: Wave 1 of 01 and 02, Wave 2 of 03; 10 % a Ticket by Codex's samples, 30 % in all.
    const forecast = 'This Epic: 2 Waves, 3 Tickets left, usually about 30% of the week. The range is wide: this Vendor reports its Limits in whole percents only. Used now: 40%, resets in 3 d 0 h'
    // Budget-aware: 1 − 15 % − 40 % = 45 % free, both Waves (20 % and 10 %) fit.
    await expect(autopilot).toHaveAttribute('title', `${head}. Mode: Budget-aware (Settings → Autopilot). ${forecast}. All 2 Waves fit before the reset without the reserve`, { timeout: ms(20_000) })
    await snapshots(window, header, '38-autopilot-forecast-codex')

    // Showing the forecast starts nothing and writes nothing: no run, no journal, no message.
    expect(readdirSync(join(dataDir, 'autopilot'))).toEqual(journalsBefore)
    expect(messages(log)).toEqual([])
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test('Autopilot waits for the background tasks of the Wave; Force stop kills them with the Orchestrator\'s process and gives the Orchestrator back at once', async () => {
  // The fake agent plays autopilot-background: the Wave's turn starts two background tasks and ends
  // while the Tickets are open, as /epic-wave does (worfy-daily ticket 29, ADR-0029). The test lets
  // each task end with globalThis.worfyFakeRelease in main (src/main/agent/fake-query.ts).
  const { dataDir, claudeHome, log, repo, statusBefore, claudeHomeBefore } = prepare()
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'autopilot-background', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)

    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    const stop = frame.getByTestId('action-stop-autopilot')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    // The Wave's turn ends with two tasks alive: the run waits, and says so.
    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText('Wave 1 · 2 background tasks')
    await expect(status).toHaveAttribute('data-status', 'running')
    expect(await status.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expectStatusClear(window, header, status)
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'background-tasks', 'background-tasks'])
    await snapshots(window, header, 'autopilot-background-tasks')

    // Force stop with live tasks (worfy-week tickets 17, 18): no release of the tasks is needed.
    // Closing the unattended Session's process kills both, and the Orchestrator is a person's Session again.
    await expect(stop).toHaveText('Stop autopilot')
    await forceStop(window, frame)
    await expect(status).toHaveText('stopped: user force stop')
    await expect.poll(() => journalKinds(dataDir)).toEqual([
      'run-started',
      'forecast',
      'wave-started 1',
      'background-tasks',
      'background-tasks',
      'run-stopped user-force-stop',
      'tasks-killed user-force-stop',
      'orchestrator-returned',
    ])
    expect(await power()).toEqual(['start prevent-display-sleep', 'stop'])
    expect(closes(log)).toMatchObject([{ kind: 'close', backgroundTasks: ['task_impl_0001', 'task_impl_0002'] }])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    await snapshots(window, header, 'autopilot-stopped-tasks')

    // Nothing waits to be given back: a new run is taken at once.
    const again = await bridgeCall(window, 'autopilot.start', { projectId: PROJECT, epic: EPIC })
    expect(again).toMatchObject({ ok: true, value: { status: 'running' } })
    await expect(status).toHaveText(/^Wave 1/)

    // The chip of a Ticket the run holds back for a background task (worfy-polish ticket 511), at the end of the test: the
    // state is made here, with a revision past main's (when main says it: test/contract/autopilot-boundary-wait.test.ts).
    const now = (await bridgeCall(window, 'autopilot.state', { projectId: PROJECT })).value as { revision: number }
    const name = 'Run the e2e suite and write what it says about the checkout page'
    await app.evaluate(
      ({ BrowserWindow }, payload) => {
        for (const each of BrowserWindow.getAllWindows()) each.webContents.send('worfy:autopilot.changed', payload)
      },
      { ...now, revision: now.revision + 1_000, held: { tickets: [1], tasks: [{ id: 't1', type: 'shell', description: name }] } },
    )
    const held = frame.getByTestId('autopilot-held')
    await expect(held).toHaveText(`Ticket 01 waits for "${name}"`)
    await expect(held).toHaveAttribute('title', /^Ticket 01 is held: /u)
    await snapshots(window, header, 'autopilot-held-1400')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(900, 600))
    await expect(held).toBeVisible()
    await snapshots(window, header, 'autopilot-held-900')

    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
    expect(files(claudeHome)).toEqual(claudeHomeBefore)
  } finally {
    await launched.close()
  }
})

test('Force stop during the Wave\'s turn: the button says Stopping… until the turn is interrupted, then the tasks it started are killed', async () => {
  // The Wave's turn holds right after it started both tasks (wait_release "turn"), and the fake
  // agent's wait does not end on interrupt(): Force stop waits HALT_TURN_MS for the turn, then closes
  // the process (worfy-week tickets 17, 18).
  const { dataDir, log } = prepare()
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  const fixture = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'autopilot-background.jsonl'), 'utf8').split('\n').filter(Boolean)
  writeFileSync(join(scripts, 'autopilot-stop-in-turn.jsonl'), `${[...fixture.slice(0, 6), '{"fake":"wait_release","name":"turn"}', ...fixture.slice(6)].join('\n')}\n`)
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-stop-in-turn', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    const power = await recordPower(app)
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const header = frame.locator('header')
    const status = frame.getByTestId('autopilot-status')
    const stop = frame.getByTestId('action-stop-autopilot')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'background-tasks', 'background-tasks'])
    await expect(status).toHaveText('Wave 1 · 2 background tasks')
    await snapshots(window, header, 'stop-before')

    await forceStop(window, frame)
    await expect(stop).toHaveText('Stopping…')
    await expect(stop).toHaveAttribute('aria-disabled', 'true')
    await snapshots(window, header, 'stop-stopping')
    // While Force stop is on its way its item is inactive; a second click on it, or on Stopping…,
    // changes nothing. Dispatched at once: Playwright's click would wait for the inactive button to
    // turn active, and click "Autopilot" once Force stop is over.
    await frame.getByTestId('action-autopilot-more').click()
    const item = window.getByTestId('action-force-stop-autopilot')
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await menuSnapshots(window, header, 'force-stop-pending-menu')
    await item.dispatchEvent('click')
    await stop.dispatchEvent('click')
    await expect(stop).toHaveText('Stopping…')
    await expect(status).toHaveText('stopped: user force stop', { timeout: ms(30_000) })
    await expect(frame.getByTestId('action-autopilot')).toHaveText('Autopilot')
    await expect.poll(() => journalKinds(dataDir)).toEqual([
      'run-started',
      'forecast',
      'wave-started 1',
      'background-tasks',
      'background-tasks',
      'run-stopped user-force-stop',
      'tasks-killed user-force-stop',
      'orchestrator-returned',
    ])
    // Read until they are there: the fake agent's log and the keep-awake release come from main
    // on their own steps, not with the journal line the poll above waited for.
    await expect.poll(() => closes(log)).toMatchObject([{ kind: 'close', backgroundTasks: ['task_impl_0001', 'task_impl_0002'] }])
    await expect.poll(power).toEqual(['start prevent-display-sleep', 'stop'])
    await expect.poll(() => messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    await snapshots(window, header, 'stop-stopped')
  } finally {
    await launched.close()
  }
})

test('the narrow fix round of a Wave Ticket goes to the run journal from the comments on its PR; the run stops on the Ticket blocked after NARROW: REJECTED', async () => {
  // worfy-harness ticket 20, ADR-0046. The stub gh (test/fixtures/gh, GH_STUB_DIR) answers a PR of
  // demo/02 whose comments carry the narrow round as /epic-wave writes it, and one of demo/03, not
  // a Ticket of the Wave. The comments of the round are dated after the run's start; a NARROW:
  // VERIFIED of an earlier run, dated before it, is not this run's. The fake agent plays
  // autopilot-narrow: the Wave's turn holds until the test has marked 01 done and 02 blocked in
  // epic-status, as the Orchestrator would.
  const { dataDir, claudeHome, log, repo, statusBefore } = prepare()
  const gh = join(scratch, 'gh')
  mkdirSync(gh, { recursive: true })
  const during = new Date(Date.now() + 10 * 60_000).toISOString()
  const earlier = '2026-01-01T00:00:00Z'
  const pr = (number: number, branch: string, comments: string[]) => ({
    number,
    headRefName: branch,
    state: 'OPEN',
    url: `https://github.com/o/demo/pull/${number}`,
    statusCheckRollup: [],
    comments: comments.map((body) => ({ body, createdAt: body.startsWith('NARROW: VERIFIED') ? earlier : during })),
  })
  writeFileSync(
    join(gh, 'prs.json'),
    JSON.stringify([
      pr(12, 'demo/03', ['NARROW: [low] src/f3.ts:1 — not of the Wave']),
      pr(11, 'demo/02', ['NARROW: VERIFIED (an earlier run)', 'REJECTED: src/f2.ts:1 — x', 'REJECTED: src/f2.ts:1 — x again', 'NARROW: [med] src/f2.ts:1 — x\nsceptics: 1 of 1 stood', 'NARROW: REJECTED: src/f2.ts:1 still open']),
    ]),
  )
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: claudeHome, WORFY_AGENT_SCRIPT: 'autopilot-narrow', WORFY_AGENT_LOG: log, GH_STUB_DIR: gh }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const status = frame.getByTestId('autopilot-status')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect.poll(() => messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    // Read at wave-started: both states of the round, in comment order; nothing of demo/03.
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'narrow-round', 'narrow-round'])

    // The Orchestrator merges 01 and blocks 02, then ends its turn: nothing is ready, 02 waits.
    const answer = join(claudeHome, 'epic-status.json')
    const model = JSON.parse(readFileSync(answer, 'utf8')) as { tickets: { num: number; statusRaw: string; state: string }[] }
    for (const ticket of model.tickets) {
      if (ticket.num === 1) Object.assign(ticket, { statusRaw: 'done', state: 'done' })
      if (ticket.num === 2) Object.assign(ticket, { statusRaw: 'blocked', state: 'blocked' })
    }
    writeFileSync(answer, JSON.stringify(model))
    await app.evaluate(() => (globalThis as unknown as { worfyFakeRelease: (name: string) => void }).worfyFakeRelease('turn'))
    await expect(status).toHaveText(/^stopped/)

    await expect
      .poll(() => journalKinds(dataDir))
      .toEqual(['run-started', 'forecast', 'wave-started 1', 'narrow-round', 'narrow-round', 'wave-finished 1', 'ticket-status', 'ticket-status', 'run-stopped blocked-tickets'])
    const [file] = readdirSync(join(dataDir, 'autopilot'))
    const lines = readFileSync(join(dataDir, 'autopilot', file!), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(lines.filter((line) => line.kind === 'narrow-round').map(({ ticket, outcome, text }) => ({ ticket, outcome, text }))).toEqual([
      { ticket: '02', outcome: 'started', text: 'NARROW: [med] src/f2.ts:1 — x' },
      { ticket: '02', outcome: 'rejected', text: 'NARROW: REJECTED: src/f2.ts:1 still open' },
    ])
    // The changes of status (worfy-flight-recorder ticket 11, ADR-0092): 01 open → done, 02 open → blocked. The test
    // changes them in the stub's epic-status answer, not in the Ticket files, so the workflow watch reports nothing
    // and only the last read before run-stopped sees them, after wave-finished. The stub's Tickets have no Status
    // time, so the lines carry none; with real files they carry the Status line's time (statusAt).
    const statuses = lines.filter((line) => line.kind === 'ticket-status')
    expect(statuses.map(({ epic, ticket, state }) => ({ epic, ticket, state }))).toEqual([
      { epic: EPIC, ticket: '01', state: 'done' },
      { epic: EPIC, ticket: '02', state: 'blocked' },
    ])
    for (const line of statuses) expect(Object.keys(line).sort()).toEqual(['at', 'epic', 'kind', 'project', 'run', 'state', 'ticket'])
    expect(lines.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['02'] })
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
    // worfy wrote nothing into the repository.
    expect(git(repo, 'status', '--porcelain')).toBe(statusBefore)
  } finally {
    await launched.close()
  }
})

/** A part of the window in both themes as evidence of worfy-polish ticket 50, kept with the test's output. */
async function evidence50(window: Page, target: Locator, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await window.emulateMedia({ colorScheme: scheme })
    await target.screenshot({ path: test.info().outputPath(`50-${name}-${scheme}.png`) })
  }
  await window.emulateMedia({ colorScheme: null })
}

test('the Autopilot button after a turn-error stop while the Orchestrator\'s background tasks live: the Orchestrator goes back to a person as it runs, a new run waits for it, and no task is killed (worfy-polish ticket 50, worfy-autopilot-queue ticket 08)', async () => {
  // The Wave's turn starts both tasks and ends with a server error (API 500): the run stops with
  // turn-error and gives the Orchestrator back to a person at once, without a restart; the tasks go
  // on there (ADR-0029, amendment of worfy-autopilot-queue ticket 08).
  const { dataDir, log } = prepare()
  const scripts = join(scratch, 'scripts')
  mkdirSync(scripts, { recursive: true })
  const fixture = readFileSync(join(repoRoot, 'test', 'fixtures', 'agent-scripts', 'autopilot-background.jsonl'), 'utf8').split('\n').filter(Boolean)
  const first = fixture.findIndex((line) => line.includes('"type": "result"'))
  const failed = { ...(JSON.parse(fixture[first]!) as Record<string, unknown>), is_error: true, result: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}', terminal_reason: 'api_error' }
  writeFileSync(join(scripts, 'autopilot-turn-error.jsonl'), `${fixture.with(first, JSON.stringify(failed)).join('\n')}\n`)
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_AGENT_SCRIPTS: scripts, WORFY_AGENT_SCRIPT: 'autopilot-turn-error', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await recordPower(app)
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const status = frame.getByTestId('autopilot-status')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()

    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText('stopped: turn error · 2 background tasks still run')
    await expect.poll(() => journalKinds(dataDir)).toEqual(['run-started', 'forecast', 'wave-started 1', 'background-tasks', 'background-tasks', 'session-error', 'run-stopped turn-error', 'orchestrator-returned'])

    // Pressed again: the run is accepted and waits for the busy Orchestrator, with the same Session
    // and process; nothing was closed, and no second Wave went out while the tasks live.
    await startAutopilot(frame.getByTestId('action-autopilot'))
    await expect(status).toHaveText('waiting for the Orchestrator')
    await expect(status).toHaveAttribute('data-status', 'waiting')
    await expect(window.getByTestId('autopilot-start-refused')).toHaveCount(0)
    await expect.poll(() => readdirSync(join(dataDir, 'autopilot')).length).toBe(2)
    expect(closes(log)).toEqual([])
    expect(messages(log)).toEqual([`/epic-wave Ticket-ы 01, 02 эпика ${EPIC}`])
  } finally {
    await launched.close()
  }
})

test('a refused start of Autopilot is an error toast with main\'s reason, as well as the button\'s tooltip (worfy-polish ticket 50); a start while the Orchestrator is in a turn waits for it (worfy-autopilot-queue ticket 07)', async () => {
  // Main refuses the start for an empty "Run wave" template, written to the Project's settings.json
  // after the window has read them: main reads them again at the start, the button stays enabled.
  // `orchestrator`: the first turn holds until it is interrupted, so a person's message keeps the
  // Orchestrator in a turn; a start then is not refused but waits for it.
  const { dataDir, log } = prepare()
  const env = { WORFY_DATA_DIR: dataDir, WORFY_CLAUDE_HOME: join(scratch, 'claude-home'), WORFY_AGENT_SCRIPT: 'orchestrator', WORFY_AGENT_LOG: log }
  const launched = await launchApp({ env })
  try {
    const { window, app } = launched
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 900))
    await recordPower(app)
    const frame = window.locator(`[data-testid="epic-frame"][data-epic="${EPIC}"]`)
    const autopilot = frame.getByTestId('action-autopilot')
    await expect(window.getByTestId('orchestrator-node')).toBeVisible()
    await expect(autopilot).toHaveAttribute('aria-disabled', 'false')

    const view = (await bridgeCall(window, 'orchestrator.open', { projectId: PROJECT })) as { ok: boolean; value?: { sessionId: string | null } }
    const sessionId = view.value?.sessionId ?? null
    expect(sessionId).not.toBeNull()
    expect(await bridgeCall(window, 'agent.send', { sessionId, text: 'how is it going?' })).toMatchObject({ ok: true })
    await expect.poll(() => messages(log)).toEqual(['how is it going?'])

    const settingsFile = join(dataDir, PROJECT, 'settings.json')
    const settings = defaultProjectSettings('plugin')
    writeFileSync(settingsFile, JSON.stringify({ ...settings, actionTemplates: { ...settings.actionTemplates, runWave: ' ' } }))
    const reason = 'Set the Run wave template in Project settings'
    await startAutopilot(autopilot)
    const toast = window.getByTestId('autopilot-start-refused')
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-kind', 'error')
    await expect(toast.locator('.w-toast__text')).toHaveText(reason)
    await expect(autopilot).toHaveAttribute('title', reason)
    await expect(autopilot).toHaveAttribute('data-error', reason)
    await expect(frame.getByTestId('autopilot-status')).toHaveCount(0)
    expect(existsSync(join(dataDir, 'autopilot')) ? readdirSync(join(dataDir, 'autopilot')) : []).toEqual([])
    await evidence50(window, toast, 'refused-toast')

    // The template back: the run is accepted and waits for the Orchestrator's turn, its journal opens.
    writeFileSync(settingsFile, JSON.stringify(settings))
    await startAutopilot(autopilot)
    await expect(frame.getByTestId('autopilot-status')).toHaveText('waiting for the Orchestrator')
    await expect(frame.getByTestId('autopilot-status')).toHaveAttribute('data-status', 'waiting')
    await expect.poll(() => (existsSync(join(dataDir, 'autopilot')) ? readdirSync(join(dataDir, 'autopilot')).length : 0)).toBe(1)
    expect(messages(log)).toEqual(['how is it going?'])
    // Stop cancels the wait; the Orchestrator's turn goes on, nothing was sent to it.
    expect(await bridgeCall(window, 'autopilot.stop', { projectId: PROJECT })).toMatchObject({ ok: true, value: { status: 'stopped', reason: 'start-cancelled' } })
    expect(messages(log)).toEqual(['how is it going?'])
  } finally {
    await launched.close()
  }
})
