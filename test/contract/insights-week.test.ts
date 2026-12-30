// The numbers of a week for the owner (worfy-insights ticket 08): the handlers of the Worker over the stand-in for D1, a small GitHub on
// 127.0.0.1, and a promises.json that is a text here. Nothing asks the real ones.
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import worker, { type Env } from '../../insights-server/src/index'
import type { Promised } from '../../insights-server/src/promises'
import { MONTH_MAX } from '../../insights-server/src/spend'
import { dayBefore } from '../../insights-server/src/store'
import { LocalD1 } from '../../insights-server/test/d1'
import { LocalGitHub } from '../../insights-server/test/github'
import { FEATURE_IDS, registerAnswerSchema, type Diagnosis, type ErrorGroup, type Report } from '../../src/shared/insights/schema'
import { weekSchema, type Week } from '../../src/shared/insights/week'

const ADDRESS = 'https://insights.example.com'
const PROMISES = 'https://raw.githubusercontent.com/IDSAD-XL/worfy/main/insights-server/promises.json'
const KEY = 'an-invented-key-of-the-owner-0123456789'
const QUEUE = '*/10 * * * *'
const NIGHT = '17 3 * * *'
const WEEK = '7 6 * * MON'
/** The Monday after 2027-W07, which is 15 to 21 February. */
const MONDAY = '2027-02-22'
const [SLEEP, DISK, PIPE, FORGED] = ['a', 'b', 'c', 'd'].map((digit) => digit.repeat(16)) as [string, string, string, string]

let db: LocalD1
let github: LocalGitHub
let env: Env
let logged: MockInstance[]
/** What GitHub says to the reading of promises.json. */
let promisesFile: () => Response

beforeEach(async () => {
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${MONDAY}T12:00:00Z`) })
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
  db = new LocalD1()
  github = new LocalGitHub()
  promisesFile = () => new Response('[]')
  const others = await github.connect()
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => (input === PROMISES ? promisesFile() : others(input, init)))
  env = { DB: db, GITHUB_TOKEN: github.token, GITHUB_REPO: LocalGitHub.repo, OWNER_KEY: KEY }
})
afterEach(async () => {
  await github.close()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

interface Install {
  id: string
  token: string
}
const goTo = (day: string, time = '12:00'): void => void vi.setSystemTime(new Date(`${day}T${time}:00Z`))
const post = (path: string, body: unknown, token = ''): Promise<Response> =>
  worker.fetch(new Request(`${ADDRESS}${path}`, { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}` } }), env)
const register = async (): Promise<Install> => registerAnswerSchema.parse(await (await post('/v1/register', { v: 1, platform: 'darwin' })).json())
async function friend(): Promise<Install> {
  const install = await register()
  db.sqlite.prepare('UPDATE installs SET known = 1 WHERE id = ?').run(install.id)
  return install
}
const friends = async (count: number): Promise<Install[]> => {
  const all: Install[] = []
  for (let made = 0; made < count; made += 1) all.push(await friend())
  return all
}

const errorOf = (fingerprint: string, count = 1, over: Partial<ErrorGroup> = {}): ErrorGroup => ({
  fingerprint,
  rules: 1,
  kind: 'log',
  label: 'autopilot',
  template: 'stopped after <n> s',
  functions: [],
  count,
  firstBuild: 3480,
  lastBuild: 3490,
  examples: [],
  ...over,
})
const NO_LINES = { code: 0, tests: 0, docs: 0 }
interface Sent extends Pick<Partial<Report>, 'usage' | 'code'> {
  build?: number | null
  errors?: ErrorGroup[]
}
/** Sends the Report about a day, at noon of the next one. */
async function report(install: Install, day: string, { build = 3490, errors = [], usage = {}, code }: Sent = {}): Promise<void> {
  const now = Date.now()
  goTo(dayBefore(day, -1))
  const body: Report = {
    v: 1,
    id: crypto.randomUUID(),
    install: install.id,
    day,
    app: { build, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] },
    errors,
    unlabelled: 0,
    usage,
    code: code ?? { added: NO_LINES, deleted: NO_LINES, branches: 0, tickets: 0 },
  }
  expect((await post('/v1/report', body, install.token)).status).toBe(200)
  vi.setSystemTime(now)
}
async function diagnose(install: Install, day: string, fingerprint: string, over: Partial<Diagnosis> = {}): Promise<void> {
  const now = Date.now()
  goTo(day)
  const body: Diagnosis = { v: 1, id: crypto.randomUUID(), install: install.id, fingerprint, build: 3490, model: 'claude-sonnet-5-6', outcome: 'cause', cause: 'x', source: [], log: [], tokens: 1, ms: 1, ...over }
  expect((await post('/v1/diagnosis', body, install.token)).status).toBe(204)
  vi.setSystemTime(now)
}

const ask = (query = '', authorization: string | undefined = `Bearer ${KEY}`): Promise<Response> =>
  worker.fetch(new Request(`${ADDRESS}/v1/week${query}`, { headers: authorization === undefined ? {} : { authorization } }), env)
