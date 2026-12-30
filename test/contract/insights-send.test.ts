// The sending of the daily Reports (src/main/insights/service.ts and send.ts, worfy-insights ticket 05) against the Worker
// of ticket 04, in one process: a server on 127.0.0.1 hands each request to the Worker over the stand-in for its database, or
// answers as a test says. No other address is asked.
import { timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../insights-server/src/index'
import { LocalD1 } from '../../insights-server/test/d1'
import { Cleaner, type PrivateNames } from '../../src/main/insights/clean'
import { writePrivate, writeReport } from '../../src/main/insights/outbox'
import { readAnswers } from '../../src/main/insights/send'
import { FIRST_SEND_MS, Insights, SEND_EVERY_MS, type InsightsOptions } from '../../src/main/insights/service'
import { REPORT_BYTES_MAX, reportSchema, TEXT_MAX, type OutboxReport } from '../../src/shared/insights/schema'
import { z } from 'zod'
import { linesOf, MAC, secretsOf, WINDOWS } from '../insights-people'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('../../src/main/insights/send', async (original) => {
  const real = await original<typeof import('../../src/main/insights/send')>()
  return { ...real, readAnswers: vi.fn(real.readAnswers) }
})

const NOON = Date.parse('2027-02-15T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const FINGERPRINT = 'a1b2c3d4e5f60718'

interface Asked {
  path: string
  body: string
  headers: IncomingHttpHeaders
}
type Reply = { status: number; body?: string; headers?: Record<string, string> } | 'never' | undefined

let folder: string
let db: LocalD1
let server: Server
let address: URL
let asked: Asked[]
/** What the test answers in place of the Worker. */
let reply: (request: Asked) => Reply
let warned: string[]
let open: Insights[]

beforeEach(async () => {
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: NOON })
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-send-')))
  db = new LocalD1()
  asked = []
  warned = []
  open = []
  reply = () => undefined
  server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const one: Asked = { path: request.url!, body: Buffer.concat(chunks).toString('utf8'), headers: request.headers }
      asked.push(one)
      const own = reply(one)
      if (own === 'never') return
      if (own !== undefined) {
        response.writeHead(own.status, own.headers).end(own.body)
        return
      }
      const headers = { 'content-type': 'application/json', ...(one.headers.authorization === undefined ? {} : { authorization: one.headers.authorization }) }
      void worker.fetch(new Request(`https://insights.example.com${one.path}`, { method: 'POST', body: one.body, headers }), { DB: db }).then(async (answer) => {
        response.writeHead(answer.status).end(await answer.text())
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  address = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
})
afterEach(async () => {
  for (const insights of open) insights.stop()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.useRealTimers()
  chmodSync(folder, 0o700)
  removeTestTree(folder)
})

const at = (...path: string[]): string => join(folder, ...path)
const outbox = (): string[] => (existsSync(at('outbox')) ? readdirSync(at('outbox')).sort() : [])
const read = (...path: string[]): unknown => JSON.parse(readFileSync(at(...path), 'utf8'))

const report = (over: Partial<OutboxReport> = {}): OutboxReport => ({
  v: 1,
  id: crypto.randomUUID(),
  day: '2027-02-14',
  app: { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] },
  errors: [{ fingerprint: FINGERPRINT, rules: 1, kind: 'log', label: 'autopilot', template: 'stopped after <n> s', functions: [], count: 3, firstBuild: 3480, lastBuild: 3490, examples: ['[autopilot] stopped after 12 s'] }],
  unlabelled: 2,
  usage: { session: 4 },
  code: { added: { code: 1, tests: 2, docs: 3 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 1, tickets: 1 },
  ...over,
})
/** A Report that waits, as the collector leaves it. */
const waits = (over: Partial<OutboxReport> = {}): OutboxReport => {
  const made = report(over)
  const file = writeReport(at('outbox'), made, Date.now())
  // The clock of the disk is not the one the test sets.
  utimesSync(file, new Date(), new Date())
  return made
}

let on = true
const NOBODY: PrivateNames = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }
/** The Insights of a person who was told, unless `told` says otherwise. */
function insights({ told = true, ...over }: Partial<InsightsOptions> & { told?: boolean } = {}): Insights {
  on = true
  const made = new Insights({
    folder,
    address,
    version: '0.4.0+71e3506',
    platform: 'darwin',
    build: '3490',
    isOn: () => on,
    setOn: (next) => void (on = next),
    cleaner: () => Promise.resolve(new Cleaner(NOBODY, '/app')),
    withoutConnectors: (report) => report,
    count: () => () => undefined,
    changed: () => undefined,
    buildNumber: 3490,
    fixedChanged: () => undefined,
    now: Date.now,
    warn: (message) => warned.push(message),
    ...over,
  })
  open.push(made)
  if (told) {
    made.tell()
    made.update()
  }
  return made
}

const TOKEN = 'b'.repeat(64)
/** An installation the server knows, of a person who was told: what waits from here on is not deleted. */
const install = (): string => {
  insights()
  const id = crypto.randomUUID()
  writePrivate(folder, 'install.json', z.object({ id: z.string(), token: z.string() }), { id, token: TOKEN })
  return id
}
const ANSWER = { groups: [], diagnosis: 'off' }
const taken = (more: object = {}): Reply => ({ status: 200, body: JSON.stringify({ ...ANSWER, ...more }) })

describe('a Report that waits', () => {
  it('is sent after a registration, and last.json is the body the server took, byte for byte', async () => {
    const made = insights()
    const older = waits({ day: '2027-02-13' })
    const newer = waits()
    await made.send()

    expect(asked.map(({ path }) => path)).toEqual(['/v1/register', '/v1/report', '/v1/report'])
    const { id, token } = read('install.json') as { id: string; token: string }
    expect(asked.map(({ headers }) => headers.authorization)).toEqual([undefined, `Bearer ${token}`, `Bearer ${token}`])
    expect(new Set(asked.map(({ headers }) => headers['user-agent']))).toEqual(new Set(['worfy/0.4.0+71e3506']))
    expect(asked.slice(1).map(({ body }) => reportSchema.parse(JSON.parse(body)))).toEqual([older, newer].map((each) => ({ ...each, install: id })))

    expect(outbox()).toEqual([])
    expect(readFileSync(at('sent', 'last.json')).equals(Buffer.from(asked[2]!.body))).toBe(true)
    expect(made.lastSent()).toBe(asked[2]!.body)
    expect(read('answers.json')).toEqual({ v: 1, at: '2027-02-15T12:00:00.000Z', build: '3490', answer: { groups: [{ fingerprint: FINGERPRINT, state: 'known' }], diagnosis: 'off' } })
    expect(made.state()).toEqual({ available: true, on: true, stopped: false, toTell: false, causesHere: false, lastSent: '2027-02-15T12:00:00.000Z', withoutTexts: false, refused: null, install: id })
    const { reports } = db.dump()
    expect(reports).toHaveLength(2)
    expect(warned).toEqual([])

    // A later one goes with the same installation.
    waits({ day: '2027-02-15' })
    await made.send()
    expect(asked.map(({ path }) => path).slice(3)).toEqual(['/v1/report'])
  })

  it.skipIf(process.platform === 'win32')('leaves files only the person can read', async () => {
    const made = insights()
    waits()
    await made.send()
    for (const file of ['install.json', 'answers.json', 'notice.json', 'sending.json', join('sent', 'last.json')]) expect(statSync(at(file)).mode & 0o777, file).toBe(0o600)
    expect(statSync(at('sent')).mode & 0o777).toBe(0o700)
  })

  it('and nothing waits: not even a registration', async () => {
    await insights().send()
    expect(asked).toEqual([])
  })

  it('is looked for a minute after the start, then each hour, and not after the quit', () => {
    vi.useFakeTimers({ now: NOON })
    const made = insights({ told: true })
    const send = vi.spyOn(made, 'send').mockResolvedValue()
    made.start()
    vi.advanceTimersByTime(FIRST_SEND_MS - 1)
    expect(send).toHaveBeenCalledTimes(0)
    vi.advanceTimersByTime(1)
    expect(send).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2 * SEND_EVERY_MS)
    expect(send).toHaveBeenCalledTimes(3)
    made.stop()
    vi.advanceTimersByTime(2 * SEND_EVERY_MS)
    expect(send).toHaveBeenCalledTimes(3)
  })
})

