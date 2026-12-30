// The insights server (worfy-insights ticket 04): the handler of the Worker is called as the Workers runtime calls
// it, over a stand-in for D1 with the real migrations (insights-server/test/d1.ts).
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import worker from '../../insights-server/src/index'
import { dayBefore } from '../../insights-server/src/store'
import { LocalD1 } from '../../insights-server/test/d1'
import {
  answerSchema,
  CONTEXT_LINES_MAX,
  ERRORS_MAX,
  FEATURE_IDS,
  registerAnswerSchema,
  REPORT_BYTES_MAX,
  reportSchema,
  type Diagnosis,
  type ErrorGroup,
  type Report,
} from '../../src/shared/insights/schema'

const TODAY = '2027-02-15'
const ADDRESS = 'https://insights.example.com'
const SENDER_IP = '203.0.113.77'
const FINGERPRINT = 'a1b2c3d4e5f60718'

let db: LocalD1
let logged: MockInstance[]

beforeEach(() => {
  // Of the Workers runtime only; the comparison itself is Node's.
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00Z`) })
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}))
  db = new LocalD1()
  // The night reads promises.json: not here.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no network')))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function send(path: string, body?: string | ReadableStream<Uint8Array>, headers: Record<string, string> = {}, method = 'POST'): Promise<Response> {
  const init: RequestInit & { duplex?: 'half' } = { method, headers: { 'cf-connecting-ip': SENDER_IP, 'x-real-ip': SENDER_IP, ...headers }, duplex: 'half' }
  if (body !== undefined) init.body = body
  return worker.fetch(new Request(`${ADDRESS}${path}`, init), { DB: db })
}

interface Install {
  id: string
  token: string
}
async function register(): Promise<Install> {
  const response = await send('/v1/register', JSON.stringify({ v: 1, platform: 'darwin' }))
  expect(response.status).toBe(200)
  return registerAnswerSchema.parse(await response.json())
}

const signed = (path: string, install: Pick<Install, 'token'>, body: unknown): Promise<Response> =>
  send(path, typeof body === 'string' ? body : JSON.stringify(body), { authorization: `Bearer ${install.token}` })

const errorGroup = (over: Partial<ErrorGroup> = {}): ErrorGroup => ({
  fingerprint: FINGERPRINT,
  rules: 1,
  kind: 'log',
  label: '[autopilot]',
  template: 'stopped after <n> s',
  functions: [],
  count: 3,
  firstBuild: 3480,
  lastBuild: 3490,
  examples: ['[autopilot] stopped after 12 s'],
  ...over,
})
const reportOf = (install: Pick<Install, 'id'>, over: Partial<Report> = {}): Report => ({
  v: 1,
  id: crypto.randomUUID(),
  install: install.id,
  day: '2027-02-14',
  app: { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] },
  errors: [errorGroup()],
  unlabelled: 2,
  usage: { session: 4, terminal: 1, habits: 0 },
  code: { added: { code: 100, tests: 50, docs: 5 }, deleted: { code: 10, tests: 0, docs: 1 }, branches: 2, tickets: 1 },
  ...over,
})
const diagnosisOf = (install: Pick<Install, 'id'>, over: Partial<Diagnosis> = {}): Diagnosis => ({
  v: 1,
  id: crypto.randomUUID(),
  install: install.id,
  fingerprint: FINGERPRINT,
  build: 3490,
  model: 'claude-sonnet-5-6',
  outcome: 'not-found',
  cause: '',
  source: [],
  log: [],
  tokens: 1200,
  ms: 27_000,
  ...over,
})

/** The database without the counters of the limits: what a refused request must not change. */
function stored(): Record<string, unknown[]> {
  return Object.fromEntries(Object.entries(db.dump()).filter(([table]) => table !== 'limits'))
}
const limitsOf = (install: string): unknown => db.sqlite.prepare('SELECT requests, bytes FROM limits WHERE install = ?').get(install)

describe('a Report', () => {
  it('is counted once: the same Report again gets the same answer and changes no number', async () => {
    const install = await register()
    const report = reportOf(install)
    const first = await signed('/v1/report', install, report)
    expect(first.status).toBe(200)
    const answer = answerSchema.parse(await first.json())
    expect(answer).toEqual({ groups: [{ fingerprint: FINGERPRINT, state: 'new' }], diagnosis: 'off' })

    const before = stored()
    expect(before['group_days']).toEqual([{ fingerprint: FINGERPRINT, install: install.id, day: report.day, count: 3, build: 3490 }])
    expect(before['usage_days']).toEqual([
      { feature: 'session', install: install.id, day: report.day, count: 4 },
      { feature: 'terminal', install: install.id, day: report.day, count: 1 },
    ])
    expect(before['code_days']).toEqual([
      { install: install.id, day: report.day, added_code: 100, added_tests: 50, added_docs: 5, deleted_code: 10, deleted_tests: 0, deleted_docs: 1, branches: 2, tickets: 1, build: 3490 },
    ])
    expect(before['reports']).toEqual([{ install: install.id, id: report.id, day: report.day, json: JSON.stringify(report) }])

    const again = await signed('/v1/report', install, report)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual(answer)
    expect(stored()).toEqual(before)
  })

  it('sent twice at the same moment is counted once', async () => {
    const install = await register()
    const report = reportOf(install)
    // The other request stores the Report after this one has looked for it and before this one writes.
    const batch = db.batch.bind(db)
    vi.spyOn(db, 'batch').mockImplementationOnce(async (statements) => {
      await batch(statements)
      return batch(statements)
    })
    const response = await signed('/v1/report', install, report)
    expect([response.status, await response.json()]).toMatchObject([200, { groups: [{ state: 'new' }] }])
    expect(stored()['group_days']).toEqual([expect.objectContaining({ count: 3 })])
    expect(stored()['reports']).toHaveLength(1)
  })

  it('from a second installation joins the group: known, with the outer builds and days, the text of the first', async () => {
    const one = await register()
    const two = await register()
    await signed('/v1/report', one, reportOf(one))
    const late = reportOf(two, { day: '2027-02-10', errors: [errorGroup({ template: 'another text', firstBuild: 3400, lastBuild: 3400 }), errorGroup({ fingerprint: 'f'.repeat(16), firstBuild: null, lastBuild: null })] })
    const answer = answerSchema.parse(await (await signed('/v1/report', two, late)).json())
    expect(answer.groups).toEqual([
      { fingerprint: FINGERPRINT, state: 'known' },
      { fingerprint: 'f'.repeat(16), state: 'new' },
    ])
    // Builds and a day inside the known ones move nothing.
    await signed('/v1/report', two, reportOf(two, { day: '2027-02-12', errors: [errorGroup({ firstBuild: 3450, lastBuild: 3450 })] }))
    expect(stored()['groups']).toEqual([
      expect.objectContaining({ fingerprint: FINGERPRINT, template: 'stopped after <n> s', first_build: 3400, last_build: 3490, first_day: '2027-02-10', last_day: '2027-02-14' }),
      expect.objectContaining({ fingerprint: 'f'.repeat(16), first_build: null, last_build: null }),
    ])
  })

  it('of the same day as another adds up with it, and moves the last day and build of the installation', async () => {
    const install = await register()
    const installRow = (): unknown => db.sqlite.prepare('SELECT created, last_seen, last_build FROM installs').get()
    expect(installRow()).toEqual({ created: TODAY, last_seen: TODAY, last_build: null })
    const first = reportOf(install)
    await signed('/v1/report', install, first)
    expect(installRow()).toEqual({ created: TODAY, last_seen: TODAY, last_build: 3490 })

    vi.setSystemTime(new Date('2027-02-16T09:00:00Z'))
    const code = { added: { code: 1, tests: 2, docs: 3 }, deleted: { code: 4, tests: 5, docs: 6 }, branches: 7, tickets: 8 }
    await signed('/v1/report', install, reportOf(install, { app: { ...first.app, build: 3500 }, errors: [errorGroup({ count: 4, lastBuild: 3499 })], usage: { session: 5, habits: 1 }, code }))
    expect(stored()['group_days']).toEqual([{ fingerprint: FINGERPRINT, install: install.id, day: first.day, count: 7, build: 3499 }])
    expect(stored()['usage_days']).toEqual([
      { feature: 'habits', install: install.id, day: first.day, count: 1 },
      { feature: 'session', install: install.id, day: first.day, count: 9 },
      { feature: 'terminal', install: install.id, day: first.day, count: 1 },
    ])
    expect(stored()['code_days']).toEqual([
      { install: install.id, day: first.day, added_code: 101, added_tests: 52, added_docs: 8, deleted_code: 14, deleted_tests: 5, deleted_docs: 7, branches: 9, tickets: 9, build: 3500 },
    ])
    expect(installRow()).toEqual({ created: TODAY, last_seen: '2027-02-16', last_build: 3500 })

    // An older build, and one without a number, take nothing back.
    const older = (lastBuild: number | null): ErrorGroup[] => [errorGroup({ firstBuild: lastBuild, lastBuild }), errorGroup({ fingerprint: 'f'.repeat(16), firstBuild: null, lastBuild: null })]
    for (const build of [3400, null]) await signed('/v1/report', install, reportOf(install, { app: { ...first.app, build }, errors: older(build) }))
    expect(installRow()).toMatchObject({ last_build: 3500 })
    expect(stored()['code_days']).toMatchObject([{ build: 3500 }])
    expect(stored()['group_days']).toMatchObject([{ build: 3499 }, { fingerprint: 'f'.repeat(16), build: null }])
    // And one with a number gives it to a day that had none.
    await signed('/v1/report', install, reportOf(install, { errors: [errorGroup({ fingerprint: 'f'.repeat(16), firstBuild: 3300, lastBuild: 3300 })] }))
    expect(stored()['group_days']).toMatchObject([{ build: 3499 }, { build: 3300 }])
  })

  it('that could not be stored whole is not stored at all, and counts in full when it comes again', async () => {
    const install = await register()
    const report = reportOf(install)
    const before = db.dump()
    db.sqlite.exec('ALTER TABLE code_days RENAME TO away')
    expect((await signed('/v1/report', install, report)).status).toBe(500)
    db.sqlite.exec('ALTER TABLE away RENAME TO code_days')
    expect(stored()).toEqual({ ...before, limits: undefined })
    expect((await signed('/v1/report', install, report)).status).toBe(200)
    expect(stored()['group_days']).toEqual([expect.objectContaining({ count: 3 })])
  })

  it('of a known installation puts its text, builds and days in place of what the quarantine brought, and the quarantine changes no more', async () => {
    const stranger = await register()
    const friend = await register()
    db.sqlite.prepare('UPDATE installs SET known = 1 WHERE id = ?').run(friend.id)
    const forged = reportOf(stranger, {
      day: '2027-02-01',
      errors: [errorGroup({ rules: 9, kind: 'exception', label: '[forged]', template: 'forged', firstBuild: 1, lastBuild: 9999 })],
    })
    const newToTheStranger = await (await signed('/v1/report', stranger, forged)).json()
    const row = (): unknown => stored()['groups']?.[0]
    expect(row()).toMatchObject({ label: '[forged]', known: 0 })

    await signed('/v1/report', friend, reportOf(friend))
    const own = {
      fingerprint: FINGERPRINT,
      rules: 1,
      kind: 'log',
      label: '[autopilot]',
      template: 'stopped after <n> s',
      first_build: 3480,
      last_build: 3490,
      first_day: '2027-02-14',
      last_day: '2027-02-14',
      first_report: forged.id,
      known: 1,
    }
    expect(row()).toEqual(own)

    // The same Report of the stranger again, and a new one: the answer of the first stays, the row too.
    expect(await (await signed('/v1/report', stranger, forged)).json()).toEqual(newToTheStranger)
    await signed('/v1/report', stranger, { ...forged, id: crypto.randomUUID(), day: '2027-02-15' })
    expect(row()).toEqual(own)
    expect(stored()['group_days']).toHaveLength(3)

    // Known ones still widen it for each other.
    await signed('/v1/report', friend, reportOf(friend, { errors: [errorGroup({ template: 'later text', firstBuild: 3400, lastBuild: 3500 })] }))
    expect(row()).toEqual({ ...own, first_build: 3400, last_build: 3500 })
  })

  it('cannot take the id of a Report of another installation', async () => {
    const one = await register()
    const two = await register()
    const id = crypto.randomUUID()
    await signed('/v1/report', two, reportOf(two, { id }))
    expect((await signed('/v1/report', one, reportOf(one, { id }))).status).toBe(200)
    expect(stored()['reports']).toHaveLength(2)
  })

  it('tells the client to stop while the setting says so', async () => {
    const install = await register()
    db.sqlite.exec("UPDATE settings SET value = '1' WHERE name = 'stop'")
    expect(await (await signed('/v1/report', install, reportOf(install))).json()).toMatchObject({ stop: true })
  })

  it('is refused for a day far ahead or long ago: its rows would never be deleted, or at once', async () => {
    const install = await register()
    const before = stored()
    for (const day of ['2027-02-17', '9999-12-31', '2027-01-15']) {
      const response = await signed('/v1/report', install, reportOf(install, { day }))
      expect([response.status, await response.json()]).toEqual([400, { field: 'day' }])
    }
    expect(stored()).toEqual(before)
    for (const day of ['2027-02-16', '2027-01-16']) expect((await signed('/v1/report', install, reportOf(install, { day }))).status).toBe(200)
  })

  it('of the largest size the schema and the limit allow is taken, in at most 300 written rows', async () => {
    const install = await register()
    const errors = Array.from({ length: ERRORS_MAX }, (_, index) => errorGroup({ fingerprint: index.toString(16).padStart(16, '0') }))
    const largest = reportOf(install, { errors, usage: Object.fromEntries(FEATURE_IDS.map((feature) => [feature, 9])) })
    // Lines of context as long as they fit, then spaces up to the last byte of the limit.
    const size = (): number => Buffer.byteLength(JSON.stringify(largest))
    for (const group of errors) {
      group.context = []
      while (group.context.length < CONTEXT_LINES_MAX && size() + 1_500 <= REPORT_BYTES_MAX) group.context.push('x'.repeat(300))
    }
    const body = JSON.stringify(largest).padEnd(REPORT_BYTES_MAX)
    expect(size()).toBeGreaterThan(REPORT_BYTES_MAX - 1_800)
    expect(body.length).toBe(REPORT_BYTES_MAX)
    expect(reportSchema.safeParse(largest).success).toBe(true)

    const before = db.changes()
    expect((await signed('/v1/report', install, body)).status).toBe(200)
    // Only `installs` has an index of its own, on the hash of the token, and this writes no hash: a changed row is
    // a written row. The number of the real D1 is in the result section of the ticket.
    const written = db.changes() - before
    expect(written).toBe(1 /* limits */ + 1 /* reports */ + 1 /* installs */ + ERRORS_MAX * 2 + FEATURE_IDS.length + 1 /* code_days */)
    expect(written).toBeLessThanOrEqual(300)
  })
})

describe('a request that is refused', () => {
  /** Each refusal leaves the database as it was, but for the counters. */
  async function refused(answer: Promise<Response>, status: number, body: unknown = null): Promise<void> {
    const response = await answer
    const text = await response.text()
    expect([response.status, text === '' ? null : JSON.parse(text)]).toEqual([status, body])
  }

  it('without a token, with a wrong one or with a token of nobody: 401', async () => {
    const install = await register()
    const before = db.dump()
    const body = JSON.stringify(reportOf(install))
    await refused(send('/v1/report', body), 401)
    for (const authorization of ['', 'Bearer', 'Bearer short', `Basic ${install.token}`, `Bearer ${install.token}0`, `Bearer ${'0'.repeat(64)}`, `Bearer ${install.id}`]) {
      await refused(send('/v1/report', body, { authorization }), 401)
      await refused(send('/v1/diagnosis', body, { authorization }), 401)
    }
    expect(db.dump()).toEqual(before)
  })

  it('with the hash of a token from the database instead of the token: 401', async () => {
    const install = await register()
    const { token_hash: hash } = db.sqlite.prepare('SELECT token_hash FROM installs').get() as { token_hash: string }
    await refused(signed('/v1/report', { token: hash }, reportOf(install)), 401)
  })

  it('after the owner deleted the installation: 401', async () => {
    const install = await register()
    db.sqlite.prepare('DELETE FROM installs WHERE id = ?').run(install.id)
    await refused(signed('/v1/report', install, reportOf(install)), 401)
  })

  it('with the id of another installation in the body: 400 that names the field', async () => {
    const one = await register()
    const two = await register()
    const before = stored()
    await refused(signed('/v1/report', one, reportOf(two)), 400, { field: 'install' })
    await refused(signed('/v1/diagnosis', one, diagnosisOf(two)), 400, { field: 'install' })
    expect(stored()).toEqual(before)
    expect(limitsOf(one.id)).toMatchObject({ requests: 2 })
    expect(limitsOf(two.id)).toBeUndefined()
  })

  it('with a field too many or a wrong value: 400 that names the place, never the value or the name the sender made up', async () => {
    const install = await register()
    const before = stored()
    const report = reportOf(install)
    await refused(signed('/v1/report', install, { ...report, secret: 'my text' }), 400, { field: 'body' })
    await refused(signed('/v1/report', install, { ...report, app: { ...report.app, secret: 'my text' } }), 400, { field: 'app' })
    await refused(signed('/v1/report', install, { ...report, usage: { secret: 1 } }), 400, { field: 'usage' })
    await refused(signed('/v1/report', install, { ...report, errors: [{ ...errorGroup(), template: 'my text'.repeat(100) }] }), 400, { field: 'errors.0.template' })
    await refused(signed('/v1/report', install, '{"my text'), 400, { field: 'body' })
    await refused(signed('/v1/diagnosis', install, { ...diagnosisOf(install), secret: 'my text' }), 400, { field: 'body' })
    await refused(send('/v1/register', JSON.stringify({ v: 1, platform: 'darwin', secret: 'my text' })), 400, { field: 'body' })
    await refused(send('/v1/register', JSON.stringify({ v: 1, platform: 'my text' })), 400, { field: 'platform' })
    await refused(send('/v1/register'), 400, { field: 'body' })
    expect(stored()).toEqual(before)
    // A broken registration takes no place among the 20 of the day.
    expect(limitsOf('register')).toMatchObject({ requests: 1 })
  })

  it('larger than 64 KB: 413, before the token is looked at', async () => {
    const install = await register()
    const before = db.dump()
    const large = 'x'.repeat(65 * 1024)
    for (const path of ['/v1/report', '/v1/diagnosis', '/v1/register']) {
      await refused(signed(path, install, large), 413)
      await refused(send(path, large), 413)
    }
    expect(db.dump()).toEqual(before)
  })

  it('that says in Content-Length it is large: 413 without reading it', async () => {
    const install = await register()
    const read = vi.fn()
    const body = new ReadableStream({ pull: read }, { highWaterMark: 0 })
    await refused(send('/v1/report', body, { authorization: `Bearer ${install.token}`, 'content-length': String(REPORT_BYTES_MAX + 1) }), 413)
    expect(read).not.toHaveBeenCalled()
  })

  it('with a Content-Length that lies, over a larger body: 413, and the rest is not read', async () => {
    const install = await register()
    const before = db.dump()
    for (const length of ['10', '', 'much']) {
      let sent = 0
      const cancel = vi.fn()
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += 1
          controller.enqueue(new Uint8Array(16 * 1024))
          if (sent === 100) controller.close()
        },
        cancel,
      })
      await refused(send('/v1/report', body, { authorization: `Bearer ${install.token}`, 'content-length': length }), 413)
      expect(sent).toBeLessThan(10)
      expect(cancel).toHaveBeenCalledOnce()
    }
    expect(db.dump()).toEqual(before)
  })

  it('as the 51st of the day: 429, also when it is broken, and the next day it is taken again', async () => {
    const install = await register()
    const report = reportOf(install)
    for (let request = 1; request <= 50; request += 1) expect((await signed('/v1/report', install, report)).status).toBe(200)
    const before = db.dump()
    await refused(signed('/v1/report', install, reportOf(install)), 429)
    await refused(signed('/v1/diagnosis', install, diagnosisOf(install)), 429)
    await refused(signed('/v1/report', install, 'not even JSON'), 429)
    expect(db.dump()).toEqual(before)

    const other = await register()
    expect((await signed('/v1/report', other, reportOf(other))).status).toBe(200)
    vi.setSystemTime(new Date('2027-02-16T00:00:01Z'))
    expect((await signed('/v1/report', install, reportOf(install))).status).toBe(200)
  })

  it('over 1 MB of the day: 429, while a smaller one still fits', async () => {
    const install = await register()
    db.sqlite.prepare('INSERT INTO limits (install, day, requests, bytes) VALUES (?, ?, 1, ?)').run(install.id, TODAY, 999_000)
    const before = db.dump()
    const report = reportOf(install, { errors: [errorGroup({ examples: ['x'.repeat(300), 'y'.repeat(300)] })] })
    expect(JSON.stringify(report).length).toBeGreaterThan(1_000)
    await refused(signed('/v1/report', install, report), 429)
    expect(db.dump()).toEqual(before)
    expect((await signed('/v1/report', install, reportOf(install, { errors: [] }))).status).toBe(200)
    // Exactly the limit is still inside it.
    const last = JSON.stringify(reportOf(install, { errors: [] }))
    db.sqlite.prepare('UPDATE limits SET bytes = ? WHERE install = ?').run(1_000_000 - last.length, install.id)
    expect((await signed('/v1/report', install, last)).status).toBe(200)
    expect(limitsOf(install.id)).toMatchObject({ bytes: 1_000_000 })
  })

  it('as the 21st registration of the day: 429, and the next day it is taken again', async () => {
    for (let count = 1; count <= 20; count += 1) await register()
    const before = db.dump()
    await refused(send('/v1/register', JSON.stringify({ v: 1, platform: 'win32' })), 429)
    expect(db.dump()).toEqual(before)
    vi.setSystemTime(new Date('2027-02-16T00:00:01Z'))
    await register()
  })

  it('at any other path or with another method: 404 without a body', async () => {
    const install = await register()
    const before = db.dump()
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/v1/report'],
      ['GET', '/v1/register'],
      ['PUT', '/v1/report'],
      ['POST', '/v1/health'],
      ['POST', '/v1/report/'],
      ['POST', '/v1/reports'],
      ['DELETE', '/v1/register'],
    ] as const) {
      await refused(send(path, method === 'GET' ? undefined : JSON.stringify(reportOf(install)), { authorization: `Bearer ${install.token}` }, method), 404)
    }
    expect(db.dump()).toEqual(before)
  })
})

describe('the server', () => {
  it('answers ok to the health check, and says so when the database refuses, as D1 does over the limit of the day', async () => {
    const health = async (): Promise<unknown[]> => {
      const response = await send('/v1/health', undefined, {}, 'GET')
      return [response.status, await response.text()]
    }
    expect(await health()).toEqual([200, 'ok'])
    db.broken = new Error('D1_ERROR: a-text')
    expect(await health()).toEqual([503, 'the database does not answer'])
  })

  it('gives a new installation a random id and token and puts it in the quarantine', async () => {
    const one = await register()
    const two = await register()
    expect(one.token).toMatch(/^[0-9a-f]{64}$/)
    expect(two.token).not.toBe(one.token)
    expect(two.id).not.toBe(one.id)
    expect(stored()['installs']).toEqual([one, two].sort((a, b) => (a.id < b.id ? -1 : 1)).map(({ id }) => expect.objectContaining({ id, known: 0, platform: 'darwin', created: TODAY, diagnosis: null })))
  })

  it('keeps a Diagnosis once and answers 204', async () => {
    const install = await register()
    const diagnosis = diagnosisOf(install)
    for (let time = 0; time < 2; time += 1) expect((await signed('/v1/diagnosis', install, diagnosis)).status).toBe(204)
    expect(stored()['diagnoses']).toEqual([{ install: install.id, id: diagnosis.id, day: TODAY, fingerprint: FINGERPRINT, json: JSON.stringify(diagnosis) }])
  })

  it('writes no address, no token and nothing of a refused body into an answer, the database or the console', async () => {
    const install = await register()
    const text = 'a-text-of-the-sender'
    const answers = [
      await signed('/v1/report', install, reportOf(install)),
      await signed('/v1/diagnosis', install, diagnosisOf(install)),
      await signed('/v1/report', install, { ...reportOf(install), [text]: text }),
      await signed('/v1/report', install, { ...reportOf(install), day: text }),
      await signed('/v1/report', install, text),
      await send('/v1/report', text),
      await send(`/${text}`, text),
    ]
    // D1 quotes the value in some of its messages.
    db.broken = new Error(`D1_TYPE_ERROR: Type 'object' not supported for value '${text} ${install.token}'`)
    answers.push(await signed('/v1/report', install, reportOf(install)))
    db.broken = undefined
    expect(answers.map(({ status }) => status)).toEqual([200, 204, 400, 400, 400, 401, 404, 500])

    const console = JSON.stringify(logged.flatMap((spy) => spy.mock.calls))
    expect(console).toContain('[insights] POST /v1/report failed: Error D1_TYPE_ERROR')
    const everything = [...(await Promise.all(answers.map(async (answer) => JSON.stringify([...answer.headers]) + (await answer.text())))), JSON.stringify(db.dump()), console].join('\n')
    for (const secret of [SENDER_IP, install.token, text]) expect(everything).not.toContain(secret)
  })
})

describe('the configuration', () => {
  // Read as text: cf/config is in the node_modules of insights-server/ only.
  const config = readFileSync(join(import.meta.dirname, '../../insights-server/cloudflare.config.ts'), 'utf8')

  it('keeps the headers of a request, the IP among them, out of the logs of Cloudflare', () => {
    expect(config).toMatch(/^ *logs: \{ enabled: true, invocationLogs: false \},$/m)
    expect(config).toMatch(/^ *traces: \{ enabled: false \},$/m)
  })

  it('cleans every night, works off the two queues every ten minutes and has one address', () => {
    expect(config).toContain("triggers: [triggers.scheduled({ schedule: '17 3 * * *' }), triggers.scheduled({ schedule: '*/10 * * * *' }), ")
    expect(config).toMatch(/^ *previewUrls: false,$/m)
  })
})

describe('the SQL of the README', () => {
  const readme = readFileSync(join(import.meta.dirname, '../../insights-server/README.md'), 'utf8')
  /** The statements of the table "By hand, in the dashboard". */
  const statements = [...readme.matchAll(/^\|.*\| `((?:SELECT|UPDATE|DELETE) .*)` \|$/gm)].map(([, sql]) => sql ?? '')
  const statement = (start: string): string => {
    const found = statements.find((sql) => sql.startsWith(start))
    if (!found) throw new Error(`the README has no statement that starts with ${start}`)
    return found
  }

  it('runs, every statement of it', () => {
    expect(statements).toHaveLength(23)
    for (const sql of statements) db.sqlite.prepare(sql).all()
  })

  it('answers whether the search for causes stays: who sent a Report, the causes with their marks, and the switch', async () => {
    const [weekly, silent, stranger] = [await register(), await register(), await register()]
    for (const { id } of [weekly, silent]) db.sqlite.exec(statement('UPDATE installs').replace('\u2026', id))
    const [right, unmarked, none, foreign] = ['1', '2', '3', '4'].map((digit) => digit.repeat(16)) as [string, string, string, string]
    const errors = [right, unmarked, none, foreign].map((fingerprint) => errorGroup({ fingerprint }))
    await signed('/v1/report', weekly, reportOf(weekly, { errors }))
    await signed('/v1/report', silent, reportOf(silent, { day: dayBefore(TODAY, 8) }))
    await signed('/v1/report', stranger, reportOf(stranger, { errors }))
    const cause = { outcome: 'cause', cause: 'The wait has no end.' } as const
    for (const fingerprint of [right, unmarked]) await signed('/v1/diagnosis', weekly, diagnosisOf(weekly, { ...cause, fingerprint }))
    await signed('/v1/diagnosis', weekly, diagnosisOf(weekly, { fingerprint: none }))
    await signed('/v1/diagnosis', stranger, diagnosisOf(stranger, { ...cause, fingerprint: foreign }))
    const issue = db.sqlite.prepare('INSERT INTO issues (fingerprint, number, created, verdict) VALUES (?, ?, ?, ?)')
    issue.run(right, 12, '2027-02-03', 'right')
    issue.run(unmarked, 11, '2027-02-02', null)
    issue.run(none, 10, '2027-02-01', null)
    issue.run(foreign, 9, '2027-02-01', null)

    // SQLite has a clock of its own.
    const share = statement('SELECT count(*) AS known').replace("'now'", `'${TODAY}'`)
    expect(db.sqlite.prepare(share).all()).toEqual([{ known: 2, sent: 1, percent: 50 }])
    expect(db.sqlite.prepare(statement('SELECT number, label')).all()).toEqual([
      { number: 11, label: '[autopilot]', template: 'stopped after <n> s', mark: 'no mark yet' },
      { number: 12, label: '[autopilot]', template: 'stopped after <n> s', mark: 'right' },
    ])

    db.sqlite.exec(`UPDATE installs SET diagnosis = 'local' WHERE id = '${weekly.id}'; UPDATE installs SET diagnosis = 'off' WHERE id = '${silent.id}'`)
    db.sqlite.exec(statement("UPDATE installs SET diagnosis = NULL WHERE diagnosis = 'local'"))
    expect(db.sqlite.prepare('SELECT diagnosis FROM installs WHERE id IN (?, ?) ORDER BY diagnosis').all(weekly.id, silent.id)).toEqual([{ diagnosis: null }, { diagnosis: 'off' }])
  })

  it('removes what a stranger left and nothing of a known installation', async () => {
    const stranger = await register()
    const friend = await register()
    const only = (fingerprint: string): Partial<Report> => ({ errors: [errorGroup(), errorGroup({ fingerprint })] })
    await signed('/v1/report', stranger, reportOf(stranger, only('b'.repeat(16))))
    db.sqlite.exec(statement('UPDATE installs').replace('\u2026', friend.id))
    await signed('/v1/report', friend, reportOf(friend, only('c'.repeat(16))))

    db.sqlite.exec(statement('DELETE FROM installs').replace('\u2026', stranger.id))
    const leftovers = statement('DELETE FROM diagnoses')
    for (const table of ['diagnoses', 'group_days', 'usage_days', 'code_days']) db.sqlite.exec(leftovers.replace('diagnoses', table))
    db.sqlite.exec(statement('DELETE FROM reports'))
    db.sqlite.exec(statement('DELETE FROM groups'))

    expect(JSON.stringify(stored())).not.toContain(stranger.id)
    expect(stored()['reports']).toEqual([expect.objectContaining({ install: friend.id })])
    expect(stored()['groups']).toEqual([FINGERPRINT, 'c'.repeat(16)].map((fingerprint) => expect.objectContaining({ fingerprint, known: 1 })))
  })
})

describe('the cleaning', () => {
  const clean = (): Promise<void> => worker.scheduled({ cron: '17 3 * * *', scheduledTime: Date.parse(`${TODAY}T03:17:00Z`) }, { DB: db })
  const daysOf = (table: string): unknown[] => db.sqlite.prepare(`SELECT day FROM ${table} ORDER BY day`).all().map((row) => row['day'])

  it.each([
    ['reports', 90, "INSERT INTO reports VALUES ('i', $id, $day, '{}')"],
    ['diagnoses', 90, "INSERT INTO diagnoses VALUES ('i', $id, $day, 'f', '{}')"],
    ['group_days', 400, 'INSERT INTO group_days VALUES ($id, $id, $day, 1, 1)'],
    ['usage_days', 400, 'INSERT INTO usage_days VALUES ($id, $id, $day, 1)'],
    ['code_days', 400, 'INSERT INTO code_days VALUES ($id, $day, 1, 1, 1, 1, 1, 1, 1, 1, 1)'],
    ['limits', 7, 'INSERT INTO limits VALUES ($id, $day, 1, 1)'],
    ['diagnose_days', 7, "INSERT INTO diagnose_days VALUES ('f', $day, $id)"],
  ])('keeps %s of the day %i days ago and deletes the day before it', async (table, days, insert) => {
    const kept = dayBefore(TODAY, days)
    for (const day of [dayBefore(TODAY, days + 1), kept, TODAY]) db.sqlite.prepare(insert).run({ $id: day, $day: day })
    await clean()
    expect(daysOf(table)).toEqual([kept, TODAY])
  })

  it('counts the days over the end of a month and of a leap year', () => {
    expect(dayBefore('2027-03-01', 1)).toBe('2027-02-28')
    expect(dayBefore('2028-03-01', 1)).toBe('2028-02-29')
    expect(dayBefore('2026-12-31', -1)).toBe('2027-01-01')
  })

  it('goes on in portions, up to 15 000 rows of a table in a night', async () => {
    const add = (rows: number): void => {
      db.sqlite.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO limits SELECT 'i' || i, '2026-01-01', 1, 1 FROM n").run(rows)
    }
    add(7_000)
    await clean()
    expect(daysOf('limits')).toEqual([])
    add(15_010)
    await clean()
    expect(daysOf('limits')).toHaveLength(10)
  })

  it('that fails says so without the text of the error', async () => {
    db.broken = new Error('D1_ERROR: no such table: a-text')
    await expect(clean()).rejects.toThrow(/^the cleaning failed: Error D1_ERROR$/)
  })
})
