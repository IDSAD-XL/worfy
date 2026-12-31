// The search for the cause of an error on this computer (src/main/insights/diagnose/, worfy-insights ticket 06): when a model is
// asked, what it gets to read, and what of its answer is kept. The model is a function of the test: no Claude Code runs.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Cleaner } from '../../src/main/insights/clean'
import type { KeptCase } from '../../src/main/insights/collect'
import { blocksOf } from '../../src/main/insights/diagnose/app-causes'
import { KeptLines, PACKET_LINES, type Packet } from '../../src/main/insights/diagnose/packet'
import { askForCause } from '../../src/main/insights/diagnose/run'
import { AGAIN_MS, CALLS_A_DAY, Causes, LOOK_MS, type CausesOptions } from '../../src/main/insights/diagnose/schedule'
import { ArchiveTooLarge } from '../../src/main/insights/diagnose/source'
import type { OneShot, OneShotAnswer, OneShotOptions } from '../../src/main/vendors/one-shot'
import { blockLine } from '../../src/main/perf/watchdog'
import { outboxDiagnosisSchema, type Answer, type ErrorGroup, type OutboxDiagnosis, type OutboxReport } from '../../src/shared/insights/schema'
import { linesOf, MAC, secretsOf } from '../insights-people'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/app', getPath: () => '/nowhere', on: () => undefined } }))

const NOON = Date.parse('2027-02-15T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const FINGERPRINT = 'a1b2c3d4e5f60718'
const APP: OutboxReport['app'] = { build: 3490, version: '0.4.0+71e3506', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] }

const FILE = 'src/main/autopilot/cycle.ts'
const SOURCE = ['export class Cycle {', '  look(): void {', '    const quiet = now() - this.last', '    // of the process', '    if (quiet > LIMIT) this.stop()', '  }', '}'].join('\n')
const LINE = '2027-02-14T08:00:00.000Z 3490 error [autopilot] stopped after 12 s'
const CAUSE = { outcome: 'cause', cause: 'The sleep of the computer counts as silence.', source: [{ file: FILE, line: 5, quote: 'if (quiet > LIMIT) this.stop()' }], log: ['stopped after 12 s'] }
const NOT_FOUND = { outcome: 'not-found', cause: '', source: [], log: [] }

interface Asked {
  prompt: string
  options: OneShotOptions
  /** The files of the packet as the model could read them. */
  packet: Record<string, string>
}

let root: string
let now: number
let asked: Asked[]
let answers: unknown[]
let warned: string[]
let open: Causes[]
let written: number
/** What the test says of the computer. */
let here: { free: boolean; signedIn: boolean | Error; sources: Error | null }

const at = (...path: string[]): string => join(root, 'insights', ...path)
const sources = (): string => at('source', '71e3506')

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-causes-')))
  mkdirSync(join(sources(), 'src', 'main', 'autopilot'), { recursive: true })
  writeFileSync(join(sources(), ...FILE.split('/')), SOURCE)
  now = NOON
  asked = []
  answers = []
  warned = []
  open = []
  written = 0
  here = { free: true, signedIn: true, sources: null }
})
afterEach(() => {
  for (const causes of open) causes.stop()
  vi.useRealTimers()
  removeTestTree(root)
})

const model: OneShot = (prompt, options) => {
  asked.push({ prompt, options, packet: Object.fromEntries(readdirSync(options.cwd).map((name) => [name, readFileSync(join(options.cwd, name), 'utf8')])) })
  const answer = answers.shift() ?? CAUSE
  return answer instanceof Error ? Promise.reject(answer) : Promise.resolve({ text: '', structured: answer, usage: { input: 3_000, output: 200 } })
}
function causes(over: Partial<CausesOptions> = {}): Causes {
  const made = new Causes({
    folder: at(),
    build: APP.build,
    app: () => APP,
    models: { first: 'claude-sonnet-5-6', weak: 'claude-haiku-5-5' },
    oneShot: model,
    free: () => Promise.resolve(here.free),
    signedIn: () => (here.signedIn instanceof Error ? Promise.reject(here.signedIn) : Promise.resolve(here.signedIn)),
    sources: () => (here.sources === null ? Promise.resolve(sources()) : Promise.reject(here.sources)),
    cleaner: () => Promise.resolve(new Cleaner(MAC.names, MAC.app)),
    blocks: () => Promise.resolve([]),
    written: () => (written += 1),
    now: () => now,
    warn: (message) => warned.push(message),
    ...over,
  })
  open.push(made)
  return made
}