async function week(name?: string): Promise<Week> {
  const response = await ask(name === undefined ? '' : `?week=${name}`)
  expect(response.status).toBe(200)
  const body: unknown = await response.json()
  // Nothing goes out that the schema does not name.
  expect(weekSchema.parse(body)).toEqual(body)
  return body as Week
}
const schedule = (day = MONDAY): Promise<void> => worker.scheduled({ cron: WEEK, scheduledTime: Date.parse(`${day}T06:07:00Z`) }, env)
const night = (): Promise<void> => worker.scheduled({ cron: NIGHT, scheduledTime: Date.now() }, env)
const rows = (sql: string): Record<string, unknown>[] => db.sqlite.prepare(sql).all().map((row) => ({ ...row }))
const days = (first: string, count: number): string[] => Array.from({ length: count }, (_, index) => dayBefore(first, -index))

describe('the numbers of a week', () => {
  it('are those of the known installations, in every part; one of the quarantine is a number and no more', async () => {
    const [a, b, c, d, e, f, g, off] = (await friends(8)) as [Install, Install, Install, Install, Install, Install, Install, Install]
    const stranger = await register()
    // The week before: two installations, and one of the errors.
    await report(a, '2027-02-14', { errors: [errorOf(SLEEP, 50)], usage: { habits: 1 }, code: { added: { code: 7, tests: 7, docs: 7 }, deleted: NO_LINES, branches: 7, tickets: 7 } })
    await report(off, '2027-02-08')

    const lines = { added: { code: 100, tests: 20, docs: 3 }, deleted: { code: 40, tests: 5, docs: 6 }, branches: 2, tickets: 1 }
    await report(a, '2027-02-15', { errors: [errorOf(SLEEP, 2)], usage: { session: 9, terminal: 1 }, code: lines })
    await report(a, '2027-02-21', { build: 3522, errors: [errorOf(SLEEP, 1)], usage: { session: 1, jira: 1 }, code: lines })
    await report(b, '2027-02-17', { build: 3522, errors: [errorOf(SLEEP, 1), errorOf(PIPE, 9, { label: 'main-uncaught' })], usage: { session: 1, terminal: 1 } })
    await report(b, '2027-02-18', { build: 3490, usage: { terminal: 1 } })
    // Twice about one day: this is not two days.
    await report(c, '2027-02-19', { build: 3522, errors: [errorOf(SLEEP, 1), errorOf(DISK, 1)], usage: { session: 1 } })
    await report(c, '2027-02-19', { build: 3522, usage: { session: 1 } })
    await report(d, '2027-02-19', { errors: [errorOf(DISK, 1, { label: 'update', template: 'x'.repeat(300) })] })
    await report(e, '2027-02-16', { errors: [errorOf(PIPE, 1)] })
    await report(f, '2027-02-16', { build: null })
    await report(g, '2027-02-16')
    // Known, and nothing of it in this week.
    await report(off, '2027-02-22', { errors: [errorOf(SLEEP, 500)], usage: { habits: 1 }, code: lines })

    for (const day of days('2027-02-15', 3)) {
      await report(stranger, day, { build: 9999, errors: [errorOf(FORGED, 1000), errorOf(SLEEP, 1000)], usage: { habits: 5, session: 5 }, code: lines })
    }
    await diagnose(stranger, '2027-02-18', DISK)
    await diagnose(a, '2027-02-18', SLEEP)
    await diagnose(a, '2027-02-18', SLEEP, { build: 3522, outcome: 'not-found', cause: '' })
    await diagnose(b, '2027-02-21', PIPE, { outcome: 'not-found', cause: '' })
    await diagnose(b, '2027-02-22', PIPE, { build: 3491, weak: true })
    db.sqlite.exec(`INSERT INTO issues (fingerprint, number, created) VALUES ('${SLEEP}', 41, '2027-02-16');
      INSERT INTO issues (fingerprint, number, created, gone) VALUES ('${PIPE}', 42, '2027-02-16', 1)`)
    const spend = db.sqlite.prepare("INSERT INTO spend VALUES (?, ?, 'f', 'm', ?, ?)")
    spend.run('2027-01-31', '1', 1_000, 'cause')
    spend.run('2027-02-01', '2', 20_000, 'quotes rejected')
    spend.run('2027-02-15', '3', 300_000, 'quotes rejected')

    goTo(MONDAY, '06:07')
    await schedule()
    expect(await week('2027-W07')).toEqual({
      week: '2027-W07',
      repo: LocalGitHub.repo,
      counted: `${MONDAY}T06:07:00.000Z`,
      running: '2027-W08',
      weeks: ['2027-W07'],
      installs: { sent: 7, change: 5, quarantined: 1, newestBuild: 3522, onNewest: 3 },
      errors: {
        total: 3,
        new: 2,
        back: 0,
        fixed: 0,
        top: [
          { fingerprint: SLEEP, label: 'autopilot', template: 'stopped after <n> s', installs: 3, times: 5, cause: 'likely', issue: 41 },
          { fingerprint: PIPE, label: 'main-uncaught', template: 'stopped after <n> s', installs: 2, times: 10, cause: 'weak', issue: null },
          { fingerprint: DISK, label: 'autopilot', template: 'stopped after <n> s', installs: 2, times: 2, cause: 'not looked for', issue: null },
        ],
      },
      features: {
        used: [
          { feature: 'session', installs: 1 },
          { feature: 'terminal', installs: 1 },
          { feature: 'jira', installs: 0 },
        ],
        nobody: FEATURE_IDS.filter((id) => !['session', 'terminal', 'jira'].includes(id)),
      },
      code: { added: { code: 200, tests: 40, docs: 6 }, deleted: { code: 80, tests: 10, docs: 12 }, branches: 4, tickets: 2 },
      promises: { problem: null, list: [] },
      diagnoses: { total: 3, rejected: 1, right: 0, wrong: 0 },
      server: { month: '2027-02', spent: 320_000, limit: MONTH_MAX, waits: [] },
    })
  })

  it('have the ten errors most installations had, then the most frequent, with 200 characters of a text', async () => {
    const [a, b] = (await friends(2)) as [Install, Install]
    const many = Array.from({ length: 12 }, (_, index) => errorOf(index.toString(16).repeat(16), index + 1, { template: `\u{1f980}${'<b>'.repeat(90)}` }))
    await report(a, '2027-02-16', { errors: many })
    await report(b, '2027-02-16', { errors: [many[0]!] })
    const { errors } = await week()
    expect(errors.total).toBe(12)
    expect(errors.top.map(({ fingerprint }) => fingerprint[0])).toEqual(['0', 'b', 'a', '9', '8', '7', '6', '5', '4', '3'])
    // Whole characters, as they came: what shows them has to show plain text.
    expect(new Set(errors.top.map(({ template }) => template))).toEqual(new Set([`\u{1f980}${'<b>'.repeat(66)}<`]))
  })

  it('know an error that was not found, and forget what an installation sent that is not known any more', async () => {
    const [a, b] = (await friends(2)) as [Install, Install]
    await report(a, '2027-02-16', { errors: [errorOf(SLEEP)] })
    await report(b, '2027-02-10', { errors: [errorOf(SLEEP)] })
    await diagnose(a, '2027-02-16', SLEEP, { outcome: 'not-found', cause: '' })
    expect((await week()).errors).toMatchObject({ total: 1, new: 0, top: [{ cause: 'not found' }] })
    db.sqlite.prepare('UPDATE installs SET known = 0 WHERE id = ?').run(b.id)
    goTo(MONDAY, '13:00')
    expect(await week()).toMatchObject({ installs: { sent: 1, change: 1 }, errors: { total: 1, new: 1 } })
  })

  it('name what was fixed, what came back and which causes were right, in the week the server read it', async () => {
    const [a] = (await friends(1)) as [Install]
    const uncaught = (fingerprint: string, lastBuild = 3490): ErrorGroup => errorOf(fingerprint, 1, { label: 'main-uncaught', lastBuild })
    const queue = async (count: number): Promise<void> => {
      for (let run = 0; run < count; run += 1) {
        vi.setSystemTime(Date.now() + 600_000)
        await worker.scheduled({ cron: QUEUE, scheduledTime: Date.now() }, env)
      }
    }
    const fix = (number: number, build: number): void => github.edit(number, (body) => body.replace(/^Fixed in:.*$/m, `Fixed in: ${build}`))
    goTo('2027-02-10')
    await report(a, '2027-02-09', { errors: [uncaught(SLEEP), uncaught(DISK), uncaught(PIPE)] })
    await queue(3)
    expect(github.issues).toHaveLength(3)
    // Written and read in the week before.
    fix(1, 3500)
    github.label(1, 'cause-right')
    await night()
    await queue(1)

    goTo('2027-02-17')
    fix(2, 3500)
    fix(3, 3500)
    github.label(2, 'cause-wrong')
    github.label(3, 'cause-right', 'cause-wrong')
    await night()
    await queue(1)
    // The first comes back; that the issue is told of it and the label is read once more changes no day.
    await report(a, '2027-02-18', { errors: [uncaught(SLEEP, 3500)] })
    goTo('2027-02-20')
    await queue(2)
    await night()
    await queue(1)
    expect(github.issue(1).comments).toHaveLength(1)

    goTo(MONDAY)
    expect(await week('2027-W06')).toMatchObject({ errors: { back: 0, fixed: 0 }, diagnoses: { right: 1, wrong: 0 } })
    expect(await week('2027-W07')).toMatchObject({ errors: { back: 1, fixed: 2 }, diagnoses: { right: 0, wrong: 1 } })

    // The owner has another thought about it: a mark counts in the week it was read last. The week before stands as it was counted.
    goTo('2027-02-23')
    github.label(2, 'cause-right')
    github.label(1)
    await night()
    await queue(1)
    expect((await week('2027-W07')).diagnoses).toMatchObject({ right: 0, wrong: 0 })
    expect((await week('2027-W06')).diagnoses).toMatchObject({ right: 1, wrong: 0 })
    db.sqlite.exec('DELETE FROM weeks')
    expect((await week('2027-W06')).diagnoses).toMatchObject({ right: 0, wrong: 0 })
    expect((await week('2027-W08')).diagnoses).toMatchObject({ right: 1, wrong: 0 })
  })

  it('say what waits, and the money of the month the week ends in, or of this month while it goes on', async () => {
    db.sqlite.exec(`INSERT INTO settings (name, value) VALUES ('github_failed', '2027-02-22T00:00:00Z');
      INSERT INTO spend VALUES ('2027-02-28', '1', 'f', 'm', 5, 'cause'); INSERT INTO spend VALUES ('2027-03-01', '2', 'f', 'm', 70, 'cause')`)
    goTo('2027-03-01')
    expect((await week('2027-W08')).server).toEqual({ month: '2027-02', spent: 5, limit: MONTH_MAX, waits: ['issues'] })
    expect((await week('2027-W09')).server).toMatchObject({ month: '2027-03', spent: 70 })
    // The week that goes on ends in April.
    goTo('2027-03-30')
    expect((await week('2027-W13')).server).toMatchObject({ month: '2027-03', spent: 70 })
  })
})