describe('no request at all', () => {
  it('before the person was told', async () => {
    const made = insights({ told: false })
    waits()
    await made.send()
    expect(made.state()).toMatchObject({ toTell: true, install: null })
    expect(asked).toEqual([])
    expect(outbox()).toHaveLength(1)
  })

  it('while the switch is off', async () => {
    const made = insights()
    waits()
    on = false
    await made.send()
    expect(asked).toEqual([])
  })

  it('once a later worfy has a group of fields the person was not told of', async () => {
    writeFileSync(at('notice.json'), JSON.stringify({ v: 1, groups: ['errors', 'usage'] }))
    const made = insights({ told: false })
    waits()
    await made.send()
    expect(asked).toEqual([])
    expect(made.state().toTell).toBe(true)
    made.tell()
    expect(made.state().toTell).toBe(false)
    expect(insights({ told: false }).state().toTell).toBe(false)
  })
})

it('what was counted before the person was told is deleted and never sent', async () => {
  const count = vi.fn(() => () => undefined)
  const made = insights({ told: false, count })
  made.start()
  waits()
  for (const name of ['day.json', 'merged.json']) writeFileSync(at(name), '{}')
  expect(count).not.toHaveBeenCalled()
  made.tell()
  expect(count).toHaveBeenCalledTimes(1)
  expect(outbox()).toEqual([])
  expect(existsSync(at('day.json')) || existsSync(at('merged.json'))).toBe(false)
  await made.send()
  expect(asked).toEqual([])
  // Told again, by another window: what is counted since stays.
  waits()
  made.tell()
  expect(outbox()).toHaveLength(1)
})