const error = (fingerprint = FINGERPRINT, more: Partial<ErrorGroup> = {}): ErrorGroup => ({
  fingerprint,
  rules: 1,
  kind: 'log',
  label: 'autopilot',
  template: 'stopped after <n> s',
  functions: [],
  count: 3,
  firstBuild: 3480,
  lastBuild: 3490,
  examples: ['[autopilot] stopped after 12 s'],
  ...more,
})
const report = (...errors: ErrorGroup[]): OutboxReport => ({ v: 1, id: crypto.randomUUID(), day: '2027-02-14', app: APP, errors, unlabelled: 0, usage: {}, code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 } })
const answer = (diagnosis: Answer['diagnosis'], ...fingerprints: string[]): Answer => ({ diagnosis, groups: fingerprints.map((fingerprint) => ({ fingerprint, state: 'new', diagnose: true })) })
/** The server asks for the cause of these errors. */
function wanted(made: Causes, ...fingerprints: string[]): void {
  const all = fingerprints.length === 0 ? [FINGERPRINT] : fingerprints
  made.take(report(...all.map((each) => error(each))), answer('local', ...all))
  made.start()
}
const kept = (fingerprint = FINGERPRINT, more: Partial<KeptCase> = {}): KeptCase => ({ at: now, fingerprint, lines: [LINE], ...more })
const diagnoses = (): OutboxDiagnosis[] =>
  (existsSync(at('outbox')) ? readdirSync(at('outbox')) : []).filter((name) => name.endsWith('.diagnosis.json')).map((name) => outboxDiagnosisSchema.parse(JSON.parse(readFileSync(at('outbox', name), 'utf8'))))
const runs = (): string[] => (existsSync(at('run')) ? readdirSync(at('run')) : [])
/** The names of errors no case has: `n` of them. */
const others = (n: number): string[] => Array.from({ length: n }, (_, index) => `b1b2c3d4e5f6071${index}`)

describe('without a word of the server', () => {
  it.each(['server', 'off'] as const)('«%s» asks nobody and makes no file', async (diagnosis) => {
    const asks = { free: vi.fn(), signedIn: vi.fn(), sources: vi.fn() }
    const made = causes(asks)
    made.take(report(error()), answer(diagnosis, FINGERPRINT))
    made.keep(kept())
    expect(readdirSync(at())).toEqual(['source'])
    made.drop()
    await made.look()
    expect(asked).toEqual([])
    for (const each of Object.values(asks)) expect(each).not.toHaveBeenCalled()
    expect(readdirSync(at()).filter((name) => name !== 'source')).toEqual([])
  })

  it('«local» for an error it asks nothing about brings no work', async () => {
    const made = causes()
    made.take(report(error()), { diagnosis: 'local', groups: [{ fingerprint: FINGERPRINT, state: 'known' }] })
    made.start()
    await made.look()
    expect(asked).toEqual([])
  })

  it('the work of an earlier answer waits until «local» is said again', async () => {
    const made = causes()
    made.take(report(error()), answer('local', FINGERPRINT))
    await made.look()
    expect(asked).toEqual([])
    made.start()
    await made.look()
    expect(asked).toHaveLength(1)
  })
})

