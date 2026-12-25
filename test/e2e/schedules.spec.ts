// A Schedule made in the editor and run (worfy-schedules ticket 08; Q7 of the grilling: Schedules work without the
// Assistant), on the built app with the fake agent (WORFY_AGENT=fake, set by launchApp; WORFY_AGENT_LOG records the
// messages it gets) and main's clock pinned with WORFY_NOW a minute before the Schedule's first date:
// - the Assistant is off (a new data folder); New schedule: the fields, «Next runs:» with three dates from main, Accept;
// - at the date the scheduler starts the run: a Session Node on the Project's Canvas gets exactly the accepted text, and
//   the line of history ends Done;
// - Run now starts another run, which ends Done too;
// - Pause and Resume; the View button moves to the Header; Delete asks first.
// What main did is read from its data folder: the Schedules, the history and the fake agent's log.
//
// Every Project, Schedule and text is invented; the repository is a local one without a remote, so each run's worktree
// starts from the local main branch.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { chooseOption, launchApp, viewButton, type LaunchedApp } from './helpers'
import { ms } from '../time-scale'

test.setTimeout(ms(180_000))

const SHOP = 'shop-0000000d'
const NAME = 'morning-audit'
const PROMPT = 'Audit the modules.\nReport only what you reproduced.'
const MODEL = 'claude-opus-5-5'
/** The first date: Monday 15 June 2026, 12:00 in Berlin (UTC+2). */
const DATE = Date.parse('2026-06-15T10:00:00.000Z')
/**
 * main starts a minute before it: the app starts and the form is filled meanwhile. The Schedule is made before the
 * date — the card says so — and the scheduler's timer starts the run at it.
 */
const NOW = DATE - 60_000

let scratch: string
let dataDir: string
let agentLog: string
let app: LaunchedApp | null = null

/** A repository with one commit on main, and a data folder that lists it as the one Project. */
function setUp(): void {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-schedules-08-')))
  const repo = join(scratch, 'shop')
  mkdirSync(repo, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, env })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), 'shop')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, SHOP), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: SHOP, name: 'shop', path: realpathSync.native(repo) }], activeId: SHOP }))
  agentLog = join(scratch, 'agent.jsonl')
}

/** The id of the one Schedule main keeps; null before it is made. */
const scheduleId = (): string | null => {
  const file = join(dataDir, 'schedules', 'schedules.json')
  return existsSync(file) ? ((JSON.parse(readFileSync(file, 'utf8')) as { schedules: { id: string }[] }).schedules[0]?.id ?? null) : null
}

interface Line {
  kind: string
  plannedAt: number
  sessionId: string | null
  nodeId: string | null
  outcome: { kind: string } | null
}

/** The history of the Schedule, oldest first, as the store writes it. */
const lines = (): Line[] => {
  const id = scheduleId()
  const file = id === null ? '' : join(dataDir, 'schedules', 'runs', `${id}.json`)
  return id !== null && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { runs: Line[] }).runs : []
}

/** The messages the fake agent got, in order. */
const messages = (): string[] =>
  existsSync(agentLog)
    ? readFileSync(agentLog, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { kind: string; text?: string })
        .filter((call) => call.kind === 'message')
        .map((call) => call.text ?? '')
    : []

test.beforeEach(setUp)

