// The sending of the daily Reports (src/main/insights/service.ts and send.ts, worfy-insights ticket 05) against the Worker
// of ticket 04, in one process: a server on 127.0.0.1 hands each request to the Worker over the stand-in for its database, or
// answers as a test says. No other address is asked.
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../insights-server/src/index'
import { LocalD1 } from '../../insights-server/test/d1'
import { writePrivate, writeReport } from '../../src/main/insights/outbox'
import { FIRST_SEND_MS, Insights, SEND_EVERY_MS, type InsightsOptions } from '../../src/main/insights/service'
import { reportSchema, type OutboxReport } from '../../src/shared/insights/schema'
import { z } from 'zod'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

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
  writeReport(at('outbox'), made, Date.now())
  return made
}

let on = true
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
    count: () => () => undefined,
    changed: () => undefined,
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
    expect(made.state()).toEqual({ available: true, on: true, stopped: false, toTell: false, lastSent: '2027-02-15T12:00:00.000Z', install: id })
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
    writeFileSync(at('notice.json'), JSON.stringify({ v: 1, groups: ['errors', 'usage', 'code'] }))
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
    on = false
    made.update()
    expect(made.state()).toMatchObject({ on: false, toTell: false, install: id })
    on = true
    made.update()
    expect(count).toHaveBeenCalledTimes(2)
    waits()
    reply = () => taken()
    await made.send()
    expect(asked).toHaveLength(1)
  })

  it('before the notice: there is nothing to tell', () => {
    const made = insights({ told: false })
    on = false
    expect(made.state().toTell).toBe(false)
    made.tell()
    expect(existsSync(at('notice.json'))).toBe(false)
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