describe('the answers of the server', () => {
  it.each<[string, Reply]>([
    ['503', { status: 503 }],
    ['404', { status: 404 }],
    ['403 of Cloudflare', { status: 403, body: 'error code: 1010' }],
    ['no JSON', { status: 200, body: '<html>' }],
    ['JSON of another form', { status: 200, body: '{"groups":[]}' }],
    ['a redirect', { status: 307, headers: { location: '/v1/elsewhere' } }],
  ])('%s: the file waits, and the next attempt sends it', async (_name, answer) => {
    install()
    const made = insights()
    waits({ day: '2027-02-13' })
    waits()
    reply = () => answer
    await made.send()
    // The one after it is not tried, and no other address is.
    expect(asked.map(({ path }) => path)).toEqual(['/v1/report'])
    expect(outbox()).toHaveLength(2)
    expect(made.state().lastSent).toBeNull()
    reply = () => taken()
    await made.send()
    expect(outbox()).toEqual([])
  })

  it('none in time, and nobody there: the file waits', async () => {
    install()
    waits()
    reply = () => 'never'
    await insights({ timeoutMs: 50 }).send()
    expect(asked).toHaveLength(1)
    await insights({ address: new URL('http://127.0.0.1:1/') }).send()
    expect(warned).toEqual(['the reports wait: the server cannot be reached', 'the reports wait: the server cannot be reached'])
    expect(outbox()).toHaveLength(1)
  })

  // A folder that takes no new file stands in for a disk that is full; Windows knows no such mode.
  it.skipIf(process.platform === 'win32').each([
    ['from the start on', true, []],
    ['once the server answered', false, ['/v1/register', '/v1/report']],
  ])('a disk that is full %s: the server is not asked for an installation every hour', async (_name, atOnce, first) => {
    const made = insights()
    waits({ day: '2027-02-13' })
    const full = (): Reply => {
      chmodSync(folder, 0o500)
      return undefined
    }
    if (atOnce) full()
    else reply = full
    await made.send()
    expect(asked.map(({ path }) => path)).toEqual(first)
    for (let hour = 1; hour < 5; hour += 1) {
      vi.setSystemTime(NOON + hour * SEND_EVERY_MS)
      waits()
      await made.send()
      // After a restart too.
      await insights().send()
    }
    expect(asked.filter(({ path }) => path === '/v1/register')).toHaveLength(first.length === 0 ? 0 : 1)
    reply = () => undefined
    chmodSync(folder, 0o700)
    vi.setSystemTime(NOON + DAY)
    waits({ day: '2027-02-15' })
    await insights().send()
    expect(outbox()).toEqual([])
  })

  // A folder in the place of a file stands in for the refusal of the system, on Windows too.
  const locked = (name: string): string => {
    const text = readFileSync(at(name), 'utf8')
    rmSync(at(name))
    mkdirSync(at(name))
    return text
  }

  it('the last answer cannot be read: worfy starts all the same, and the next answer takes its place', async () => {
    install()
    waits()
    await insights().send()
    const answer = locked('answers.json')
    const made = insights()
    expect(made.state()).toMatchObject({ on: true, stopped: false, causesHere: false, lastSent: null })
    expect(made.fixed()).toBeNull()
    expect(warned).toEqual([expect.stringMatching(/^the last answer of the server could not be read: E[A-Z]+$/)])
    rmdirSync(at('answers.json'))
    writeFileSync(at('answers.json'), answer)
    await made.send()
    expect(made.state().lastSent).toBe((JSON.parse(answer) as { at: string }).at)
  })

  it('the last answer is held by another program for a moment: it is read all the same', async () => {
    install()
    waits()
    await insights().send()
    const { at: sentAt } = read('answers.json') as { at: string }
    vi.mocked(readAnswers).mockImplementationOnce(() => {
      throw Object.assign(new Error('EBUSY: open'), { code: 'EBUSY' })
    })
    expect(insights().state().lastSent).toBe(sentAt)
    expect(warned).toEqual([])
  })

  it('the last answer cannot be read after a sending: that of before holds, and the sending does not reject', async () => {
    install()
    waits()
    reply = () => taken({ diagnosis: 'local' })
    const made = insights()
    await made.send()
    const before = made.state()
    expect(before.causesHere).toBe(true)
    locked('answers.json')
    await made.send()
    expect(made.state()).toEqual(before)
  })

  it.each(['install.json', 'sending.json'])('%s cannot be read: the state is told without it, and no other installation is asked for', async (name) => {
    const first = insights()
    waits()
    await first.send()
    const requests = asked.length
    locked(name)
    waits({ day: '2027-02-13' })
    const made = insights()
    expect(made.state()).toMatchObject({ on: true, refused: null, withoutTexts: false, ...(name === 'install.json' ? { install: null } : {}) })
    await made.send()
    expect(asked).toHaveLength(requests)
    expect(outbox()).toHaveLength(1)
    expect(warned).toContainEqual(expect.stringMatching(/^the sending of the reports stopped short: E[A-Z]+$/))
  })

  it('a registration nobody answered is tried again in an hour', async () => {
    const made = insights()
    waits()
    reply = () => ({ status: 503 })
    await made.send()
    reply = () => undefined
    await made.send()
    expect(asked.map(({ path }) => path)).toEqual(['/v1/register', '/v1/register', '/v1/report'])
  })

  it('401: one new registration a day', async () => {
    install()
    const made = insights()
    waits()
    // The Worker knows no such token.
    await made.send()
    expect(asked.map(({ path }) => path)).toEqual(['/v1/report', '/v1/register', '/v1/report'])
    expect(outbox()).toEqual([])
    const { id } = read('install.json') as { id: string }
    expect(reportSchema.parse(JSON.parse(asked[2]!.body)).install).toBe(id)

    db.sqlite.exec('DELETE FROM installs')
    waits({ day: '2027-02-15' })
    await made.send()
    expect(asked.map(({ path }) => path).slice(3)).toEqual(['/v1/report'])
    expect(outbox()).toHaveLength(1)
    vi.setSystemTime(NOON + DAY)
    await made.send()
    expect(asked.map(({ path }) => path).slice(4)).toEqual(['/v1/report', '/v1/register', '/v1/report'])
    expect(outbox()).toEqual([])
  })

  it.each([400, 413])('%i: the file is deleted, the log has the code, and the next one goes', async (status) => {
    install()
    waits({ day: '2027-02-13' })
    waits()
    reply = ({ body }) => (body.includes('"2027-02-13"') ? { status, body: '{"field":"errors.0"}' } : taken())
    await insights().send()
    expect(asked).toHaveLength(2)
    expect(outbox()).toEqual([])
    expect(warned).toEqual([`the server refused the report of 2027-02-13 with ${status}: it was deleted, for sending it again would not help`])
    expect(JSON.parse(readFileSync(at('sent', 'last.json'), 'utf8'))).toMatchObject({ day: '2027-02-14' })
    expect(open.at(-1)!.state().refused).toBeNull()
    waits({ day: '2027-02-15' })
    reply = () => ({ status })
    await open.at(-1)!.send()
    // The screen says it, after a restart too, until the server takes one again.
    expect([open.at(-1)!.state().refused, insights().state().refused]).toEqual([{ day: '2027-02-15', status }, { day: '2027-02-15', status }])
    waits({ day: '2027-02-15' })
    reply = () => taken()
    await open.at(-1)!.send()
    expect(open.at(-1)!.state().refused).toBeNull()
  })

  it('429: nothing until the next day by UTC, over a restart too', async () => {
    install()
    waits()
    reply = () => ({ status: 429 })
    await insights().send()
    vi.setSystemTime('2027-02-15T23:59:00.000Z')
    await insights().send()
    expect(asked).toHaveLength(1)
    vi.setSystemTime('2027-02-16T00:01:00.000Z')
    reply = () => taken()
    await insights().send()
    expect(asked).toHaveLength(2)
    expect(outbox()).toEqual([])
  })

  it('429 to a registration: the same', async () => {
    const made = insights()
    waits()
    reply = () => ({ status: 429 })
    await made.send()
    await made.send()
    expect(asked.map(({ path }) => path)).toEqual(['/v1/register'])
    expect(existsSync(at('install.json'))).toBe(false)
  })

  it('`stop`: this build counts and sends nothing more, the next one does', async () => {
    install()
    const ends: boolean[] = []
    const count = vi.fn(() => (drop: boolean) => void ends.push(drop))
    const made = insights({ count })
    waits({ day: '2027-02-13' })
    waits()
    reply = () => taken({ stop: true })
    await made.send()
    // What was counted stays on the disk: it is the switch that deletes.
    expect([asked.length, ends, outbox().length, made.state().stopped]).toEqual([1, [false], 1, true])
    const again = insights({ count })
    again.start()
    await again.send()
    expect([asked.length, count.mock.calls.length, again.state().stopped]).toEqual([1, 1, true])

    const next = insights({ count, build: '3491' })
    next.start()
    await next.send()
    expect([asked.length, count.mock.calls.length, next.state().stopped]).toEqual([2, 2, true])
  })

  it('a field a later server adds does not stop this build: the Report is taken, and `stop` is heard', async () => {
    const id = crypto.randomUUID()
    const made = insights()
    waits()
    reply = ({ path }) =>
      path === '/v1/register'
        ? { status: 200, body: JSON.stringify({ id, token: TOKEN, later: 1 }) }
        : taken({ stop: true, later: { a: 1 }, groups: [{ fingerprint: FINGERPRINT, state: 'known', later: 1 }] })
    await made.send()
    expect([outbox(), made.state()]).toEqual([[], expect.objectContaining({ stopped: true, install: id })])
    expect(read('answers.json')).toMatchObject({ answer: { groups: [{ fingerprint: FINGERPRINT, state: 'known' }], stop: true } })
    expect(insights().state().stopped).toBe(true)
  })

  it('the errors it wants lines of the log for are those it diagnoses itself', async () => {
    install()
    const made = insights()
    expect(made.wantContext()).toEqual([])
    const groups = [
      { fingerprint: FINGERPRINT, state: 'new', diagnose: true },
      { fingerprint: 'b1b2c3d4e5f60718', state: 'known' },
    ]
    for (const [diagnosis, wanted] of [
      ['server', [FINGERPRINT]],
      ['local', []],
    ] as const) {
      waits()
      reply = () => taken({ groups, diagnosis })
      await made.send()
      expect(made.wantContext(), diagnosis).toEqual(wanted)
    }
  })

  it('the token is in install.json alone, whatever goes wrong', async () => {
    const id = install()
    for (const answer of [{ status: 503 }, { status: 400 }, { status: 401 }, { status: 200, body: `{"token":"${TOKEN}"}` }, taken()]) {
      waits()
      reply = () => answer as Reply
      await insights().send()
      if (!existsSync(at('install.json'))) writePrivate(folder, 'install.json', z.object({ id: z.string(), token: z.string() }), { id, token: TOKEN })
    }
    expect(warned.length).toBeGreaterThan(2)
    expect(warned.join('\n')).not.toContain(TOKEN)
    const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    expect(files.map(({ name }) => name)).toEqual(expect.arrayContaining(['last.json', 'install.json', 'answers.json']))
    for (const { parentPath, name } of files) if (name !== 'install.json') expect(readFileSync(join(parentPath, name), 'utf8'), name).not.toContain(TOKEN)
  })

  it('a file that is no Report is deleted unsent', async () => {
    install()
    waits()
    writeFileSync(at('outbox', outbox()[0]!), '{"v":1,"path":"/Users/user/shop"}')
    await insights().send()
    expect(asked).toEqual([])
    expect(outbox()).toEqual([])
    expect(warned.join()).not.toContain('shop')
  })
})