describe('a model is asked', () => {
  it('once for an error and a build, a minute after the server asked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const made = causes()
    wanted(made)
    vi.advanceTimersByTime(LOOK_MS - 1)
    expect(asked).toHaveLength(0)
    vi.advanceTimersByTime(1)
    await vi.waitFor(() => expect(written).toBe(1))
    // Always in this folder: Claude Code may keep a record of each one it was started in.
    expect(asked[0]!.options).toMatchObject({ cwd: at('run', 'packet'), model: 'claude-sonnet-5-6', readFolders: [sources()], readOnlyTools: ['Read', 'Glob', 'Grep'], maxReads: 40, ephemeral: true, isolated: true })
    expect(diagnoses()).toEqual([expect.objectContaining({ fingerprint: FINGERPRINT, build: 3490, ...CAUSE, model: 'claude-sonnet-5-6', tokens: 3_200 })])
    expect(diagnoses()[0]).not.toHaveProperty('weak')

    // The server may ask again before the answer has reached it, and the error comes again.
    wanted(made)
    now += DAY
    made.keep(kept())
    await made.look()
    expect([asked.length, runs(), warned]).toEqual([1, [], []])
  })

  it('at most three times in a day, over a restart too', async () => {
    const first = causes()
    wanted(first, ...others(5))
    for (let look = 0; look < 4; look += 1) await first.look()
    expect(asked).toHaveLength(CALLS_A_DAY)
    first.stop()

    const second = causes()
    second.start()
    now += DAY - 1
    for (let look = 0; look < 3; look += 1) await second.look()
    expect(asked).toHaveLength(CALLS_A_DAY)
    now += 1
    for (let look = 0; look < 3; look += 1) await second.look()
    expect(asked).toHaveLength(5)
    expect(new Set(asked.map(({ packet }) => (JSON.parse(packet['error.json']!) as ErrorGroup).fingerprint)).size).toBe(5)
  })

  it('and the place of a call is taken before it: worfy that ended in the middle has one less', async () => {
    let calls: unknown
    const made = causes({
      oneShot: (prompt, options) => {
        calls = (JSON.parse(readFileSync(at('diagnose.json'), 'utf8')) as { calls: number[] }).calls
        return model(prompt, options)
      },
    })
    wanted(made)
    await made.look()
    expect(calls).toEqual([NOON])
  })

  it('a second model, once, when the first found nothing and the error came again; its answer is weak', async () => {
    answers = [NOT_FOUND, NOT_FOUND]
    const inTheWay = vi.fn(() => Promise.resolve(true))
    const made = causes({ free: inTheWay })
    wanted(made)
    await made.look()
    now += DAY
    await made.look()
    // A case of before the answer is none that came again.
    made.keep(kept(FINGERPRINT, { at: NOON - 1 }))
    made.keep(kept(others(1)[0]))
    await made.look()
    expect(asked).toHaveLength(1)

    made.keep(kept())
    await made.look()
    expect(asked.map(({ options }) => options.model)).toEqual(['claude-sonnet-5-6', 'claude-haiku-5-5'])
    // Whether a call may go is asked for the model it goes to, before the work and right before the call (worfy-polish ticket 615).
    expect(inTheWay.mock.calls).toEqual([['claude-sonnet-5-6'], ['claude-sonnet-5-6'], ['claude-haiku-5-5'], ['claude-haiku-5-5']])
    expect(diagnoses().map(({ outcome, weak }) => [outcome, weak]).sort()).toEqual([['not-found', true], ['not-found', undefined]].sort())

    now += DAY
    made.keep(kept())
    await made.look()
    expect(asked).toHaveLength(2)
  })

  it('no second model within the three calls of a day', async () => {
    answers = [NOT_FOUND]
    const made = causes()
    wanted(made, FINGERPRINT, ...others(2))
    for (let look = 0; look < 3; look += 1) await made.look()
    now += 1_000
    made.keep(kept())
    await made.look()
    expect(asked).toHaveLength(3)
    now = NOON + DAY
    await made.look()
    expect(asked[3]!.options.model).toBe('claude-haiku-5-5')
  })

  it('only about an error of the build that runs, whose sources it reads: after an Update what waited is forgotten', async () => {
    const before = causes()
    wanted(before)
    before.stop()
    const made = causes({ build: 3500 })
    made.start()
    await made.look()
    // The Report of the build before is answered after the Update.
    wanted(made)
    await made.look()
    expect([asked, warned]).toEqual([[], []])

    const [again] = others(1)
    made.take(report(error(), error(again, { lastBuild: 3500 })), answer('local', FINGERPRINT, again!))
    await made.look()
    await made.look()
    expect(asked.map(({ packet }) => (JSON.parse(packet['error.json']!) as ErrorGroup).fingerprint)).toEqual([again])
    expect(diagnoses().map(({ build }) => build)).toEqual([3500])
  })

  it('and the number of the calls outlives work that cannot be read, as after a roll back', async () => {
    const made = causes()
    wanted(made, ...others(4))
    for (let look = 0; look < 3; look += 1) await made.look()
    made.stop()
    const { jobs, ...rest } = JSON.parse(readFileSync(at('diagnose.json'), 'utf8')) as { calls: number[]; jobs: Record<string, unknown>[] }
    // One job of a later worfy; the others are as this one wrote them.
    writeFileSync(at('diagnose.json'), JSON.stringify({ ...rest, jobs: jobs.map((job, index) => (index === 0 ? { ...job, step: 'later' } : job)) }))
    const next = causes()
    next.start()
    await next.look()
    expect(asked).toHaveLength(3)
    now += DAY
    await next.look()
    await next.look()
    expect(asked).toHaveLength(4)
    next.stop()

    writeFileSync(at('diagnose.json'), JSON.stringify({ v: 1, calls: [now, now, now], jobs: 'none' }))
    const last = causes()
    wanted(last, others(6)[5]!)
    await last.look()
    expect(asked).toHaveLength(4)
  })
})