describe('the weeks', () => {
  it('on both sides of a new year are apart: 2026-W53 and 2027-W01', async () => {
    const [a, b] = (await friends(2)) as [Install, Install]
    goTo('2027-01-11')
    for (const day of ['2026-12-28', '2027-01-03']) await report(a, day, { errors: [errorOf(SLEEP)] })
    for (const day of ['2027-01-04', '2027-01-10']) await report(b, day, { errors: [errorOf(DISK)] })
    await report(b, '2026-12-27', { errors: [errorOf(PIPE)] })
    expect(await week('2026-W53')).toMatchObject({ week: '2026-W53', installs: { sent: 1, change: 0 }, errors: { total: 1, new: 1, top: [{ fingerprint: SLEEP, times: 2 }] } })
    expect(await week('2027-W01')).toMatchObject({ week: '2027-W01', installs: { sent: 1, change: 0 }, errors: { total: 1, new: 1, top: [{ fingerprint: DISK, times: 2 }] } })
    // Without a name: the last one that has ended.
    expect((await week()).week).toBe('2027-W01')
  })

  it('are counted by the schedule, an empty one too, and a second run replaces the first', async () => {
    const [a] = (await friends(1)) as [Install]
    await schedule('2027-02-15')
    await schedule()
    expect(await week()).toMatchObject({ week: '2027-W07', installs: { sent: 0, newestBuild: null, onNewest: 0 }, weeks: ['2027-W07', '2027-W06'] })
    await report(a, '2027-02-21', { errors: [errorOf(SLEEP, 3)] })
    await schedule()
    await schedule()
    expect(rows('SELECT week FROM weeks')).toEqual([{ week: '2027-W06' }, { week: '2027-W07' }])
    expect(await week()).toMatchObject({ installs: { sent: 1 }, errors: { total: 1, top: [{ times: 3 }] } })
  })

  it('are counted once more a week later, for the Reports that came late, and then stand', async () => {
    const [a] = (await friends(1)) as [Install]
    await schedule()
    await report(a, '2027-02-21')
    goTo('2027-03-01', '06:07')
    await schedule('2027-03-01')
    // By the schedule, before anybody asks.
    expect(rows("SELECT counted FROM weeks WHERE week = '2027-W07'")).toEqual([{ counted: '2027-03-01T06:07:00.000Z' }])
    expect(await week('2027-W07')).toMatchObject({ counted: '2027-03-01T06:07:00.000Z', installs: { sent: 1 } })
    await report(a, '2027-02-20', { code: { added: NO_LINES, deleted: NO_LINES, branches: 1, tickets: 0 } })
    goTo('2027-03-20')
    await schedule('2027-03-15')
    expect(await week('2027-W07')).toMatchObject({ counted: '2027-03-01T06:07:00.000Z', code: { branches: 0 } })
  })

  it('the schedule has missed are not in the list, also when they were asked for; the next run does not hide it', async () => {
    await schedule('2027-02-15')
    goTo('2027-02-24')
    expect(await week('2027-W07')).toMatchObject({ week: '2027-W07', weeks: ['2027-W06'] })
    await schedule('2027-03-01')
    goTo('2027-03-01')
    expect((await week()).weeks).toEqual(['2027-W08', '2027-W06'])
  })

  it('that are not over, or were over a few days ago, are counted when they are asked for, every ten minutes at most', async () => {
    const [a] = (await friends(1)) as [Install]
    await schedule()
    goTo('2027-02-24')
    expect(await week('2027-W08')).toMatchObject({ week: '2027-W08', installs: { sent: 0 }, running: '2027-W08', weeks: ['2027-W07'] })
    expect((await week('2027-W07')).installs.sent).toBe(0)
    for (const day of ['2027-02-21', '2027-02-23']) await report(a, day)
    goTo('2027-02-24', '12:09')
    for (const name of ['2027-W07', '2027-W08']) expect((await week(name)).installs.sent).toBe(0)
    goTo('2027-02-24', '12:10')
    for (const name of ['2027-W07', '2027-W08']) expect((await week(name)).installs.sent).toBe(1)
    // It was in the list before, and stays there.
    expect((await week()).weeks).toEqual(['2027-W07'])
  })

  it('that have not begun, or are so old that their data is not whole, have no numbers', async () => {
    for (const name of ['2027-W09', '2026-W48']) expect((await ask(`?week=${name}`)).status).toBe(404)
    expect((await ask('?week=2026-W49')).status).toBe(200)
    expect(rows('SELECT week FROM weeks')).toEqual([{ week: '2026-W49' }])
    // Counted while it could be, it is still there a year later, as it was: too early or not, its data is gone.
    await schedule('2027-02-15')
    goTo('2028-02-22')
    expect((await ask('?week=2026-W49')).status).toBe(200)
    expect((await week('2027-W06')).counted).toBe('2027-02-15T06:07:00.000Z')
  })

  it.each(['2027-W53', '2027-W7', '', 'x%22'])('with a name that is none are refused: %s', async (name) => {
    const response = await ask(`?week=${name}`)
    expect([response.status, await response.json()]).toEqual([400, { field: 'week' }])
  })
})