describe('the switch turned off', () => {
  it.each([
    ['a Report', true, '/v1/report'],
    ['the registration', false, '/v1/register'],
  ])('while %s is under way: the request is cut off, and what was counted is gone', async (_name, registered, path) => {
    if (registered) install()
    const ends: boolean[] = []
    const made = insights({ count: () => (drop) => void ends.push(drop) })
    waits({ day: '2027-02-13' })
    waits()
    for (const name of ['day.json', 'merged.json']) writeFileSync(at(name), '{}')
    let cut = false
    server.on('connection', (socket) => socket.on('close', () => (cut = true)))
    reply = () => 'never'
    const sending = made.send()
    await vi.waitFor(() => expect(asked.map((one) => one.path)).toEqual([path]), { timeout: ms(10_000) })
    const before = readdirSync(folder).filter((name) => !['day.json', 'merged.json'].includes(name))
    on = false
    made.update()
    expect(outbox()).toEqual([])
    await sending
    await vi.waitFor(() => expect(cut).toBe(true), { timeout: ms(10_000) })
    expect(readdirSync(folder).sort()).toEqual(before.sort())
    expect([outbox(), ends, warned, asked.length]).toEqual([[], [true], [], 1])
  })

  it('and on again: a new count begins, and the installation is the same', async () => {
    const id = install()
    const count = vi.fn(() => () => undefined)
    const made = insights({ count })
    made.turn(false)
    expect(made.state()).toMatchObject({ on: false, toTell: false, install: id })
    made.turn(true)
    expect(count).toHaveBeenCalledTimes(2)
    waits()
    reply = () => taken()
    await made.send()
    expect(asked).toHaveLength(1)
  })

  it('before the notice: there is nothing to tell; on again there is', () => {
    const made = insights({ told: false })
    made.turn(false)
    expect(made.state()).toMatchObject({ on: false, toTell: false })
    made.tell()
    expect(read('notice.json')).toEqual({ v: 1, groups: [], refused: true })
    made.turn(true)
    expect(made.state()).toMatchObject({ on: true, toTell: true })
    expect(insights({ told: false }).state()).toMatchObject({ on: true, toTell: true })
  })

  it('stays off, whatever the settings say later, until the switch is pressed', async () => {
    insights().turn(false)
    expect(read('notice.json')).toMatchObject({ refused: true })
    // The file of the settings is gone, and their default is on.
    const count = vi.fn(() => () => undefined)
    const made = insights({ told: false, count })
    made.start()
    waits()
    await made.send()
    expect([on, made.state().on, made.state().toTell, count.mock.calls.length, asked.length]).toEqual([true, false, false, 0, 0])
    made.turn(true)
    expect([made.state().on, made.state().toTell, count.mock.calls.length]).toEqual([true, false, 1])
    expect(insights({ told: false }).state().on).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('stays off in this run when the refusal could not be written, and is not on when that could not be', () => {
    const made = insights()
    chmodSync(folder, 0o500)
    made.turn(false)
    expect([on, made.state().on, warned.length]).toEqual([false, false, 1])
    on = true
    expect(made.state().on).toBe(false)
    expect(() => made.turn(true)).toThrow()
    expect(made.state().on).toBe(false)
    chmodSync(folder, 0o700)
    made.turn(true)
    expect([made.state().on, read('notice.json')]).toEqual([true, { v: 1, groups: expect.any(Array) as string[] }])
  })

  it.skipIf(process.platform === 'win32')('is saved when the refusal was, whatever became of the settings', () => {
    const setOn = (next: boolean): void => {
      if (!next) throw new Error('the disk is full')
      on = next
    }
    const made = insights({ setOn })
    made.turn(false)
    expect([made.state().on, on, insights({ told: false }).state().on]).toEqual([false, true, false])
    // Neither of the two: that is said, also when the person presses again.
    made.turn(true)
    chmodSync(folder, 0o500)
    expect(() => made.turn(false)).toThrow('the disk is full')
    expect(() => made.turn(false)).toThrow('the disk is full')
    chmodSync(folder, 0o700)
    made.turn(false)
    expect(insights({ told: false }).state().on).toBe(false)
  })

  it('a refusal that cannot be read is one', () => {
    writeFileSync(at('notice.json'), JSON.stringify({ v: 1, groups: ['errors'], refused: 'perhaps' }))
    expect(insights({ told: false }).state().on).toBe(false)
  })

  it('a file of the notice that the system does not let worfy read is a refusal in this run, and stays as it is', async () => {
    install()
    waits()
    const text = readFileSync(at('notice.json'), 'utf8')
    // A folder in its place stands in for the refusal of the system, on Windows too.
    rmSync(at('notice.json'))
    mkdirSync(at('notice.json'))
    const count = vi.fn(() => () => undefined)
    const made = insights({ told: false, count })
    made.start()
    await made.send()
    expect([made.state().on, made.state().toTell, count.mock.calls.length, asked.length, warned.length]).toEqual([false, false, 0, 0, 1])
    expect(statSync(at('notice.json')).isDirectory()).toBe(true)
    rmdirSync(at('notice.json'))
    writeFileSync(at('notice.json'), text)
    expect(insights({ told: false }).state().on).toBe(true)
    // The switch, pressed, takes it away here too.
    made.turn(true)
    expect(made.state()).toMatchObject({ on: true, toTell: true })
  })

  it('takes everything that was counted, also what a write left half done and what was set aside; each file by itself', async () => {
    const made = insights()
    waits()
    const id = crypto.randomUUID()
    // A folder with the name of a Report: it cannot be deleted as a file.
    mkdirSync(at('outbox', `2027-02-14-${id}.json`))
    const counted = ['day.json', 'merged.json', 'fixed.json', '.fixed.json.77.tmp', 'fixed.json.unreadable-2027-02-14T01-02-03-004Z', '.day.json.77.tmp', '.merged.json.77.tmp', 'day.json.unreadable-2027-02-14T01-02-03-004Z', 'merged.json.unreadable-2027-02-14T01-02-03-004Z-1', join('outbox', `.2027-02-14-${id}.json.77.tmp`), join('outbox', `2027-02-13-${id}.json.unreadable-2027-02-14T01-02-03-004Z`)]
    const kept = ['install.json', 'day.json.txt', 'notes.txt', join('outbox', 'notes.txt')]
    for (const name of [...counted, ...kept]) writeFileSync(at(name), '{}')
    made.turn(false)
    expect(counted.filter((name) => existsSync(at(name)))).toEqual([])
    expect(kept.filter((name) => existsSync(at(name)))).toEqual(kept)
    expect(outbox().filter((name) => name.endsWith('.json'))).toHaveLength(1)
    expect(warned).toEqual([expect.stringContaining('could not be deleted')])
  })

  it('and on again: a Report that could not be deleted is not sent in this run', async () => {
    install()
    const made = insights()
    const { day, id } = waits()
    const file = at('outbox', `${day}-${id}.json`)
    const text = readFileSync(file, 'utf8')
    // Busy, as a file may be on Windows: a folder of its name stands in for it.
    rmSync(file)
    mkdirSync(file)
    made.turn(false)
    rmdirSync(file)
    writeFileSync(file, text)
    made.turn(true)
    await made.send()
    expect([asked, outbox()]).toEqual([[], []])
  })

  it.each(['day.json', 'fixed.json'])('and on again: a count that could not be deleted is not gone on with: %s', async (name) => {
    const found: boolean[] = []
    const made = insights({ count: () => (found.push(existsSync(at(name))), () => undefined) })
    const busy = (): void => void mkdirSync(at(name), { recursive: true })
    busy()
    made.turn(false)
    // Free again by the time the switch is pressed.
    rmdirSync(at(name))
    writeFileSync(at(name), '{}')
    made.turn(true)
    expect(found).toEqual([false, false])

    // Still busy then: no count begins before the file is gone.
    busy()
    made.turn(false)
    made.turn(true)
    expect(found).toHaveLength(2)
    rmdirSync(at(name))
    await made.send()
    expect(found).toEqual([false, false, false])
  })
})

describe('the errors that are fixed', () => {
  const FIXED = { fingerprint: FINGERPRINT, state: 'fixed', fixedIn: 3490, tellUsers: 'It works' }
  const cases = (more: object = {}): void => void writeFileSync(at('fixed.json'), JSON.stringify({ v: 1, days: [], errors: [{ fingerprint: FINGERPRINT, count: 3, lastBuild: 3480, lastDay: '2027-02-14', shown: null, ...more }] }))
  const answered = async (made: Insights, groups: object[] = [FIXED]): Promise<void> => {
    waits()
    reply = () => taken({ groups })
    await made.send()
  }

  it('are known as soon as the server has answered, which is told once for each answer', async () => {
    install()
    const fixedChanged = vi.fn()
    const made = insights({ fixedChanged })
    cases()
    expect(made.fixed()).toBeNull()
    await answered(made)
    expect(made.fixed()?.lines).toEqual(['Fixed: It works. You hit this 3 times.'])
    // Nothing waits: no answer comes.
    await made.send()
    expect(fixedChanged).toHaveBeenCalledTimes(1)
  })

  it('are not named again once shown, over a restart too', async () => {
    install()
    const made = insights()
    cases()
    await answered(made)
    made.fixedShown(made.fixed()!.groups)
    expect([made.fixed(), insights({ told: false }).fixed()]).toEqual([null, null])
    expect(read('fixed.json')).toMatchObject({ errors: [{ count: 3, shown: 3490 }] })
  })

  it('are none in a build without a number, and none that came again today in this build', async () => {
    install()
    const made = insights()
    cases()
    await answered(made)
    expect(insights({ told: false, buildNumber: null }).fixed()).toBeNull()
    const group = { ...report().errors[0]!, firstBuild: 3480, lastBuild: 3490 }
    writeFileSync(at('day.json'), JSON.stringify({ v: 1, days: [{ day: '2027-02-15', id: crypto.randomUUID(), firstBuild: 3480, lastBuild: 3490, unlabelled: 0, groups: [group] }], closed: null }))
    expect(made.fixed()).toBeNull()
  })

  it('are none while the switch is off, and a window that showed them late makes no file', async () => {
    install()
    const made = insights()
    cases()
    await answered(made)
    const { groups } = made.fixed()!
    made.turn(false)
    cases()
    expect(made.fixed()).toBeNull()
    made.fixedShown(groups)
    expect(read('fixed.json')).toMatchObject({ errors: [{ shown: null }] })
  })

  it('keep their count when the person is told of a new group of fields', () => {
    const made = insights({ told: false })
    writePrivate(folder, 'notice.json', z.object({ v: z.literal(1), groups: z.array(z.string()) }), { v: 1, groups: ['errors'] })
    writeFileSync(at('day.json'), '{}')
    cases()
    made.tell()
    expect([existsSync(at('fixed.json')), existsSync(at('day.json'))]).toEqual([true, false])
  })
})

it('the quit cuts the request off, and the file waits for the next start', async () => {
  install()
  const made = insights()
  waits()
  reply = () => 'never'
  const sending = made.send()
  await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: ms(10_000) })
  made.stop()
  await sending
  expect(outbox()).toHaveLength(1)
  expect(warned).toEqual([])
})

