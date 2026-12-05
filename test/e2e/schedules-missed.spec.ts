// The dates a Schedule missed while worfy was closed (worfy-schedules ticket 05; Q10 of the grilling; the spec's table of
// failures), on the built app with the fake agent (WORFY_AGENT=fake) and main's clock pinned with WORFY_NOW:
// - the latest date 3 hours before the start: one catch-up run, which starts a Session in a worktree of its own and
//   ends Done; no Missed line, since it was the only date;
// - the latest date 8 hours before the start: the line «Missed (1)» for «worfy closed» and an Attention item of the
//   source `schedule`, and no run.
// What the app did is read from its data folder: the history of the Schedule and the Project's items.
//
// Every Project, Schedule and text is invented; the repository is a local one without a remote, so the run's worktree
// starts from the local main branch.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, type LaunchedApp } from './helpers'
import { ms } from '../time-scale'

test.setTimeout(ms(120_000))

const SHOP = 'shop-0000000c'
const SCHEDULE = '00000000-0000-4000-8000-000000000051'
const PROMPT = 'Audit the modules.'
const MODEL = 'claude-opus-5-5'
/** The moment main starts at (WORFY_NOW). */
const NOW = Date.parse('2026-06-15T12:00:00.000Z')
const HOUR = 3_600_000

let scratch: string
let dataDir: string
let app: LaunchedApp | null = null

/** A repository with one commit on main, and a data folder that lists it as the one Project. */
function setUp(): void {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-schedules-05-')))
  const repo = join(scratch, 'shop')
  mkdirSync(repo, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, env })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), 'shop')
  git('add', '.')
  git('commit', '-q', '-m', 'init')
  dataDir = join(scratch, 'data')
  mkdirSync(join(dataDir, 'schedules', 'runs'), { recursive: true })
  mkdirSync(join(dataDir, SHOP), { recursive: true })
  writeFileSync(join(dataDir, 'projects.json'), JSON.stringify({ projects: [{ id: SHOP, name: 'shop', path: realpathSync.native(repo) }], activeId: SHOP }))
}

/** One accepted Schedule, daily at `hour`:00 in Berlin, whose dates up to `handledUntil` are dealt with. */
function writeSchedule(hour: number, handledUntil: number): void {
  const record = {
    id: SCHEDULE,
    slug: 'nightly-audit',
    name: 'nightly-audit',
    projectId: SHOP,
    vendor: 'claude',
    model: MODEL,
    modelAlias: null,
    prompt: PROMPT,
    rule: { freq: 'DAILY', interval: 1, byHour: [hour], byMinute: 0, start: '2026-06-01T00:00', timeZone: 'Europe/Berlin' },
    limits: 'global',
    handledUntil,
    paused: null,
    consent: { fingerprint: createHash('sha256').update(JSON.stringify([PROMPT, SHOP, 'claude', MODEL])).digest('hex'), acceptedAt: 0, from: { kind: 'form' } },
  }
  writeFileSync(join(dataDir, 'schedules', 'schedules.json'), JSON.stringify({ schedules: [record] }))
}

interface Line {
  kind: string
  plannedAt: number
  startedAt: number | null
  outcome: { kind: string; reason?: string; count?: number } | null
}

const lines = (): Line[] => {
  const file = join(dataDir, 'schedules', 'runs', `${SCHEDULE}.json`)
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { runs: Line[] }).runs : []
}

interface Item {
  source: string
  kind: string
  text: string
}

const items = (): Item[] => {
  const file = join(dataDir, SHOP, 'assistant-items.json')
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { items: Item[] }).items : []
}

test.beforeEach(setUp)

test.afterEach(async () => {
  await app?.close()
  app = null
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const launch = async (): Promise<LaunchedApp> => {
  app = await launchApp({ env: { WORFY_DATA_DIR: dataDir, WORFY_NOW: new Date(NOW).toISOString() } })
  return app
}

test('the latest date 3 hours before the start: one catch-up run, which ends Done, and no Missed line', async () => {
  // 11:00 in Berlin (UTC+2 in June) is 09:00 UTC: three hours before NOW.
  const date = NOW - 3 * HOUR
  writeSchedule(11, date - 60_000)
  await launch()
  await expect.poll(() => lines().map((line) => [line.kind, line.plannedAt]), { timeout: ms(30_000) }).toEqual([['catch-up', date]])
  await expect.poll(() => lines()[0]?.outcome?.kind ?? null, { timeout: ms(60_000) }).toBe('done')
  expect(lines()[0]?.startedAt).not.toBeNull()
  expect(lines()).toHaveLength(1)
})

test('the latest date 8 hours before the start: «Missed (1)» and an Attention item, and no run', async () => {
  // 06:00 in Berlin is 04:00 UTC: eight hours before NOW.
  const date = NOW - 8 * HOUR
  writeSchedule(6, date - 60_000)
  await launch()
  await expect.poll(() => lines().map((line) => ({ kind: line.kind, plannedAt: line.plannedAt, startedAt: line.startedAt, outcome: line.outcome })), { timeout: ms(30_000) }).toEqual([
    { kind: 'scheduled', plannedAt: date, startedAt: null, outcome: { kind: 'missed', reason: 'worfy closed', count: 1 } },
  ])
  await expect.poll(() => items().filter((item) => item.source === 'schedule').map((item) => [item.kind, item.text]), { timeout: ms(30_000) }).toEqual([['missed', 'nightly-audit: Missed 1 run in shop']])
})