describe('when the clock is set', () => {
  it('forward and back, a time to come is a call of today: no more than three for each day the clock showed', async () => {
    const made = causes()
    wanted(made, ...others(9))
    const looks = async (): Promise<void> => {
      for (let look = 0; look < 5; look += 1) await made.look()
    }
    await looks()
    now += 2 * DAY
    await looks()
    expect(asked).toHaveLength(6)
    now -= 2 * DAY
    await looks()
    expect(asked).toHaveLength(6)
    // And they do not stand in the way until that day comes.
    now += DAY
    await looks()
    expect(asked).toHaveLength(9)
  })

  it('back, an error that waited for tomorrow does not wait for longer than a day', async () => {
    const made = causes()
    here.sources = new Error('GitHub answered 503')
    wanted(made)
    await made.look()
    here.sources = null
    now -= 2 * DAY
    await made.look()
    expect(asked).toHaveLength(1)
  })
})

describe('while something stands against it', () => {
  it('it waits half an hour, then for the next day', async () => {
    const made = causes()
    here.free = false
    wanted(made)
    await made.look()
    here.free = true
    now += AGAIN_MS - 1
    await made.look()
    expect(asked).toEqual([])
    here.free = false
    now += 1
    await made.look()
    here.free = true
    now = Date.parse('2027-02-15T23:59:59.000Z')
    await made.look()
    expect(asked).toEqual([])
    now += 1_000
    await made.look()
    expect(asked).toHaveLength(1)
  })

  it('and forgets the error after three days', async () => {
    const made = causes()
    here.free = false
    wanted(made)
    for (; now < NOON + 3 * DAY; now += AGAIN_MS) await made.look()
    here.free = true
    await made.look()
    await made.look()
    expect(asked).toEqual([])
    expect(warned).toEqual(['the cause of an error is not looked for: for three days there was no moment for it'])
    // The server asks with a later Report.
    wanted(made)
    await made.look()
    expect(asked).toHaveLength(1)
  })

  it('the three days begin when the person was told of the search: before that nobody looked', async () => {
    const made = causes()
    made.take(report(error()), answer('local', FINGERPRINT))
    now += 4 * DAY
    made.start()
    await made.look()
    expect([asked.length, warned]).toEqual([1, []])
  })

  it('looks once more right before the call: the sources may take minutes', async () => {
    const made = causes({
      sources: () => {
        here.free = false
        return Promise.resolve(sources())
      },
    })
    wanted(made)
    await made.look()
    expect([asked, runs()]).toEqual([[], []])
    expect((JSON.parse(readFileSync(at('diagnose.json'), 'utf8')) as { calls: number[] }).calls).toEqual([])
  })

  it('nobody signed in to Claude Code: every error is forgotten after one question, with a line in the log', async () => {
    let questions = 0
    const made = causes({ signedIn: () => Promise.resolve((questions += 1) > 100) })
    wanted(made, ...others(4))
    await made.look()
    await made.look()
    expect(questions).toBe(1)
    questions = 100
    now += DAY
    await made.look()
    expect(asked).toEqual([])
    expect(warned).toEqual(['the cause of an error is not looked for: nobody is signed in to Claude Code'])
  })

  it.each([
    ['the sources do not come', () => void (here.sources = new Error('GitHub answered 503')), () => void (here.sources = null), 0],
    ['the call fails', () => void (answers = [new Error('Claude Code gave no answer')]), () => undefined, 1],
  ])('%s: the next day', async (_name, breaks, mends, calls) => {
    const made = causes()
    breaks()
    wanted(made)
    await made.look()
    mends()
    now += AGAIN_MS
    await made.look()
    expect([asked.length, diagnoses(), runs()]).toEqual([calls, [], []])
    now += DAY / 2
    await made.look()
    expect([asked.length, diagnoses().length]).toEqual([calls + 1, 1])
  })

  it('the sources do not come: nobody asks for them before the next day, for any error and after a restart too', async () => {
    let fetched = 0
    const sourcesOf = (): Promise<string> => {
      fetched += 1
      return here.sources === null ? Promise.resolve(sources()) : Promise.reject(here.sources)
    }
    const made = causes({ sources: sourcesOf })
    here.sources = new ArchiveTooLarge()
    wanted(made, ...others(4))
    for (let look = 0; look < 4; look += 1) await made.look()
    expect([fetched, warned]).toEqual([1, ['a cause is looked for tomorrow: the sources of this build did not come: ArchiveTooLarge']])
    made.stop()

    const next = causes({ sources: sourcesOf })
    next.start()
    // Another Report of that day.
    wanted(next, others(5)[4]!)
    now += DAY / 2 - 1
    for (let look = 0; look < 4; look += 1) await next.look()
    expect(fetched).toBe(1)
    here.sources = null
    now += 1
    await next.look()
    expect([fetched, asked.length]).toEqual([2, 1])
  })

  it('and the next build, with other sources, does not wait for that day', async () => {
    const made = causes()
    here.sources = new ArchiveTooLarge()
    wanted(made)
    await made.look()
    made.stop()
    here.sources = null
    const next = causes({ build: 3500 })
    next.take(report(error(FINGERPRINT, { lastBuild: 3500 })), answer('local', FINGERPRINT))
    next.start()
    await next.look()
    expect(asked).toHaveLength(1)
  })

  it('what stands against it, who is signed in, or the names to hide cannot be read: half an hour', async () => {
    for (const over of [{ free: () => Promise.reject(new Error('the settings cannot be read')) }, { signedIn: () => Promise.reject(new Error('no answer')) }, { cleaner: () => Promise.reject(new Error('git did not name the branches of a Project')) }]) {
      const broken = causes(over)
      wanted(broken)
      warned = []
      await broken.look()
      await broken.look()
      expect(asked).toEqual([])
      expect(warned).toEqual([expect.stringMatching(/^the search for a cause waits: /)])
      broken.stop()
      now += AGAIN_MS
      const made = causes()
      made.start()
      await made.look()
      expect(asked).toHaveLength(1)
      made.drop()
      asked = []
      now += DAY
    }
  })
})