test.afterEach(async () => {
  await app?.close()
  app = null
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('New schedule with the Assistant off: three dates, Accept; at its date a Session with the accepted text ends Done; Run now; Pause and Resume; the View button in the Header; Delete asked first', async () => {
  app = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_NOW: new Date(NOW).toISOString(), WORFY_AGENT_LOG: agentLog } })
  const { window } = app
  const button = viewButton(window, 'schedules')
  await button.click()
  await expect(window.getByRole('main', { name: 'Schedules' })).toBeVisible()
  await expect(window.getByText('No Schedules yet')).toBeVisible()

  // The editor: every field by hand, as the person fills it.
  await window.getByRole('button', { name: 'New schedule' }).click()
  const editor = window.getByRole('dialog', { name: 'New schedule' })
  await editor.getByLabel('Name', { exact: true }).fill(NAME)
  await expect(editor.getByLabel('Project', { exact: true })).toHaveAttribute('data-value', SHOP)
  await expect(editor.getByLabel('Vendor', { exact: true })).toHaveAttribute('data-value', 'claude')
  await editor.getByLabel('Model', { exact: true }).fill(MODEL)
  await editor.getByLabel('Prompt', { exact: true }).fill(PROMPT)
  await chooseOption(editor.getByLabel('When', { exact: true }), 'daily')
  await editor.getByLabel('Date', { exact: true }).fill('2026-06-15')
  await editor.getByLabel('Time', { exact: true }).fill('12:00')
  await chooseOption(editor.getByLabel('Time zone', { exact: true }), 'Europe/Berlin')
  // main counts the dates; the window's own clock is not pinned, so a year may follow the day.
  await expect(editor.getByTestId('schedule-next-run')).toHaveText([/^Mon 15 Jun( 2026)?, 12:00/, /^Tue 16 Jun( 2026)?, 12:00/, /^Wed 17 Jun( 2026)?, 12:00/])
  await editor.getByRole('button', { name: 'Accept' }).click()
  await expect(editor).toHaveCount(0)

  const card: Locator = window.getByRole('article', { name: NAME, exact: true })
  await expect(card.getByTestId('schedule-state')).toHaveText('Active')
  await expect(card.getByTestId('schedule-next')).toHaveText(/^Next: Mon 15 Jun( 2026)?, 12:00/)

  // At its date: the run's Session on the Canvas gets exactly the accepted text, and the line ends Done.
  await expect.poll(() => lines().map((line) => [line.kind, line.plannedAt]), { timeout: ms(90_000) }).toEqual([['scheduled', DATE]])
  await expect.poll(() => lines()[0]?.outcome?.kind ?? null, { timeout: ms(60_000) }).toBe('done')
  expect(lines()[0]?.sessionId).not.toBeNull()
  expect(lines()[0]?.nodeId).not.toBeNull()
  expect(messages()).toEqual([PROMPT])
  await expect(card.getByTestId('schedule-last')).toHaveText(/^Last run: Done/)

  // Run now: another run at once, Done too; the button waits while it goes.
  await card.getByRole('button', { name: 'Run now' }).click()
  await expect.poll(() => lines().map((line) => line.kind), { timeout: ms(30_000) }).toEqual(['scheduled', 'run now'])
  await expect.poll(() => lines()[1]?.outcome?.kind ?? null, { timeout: ms(60_000) }).toBe('done')
  expect(messages()).toEqual([PROMPT, PROMPT])
  await expect(card.getByRole('button', { name: 'Run now' })).toHaveAttribute('aria-disabled', 'false')

  // Pause and Resume.
  await card.getByRole('button', { name: 'Pause' }).click()
  await expect(card.getByTestId('schedule-next')).toHaveText('Paused by you')
  await expect(card.getByRole('button', { name: 'Run now' })).toHaveAttribute('aria-disabled', 'true')
  await card.getByRole('button', { name: 'Resume' }).click()
  await expect(card.getByTestId('schedule-next')).toHaveText(/^Next: /)

  // The View button moves to the Header from its menu.
  await button.click({ button: 'right' })
  const menu = window.getByRole('menu', { name: 'Schedules View button' })
  await menu.getByRole('menuitemradio', { name: 'Header' }).click()
  await expect(button).toHaveAttribute('data-zone', 'header')

  // Delete asks first.
  await card.getByRole('button', { name: 'Delete' }).click()
  const dialog = window.getByRole('dialog')
  await expect(dialog).toContainText(`Delete schedule "${NAME}"? Its history goes too; worktrees and branches stay.`)
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect(card).toHaveCount(0)
  await expect(window.getByText('No Schedules yet')).toBeVisible()
})