describe('the key of the owner', () => {
  it('is asked for: without it, with a wrong one, with a token of an installation, before one is set or with a short one it is the same 401', async () => {
    const one = await friend()
    const said = async (response: Response): Promise<unknown> => [response.status, [...response.headers], await response.text()]
    const refused = [401, [], '']
    for (const authorization of [undefined, '', 'Bearer ', `Bearer ${KEY}x`, `Bearer ${KEY.slice(0, -1)}`, `Bearer ${KEY.toUpperCase()}`, `Basic ${KEY}`, KEY, `Bearer ${one.token}`]) {
      expect(await said(await ask('?week=x', authorization ?? ''))).toEqual(refused)
    }
    expect(await said(await worker.fetch(new Request(`${ADDRESS}/v1/week`), env))).toEqual(refused)
    for (const OWNER_KEY of [undefined, '', ' ', KEY.slice(0, 31)]) {
      env = { DB: db, ...(OWNER_KEY !== undefined && { OWNER_KEY }) }
      for (const authorization of ['Bearer ', `Bearer ${OWNER_KEY}`, `Bearer ${KEY}`]) expect(await said(await ask('', authorization))).toEqual(refused)
    }
    expect(rows('SELECT * FROM weeks')).toEqual([])
    // Pasted with the end of its line, and with 32 characters: right.
    env = { DB: db, OWNER_KEY: `${KEY.slice(0, 32)}\n` }
    expect((await ask('', `bearer ${KEY.slice(0, 32)}`)).status).toBe(200)
  })

  it('opens nothing else, and the token of an installation still opens what it did', async () => {
    const one = await friend()
    expect((await post('/v1/report', {}, KEY)).status).toBe(401)
    await report(one, '2027-02-20')
    expect((await worker.fetch(new Request(`${ADDRESS}/v1/week`, { method: 'POST', headers: { authorization: `Bearer ${KEY}` } }), env)).status).toBe(404)
  })

  it('and the numbers are in no answer, no row and no line of the console that others see, and no cache keeps them', async () => {
    const answer = await ask()
    expect(answer.headers.get('cache-control')).toBe('no-store')
    const texts = [await answer.text(), await (await ask('?week=no')).text()]
    db.broken = new Error(`D1_ERROR: ${KEY}`)
    const failed = await ask()
    expect(failed.status).toBe(500)
    await expect(schedule()).rejects.toThrow(/^the week failed: Error D1_ERROR$/)
    db.broken = undefined
    const lines = JSON.stringify(logged.flatMap((spy) => spy.mock.calls))
    expect(lines).toContain('GET /v1/week failed')
    expect([...texts, await failed.text(), lines, JSON.stringify(db.dump())].join('\n')).not.toContain(KEY)
  })
})