describe('when it is over in the middle of a call', () => {
  const hanging = (): { made: Causes; signal: () => AbortSignal | undefined } => {
    let signal: AbortSignal | undefined
    const made = causes({
      oneShot: (prompt, options) => {
        void model(prompt, options)
        signal = options.signal
        // As a Claude Code that does not hear it.
        return new Promise<OneShotAnswer>(() => undefined)
      },
    })
    return { made, signal: () => signal }
  }

  it('the switch: the call is cut off, nothing is kept but the number of calls', async () => {
    const { made, signal } = hanging()
    wanted(made)
    made.keep(kept())
    const looking = made.look()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    expect(runs()).toHaveLength(1)
    made.drop()
    expect(signal()!.aborted).toBe(true)
    await looking
    await vi.waitFor(() => expect(readdirSync(at())).toEqual(['diagnose.json']))
    expect(JSON.parse(readFileSync(at('diagnose.json'), 'utf8'))).toEqual({ v: 1, calls: [NOON], jobs: [] })
    expect(warned).toEqual([])

    // A day later that number says nothing any more.
    now += DAY
    made.drop()
    expect(readdirSync(at())).toEqual([])
  })

  it('the switch right after an Update: nothing stays of the errors of the build before', async () => {
    const before = causes()
    wanted(before, ...others(2))
    await before.look()
    before.stop()
    expect(readFileSync(at('diagnose.json'), 'utf8')).toContain('stopped after')
    causes({ build: 3500 }).drop()
    expect(JSON.parse(readFileSync(at('diagnose.json'), 'utf8'))).toEqual({ v: 1, calls: [NOON], jobs: [] })
  })

  it('five minutes without an answer: it is cut off, and asked again on the next day', async () => {
    const limits: number[] = []
    const over = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((time) => (limits.push(time), over.signal))
    try {
      const { made, signal } = hanging()
      wanted(made)
      const looking = made.look()
      await vi.waitFor(() => expect(asked).toHaveLength(1), { timeout: ms(10_000) })
      expect(limits).toEqual([5 * 60_000])
      expect(signal()!.aborted).toBe(false)
      over.abort()
      await looking
      expect(signal()!.aborted).toBe(true)
      expect([diagnoses(), runs(), warned]).toEqual([[], [], ['a cause is looked for again tomorrow, the call failed: Error']])
    } finally {
      timeout.mockRestore()
    }
  })

  it('the switch turned off and on gives no new calls', async () => {
    const made = causes()
    wanted(made, ...others(3))
    for (let look = 0; look < 3; look += 1) await made.look()
    made.drop()
    await vi.waitFor(() => expect(existsSync(at('source'))).toBe(false))
    wanted(made)
    await made.look()
    expect(asked).toHaveLength(3)
  })

  it('the quit: the next start asks again, and deletes the folder of the call that was cut off', async () => {
    const { made, signal } = hanging()
    wanted(made)
    void made.look()
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    made.stop()
    expect(signal()!.aborted).toBe(true)
    // As when worfy was gone before it could delete it.
    mkdirSync(at('run', 'left', 'packet'), { recursive: true })
    const next = causes()
    next.start()
    await next.look()
    expect([asked.length, diagnoses().length, runs()]).toEqual([2, 1, []])
  })
})

