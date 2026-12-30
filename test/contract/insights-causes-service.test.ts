// The search for causes on this computer from the answer of the server to the Diagnosis it gets (worfy-insights ticket 06): the
// Insights and the Causes of worfy against the Worker over the stand-in for its database, in one process. The model is a
// function of the test, and a server on 127.0.0.1 stands for the one of the developer. No other address is asked.
import { timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../insights-server/src/index'
import { LocalD1 } from '../../insights-server/test/d1'
import { Cleaner } from '../../src/main/insights/clean'
import { Causes } from '../../src/main/insights/diagnose/schedule'
import { OUTBOX_FILES, outboxFiles, pruneOutbox, writeDiagnosis, writeReport } from '../../src/main/insights/outbox'
import { Insights } from '../../src/main/insights/service'
import type { OneShotAnswer, OneShotOptions } from '../../src/main/vendors/one-shot'
import type { OutboxDiagnosis, OutboxReport } from '../../src/shared/insights/schema'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

const NOON = Date.parse('2027-02-15T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const FINGERPRINT = 'a1b2c3d4e5f60718'
const APP: OutboxReport['app'] = { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] }
const CAUSE = { outcome: 'cause', cause: 'The sleep of the computer counts as silence.', source: [{ file: 'src/a.ts', line: 1, quote: 'if (quiet > LIMIT) this.stop()' }], log: ['stopped after 12 s'] }

let folder: string
let db: LocalD1
let server: Server
let paths: string[]
/** The status the test answers a Diagnosis with in place of the Worker. */
let refusal: number | null
let on: boolean
/** The names worfy hides, and whether they cannot be read. */
let projects: string[]
let lost: boolean
let calls: OneShotOptions[]
let model: (options: OneShotOptions) => Promise<OneShotAnswer>
let warned: string[]
let insights: Insights
let causes: Causes

const at = (...path: string[]): string => join(folder, ...path)
const filesIn = (...path: string[]): string[] => (existsSync(at(...path)) ? readdirSync(at(...path)).sort() : [])

beforeEach(async () => {
  Object.assign(crypto.subtle, { timingSafeEqual: (a: Uint8Array, b: Uint8Array) => timingSafeEqual(a, b) })
  vi.useFakeTimers({ toFake: ['Date'], now: NOON })
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-causes-service-')))
  db = new LocalD1()
  paths = []
  refusal = null
  on = true
  projects = []
  lost = false
  calls = []
  model = () => Promise.resolve({ text: '', structured: CAUSE, usage: { input: 10, output: 1 } })
  warned = []
  server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      paths.push(request.url!)
      if (refusal !== null && request.url === '/v1/diagnosis') {
        response.writeHead(refusal).end()
        return
      }
      const headers = { 'content-type': 'application/json', ...(request.headers.authorization === undefined ? {} : { authorization: request.headers.authorization }) }
      void worker.fetch(new Request(`https://insights.example.com${request.url}`, { method: 'POST', body: Buffer.concat(chunks).toString('utf8'), headers }), { DB: db }).then(async (answer) => {
        response.writeHead(answer.status).end(await answer.text())
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  start()
})
afterEach(async () => {
  insights.stop()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.useRealTimers()
  removeTestTree(folder)
})

/** A worfy that starts, of a person who was told. */
function start(build = 3490): void {
  const cleaner = (): Promise<Cleaner> =>
    lost ? Promise.reject(new Error('git did not name the branches of a Project')) : Promise.resolve(new Cleaner({ folders: [], names: { project: projects, branch: [], user: [], machine: [] }, ownWords: [] }, '/app'))
  const warn = (message: string): void => void warned.push(message)
  causes = new Causes({
    folder,
    build,
    app: () => APP,
    models: { first: 'claude-sonnet-5-6', weak: 'claude-haiku-5-5' },
    oneShot: (_prompt, options) => {
      calls.push(options)
      return model(options)
    },
    free: () => Promise.resolve(true),
    signedIn: () => Promise.resolve(true),
    sources: () => {
      mkdirSync(at('source', '71e3506', 'src'), { recursive: true })
      writeFileSync(at('source', '71e3506', 'src', 'a.ts'), 'if (quiet > LIMIT) this.stop()\n')
      return Promise.resolve(at('source', '71e3506'))
    },
    cleaner,
    blocks: () => Promise.resolve([]),
    written: () => undefined,
    warn,
  })
  insights = new Insights({
    folder,
    address: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    version: APP.version,
    platform: APP.platform,
    build: String(build),
    isOn: () => on,
    setOn: (next) => void (on = next),
    cleaner,
    withoutConnectors: (report) => report,
    count: () => () => undefined,
    changed: () => undefined,
    buildNumber: build,
    fixedChanged: () => undefined,
    causes,
    warn,
  })
  insights.tell()
  insights.update()
}

/** A Report that waits, as the collector leaves it. */
function waits(day = '2027-02-14'): void {
  const file = writeReport(
    at('outbox'),
    {
      v: 1,
      id: crypto.randomUUID(),
      day,
      app: APP,
      errors: [{ fingerprint: FINGERPRINT, rules: 1, kind: 'log', label: 'autopilot', template: 'stopped after <n> s', functions: [], count: 3, firstBuild: 3480, lastBuild: 3490, examples: ['[autopilot] stopped after 12 s'] }],
      unlabelled: 0,
      usage: {},
      code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 },
    },
    Date.now(),
  )
  utimesSync(file, new Date(), new Date())
}
/** What the developer runs in the console of the database for one installation. */
const granted = (by: 'local' | 'server' | null): void => db.sqlite.exec(`UPDATE installs SET known = 1, diagnosis = ${by === null ? 'NULL' : `'${by}'`}`)
/** The server knows this installation, and a new error waits to be sent. */
async function known(by: 'local' | 'server' | null): Promise<void> {
  waits('2027-02-13')
  await insights.send()
  granted(by)
  waits()
}
/** What is on the disk for the search alone. */
const own = (): string[] => filesIn().filter((name) => /^(?:diagnose|lines|run|source)/.test(name))
const goes = (): { signal: AbortSignal } => {
  let taken!: AbortSignal
  model = (options) => {
    taken = options.signal!
    return new Promise((_, reject) => options.signal!.addEventListener('abort', () => reject(new Error('stopped'))))
  }
  return {
    get signal() {
      return taken
    },
  }
}

it('an installation the server says «local» of: the cause goes to it with its quotes, and the person can look at it', async () => {
  await known('local')
  await insights.send()
  expect(paths).toEqual(['/v1/register', '/v1/report', '/v1/report'])
  await causes.look()
  expect(calls).toHaveLength(1)
  expect(filesIn('outbox')).toEqual([expect.stringMatching(/^2027-02-15-[0-9a-f-]{36}\.diagnosis\.json$/)])
  expect(insights.lastDiagnosis()).toBeNull()

  await insights.send()
  expect(paths.slice(3)).toEqual(['/v1/diagnosis'])
  const [row] = db.dump().diagnoses as { json: string; fingerprint: string }[]
  expect(row!.fingerprint).toBe(FINGERPRINT)
  expect(JSON.parse(row!.json)).toMatchObject({ ...CAUSE, build: 3490, model: 'claude-sonnet-5-6', tokens: 11, install: insights.state().install })
  expect(JSON.parse(insights.lastDiagnosis()!)).toEqual(JSON.parse(row!.json))
  expect([filesIn('outbox'), filesIn('run'), warned]).toEqual([[], [], []])
  // The Report and when it went are shown as before.
  expect(JSON.parse(insights.lastSent()!)).toMatchObject({ day: '2027-02-14' })
})

it.each(['server', null] as const)('one it says «%s» of: no call, no sources, and no file for it', async (by) => {
  await known(by)
  await insights.send()
  vi.setSystemTime(NOON + DAY)
  await causes.look()
  expect([calls, own(), filesIn('outbox')]).toEqual([[], [], []])
})

it('one it says «local» of no more: what was kept is deleted, and nobody is asked', async () => {
  await known('local')
  await insights.send()
  causes.keep({ at: Date.now(), fingerprint: FINGERPRINT, lines: ['x'] })
  expect(own()).toEqual(['diagnose.json', 'lines.jsonl'])
  granted('server')
  waits('2027-02-15')
  await insights.send()
  await causes.look()
  expect([calls, own()]).toEqual([[], []])
})

it('one that is asked to stop asks nobody either', async () => {
  await known('local')
  db.sqlite.exec("UPDATE settings SET value = '1' WHERE name = 'stop'")
  await insights.send()
  await causes.look()
  expect([calls, own()]).toEqual([[], []])
})

describe('in the middle of a call', () => {
  it('the switch cuts it off, and its folder, the sources and the answer are gone', async () => {
    await known('local')
    await insights.send()
    const call = goes()
    const looking = causes.look()
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: ms(10_000) })
    expect(filesIn('run')).toHaveLength(1)
    insights.turn(false)
    expect(call.signal.aborted).toBe(true)
    await looking
    await vi.waitFor(() => expect(own()).toEqual(['diagnose.json']), { timeout: ms(10_000) })
    // The number of the calls of the day alone.
    expect(JSON.parse(readFileSync(at('diagnose.json'), 'utf8'))).toEqual({ v: 1, calls: [expect.any(Number)], jobs: [] })
    expect(filesIn('outbox')).toEqual([])
  })

  it('the quit cuts it off, and the next worfy asks again', async () => {
    await known('local')
    await insights.send()
    const call = goes()
    const looking = causes.look()
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: ms(10_000) })
    insights.stop()
    expect(call.signal.aborted).toBe(true)
    await looking
    model = () => Promise.resolve({ text: '', structured: CAUSE })
    start()
    await causes.look()
    expect(calls).toHaveLength(2)
    expect(filesIn('outbox')).toHaveLength(1)
  })
})