describe('the name of the repository of the issues', () => {
  it.each([undefined, '', 'errors', 'https://example.com/someone/private-errors', 'someone/private-errors/issues', 'someone/..', 'some one/errors'])('is not in the numbers when the server has none that is one: %j', async (GITHUB_REPO) => {
    env = { DB: db, OWNER_KEY: KEY, ...(GITHUB_REPO !== undefined && { GITHUB_REPO }) }
    expect(await week()).not.toHaveProperty('repo')
  })

  it('stands there for the owner alone, and in no row', async () => {
    env = { ...env, GITHUB_REPO: ` ${LocalGitHub.repo}\n` }
    expect(await week()).toMatchObject({ repo: LocalGitHub.repo })
    const others = [await ask('', `Bearer ${KEY}x`), await worker.fetch(new Request(`${ADDRESS}/v1/health`), env)]
    expect([...(await Promise.all(others.map((answer) => answer.text()))), JSON.stringify(db.dump())].join('\n')).not.toContain(LocalGitHub.repo)
  })
})

describe('a promise', () => {
  const jira: Promised = { id: 'worfy-jira', measure: 'feature', feature: 'jira', target: 2, released: '2027-02-08', build: 3500 }
  const sleep: Promised = { id: 'worfy-sleep', measure: 'error', fingerprint: SLEEP, atMost: 3, released: '2027-02-08', build: 3500 }
  const promise = async (...promises: Promised[]): Promise<void> => {
    promisesFile = () => new Response(JSON.stringify(promises))
    await night()
  }
  /** Reports of a build about these days, the first `used` of them with jira. */
  const use = async (install: Install, on: string[], { build = 3500, used = 0, errors = 0 } = {}): Promise<void> => {
    const found = errors > 0 ? [errorOf(SLEEP, errors, { lastBuild: build })] : []
    for (const [index, day] of on.entries()) await report(install, day, { build, usage: index < used ? { jira: 1 } : {}, errors: found })
  }
  const proposalIn = async (name: string): Promise<unknown> => (await week(name)).promises.list.map(({ proposal }) => proposal)

  it('has its proposal in the week its 14 days end in, and stands there with the day before that', async () => {
    const all = await friends(8)
    for (const [index, one] of all.entries()) await use(one, days('2027-02-08', 7), { used: index < 2 ? 2 : 1, errors: index === 0 ? 1 : 0 })
    await promise(jira, sleep, { ...jira, id: 'later', released: '2027-02-22' })
    expect((await week('2027-W06')).promises.list).toEqual([
      { id: 'worfy-jira', measure: 'feature', subject: 'jira', promised: 2, got: 2, active: 8, day: 7, proposal: null },
      { id: 'worfy-sleep', measure: 'error', subject: SLEEP, promised: 3, got: 7, active: 8, day: 7, proposal: null },
    ])
    expect((await week('2027-W07')).promises.list).toEqual([
      { id: 'worfy-jira', measure: 'feature', subject: 'jira', promised: 2, got: 2, active: 8, day: 14, proposal: 'KEEP' },
      { id: 'worfy-sleep', measure: 'error', subject: SLEEP, promised: 3, got: 7, active: 8, day: 14, proposal: 'REMOVE' },
    ])
    // It has had its proposal.
    expect((await week('2027-W08')).promises.list).toEqual([{ id: 'later', measure: 'feature', subject: 'jira', promised: 2, got: 0, active: 0, day: 1, proposal: null }])
  })

  it('has none on its last day, which is not over', async () => {
    await promise({ ...jira, released: '2027-02-10' })
    goTo('2027-02-23')
    expect((await week('2027-W08')).promises.list).toMatchObject([{ day: 14, proposal: null }])
    goTo('2027-02-24')
    expect((await week('2027-W08')).promises.list).toMatchObject([{ day: 14, proposal: 'NOT ENOUGH DATA' }])
    // The last day is the Sunday of the week, and today.
    await promise({ ...jira, released: '2027-02-15' })
    goTo('2027-02-28')
    expect((await week('2027-W08')).promises.list).toMatchObject([{ day: 14, proposal: null }])
    goTo('2027-03-01')
    expect((await week('2027-W08')).promises.list).toMatchObject([{ day: 14, proposal: 'NOT ENOUGH DATA' }])
  })

  it.each([
    ['a Report that came nine days late', '2027-02-14'],
    ['an installation that was taken out of the quarantine', undefined],
  ])('shows its proposal in a later week when the week it was due in had not enough data: %s', async (_, lateDay) => {
    const all = await friends(8)
    for (const one of all.slice(0, 7)) await use(one, days('2027-02-08', 7), { used: 2 })
    const eighth = all[7]!
    await use(eighth, days('2027-02-08', lateDay === undefined ? 7 : 6), { used: 2 })
    const known = db.sqlite.prepare('UPDATE installs SET known = ? WHERE id = ?')
    if (lateDay === undefined) known.run(0, eighth.id)
    // The second one is of a build nobody has.
    await promise(jira, { ...jira, id: 'other', build: 9999 })
    await schedule()
    goTo('2027-03-01')
    await schedule('2027-03-01')
    const none = 'NOT ENOUGH DATA'
    expect([await proposalIn('2027-W07'), await proposalIn('2027-W08')]).toEqual([[none, none], [none, none]])

    if (lateDay === undefined) known.run(1, eighth.id)
    else await use(eighth, [lateDay])
    goTo('2027-03-08')
    await schedule('2027-03-08')
    // The week it was due in stands as the owner read it; the one before the last is counted once more.
    expect([await proposalIn('2027-W07'), await proposalIn('2027-W08'), await proposalIn('2027-W09')]).toEqual([[none, none], ['KEEP', none], [none]])
  })

  it('keeps its row when its week is counted once more, and has a new one when it is promised once more', async () => {
    for (const one of await friends(8)) await use(one, days('2027-02-08', 7), { used: 2 })
    await promise(jira)
    expect(await proposalIn('2027-W07')).toEqual(['KEEP'])
    goTo(MONDAY, '12:10')
    expect(await week('2027-W07')).toMatchObject({ counted: `${MONDAY}T12:10:00.000Z`, promises: { list: [{ proposal: 'KEEP' }] } })
    // The same id with a later release: the proposal before it was about other days.
    await promise({ ...jira, released: '2027-02-09' })
    goTo('2027-03-01')
    expect(await proposalIn('2027-W08')).toEqual(['NOT ENOUGH DATA'])
  })

  it('whose last day is a Monday has its proposal in the week that begins with it', async () => {
    for (const one of await friends(8)) await use(one, days('2027-02-09', 7), { used: 2 })
    await promise({ ...jira, released: '2027-02-09' })
    // The 28 days end on the Monday of 2027-W10.
    goTo('2027-03-15')
    const proposals: unknown[] = []
    for (const name of ['2027-W07', '2027-W08', '2027-W09', '2027-W10']) proposals.push(await proposalIn(name))
    expect(proposals).toEqual([[null], ['KEEP'], [], []])
  })

  it.each([
    ['of the old build does not count', 3499, 0, 'KEEP'],
    ['without a build does not count', null, 0, 'KEEP'],
    ['of the new build counts', 3500, 8, 'REMOVE'],
  ])('about an error: a case on the day of the update %s', async (_, lastBuild, got, proposal) => {
    for (const one of await friends(8)) {
      await report(one, '2027-02-08', { build: 3500, errors: [errorOf(SLEEP, 1, { lastBuild })] })
      await use(one, days('2027-02-09', 6))
    }
    await promise(sleep)
    expect((await week('2027-W07')).promises.list).toMatchObject([{ got, active: 8, proposal }])
  })

  it('counts a Feature on two days, not twice on one, and nothing of an older build', async () => {
    const [once, twice, old, updated, stranger] = [...(await friends(4)), await register()] as [Install, Install, Install, Install, Install]
    await use(once, ['2027-02-09', '2027-02-09'], { used: 2, errors: 1 })
    await use(twice, ['2027-02-09', '2027-02-21'], { used: 2, errors: 1 })
    await use(old, days('2027-02-08', 10), { build: 3499, used: 10, errors: 10 })
    // One day with it before the build came, and one after.
    await use(updated, ['2027-02-09'], { build: 3499, used: 1, errors: 10 })
    await use(updated, ['2027-02-12'], { used: 1, errors: 1 })
    await use(stranger, days('2027-02-08', 10), { used: 10, errors: 10 })
    await promise(jira, sleep)
    expect((await week('2027-W07')).promises.list).toMatchObject([
      { id: 'worfy-jira', got: 1, active: 0 },
      { id: 'worfy-sleep', got: 5, active: 0 },
    ])
  })

  it('has 14 days for each installation, from its first Report of the build, and not from before the release', async () => {
    const [early, late, six] = (await friends(3)) as [Install, Install, Install]
    await promise(jira, sleep)
    // The build came out before the day of the release; the last day is one too many.
    await use(early, ['2027-02-07', '2027-02-08', '2027-02-22'], { used: 3, errors: 1 })
    await use(late, days('2027-02-18', 15), { used: 15, errors: 1 })
    await use(six, days('2027-02-08', 6))
    goTo('2027-03-08')
    expect((await week('2027-W07')).promises.list).toMatchObject([
      { got: 1, active: 0 },
      { got: 1 + 4, active: 0 },
    ])
    expect((await week('2027-W08')).promises.list).toMatchObject([
      { got: 1, active: 1 },
      { got: 1 + 11, active: 1 },
    ])
    expect((await week('2027-W09')).promises.list).toMatchObject([
      { got: 1, active: 1 },
      { got: 1 + 14, active: 1 },
    ])
  })

  it('without enough data comes again until 28 days after the release, and no more once it has a proposal', async () => {
    const all = await friends(8)
    for (const one of all.slice(0, 7)) await use(one, days('2027-02-08', 7), { used: 2 })
    await promise(jira)
    goTo('2027-03-16')
    const proposals = async (): Promise<unknown[]> => {
      const found: unknown[] = []
      for (const name of ['2027-W07', '2027-W08', '2027-W09', '2027-W10']) found.push((await week(name)).promises.list[0]?.proposal)
      return found
    }
    const none = 'NOT ENOUGH DATA'
    expect(await proposals()).toEqual([none, none, none, undefined])
    // The eighth got the build late: its seventh day is in 2027-W08.
    await use(all[7]!, days('2027-02-16', 8))
    // Weeks as old as these are not counted anew, so as if nobody had asked yet.
    db.sqlite.exec('DELETE FROM weeks')
    expect(await proposals()).toEqual([none, 'KEEP', undefined, undefined])
  })

  it('stays as it was read last when promises.json is wrong or does not come, and the numbers say why', async () => {
    await promise({ ...jira, released: '2027-02-16' })
    const read = async (): Promise<[string | null, string[]]> => {
      vi.setSystemTime(Date.now() + 3_600_000)
      await night()
      const { problem, list } = (await week()).promises
      return [problem, list.map(({ id }) => id)]
    }
    expect(await read()).toEqual([null, ['worfy-jira']])
    promisesFile = () => new Response(JSON.stringify([{ ...jira, id: 'new', target: 0 }]))
    expect(await read()).toEqual([expect.stringMatching(/^promises\.json was not read: 0\.target: ./), ['worfy-jira']])
    promisesFile = () => new Response('[{')
    expect(await read()).toEqual(['promises.json was not read: it is not JSON', ['worfy-jira']])
    promisesFile = () => new Response('404: Not Found', { status: 404 })
    expect(await read()).toEqual(['promises.json was not read: GitHub answered 404', ['worfy-jira']])
    promisesFile = () => {
      throw new TypeError('fetch failed')
    }
    expect(await read()).toEqual(['promises.json was not read: GitHub did not answer', ['worfy-jira']])
    promisesFile = () => new Response(JSON.stringify([{ ...jira, id: 'new', released: '2027-02-16' }]))
    expect(await read()).toEqual([null, ['new']])
  })
})