describe('what a model gets', () => {
  it('is the error, the lines around its last case, the blocks of that day and the versions', async () => {
    const made = causes({ blocks: (day) => blocksOf(join(root, 'diagnostics'), day) })
    mkdirSync(join(root, 'diagnostics'))
    const blocks = [
      { at: NOON - 1_000, ms: 900, label: 'workflow.model' },
      { at: NOON - DAY, ms: 800, label: 'yesterday' },
    ]
    writeFileSync(join(root, 'diagnostics', 'main-thread.log'), `${blocks.map(blockLine).join('\n')}\n${new Date(NOON).toISOString()} 700 /srv/shop\n`)
    made.start()
    for (let index = 0; index < 300; index += 1) made.keep(kept(others(1)[0], { at: NOON - 1_000 + index, lines: [`line ${index}`, '  and more'] }))
    made.keep(kept(FINGERPRINT, { at: NOON - 1_500, lines: ['an earlier case'] }))
    made.keep(kept(FINGERPRINT, { at: NOON - 751, lines: [LINE] }))
    wanted(made)
    await made.look()

    const { packet, prompt } = asked[0]!
    expect(Object.keys(packet).sort()).toEqual(['error.json', 'log.txt', 'main-thread.txt', 'versions.json'])
    expect(JSON.parse(packet['error.json']!)).toEqual(error())
    expect(JSON.parse(packet['versions.json']!)).toEqual(APP)
    expect(packet['main-thread.txt']).toBe('2027-02-15T11:59:59.000Z workflow.model 900 ms\n')
    const lines = packet['log.txt']!.trimEnd().split('\n')
    expect(lines).toHaveLength(PACKET_LINES)
    expect(lines).toContain(LINE)
    // More of what came before.
    expect(lines.indexOf(LINE)).toBeGreaterThan(PACKET_LINES / 2)
    expect(lines).not.toContain('an earlier case')
    expect(prompt).toContain(sources())
  })

  it('without a case since the server asked: what the Report said', async () => {
    const made = causes()
    wanted(made)
    await made.look()
    expect(asked[0]!.packet['log.txt']).toBe('[autopilot] stopped after 12 s\n')
  })

  it('and what goes to the server have no name, path or key of the person, also of what became known since', async () => {
    const dirty = linesOf(MAC).map((line) => line.slice(0, 300))
    const made = causes()
    made.take(report(error(FINGERPRINT, { template: dirty[0]!, examples: dirty.slice(0, 3) })), answer('local', FINGERPRINT))
    made.start()
    // As if none of them had been known when they were written down.
    made.keep(kept(FINGERPRINT, { lines: [LINE, ...dirty] }))
    answers = [{ ...CAUSE, cause: `The timer of ${MAC.project} in ${MAC.home}/x stops, see ${MAC.key}`, log: ['stopped after 12 s'] }]
    await made.look()
    const read = Object.values(asked[0]!.packet).join('\n') + JSON.stringify(diagnoses())
    expect(diagnoses()[0]!.outcome).toBe('cause')
    for (const secret of secretsOf(MAC)) expect(read.toLowerCase(), secret).not.toContain(secret.toLowerCase())
    expect(asked[0]!.prompt).not.toContain('autopilot')
  })

  it('the lines that are kept are at most two files of a megabyte', () => {
    const lines = new KeptLines(at())
    for (let index = 0; index < 3_000; index += 1) lines.add(kept(FINGERPRINT, { at: index, lines: ['x'.repeat(1_000)] }))
    expect(readdirSync(at()).filter((name) => name.startsWith('lines')).sort()).toEqual(['lines.jsonl', 'lines.jsonl.1'])
    expect(lines.around(FINGERPRINT)!.at).toBe(2_999)
  })
})