describe('the texts of a Report that waits', () => {
  const texts = (template: string, examples: string[], context?: string[]): Partial<OutboxReport> => ({ errors: [{ ...report().errors[0]!, label: 'git', template, examples, ...(context === undefined ? {} : { context }) }] })
  const sent = () => reportSchema.parse(JSON.parse(asked.at(-1)!.body)).errors[0]!

  it('are cleaned once more by the names known as it goes; last.json has what went', async () => {
    install()
    waits(texts('Velvet Lantern could not be read <n> times', ['[git] Velvet Lantern could not be read 3 times'], ['2027-02-14T12:00:00.000Z 3522 error [git] Velvet Lantern could not be read 3 times', '  in feature/lantern-checkout']))
    reply = () => taken()
    const made = insights({ cleaner: () => Promise.resolve(new Cleaner(MAC.names, MAC.app)) })
    await made.send()
    expect(sent()).toMatchObject({
      fingerprint: FINGERPRINT,
      template: '<project> could not be read <n> times',
      examples: ['[git] <project> could not be read 3 times'],
      context: ['2027-02-14T12:00:00.000Z 3522 error [git] <project> could not be read 3 times', '  in <branch>'],
    })
    expect(made.lastSent()).toBe(asked[0]!.body)
  })

  it('stay as they are when they were clean, whatever stands in them', async () => {
    install()
    reply = () => taken()
    for (const person of [MAC, WINDOWS]) {
      const cleaner = new Cleaner(person.names, person.app)
      const lines = linesOf(person).map((line) => cleaner.clean(line.replace(/^\[[^\]]+\] /, '')).text.split('\n')[0]!.slice(0, TEXT_MAX - 60))
      for (let index = 0; index < lines.length; index += 3) {
        const some = lines.slice(index, index + 3)
        waits(texts(some[0]!, some.map((line) => `[git] ${line}`), some.map((line) => `2027-02-14T12:00:00.000Z 3522 error [git] ${line}`)))
        await insights({ cleaner: () => Promise.resolve(cleaner) }).send()
        expect(sent().examples).toEqual(some.map((line) => `[git] ${line}`))
        expect(sent().context).toEqual(some.map((line) => `2027-02-14T12:00:00.000Z 3522 error [git] ${line}`))
      }
      for (const secret of secretsOf(person)) expect(asked.map(({ body }) => body).join('\n'), secret).not.toContain(secret)
    }
  })

  it('grow no Report over the size the server takes', async () => {
    install()
    reply = () => taken()
    const group = report().errors[0]!
    const line = 'velvet '.repeat(40)
    waits({ errors: Array.from({ length: 50 }, (_, index) => ({ ...group, count: index + 1, fingerprint: index.toString(16).padStart(16, '0'), template: line, examples: [line, line, line], context: [line] })) })
    await insights({ cleaner: () => Promise.resolve(new Cleaner({ ...NOBODY, names: { ...NOBODY.names, project: ['velvet'] } }, '/app')) }).send()
    expect(asked).toHaveLength(1)
    expect(Buffer.byteLength(asked[0]!.body)).toBeLessThanOrEqual(REPORT_BYTES_MAX)
    expect(asked[0]!.body).not.toContain('velvet')
    expect(Math.max(...sent().examples.map(({ length }) => length))).toBeLessThanOrEqual(TEXT_MAX)
  })

  it('keep the label worfy wrote, also when a Project is called so', async () => {
    install()
    waits(texts('it failed', ['[git] git failed'], ['2027-02-14T12:00:00.000Z 3522 error [git] git failed']))
    reply = () => taken()
    await insights({ cleaner: () => Promise.resolve(new Cleaner({ ...NOBODY, names: { ...NOBODY.names, project: ['git'] } }, '/app')) }).send()
    expect(sent()).toMatchObject({ label: 'git', examples: ['[git] <project> failed'], context: ['2027-02-14T12:00:00.000Z 3522 error [git] <project> failed'] })
  })

  it('go without the names of the connectors, of a file that already waited too; one that cannot be cleaned stays', async () => {
    install()
    reply = () => taken()
    const group = report().errors[0]!
    const line = '[git] Acme Jira is failed '.padEnd(TEXT_MAX, 'x')
    waits({ errors: Array.from({ length: 50 }, (_, index) => ({ ...group, count: index + 1, fingerprint: index.toString(16).padStart(16, '0'), examples: [line], context: Array<string>(4).fill(line) })) })
    const seen: string[] = []
    const lost = insights({ cleaner: () => Promise.resolve(new Cleaner(MAC.names, MAC.app)), withoutConnectors: () => { throw new Error('the sites of Jira are lost') } })
    await lost.send()
    expect([asked, outbox().length]).toEqual([[], 1])
    const made = insights({
      cleaner: () => Promise.resolve(new Cleaner(MAC.names, MAC.app)),
      withoutConnectors: (each) => {
        seen.push(each.errors[0]!.examples[0]!)
        // Longer than the name, as a tag may be: the size is looked at after it.
        return { ...each, errors: each.errors.map((one) => ({ ...one, template: 'y'.repeat(TEXT_MAX), examples: one.examples.map((text) => text.replace('Acme Jira', '<jira>')), context: Array<string>(40).fill('z'.repeat(TEXT_MAX)) })) }
      },
    })
    await made.send()
    expect(seen).toEqual([line])
    expect(asked[0]!.body).toContain('[git] <jira> is failed')
    expect(asked[0]!.body).not.toContain('Acme')
    expect(Buffer.byteLength(asked[0]!.body)).toBeLessThanOrEqual(REPORT_BYTES_MAX)
    expect(made.lastSent()).toBe(asked[0]!.body)
  })

  it('keep the frames of worfy, which have lost its folder already, and those of no one else', async () => {
    install()
    reply = () => taken()
    for (const [person, code] of [
      [MAC, `${MAC.app}/out/main/index.js`],
      [WINDOWS, `${WINDOWS.app}\\out\\main\\index.js`],
    ] as const) {
      const cleaner = new Cleaner(person.names, person.app)
      const first = cleaner.clean(['TypeError: it failed', `    at readSettings (${code}:12:3)`, `    at ${code}:14:1`, '    at node:internal/main:1:2', '    at run (/srv/other/src/a.ts:1:2)', '    at src/other.ts:1:2'].join('\n')).text.split('\n')
      const stack = ['TypeError: it failed', '    at readSettings (out/main/index.js:12:3)', '    at out/main/index.js:14:1', '    at node:internal/main:1:2', '    at <path>', '    at <path>']
      expect(first).toEqual(stack)
      const context = ['2027-02-14T12:00:00.000Z 3522 error [git] it failed', ...stack.map((line) => `  ${line}`)]
      waits(texts('TypeError: it failed', ['[git] TypeError: it failed'], context))
      await insights({ cleaner: () => Promise.resolve(cleaner) }).send()
      expect(sent().context).toEqual(context)
    }
  })

  it('have the template cleaned as strictly as the rest', async () => {
    install()
    reply = () => taken()
    // In a longer word, which the key of the fingerprint leaves.
    for (const [template, clean] of [
      ['the velvetshop is gone', 'the <project>shop is gone'],
      ['[velvet] is gone', '[<project>] is gone'],
    ] as const) {
      waits(texts(template, []))
      await insights({ cleaner: () => Promise.resolve(new Cleaner({ ...NOBODY, names: { ...NOBODY.names, project: ['velvet'] } }, '/app')) }).send()
      expect(sent().template).toBe(clean)
    }
  })

  it('lose the beginning of a name the limit cut in two', async () => {
    install()
    reply = () => taken()
    const cutAt = (text: string, name: string): string => `${text.padEnd(TEXT_MAX - name.length, '.')}${name}`
    const long = [cutAt('[git] it failed ', 'Velvet Lan'), cutAt('[git] it failed ', 'velvet-l')]
    waits(texts(cutAt('it failed ', 'VelvetLant'), [...long, '[git] short, of Velvet Lan'], [cutAt('  in ', 'Velvet ')]))
    await insights({ cleaner: () => Promise.resolve(new Cleaner({ ...NOBODY, names: { ...NOBODY.names, project: ['Velvet Lantern'] } }, '/app')) }).send()
    const { template, examples, context } = sent()
    expect([template, ...examples.slice(0, 2), ...context!].join('\n')).not.toMatch(/velvet/i)
    expect(examples.map((text) => text.slice(0, 15))).toEqual(['[git] it failed', '[git] it failed', '[git] short, of'])
    // Nobody cut this one: it is what the person wrote.
    expect(examples[2]).toBe('[git] short, of Velvet Lan')
  })
})