describe('a cause that waits to be sent', () => {
  const ready = async (): Promise<void> => {
    await known('local')
    await insights.send()
    await causes.look()
    expect(filesIn('outbox')).toHaveLength(1)
  }

  it('stays while the server has no answer to it, and goes later', async () => {
    await ready()
    refusal = 503
    await insights.send()
    expect([filesIn('outbox').length, insights.lastDiagnosis()]).toEqual([1, null])
    refusal = null
    await insights.send()
    expect(filesIn('outbox')).toEqual([])
    expect(db.dump().diagnoses).toHaveLength(1)
  })

  it.each([404, 409, 500])('answered with %i it waits, and the Report behind it goes', async (status) => {
    await ready()
    refusal = status
    waits('2027-02-16')
    await insights.send()
    expect(filesIn('outbox')).toEqual([expect.stringMatching(/\.diagnosis\.json$/)])
    expect(JSON.parse(insights.lastSent()!)).toMatchObject({ day: '2027-02-16' })
    expect(warned).toEqual([`the cause of 2027-02-15 waits: the server answered ${status}`])
    refusal = null
    await insights.send()
    expect([filesIn('outbox'), db.dump().diagnoses?.length]).toEqual([[], 1])
  })

  it.each([401, 429])('answered with %i nothing more goes', async (status) => {
    await ready()
    refusal = status
    waits('2027-02-16')
    await insights.send()
    expect([filesIn('outbox').length, paths.filter((path) => path === '/v1/report').length]).toEqual([2, 2])
  })

  it('is cleaned once more before it goes: a Project may have been added since', async () => {
    model = () => Promise.resolve({ text: '', structured: { ...CAUSE, cause: 'The try/catch of harbor hides it.', log: ['stopped after 12 s'] }, usage: { input: 10, output: 1 } })
    await ready()
    const [name] = filesIn('outbox')
    const made = JSON.parse(readFileSync(at('outbox', name!), 'utf8')) as OutboxDiagnosis
    expect(made.cause).toBe('The try/catch of harbor hides it.')
    writeFileSync(at('outbox', name!), JSON.stringify({ ...made, log: ['stopped after 12 s in harbor'] }))
    insights.stop()
    projects = ['harbor']
    lost = true
    start()
    // While the names cannot be read it waits, and holds no Report back.
    waits('2027-02-16')
    await insights.send()
    expect([filesIn('outbox').length, paths.includes('/v1/diagnosis'), warned]).toEqual([2, false, ['the reports wait: git did not name the branches of a Project']])

    lost = false
    await insights.send()
    expect(JSON.parse(insights.lastDiagnosis()!)).toMatchObject({ cause: 'The try/catch of <project> hides it.', source: CAUSE.source, log: ['stopped after 12 s in <project>'] })
  })

  it.each([400, 413])('is deleted when the server refuses it with %i, and holds no Report back', async (status) => {
    await ready()
    refusal = status
    waits('2027-02-15')
    await insights.send()
    expect([filesIn('outbox'), insights.lastDiagnosis(), paths.filter((path) => path === '/v1/report').length]).toEqual([[], null, 3])
    // What Settings says of a refusal is of a Report.
    expect(insights.state().refused).toBeNull()
    expect(warned).toEqual([`the server refused the cause of 2027-02-15 with ${status}: it was deleted, for sending it again would not help`])
  })

  it('is deleted with the Reports when the switch is turned off', async () => {
    await ready()
    insights.turn(false)
    expect(filesIn('outbox')).toEqual([])
  })

  it('counts among the files of the outbox, and goes after its fourteen days', () => {
    const made = (day: number): string => {
      const diagnosis = { v: 1, id: crypto.randomUUID(), fingerprint: FINGERPRINT, build: 3490, model: 'claude-sonnet-5-6', outcome: 'not-found', cause: '', source: [], log: [], tokens: 0, ms: 1 } satisfies OutboxDiagnosis
      return writeDiagnosis(at('outbox'), diagnosis, NOON + day * DAY)
    }
    const old = made(-15)
    for (let index = 0; index < OUTBOX_FILES; index += 1) made(0)
    expect(existsSync(old)).toBe(false)
    expect(outboxFiles(at('outbox'))).toHaveLength(OUTBOX_FILES)
    pruneOutbox(at('outbox'), NOON + 15 * DAY)
    expect(outboxFiles(at('outbox'))).toEqual([])
  })
})