describe('an answer', () => {
  const answered = async (structured: unknown): Promise<OutboxDiagnosis> => {
    answers = [structured]
    const made = causes()
    made.start()
    made.keep(kept())
    wanted(made)
    await made.look()
    return diagnoses()[0]!
  }
  const quoting = (source: object, more: object = {}): object => ({ ...CAUSE, source: [{ ...CAUSE.source[0], ...source }], ...more })

  it.each([
    ['a file that is not there', quoting({ file: 'src/main/autopilot/other.ts' })],
    ['a line four away from the named one', quoting({ line: 1 })],
    ['a line of the log that is invented', { ...CAUSE, log: ['stopped after 13 s'] }],
    ['a file outside the sources', quoting({ file: '../../diagnose.json', line: 1, quote: '{"v":1,"calls"' })],
    ['a file under a name in another case', quoting({ file: FILE.replace('cycle', 'Cycle') })],
    ['a second quote that stands nowhere', { ...CAUSE, source: [...CAUSE.source, { file: FILE, line: 1, quote: 'class Circle' }] }],
    ['no file at all', { ...CAUSE, source: [] }],
    ['another form', { cause: 'x' }],
    ['no form at all', ''],
  ])('that quotes %s counts as not found', async (_name, structured) => {
    expect(await answered(structured)).toMatchObject(NOT_FOUND)
  })

  it('that quotes through a link in the sources counts as not found', async () => {
    symlinkSync(join(sources(), 'src'), join(sources(), 'harness'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await answered(quoting({ file: FILE.replace('src', 'harness') }))).toMatchObject(NOT_FOUND)
  })

  it.each([
    ['three lines away', { line: 2 }],
    ['by its whole path', { file: join('SOURCES', ...FILE.split('/')) }],
    ['with the number Read puts before a line', { quote: '     5\u2192    if (quiet > LIMIT) this.stop()' }],
  ])('that quotes a line %s stands', async (_name, source) => {
    const named = 'file' in source ? { file: source.file.replace('SOURCES', () => sources()) } : source
    const { outcome, source: quotes } = await answered(quoting(named))
    expect(outcome).toBe('cause')
    expect(quotes).toMatchObject([{ file: FILE }])
    expect(quotes[0]!.quote.trim()).toBe('if (quiet > LIMIT) this.stop()')
  })

  it.each([
    'The try/catch around the parser does not await the read, so its error ends the process.',
    'An I/O error of the read/write/close kind ends the copy.',
    'Windows answers with EPERM/EBUSY, which the timer takes for (the end/exit) of the process.',
    'It is asked with HTTP/2 at 30 requests/s, and start()/stop() race.',
    'The client-side/server-side split fails in read_file/write_file.',
    'It awaits Promise.all/race under Node.js/Electron, so fs.readFile()/fs.writeFile() race.',
    'The two timers of cycle.ts/stop-watch.ts count the time asleep.',
    'It takes process.exit()/process.kill for path.join/path.resolve, and Map.get/set for JSON.parse/JSON.stringify.',
  ])('keeps a slash between plain words: %s', async (cause) => {
    expect((await answered({ ...CAUSE, cause })).cause).toBe(cause)
  })

  it.each([
    ['a path', 'It reads /srv/notes/plan and stops.', 'It reads <path>'],
    ['a path of Windows', String.raw`It reads D:\notes\plan and stops.`, 'It reads <path>'],
    ['a path from the folder it is in', 'It reads ./notes/plan and stops.', 'It reads <path>'],
    ['the file of a path', 'It reads notes/plan.html and stops.', 'It reads <path>'],
    ['a file of code of a path', 'It reads notes/plan.ts and stops.', 'It reads <path>'],
    ['the files in a folder with a dot', 'It reads notes.old/plan and stops.', 'It reads <path>'],
    ['a host nobody knows by its end', 'It asks git.notes.systems/plan and stops.', 'It asks <path>'],
    ['a host that ends as a file of code', 'It asks deploy.notes.sh/run.sh and stops.', 'It asks <path>'],
    ['a file of code with a host in its name', 'It asks my.notes.ts/index.ts and stops.', 'It asks <path>'],
    ['a name with no method after fs.', 'It reads fs.notes/first-last and stops.', 'It reads <path>'],
    ['a name with no method after Map.', 'It reads Map.notes/orders and stops.', 'It reads <path>'],
    ['a name that begins as a method', 'It reads path.joinery/orders and stops.', 'It reads <path>'],
    ['a Project beside a name of code', `It awaits Promise.all/${MAC.project} and stops.`, 'It awaits Promise.all/<project> and stops.'],
    ['the home folder', 'It reads ~/notes and stops.', 'It reads <path>'],
    ['a Project beside a plain word', `It reads ${MAC.project}/notes and stops.`, 'It reads <project>/notes and stops.'],
    ['a path with a name in it', `It reads home/${MAC.user}/plan and stops.`, 'It reads <path>'],
    ['a Project beside a word with a hyphen', `It reads ${MAC.project}/api-server and stops.`, 'It reads <project>/api-server and stops.'],
    ['a branch, whose name has a slash', `It reads ${MAC.branch} and stops.`, 'It reads <branch> and stops.'],
    ['a sign that looks like a slash', 'It reads \u2215srv\u2215notes and stops.', 'It reads <path>'],
  ])('hides %s', async (_name, cause, told) => {
    expect((await answered({ ...CAUSE, cause })).cause).toBe(told)
  })

  it('has the lines of the log it quotes cleaned of what a model may have put beside them', async () => {
    // The packet is of before the name of the Project was known, and the quote stands in it word for word.
    const quote = `stopped after 12 s in ${MAC.project}`
    const packet: Packet = { group: error(), log: [`2027-02-14T08:00:00.000Z 3490 error [autopilot] ${quote}`], app: APP, blocks: [] }
    const oneShot: OneShot = () => Promise.resolve({ text: '', structured: { ...CAUSE, log: [quote] } })
    const found = await askForCause({ oneShot, model: 'claude-sonnet-5-6', weak: false, folder: root, sources: sources(), packet, cleaner: new Cleaner(MAC.names, MAC.app), build: APP.build, signal: new AbortController().signal })
    expect(found).toMatchObject({ outcome: 'cause', log: ['stopped after 12 s in <project>'] })
  })

  it('keeps the words of worfy in the cause, quoted or not, and cuts what is too long', async () => {
    const { cause } = await answered({ ...CAUSE, cause: `In \`${FILE}\` the method 'look' counts "quiet" while the computer sleeps, which isn't silence.${' And more.'.repeat(80)}` })
    expect(cause).toMatch(/^In cycle\.ts the method look counts quiet while the computer sleeps, which isn't silence\. And/)
    expect(cause.length).toBeLessThanOrEqual(600)
  })
})