describe('while the names cannot be read', () => {
  const LOST = 'git did not name the branches of a Project'
  const lost = { cleaner: () => Promise.reject(new Error(LOST)) }
  /** An error in words of worfy's own: they are never cleaned. */
  const own = { ...report().errors[0]!, kind: 'autopilot-stop' as const, template: 'stopped: no-progress', examples: ['stopped: no-progress'] }
  const bodies = () => asked.filter(({ path }) => path === '/v1/report').map(({ body }) => reportSchema.parse(JSON.parse(body)))

  it('a file that is gone by then stops nothing: git may take its time', async () => {
    install()
    reply = () => taken()
    waits({ day: '2027-02-12' })
    waits({ errors: [] })
    const [first] = outbox()
    const made = insights({
      cleaner: () => {
        rmSync(at('outbox', first!))
        return Promise.reject(new Error(LOST))
      },
    })
    await made.send()
    expect(bodies().map(({ day }) => day)).toEqual(['2027-02-14'])
    expect(warned).toEqual([`the reports wait: ${LOST}`])
  })

  it('a Report without a text to clean goes at once, and one with texts does not hold it back', async () => {
    install()
    reply = () => taken()
    const cleaner = vi.fn(lost.cleaner)
    waits({ day: '2027-02-11' })
    waits({ day: '2027-02-12' })
    waits({ day: '2027-02-13', errors: [own] })
    waits({ errors: [] })
    const made = insights({ cleaner })
    await made.send()
    expect(bodies().map(({ day, errors }) => [day, errors])).toEqual([['2027-02-13', [own]], ['2027-02-14', []]])
    expect([outbox().length, made.state().withoutTexts, warned]).toEqual([2, false, [`the reports wait: ${LOST}`]])
    // git is asked once for all that waits, and not at all for the ones without a text.
    expect(cleaner).toHaveBeenCalledTimes(1)
    waits({ day: '2027-02-15', errors: [own] })
    for (const name of outbox().slice(0, 2)) rmSync(at('outbox', name))
    await made.send()
    expect([bodies().length, cleaner.mock.calls.length]).toEqual([3, 1])
  })

  it('one with texts waits a day at most, over a restart too; then it goes with nothing of them, and Settings says so until one goes whole', async () => {
    install()
    reply = () => taken()
    const SECRET = 'velvet lantern'
    const group = { ...report().errors[0]!, template: `it failed for ${SECRET}`, examples: [`[git] it failed for ${SECRET}`] }
    waits({ errors: [{ ...group, context: [`  in ${SECRET}`] }, { ...group, kind: 'exception', fingerprint: 'b1b2c3d4e5f60718', functions: ['readSettings'] }, { ...own, fingerprint: 'c1b2c3d4e5f60718' }] })
    for (const later of [0, DAY - 1]) {
      vi.setSystemTime(NOON + later)
      await insights(lost).send()
      expect([bodies(), outbox().length]).toEqual([[], 1])
    }
    vi.setSystemTime(NOON + DAY)
    const made = insights(lost)
    await made.send()
    const bare = { ...group, template: '<not cleaned>', examples: [] }
    expect(bodies()[0]!.errors).toEqual([bare, { ...bare, kind: 'exception', fingerprint: 'b1b2c3d4e5f60718', functions: ['readSettings'] }, { ...own, fingerprint: 'c1b2c3d4e5f60718' }])
    expect(asked.map(({ body }) => body).join()).not.toMatch(/velvet|"context"/)
    expect(outbox()).toEqual([])
    expect(warned.at(-1)).toBe(`the report of 2027-02-14 goes without the texts of its errors: ${LOST}`)
    expect([made.state().withoutTexts, insights().state().withoutTexts]).toEqual([true, true])

    waits({ day: '2027-02-15' })
    const whole = insights()
    await whole.send()
    expect(bodies()[1]!.errors[0]!.examples).toEqual(['[autopilot] stopped after 12 s'])
    expect([whole.state().withoutTexts, insights().state().withoutTexts]).toEqual([false, false])
  })

  it('the names of the connectors count too', async () => {
    install()
    reply = () => taken()
    waits()
    const withoutConnectors = (): never => {
      throw new Error('the sites of Jira are lost')
    }
    await insights({ withoutConnectors }).send()
    expect([bodies(), outbox().length]).toEqual([[], 1])
    vi.setSystemTime(NOON + DAY)
    await insights({ withoutConnectors }).send()
    expect(bodies()[0]!.errors[0]).toMatchObject({ template: '<not cleaned>', examples: [] })
  })
})