describe('400 days of 60 installations', () => {
  it('are counted with at most 20 statements in a run, none of which reads the days of other weeks', async () => {
    db.sqlite.exec(`
      WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60)
        INSERT INTO installs (id, token_hash, known, platform, created, last_seen) SELECT 'i' || i, 't' || i, 1, 'darwin', '2026-01-01', '2027-02-21' FROM n;
      CREATE TEMP TABLE days AS WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 399) SELECT date('2027-02-21', '-' || i || ' days') AS day, i FROM n;
      INSERT INTO code_days SELECT id, day, 10, 5, 1, 2, 1, 0, 1, 1, 3500 + 10 - i / 40 FROM installs, days;
      INSERT INTO usage_days SELECT value, installs.id, day, 1 FROM installs, days, json_each('${JSON.stringify(FEATURE_IDS.slice(0, 8))}');
      INSERT INTO groups SELECT 'f' || i, 1, 'log', 'autopilot', 'x', 1, 1, '2026-01-01', '2027-02-21', 'r', 1 FROM days;
      INSERT INTO group_days SELECT 'f' || ((i + length(id)) % 400), id, day, 1, 3500 FROM installs, days`)
    promisesFile = () => new Response(JSON.stringify([{ id: 'p', measure: 'feature', feature: 'session', target: 5, released: '2027-02-08', build: 3500 }] satisfies Promised[]))
    await night()
    await schedule('2027-02-15')

    const sql: string[] = []
    const prepare = db.prepare.bind(db)
    db.prepare = (text) => (sql.push(text), prepare(text))
    await schedule()
    expect(rows('SELECT week FROM weeks')).toHaveLength(2)
    expect(sql.length).toBeLessThanOrEqual(20)
    // Three tables grow with the days. Each step that opens one finds its rows by an index and a day, or by the error.
    const steps = sql.flatMap((text) => rows(`EXPLAIN QUERY PLAN ${text.replace(/\?\d+/g, "''")}`).map((row) => String(row['detail'])))
    const big = steps.filter((step) => /\b(code_days|usage_days|group_days|earlier)\b/.test(step) && !/\bMATERIALIZE|CO-ROUTINE\b/.test(step))
    expect(big.length).toBeGreaterThan(10)
    expect(big.filter((step) => !/^SEARCH .*(day[>=]|earlier USING PRIMARY KEY \(fingerprint=\?)/.test(step))).toEqual([])

    db.prepare = prepare
    const numbers = await week()
    expect(numbers).toMatchObject({ installs: { sent: 60, change: 0, onNewest: 60 }, code: { branches: 420 }, promises: { list: [{ got: 60, active: 60, proposal: 'KEEP' }] } })
    expect(numbers.features.used).toHaveLength(8)
  })
})

describe('the new columns', () => {
  it('get the builds of the Reports that are there already, the newest of a day', () => {
    const folder = join(import.meta.dirname, '../../insights-server/migrations')
    const old = new DatabaseSync(':memory:')
    for (const file of ['0001_start.sql', '0002_issues.sql', '0003_diagnose.sql']) old.exec(readFileSync(join(folder, file), 'utf8'))
    const send = (install: string, id: string, day: string, build: number | null, ...errors: [fingerprint: string, lastBuild: number | null][]): void => {
      const json = JSON.stringify({ app: { build }, errors: errors.map(([fingerprint, lastBuild]) => ({ fingerprint, lastBuild })) })
      old.prepare('INSERT INTO reports VALUES (?, ?, ?, ?)').run(install, id, day, json)
    }
    send('a', '1', '2027-02-15', 3490, [SLEEP, 3490], [DISK, 3490])
    send('a', '2', '2027-02-15', 3522, [SLEEP, 3500], [DISK, 3400])
    send('a', '3', '2027-02-16', null, [SLEEP, null])
    send('b', '1', '2027-02-15', 3400, [SLEEP, 3399])
    for (const [install, day] of [['a', '2027-02-15'], ['a', '2027-02-16'], ['b', '2027-02-15'], ['b', '2026-02-15']]) {
      old.prepare('INSERT INTO code_days VALUES (?, ?, 1, 1, 1, 1, 1, 1, 1, 1)').run(install!, day!)
      old.prepare('INSERT INTO group_days VALUES (?, ?, ?, 1)').run(SLEEP, install!, day!)
    }
    old.prepare('INSERT INTO group_days VALUES (?, ?, ?, 2)').run(DISK, 'a', '2027-02-15')
    old.exec(readFileSync(join(folder, '0004_digest.sql'), 'utf8'))
    expect(old.prepare('SELECT install, day, build FROM code_days').all().map((row) => ({ ...row }))).toEqual([
      { install: 'a', day: '2027-02-15', build: 3522 },
      { install: 'a', day: '2027-02-16', build: null },
      { install: 'b', day: '2026-02-15', build: null },
      { install: 'b', day: '2027-02-15', build: 3400 },
    ])
    expect(old.prepare('SELECT fingerprint, install, day, count, build FROM group_days ORDER BY fingerprint, install, day').all().map((row) => ({ ...row }))).toEqual([
      { fingerprint: SLEEP, install: 'a', day: '2027-02-15', count: 1, build: 3500 },
      { fingerprint: SLEEP, install: 'a', day: '2027-02-16', count: 1, build: null },
      { fingerprint: SLEEP, install: 'b', day: '2026-02-15', count: 1, build: null },
      { fingerprint: SLEEP, install: 'b', day: '2027-02-15', count: 1, build: 3399 },
      { fingerprint: DISK, install: 'a', day: '2027-02-15', count: 2, build: 3490 },
    ])
  })
})

describe('the schedule', () => {
  it('runs on Monday: Cloudflare counts the days of a week from Sunday, so it is written as a word', () => {
    const config = readFileSync(join(import.meta.dirname, '../../insights-server/cloudflare.config.ts'), 'utf8')
    const all = [...config.matchAll(/schedule: '([^']+)'/g)].map(([, cron]) => cron)
    expect(all).toEqual([NIGHT, QUEUE, WEEK])
    expect(config).toMatch(/^ *OWNER_KEY: bindings\.secret\(\),$/m)
  })
})
