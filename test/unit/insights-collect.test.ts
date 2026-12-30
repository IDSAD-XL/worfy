// The daily Report on disk (src/main/insights/collect.ts and outbox.ts, worfy-insights ticket 02): what is counted, what
// a restart and the end of the day do to it, and that nothing of the person is in the bytes of any file.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appLogLines, type AppLogRecord } from '../../src/main/diagnostics/app-log'
import { Cleaner, type PrivateNames } from '../../src/main/insights/clean'
import { Collector, MERGED_WAIT_MS, ONCE_MAX, WAITING_OF_LABEL_MAX, type CollectorOptions, type KeptCase, type MergedLines } from '../../src/main/insights/collect'
import { fitted, OUTBOX_FILES, outboxFiles, pruneOutbox, writeReport } from '../../src/main/insights/outbox'
import { blockLine } from '../../src/main/perf/watchdog'
import { moveWhenFree } from '../../src/main/storage/move'
import { outboxReportSchema, REPORT_BYTES_MAX, type ErrorGroup, type OutboxReport } from '../../src/shared/insights/schema'
import { linesOf, MAC, secretsOf, WINDOWS, type Person } from '../insights-people'
import { removeTestTree } from '../remove'

vi.mock('../../src/main/storage/move', async (original) => {
  const real = await original<typeof import('../../src/main/storage/move')>()
  return { ...real, moveWhenFree: vi.fn(real.moveWhenFree) }
})

const NOON = Date.parse('2026-12-28T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const APP: OutboxReport['app'] = { build: 3522, version: '0.4.0+2f35685', platform: 'darwin', osMajor: 26, arch: 'arm64', vendors: ['claude'] }

let folder: string
let open: Collector[]
let warned: string[]

beforeEach(() => {
  // Only the clock and the timers: the files and git take the time they take.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOON })
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-insights-')))
  mkdirSync(join(folder, 'diagnostics'))
  open = []
  warned = []
})
afterEach(() => {
  for (const collector of open) collector.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  removeTestTree(folder)
})

const insights = (...path: string[]): string => join(folder, 'insights', ...path)
function collector(person: Person = MAC, options: Partial<CollectorOptions> = {}): Collector {
  const made = new Collector({
    folder: insights(),
    diagnostics: join(folder, 'diagnostics'),
    processGone: join(folder, 'process-gone.jsonl'),
    appFolder: person.app,
    app: () => APP,
    names: () => Promise.resolve(person.names),
    namesNow: () => person.names,
    warn: (message) => warned.push(message),
    ...options,
  })
  open.push(made)
  made.look()
  return made
}
const record = (text: string, more: Partial<AppLogRecord> = {}): AppLogRecord => ({ at: Date.now(), build: '3522', level: 'error', label: /^\[([^\]]+)\]/.exec(text)![1]!, text, ...more })
/** A round of the collector: its timer, and the files and git of it. */
async function round(done: () => boolean): Promise<void> {
  await vi.advanceTimersByTimeAsync(60_000)
  await vi.waitFor(() => expect(done()).toBe(true))
}
const counted = (): { groups: ErrorGroup[]; unlabelled: number; id: string; day: string }[] => (existsSync(insights('day.json')) ? (JSON.parse(readFileSync(insights('day.json'), 'utf8')) as { days: never[] }).days : [])
const countOf = (): number => counted().flatMap(({ groups }) => groups).reduce((sum, { count }) => sum + count, 0)
/** Lets the day end: the Report of it, checked by the schema. */
async function report(made: Collector): Promise<OutboxReport> {
  vi.setSystemTime(Date.now() + DAY)
  made.look()
  await round(() => outboxFiles(insights('outbox')).length > 0)
  return outboxReportSchema.parse(JSON.parse(readFileSync(insights('outbox', outboxFiles(insights('outbox'))[0]!), 'utf8')))
}
/** The bytes of every file under the insights folder. */
const bytes = (): string => (readdirSync(insights(), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8')).join('\n'))

describe('the use of the Features', () => {
  const usage = (): object[] => (counted() as unknown as { usage: object }[]).map((day) => day.usage)
  const review = JSON.stringify(['shop-1a2b3c4d', 'example/shop', 7])

  it('is counted by day, kept over a restart, and is in the Report', async () => {
    const made = collector()
    for (const feature of ['session', 'session', 'session'] as const) made.use(feature)
    for (const feature of ['terminal', 'terminal'] as const) made.use(feature, 'day')
    for (const once of [review, review, JSON.stringify(['shop-1a2b3c4d', 'example/shop', 8])]) made.use('pr-review', once)
    made.stop()
    expect(usage()).toEqual([{ session: 3, terminal: 1, 'pr-review': 2 }])
    expect(bytes()).not.toMatch(/shop|example/)

    const again = collector()
    again.use('session')
    again.use('terminal', 'day')
    again.use('pr-review', review)
    const first = await report(again)
    expect(first.usage).toEqual({ session: 4, terminal: 1, 'pr-review': 2 })
    // The next day: the same terminal and the same pull request count anew.
    again.use('terminal', 'day')
    again.use('pr-review', review)
    again.stop()
    expect(usage()).toEqual([{ terminal: 1, 'pr-review': 1 }])
  })

  it('counts each of the first thousand pull requests of a day, and no more', () => {
    const made = collector()
    for (let number = 0; number <= ONCE_MAX; number += 1) made.use('pr-review', String(number))
    made.use('pr-review', '0')
    made.stop()
    expect(usage()).toEqual([{ 'pr-review': 1_000 }])
  })

  it('is written within a minute, and not after the quit', async () => {
    const made = collector()
    made.use('habits')
    await round(() => usage().some((day) => 'habits' in day))
    made.stop()
    made.use('habits')
    expect(usage()).toEqual([{ habits: 1 }])
  })

  it('begins at nothing in a count an earlier worfy wrote', () => {
    const made = collector()
    made.take(record('[update] it failed'))
    made.stop()
    const file = JSON.parse(readFileSync(insights('day.json'), 'utf8')) as { days: Record<string, unknown>[]; mergedAsked?: unknown }
    delete file.mergedAsked
    for (const day of file.days) {
      delete day.usage
      delete day.once
    }
    writeFileSync(insights('day.json'), JSON.stringify(file))
    const next = collector()
    next.use('jira')
    next.stop()
    expect(countOf()).toBe(1)
    expect(usage()).toEqual([{ jira: 1 }])
  })

  it('goes on in a count a later worfy wrote, whose own fields are passed over', () => {
    const made = collector()
    made.use('jira')
    made.stop()
    const file = JSON.parse(readFileSync(insights('day.json'), 'utf8')) as { days: object[] }
    writeFileSync(insights('day.json'), JSON.stringify({ ...file, later: 1, days: file.days.map((day) => ({ ...day, later: 1 })) }))
    const next = collector()
    next.use('jira')
    next.stop()
    expect(usage()).toEqual([{ jira: 2 }])
  })
})

describe('the merged lines', () => {
  const CODE: OutboxReport['code'] = { added: { code: 5, tests: 3, docs: 1 }, deleted: { code: 2, tests: 0, docs: 0 }, branches: 2, tickets: 1 }

  it('are counted before the day closes, and are in its Report', async () => {
    const asked: string[][] = []
    const made = collector(MAC, { merged: { count: (days) => Promise.resolve(asked.push([...days]) > 0), of: (day) => (day === '2026-12-28' && asked.length > 0 ? CODE : { ...CODE, branches: 0 }) } })
    expect((await report(made)).code).toEqual(CODE)
    expect(asked).toEqual([['2026-12-28']])
  })

  it('that GitHub has not answered for keep the day open, a few minutes only', async () => {
    let answered = false
    const count = vi.fn(() => Promise.resolve(answered))
    const made = collector(MAC, { merged: { count, of: () => CODE } })
    vi.setSystemTime(Date.now() + DAY)
    made.look()
    await round(() => count.mock.calls.length === 1)
    expect(outboxFiles(insights('outbox'))).toEqual([])
    answered = true
    made.look()
    await round(() => outboxFiles(insights('outbox')).length === 1)

    answered = false
    vi.setSystemTime(Date.now() + DAY)
    for (let minutes = 0; minutes <= MERGED_WAIT_MS; minutes += 60_000) {
      expect(outboxFiles(insights('outbox'))).toHaveLength(1)
      const calls = count.mock.calls.length
      made.look()
      await round(() => count.mock.calls.length > calls)
    }
    await vi.waitFor(() => expect(outboxFiles(insights('outbox'))).toHaveLength(2))
  })

  it('that GitHub answers for within the wait close the day a minute later, without another look at the clock', async () => {
    let answered = false
    const count = vi.fn(() => Promise.resolve(answered))
    const made = collector(MAC, { merged: { count, of: () => CODE } })
    vi.setSystemTime(Date.now() + DAY)
    made.look()
    await round(() => count.mock.calls.length === 1)
    answered = true
    await round(() => outboxFiles(insights('outbox')).length === 1)
    const calls = count.mock.calls.length
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(count).toHaveBeenCalledTimes(calls)
  })

  it('that GitHub never answers for close each day over a worfy that never runs as long as the wait', async () => {
    const count = vi.fn(() => Promise.resolve(false))
    const start = (): Collector => collector(MAC, { merged: { count, of: () => CODE } })
    start().stop()
    for (let day = 1; day <= 3; day += 1) {
      vi.setSystemTime(NOON + day * DAY)
      const calls = count.mock.calls.length
      const morning = start()
      await vi.advanceTimersByTimeAsync(4 * 60_000)
      await vi.waitFor(() => expect(count.mock.calls.length).toBeGreaterThan(calls))
      morning.stop()
      expect(outboxFiles(insights('outbox'))).toHaveLength(day - 1)
      vi.setSystemTime(NOON + day * DAY + 60 * 60_000)
      const later = start()
      await round(() => outboxFiles(insights('outbox')).length === day)
      later.stop()
    }
  })

  it('wait from the first look on, also when worfy ends without a quit; a clock set back ends the wait', async () => {
    const count = vi.fn(() => new Promise<boolean>(() => undefined))
    const made = collector(MAC, { merged: { count, of: () => CODE } })
    vi.setSystemTime(NOON + 2 * DAY)
    made.look()
    await round(() => count.mock.calls.length === 1)
    // It is on the disk while git still works.
    const asked = (JSON.parse(readFileSync(insights('day.json'), 'utf8')) as { mergedAsked: number }).mergedAsked
    expect(asked).toBeGreaterThanOrEqual(NOON + 2 * DAY)
    made.stop()
    vi.setSystemTime(NOON + DAY)
    collector(MAC, { merged: { count: () => Promise.resolve(false), of: () => CODE } })
    await round(() => outboxFiles(insights('outbox')).length === 1)
  })

  it('that could not be counted cost the Report nothing else', async () => {
    const made = collector(MAC, { merged: { count: () => Promise.reject(new Error('/Users/user/shop broke')), of: () => ({ ...CODE, branches: 0 }) } })
    made.use('session')
    expect((await report(made)).usage).toEqual({ session: 1 })
    expect(warned).toEqual(['the merged lines were not counted: Error'])
  })
})

describe('the Report of a day', () => {
  it.each([
    ['macOS', MAC],
    ['Windows', WINDOWS],
  ])('no value of the person is in the bytes of a file, on %s', async (_system, person) => {
    const lines = linesOf(person).map((line, index) => record(line, { at: NOON + index }))
    writeFileSync(join(folder, 'diagnostics', 'app.log'), `${lines.map(appLogLines).join('\n')}\n`)
    let wanted: string[] = []
    const made = collector(person, { wantContext: () => wanted })
    for (const line of lines) made.take(line)
    await round(() => countOf() === lines.length)
    const looksClean = (): void => {
      const all = bytes().toLowerCase()
      for (const secret of secretsOf(person)) {
        expect(all).not.toContain(secret.toLowerCase())
        expect(all).not.toContain(JSON.stringify(secret).slice(1, -1).toLowerCase())
      }
    }
    looksClean()
    wanted = counted().flatMap(({ groups }) => groups.map(({ fingerprint }) => fingerprint))
    for (const line of lines) made.take({ ...line, at: line.at + 60_000 })
    await round(() => countOf() === 2 * lines.length)
    looksClean()
    const written = await report(made)
    expect(written.errors).toHaveLength(lines.length)
    expect(written.errors.every(({ template, examples, context }) => template !== '' && examples.length === 1 && context!.length > 5)).toBe(true)
    expect(written.errors.find(({ kind }) => kind === 'exception')?.functions).toEqual(['CanvasNode.draw', 'Autopilot.write'])
    looksClean()
  })

  it('counts one error once more, and keeps up to three examples', async () => {
    const made = collector()
    for (const tries of [1, 1, 2, 3, 4]) made.take(record(`[update] failed after ${tries} tries`, { build: String(3520 + tries) }))
    const { errors, day, unlabelled, usage } = await report(made)
    expect(errors).toMatchObject([{ kind: 'log', label: 'update', template: 'failed after <n> tries', count: 5, firstBuild: 3521, lastBuild: 3524, examples: [1, 2, 3].map((tries) => `[update] failed after ${tries} tries`) }])
    expect({ day, unlabelled, usage }).toEqual({ day: '2026-12-28', unlabelled: 0, usage: {} })
  })

  it('has the Autopilot stops that are errors, and nothing of what a person did', async () => {
    const made = collector()
    for (const reason of ['user-stop', 'tickets-done', 'turn-hung', 'turn-hung']) made.takeStop(reason, NOON)
    const { errors } = await report(made)
    expect(errors).toMatchObject([{ kind: 'autopilot-stop', template: 'stopped: turn-hung', count: 2 }])
  })

  it('has the processes that ended and the blocks of that day only', async () => {
    const gone = (time: number, process: string, reason: string, more = {}): string => JSON.stringify({ time: new Date(time).toISOString(), process, reason, exitCode: 5, ...more })
    writeFileSync(join(folder, 'process-gone.jsonl'), [gone(NOON, 'GPU', 'crashed', { build: '3500' }), gone(NOON, 'GPU', 'clean-exit'), gone(NOON - DAY, 'GPU', 'crashed'), gone(NOON, 'of Annika: x', 'crashed'), '{"time":"now","process":"GPU","reason":"crashed","exitCode":1}', '{"time":"2026-12-28', ''].join('\n'))
    const block = (label: string, ms: number, at = NOON): string => blockLine({ at, label, ms })
    writeFileSync(join(folder, 'diagnostics', 'main-thread.log'), [...Array<string>(9).fill(block('few', 300)), block('long', 2_100), ...Array<string>(6).fill(block('many', 300)), ...Array<string>(20).fill(block('before', 300, NOON - DAY)), 'x'].join('\n'))
    writeFileSync(join(folder, 'diagnostics', 'main-thread.log.1'), Array<string>(4).fill(block('many', 400)).join('\n'))
    const { errors } = await report(collector())
    expect(errors.map(({ kind, label, count }) => [kind, label, count])).toEqual([
      ['main-thread', 'many', 10],
      ['process-gone', 'process-gone', 1],
      ['main-thread', 'long', 1],
    ])
    expect(errors[0]?.examples).toEqual(['the longest took 400 ms'])
    expect(errors[1]).toMatchObject({ firstBuild: 3500, examples: ['GPU: crashed, exit code 5'] })
  })

  it('has a block of the main thread in the build it came in, not in those of the day', async () => {
    const lines = [
      { at: NOON, label: 'before', ms: 2_100, build: '3500' },
      { at: NOON + 3_600_000, label: 'both', ms: 2_100, build: '3522' },
      { at: NOON, label: 'both', ms: 2_100, build: '3500' },
      { at: NOON, label: 'no-number', ms: 2_100, build: '-' },
      { at: NOON, label: 'no-build', ms: 2_100 },
    ]
    writeFileSync(join(folder, 'diagnostics', 'main-thread.log'), lines.map(blockLine).join('\n'))
    const kept: KeptCase[] = []
    const { errors } = await report(collector(MAC, { keep: (one) => kept.push(one) }))
    expect(Object.fromEntries(errors.map(({ label, firstBuild, lastBuild }) => [label, [firstBuild, lastBuild]]))).toEqual({
      before: [3500, 3500],
      both: [3500, 3522],
      'no-number': [null, null],
      // Of a worfy that wrote none.
      'no-build': [3522, 3522],
    })
    expect(kept.flatMap((one) => one.lines)).toContain('2026-12-28T12:00:00.000Z 3500 main-thread the longest took 2100 ms')
  })

  it('tells each case as it was cleaned, with its time, to who keeps them for a model on this computer', async () => {
    const kept: KeptCase[] = []
    writeFileSync(join(folder, 'process-gone.jsonl'), JSON.stringify({ time: new Date(NOON + 1_000).toISOString(), process: 'GPU', reason: 'crashed', exitCode: 5, build: '3500' }))
    writeFileSync(join(folder, 'diagnostics', 'main-thread.log'), [2_100, 2_300].map((ms, index) => blockLine({ at: NOON + (2 + index) * 1_000, label: 'long', ms })).join('\n'))
    const made = collector(MAC, { keep: (one) => kept.push(one) })
    made.take(record(`[update] no folder ${MAC.names.folders[0]} Error: x\n    at a (b)`))
    made.takeStop('turn-hung', NOON + 500)
    const { errors } = await report(made)
    expect(kept.map(({ at }) => at - NOON).sort((a, b) => a - b)).toEqual([0, 500, 1_000, 3_000])
    expect(new Set(kept.map(({ fingerprint }) => fingerprint))).toEqual(new Set(errors.map(({ fingerprint }) => fingerprint)))
    const lines = kept.flatMap((one) => one.lines)
    expect(lines).toHaveLength(5)
    expect(lines).toContain('2026-12-28T12:00:00.500Z 3522 autopilot-stop stopped: turn-hung')
    expect(lines).toContain('2026-12-28T12:00:01.000Z 3500 process-gone GPU: crashed, exit code 5')
    expect(lines).toContain('2026-12-28T12:00:03.000Z 3522 main-thread the longest took 2300 ms')
    for (const secret of secretsOf(MAC)) expect(lines.join('\n').toLowerCase()).not.toContain(secret.toLowerCase())
  })

  it('has the number of lines without a label, and none of worfy about the Report itself', async () => {
    const made = collector()
    made.take(record('[app-log] unlabelled: 7'))
    made.take(record('[app-log] unlabelled: 5'))
    made.take(record('[insights] the report was not written: errors.0.label'))
    expect(await report(made)).toMatchObject({ unlabelled: 12, errors: [] })
  })

  it('has the lines without a label that came since the last round, after a restart too', async () => {
    const made = collector()
    await round(() => existsSync(insights('day.json')))
    made.take(record('[app-log] unlabelled: 7'))
    made.stop()
    expect(await report(collector())).toMatchObject({ unlabelled: 7 })
  })

  it('has the 50 most frequent errors', async () => {
    const made = collector()
    for (let error = 0; error < 60; error += 1) for (let time = 0; time <= error; time += 1) made.take(record(`[update] ${'x'.repeat(error + 1)} failed`))
    const { errors } = await report(made)
    expect(errors).toHaveLength(50)
    expect(errors[0]?.count).toBe(60)
    expect(errors.at(-1)?.count).toBe(11)
  })

  it('has lines of the log only for the errors the server asked about, 40 at most, the error among them', async () => {
    const lines = Array.from({ length: 100 }, (_, index) => record(index === 60 ? '[update] it failed Error: x\n    at a (b)' : `[link] step ${index}`, { at: NOON + 60_000 + index }))
    let wanted: string[] = []
    const made = collector(MAC, { wantContext: () => wanted })
    made.take({ ...lines[60]!, at: NOON })
    await round(() => countOf() === 1)
    wanted = [counted()[0]!.groups[0]!.fingerprint]
    for (const line of lines) made.take(line)
    await round(() => countOf() === 101)
    // On the disk too only for those.
    expect(counted()[0]!.groups.map(({ context }) => context?.length)).toEqual([40, undefined])
    const { errors } = await report(made)
    expect(errors.map(({ label, context }) => [label, context?.length])).toEqual([
      ['link', undefined],
      ['update', 40],
    ])
    const context = errors[1]!.context!
    expect(context).toContain('2026-12-28T12:01:00.060Z 3522 error [update] it failed Error: x')
    expect(context.at(-1)).toContain('[link] step 69')
    expect(context[0]).toContain('[link] step 31')
  })

  describe('and those lines', () => {
    /** The fingerprint of `text`, learned from a count of its own. */
    const fingerprintOf = async (text: string): Promise<string> => {
      const made = collector(MAC, { folder: insights('of-one') })
      made.take(record(text))
      made.stop()
      return (JSON.parse(readFileSync(insights('of-one', 'day.json'), 'utf8')) as { days: { groups: ErrorGroup[] }[] }).days[0]!.groups[0]!.fingerprint
    }
    const nobody: PrivateNames = { folders: [], names: { project: [], branch: [], user: [], machine: [] }, ownWords: [] }

    it('are cleaned by the names known as they were written: a branch deleted before the day ends is in no file', async () => {
      const wanted = [await fingerprintOf('[update] it failed')]
      let names = MAC.names
      const made = collector(MAC, { wantContext: () => wanted, names: () => Promise.resolve(names), namesNow: () => names })
      made.take(record(`[git] fetch origin ${MAC.branch} was slow`))
      made.take(record('[update] it failed', { at: NOON + 1 }))
      await round(() => countOf() === 2)
      // The branch is deleted; worfy starts again and knows nothing of it. Its log has the line as it was.
      names = nobody
      made.stop()
      writeFileSync(join(folder, 'diagnostics', 'app.log'), `${appLogLines(record(`[git] fetch origin ${MAC.branch} was slow`))}\n${appLogLines(record('[update] it failed', { at: NOON + 1 }))}\n`)
      const next = collector(MAC, { wantContext: () => wanted, names: () => Promise.resolve(names), namesNow: () => names })
      const { errors } = await report(next)
      expect(errors.find(({ label }) => label === 'update')?.context).toEqual(['2026-12-28T12:00:00.000Z 3522 error [git] fetch origin <branch> was slow', '2026-12-28T12:00:00.001Z 3522 error [update] it failed'])
      expect(bytes()).not.toContain(MAC.branch)
    })

    it('are of this process only: what another one wrote into the log is in no Report', async () => {
      const wanted = [await fingerprintOf('[update] it failed')]
      writeFileSync(join(folder, 'diagnostics', 'app.log'), `${appLogLines(record('[git] a line of before'))}\n${appLogLines(record('[update] it failed', { at: NOON + 1 }))}\n`)
      const made = collector(MAC, { wantContext: () => wanted, names: () => Promise.resolve(nobody) })
      made.take(record('[update] it failed', { at: NOON + 1 }))
      expect((await report(made)).errors[0]!.context).toEqual(['2026-12-28T12:00:00.001Z 3522 error [update] it failed'])
    })

    it('are there for an error of the last minute too, with what came minutes before it', async () => {
      const wanted = [await fingerprintOf('[update] it failed')]
      const made = collector(MAC, { wantContext: () => wanted })
      made.take(record('[link] step 1'))
      await round(() => countOf() === 1)
      made.take(record('[update] it failed', { at: NOON + 90_000 }))
      made.stop()
      const { errors } = await report(collector(MAC, { wantContext: () => wanted }))
      expect(errors.find(({ label }) => label === 'update')?.context?.map((line) => line.slice(25))).toEqual(['3522 error [link] step 1', '3522 error [update] it failed'])
    })

    it('go no more once the server does not ask for them', async () => {
      let wanted = [await fingerprintOf('[update] it failed')]
      const made = collector(MAC, { wantContext: () => wanted })
      made.take(record('[update] it failed'))
      await round(() => countOf() === 1)
      expect(bytes()).toContain('"context":')
      wanted = []
      expect((await report(made)).errors.map(({ context }) => context)).toEqual([undefined])
    })
  })
})

describe('what cannot be cleaned', () => {
  it('is left out: its text is in no file, the others are counted', async () => {
    const cleaning = vi.spyOn(Cleaner.prototype, 'clean')
    const real = cleaning.getMockImplementation() ?? Cleaner.prototype.clean
    cleaning.mockRestore()
    vi.spyOn(Cleaner.prototype, 'clean').mockImplementation(function (this: Cleaner, text: string) {
      if (text.includes('Oduya')) throw new Error(`cannot clean ${text}`)
      return real.call(this, text)
    })
    const made = collector()
    made.take(record('[canvas] Refund Oduya'))
    made.take(record('[update] it failed'))
    await round(() => countOf() === 1)
    expect(await report(made)).toMatchObject({ errors: [{ label: 'update' }] })
    expect(bytes()).not.toMatch(/Refund|Oduya/)
    expect(warned).toEqual(['an error was left out of the report: its text could not be cleaned'])
  })

  it('waits for the names, without a word on the disk; they come and it is counted', async () => {
    let names: () => Promise<PrivateNames> = () => Promise.reject(new Error('git did not name the branches of a Project'))
    const made = collector(MAC, { names: () => names() })
    made.take(record(`[canvas] ${MAC.project} failed`))
    await round(() => warned.length > 0)
    expect(warned).toEqual(['errors wait to be counted: git did not name the branches of a Project'])
    expect(countOf()).toBe(0)
    names = () => Promise.resolve(MAC.names)
    await round(() => countOf() === 1)
    expect(counted()[0]?.groups[0]?.template).toBe('<project> failed')
  })

  it('keeps its day open for one day at most', async () => {
    const made = collector(MAC, { names: () => Promise.reject(new Error('the words of Ann are lost')) })
    made.take(record('[canvas] Refund Oduya'))
    vi.setSystemTime(NOON + DAY)
    made.look()
    await round(() => warned.length > 0)
    expect(outboxFiles(insights('outbox'))).toEqual([])
    vi.setSystemTime(NOON + 2 * DAY)
    made.look()
    // With the empty one of the day between.
    await round(() => outboxFiles(insights('outbox')).length === 2)
    expect(bytes()).not.toMatch(/Refund|Oduya/)
    // Nor does the log quote what went wrong.
    expect(warned.join()).not.toContain('Ann')
  })

  it('a Report the schema refuses is no file, and the log names the field without its value', async () => {
    const made = collector(MAC, { app: () => ({ ...APP, version: 'of Annika' }) })
    vi.setSystemTime(NOON + DAY)
    made.look()
    await round(() => warned.length > 0)
    expect(warned).toEqual(['the report was not written: app.version'])
    expect(outboxFiles(insights('outbox'))).toEqual([])
  })
})

describe('many errors at once', () => {
  it('one with another number each time leaves room for the others', async () => {
    const made = collector()
    for (let number = 0; number < 600; number += 1) made.take(record(`[update] step ${number} failed`))
    made.take(record('[link] it failed'))
    await round(() => countOf() > 0)
    expect(counted()[0]?.groups.map(({ label, count }) => [label, count])).toEqual([
      ['update', WAITING_OF_LABEL_MAX],
      ['link', 1],
    ])
    expect(warned).toEqual(['too many different errors in a minute: some are not in the report'])
  })

  it('those of many labels have an end too', async () => {
    const made = collector()
    for (let label = 0; label < 8; label += 1) for (let number = 0; number < 90; number += 1) made.take(record(`[label-${label}] step ${number} failed`))
    // One more of an error that waits already is counted.
    made.take(record('[label-0] step 0 failed'))
    await round(() => countOf() > 0)
    expect(countOf()).toBe(501)
  })
})

describe('the names', () => {
  it('are read soon after the start with nothing to clean, once', async () => {
    const names = vi.fn(() => Promise.resolve(MAC.names))
    const made = collector(MAC, { names })
    await round(() => names.mock.calls.length === 1)
    made.look()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(names).toHaveBeenCalledOnce()
    // The next start finds the count of today, and nothing in it changes.
    made.stop()
    const again = vi.fn(() => Promise.resolve(MAC.names))
    collector(MAC, { names: again })
    await round(() => again.mock.calls.length === 1)
  })
})

describe('the clock set back', () => {
  it('over midnight after the Report was written: that day gets no second one, the next has the errors', async () => {
    const made = collector()
    made.take(record('[update] it failed'))
    await report(made)
    await vi.waitFor(() => expect(counted().map(({ day }) => day)).toEqual(['2026-12-29']))
    vi.setSystemTime(NOON + 60_000)
    made.take(record('[link] it failed'))
    await round(() => countOf() === 1)
    made.stop()
    const next = collector()
    next.take(record('[link] it failed'))
    await round(() => countOf() === 2)
    expect(counted().map(({ day }) => day)).toEqual(['2026-12-29'])
    expect(outboxFiles(insights('outbox'))).toHaveLength(1)
    vi.setSystemTime(NOON + 2 * DAY)
    next.look()
    await round(() => outboxFiles(insights('outbox')).length === 2)
    expect(outboxFiles(insights('outbox')).map((name) => name.slice(0, 10)).sort()).toEqual(['2026-12-28', '2026-12-29'])
  })

  it('by a day: the next round comes in a minute, not in a day', async () => {
    const made = collector()
    made.take(record('[update] it failed'))
    await round(() => countOf() === 1)
    vi.setSystemTime(NOON - DAY)
    made.take(record('[update] it failed'))
    await round(() => countOf() === 2)
  })
})

describe('the quit', () => {
  /** performance.now(), which the test alone moves. */
  const slowly = (): { by: (took: number) => void } => {
    let now = 1_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    return { by: (took) => void (now += took) }
  }

  it('writes what is counted before git is asked, and counts the last minute however long git took', async () => {
    const time = slowly()
    let before = -1
    const made = collector(MAC, {
      namesNow: () => {
        before = countOf()
        time.by(1_400)
        return MAC.names
      },
    })
    made.takeStop('turn-hung', NOON)
    made.take(record('[update] it failed'))
    made.stop()
    expect([before, countOf()]).toEqual([1, 2])
    expect(warned).toEqual([])
  })

  it('has one second for the cleaning; what is left out is said', async () => {
    const time = slowly()
    const clean = Cleaner.prototype.clean
    vi.spyOn(Cleaner.prototype, 'clean').mockImplementation(function (this: Cleaner, text: string) {
      time.by(600)
      return clean.call(this, text)
    })
    const made = collector()
    for (const label of ['update', 'link', 'canvas', 'docs']) made.take(record(`[${label}] it failed`))
    made.stop()
    expect(countOf()).toBe(2)
    expect(warned).toEqual(['some errors of the last minute are not in the report: there was no time to clean them'])
  })
})

describe('the count of the cases of this computer', () => {
  const cases = (): { count: number; lastBuild: number | null; lastDay: string }[] => (existsSync(insights('fixed.json')) ? (JSON.parse(readFileSync(insights('fixed.json'), 'utf8')) as { errors: never[] }).errors : [])

  it('grows as the day closes, not before, with the errors of the logs and those that are too many for the Report', async () => {
    writeFileSync(join(folder, 'process-gone.jsonl'), `${JSON.stringify({ time: new Date(NOON).toISOString(), process: 'GPU', reason: 'crashed', exitCode: 5 })}\n`)
    const made = collector()
    for (let index = 0; index < 51; index += 1) made.take(record(`[label-${String.fromCharCode(97 + (index % 26))}${index < 26 ? '' : 'z'}] it failed`))
    await round(() => countOf() === 51)
    expect(cases()).toEqual([])
    const { errors } = await report(made)
    expect([errors.length, cases().length]).toEqual([50, 52])
    expect(new Set(cases().map(({ count, lastBuild, lastDay }) => `${count} ${lastBuild} ${lastDay}`))).toEqual(new Set(['1 3522 2026-12-28']))
  })

  it('is not doubled by a close that was cut off before the day was forgotten', async () => {
    const first = collector()
    first.take(record('[update] it failed'))
    first.take(record('[update] it failed'))
    first.stop()
    const before = readFileSync(insights('day.json'))
    const second = collector()
    await report(second)
    second.stop()
    expect(cases().map(({ count }) => count)).toEqual([2])
    writeFileSync(insights('day.json'), before)
    collector()
    await round(() => counted().every(({ day }) => day === '2026-12-29'))
    expect(cases().map(({ count }) => count)).toEqual([2])
  })

  it('that the disk refuses costs the Report nothing', async () => {
    mkdirSync(insights('fixed.json'), { recursive: true })
    const made = collector()
    made.take(record('[update] it failed'))
    expect((await report(made)).errors).toHaveLength(1)
    expect(warned).toEqual([expect.stringMatching(/^the errors of a day were not counted for the person: E[A-Z]+$/)])
  })
})

// worfy-polish ticket 611. A folder in the place of day.json is a file the system refuses to read, on every system.
describe('a day.json the system refuses to read', () => {
  const asides = (): string[] => readdirSync(insights()).filter((name) => name.startsWith('day.json.unreadable-'))

  it('is set aside, and a new day is counted', async () => {
    mkdirSync(insights('day.json'), { recursive: true })
    const made = collector()
    expect(asides()).toHaveLength(1)
    expect(warned).toEqual([expect.stringMatching(/^day\.json could not be read, and the count begins anew: E[A-Z]+$/)])
    made.take(record('[update] it failed'))
    await round(() => countOf() === 1)
    expect(counted().map(({ day }) => day)).toEqual(['2026-12-28'])
  })

  it('for a moment only costs the count nothing', () => {
    const first = collector()
    first.take(record('[update] it failed'))
    first.stop()
    const file = insights('day.json')
    const kept = readFileSync(file)
    unlinkSync(file)
    mkdirSync(file)
    // The first pause between two tries is when the other program lets the file go.
    const wait = vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => (rmdirSync(file), writeFileSync(file, kept), 'timed-out'))
    const second = collector()
    expect(wait).toHaveBeenCalledTimes(1)
    second.take(record('[update] it failed'))
    second.stop()
    expect([countOf(), asides(), warned]).toEqual([2, [], []])
  })

  it('at every try, but gives free by the move, costs the count nothing', () => {
    const first = collector()
    first.take(record('[update] it failed'))
    first.stop()
    const file = insights('day.json')
    const kept = readFileSync(file)
    unlinkSync(file)
    mkdirSync(file)
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
    vi.mocked(moveWhenFree).mockImplementationOnce((from, to) => {
      rmdirSync(file)
      writeFileSync(file, kept)
      renameSync(from, to)
    })
    const second = collector()
    expect(wait).toHaveBeenCalledTimes(4)
    // Under its own name again before the next write: worfy may fall over until then.
    expect([readFileSync(file), asides(), warned]).toEqual([kept, [], []])
    second.take(record('[update] it failed'))
    second.stop()
    expect([countOf(), asides()]).toEqual([2, []])
  })

  it('and to move holds the start of worfy no longer than the read and one move do, also when it is broken', async () => {
    const { moveWhenFree: real } = await vi.importActual<typeof import('../../src/main/storage/move')>('../../src/main/storage/move')
    mkdirSync(insights(), { recursive: true })
    writeFileSync(insights('day.json'), '{"days": ')
    let waited = 0
    vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, ms) => ((waited += ms ?? 0), 'timed-out'))
    const busy = (): never => {
      throw Object.assign(new Error('EBUSY: rename'), { code: 'EBUSY' })
    }
    vi.mocked(moveWhenFree).mockImplementation((from, to, options) => real(from, to, { ...options, platform: 'win32', rename: busy }))
    try {
      collector()
    } finally {
      vi.mocked(moveWhenFree).mockImplementation(real)
    }
    expect(waited).toBeLessThanOrEqual(650)
    expect(warned).toEqual(['day.json could not be read, and the count begins anew: EBUSY'])
  })

  it('and to move does not keep the count from starting', () => {
    mkdirSync(insights('day.json'), { recursive: true })
    vi.mocked(moveWhenFree).mockImplementationOnce(() => {
      throw Object.assign(new Error('EBUSY: rename'), { code: 'EBUSY' })
    })
    const made = collector()
    made.takeStop('turn-hung', NOON)
    expect(warned).toHaveLength(1)
    expect(asides()).toEqual([])
    rmdirSync(insights('day.json'))
    made.stop()
    expect(countOf()).toBe(1)
  })
})

describe('a restart', () => {
  it('in the middle of the day neither loses nor doubles the count', async () => {
    const first = collector()
    first.take(record('[update] it failed'))
    await round(() => countOf() === 1)
    const { id } = counted()[0]!
    // In the last minute, before a round.
    first.take(record('[update] it failed'))
    first.takeStop('turn-hung', NOON)
    first.stop()
    expect(countOf()).toBe(3)
    first.take(record('[update] after the end'))
    const second = collector()
    second.take(record('[update] it failed'))
    const { errors, id: reported } = await report(second)
    expect(errors.map(({ label, count }) => [label, count])).toEqual([
      ['update', 3],
      ['autopilot', 1],
    ])
    expect(reported).toBe(id)
  })

  it('days later writes the Report of the day worfy last ran, once', async () => {
    const first = collector()
    first.take(record('[update] it failed'))
    first.stop()
    vi.setSystemTime(NOON + 3 * DAY)
    const second = collector()
    await round(() => outboxFiles(insights('outbox')).length === 1)
    expect(outboxFiles(insights('outbox'))[0]).toMatch(/^2026-12-28-/)
    await vi.waitFor(() => expect(counted().map(({ day }) => day)).toEqual(['2026-12-31']))
    second.stop()
    collector()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(outboxFiles(insights('outbox'))).toHaveLength(1)
  })

  it('of the disk: a Report that could not be written is written later, with every error once', async () => {
    writeFileSync(join(folder, 'process-gone.jsonl'), `${JSON.stringify({ time: new Date(NOON).toISOString(), process: 'GPU', reason: 'crashed', exitCode: 5 })}\n`)
    mkdirSync(insights())
    writeFileSync(insights('outbox'), 'no folder')
    const made = collector()
    made.take(record('[update] it failed'))
    vi.setSystemTime(NOON + DAY)
    made.look()
    await round(() => warned.length > 0)
    expect(warned).toEqual([expect.stringMatching(/^the report could not be written: E[A-Z]+$/)])
    unlinkSync(insights('outbox'))
    made.look()
    await round(() => outboxFiles(insights('outbox')).length === 1)
    const { errors } = outboxReportSchema.parse(JSON.parse(readFileSync(insights('outbox', outboxFiles(insights('outbox'))[0]!), 'utf8')))
    expect(errors.map(({ kind, count }) => [kind, count]).sort()).toEqual([
      ['log', 1],
      ['process-gone', 1],
    ])
  })

  it('at the quit without the names loses the last minute, not the count', async () => {
    const made = collector(MAC, {
      namesNow: () => {
        throw new Error('git did not name the branches in time')
      },
    })
    made.take(record('[update] it failed'))
    await round(() => countOf() === 1)
    made.take(record('[canvas] Refund Oduya'))
    made.stop()
    expect(countOf()).toBe(1)
    expect(bytes()).not.toContain('Oduya')
  })

  it('the count is written once a minute at most', async () => {
    const made = collector()
    const files = new Set<number>()
    for (let second = 0; second < 300; second += 1) {
      made.take(record(`[update] number ${second}`))
      await vi.advanceTimersByTimeAsync(1_000)
      if (existsSync(insights('day.json'))) files.add(statSync(insights('day.json')).mtimeMs)
    }
    expect(files.size).toBeGreaterThan(2)
    expect(files.size).toBeLessThanOrEqual(5)
  })
})

describe('the outbox', () => {
  const uuid = (index: number): string => `3b241101-e2bb-4255-8caf-${String(index).padStart(12, '0')}`
  const file = (day: number, index = day): string => `${new Date(NOON - day * DAY).toISOString().slice(0, 10)}-${uuid(index)}.json`

  it('keeps 30 files of 14 days, and no file of another name is touched', () => {
    const outbox = insights('outbox')
    mkdirSync(outbox, { recursive: true })
    for (const name of ['2020-01-01-notes.txt', file(14), file(15), file(16)]) writeFileSync(join(outbox, name), '')
    pruneOutbox(outbox, NOON)
    expect(readdirSync(outbox).sort()).toEqual(['2020-01-01-notes.txt', file(14)])
    for (let index = 0; index < OUTBOX_FILES; index += 1) writeFileSync(join(outbox, file(1, index)), '')
    pruneOutbox(outbox, NOON)
    expect(outboxFiles(outbox)).toHaveLength(30)
    expect(outboxFiles(outbox)).not.toContain(file(14))
  })

  it.runIf(process.platform !== 'win32')('is for the person alone to read', async () => {
    const made = collector()
    await report(made)
    await vi.waitFor(() => expect(counted().map(({ day }) => day)).toEqual(['2026-12-29']))
    const modes = [insights(), insights('outbox'), insights('day.json'), insights('outbox', outboxFiles(insights('outbox'))[0]!)].map((path) => (statSync(path).mode & 0o777).toString(8))
    expect(modes).toEqual(['700', '700', '600', '600'])
  })

  it('a Report over 64 KB loses the lines of the log first, then the examples, then the rare errors', () => {
    const group = (index: number, more: Partial<ErrorGroup> = {}): ErrorGroup => ({ fingerprint: index.toString(16).padStart(16, '0'), rules: 1, kind: 'log', label: 'update', template: 'x', functions: [], count: index + 1, firstBuild: 1, lastBuild: 1, examples: ['x'], ...more })
    const of = (errors: ErrorGroup[]): OutboxReport => ({ v: 1, id: uuid(1), day: '2026-12-28', app: APP, errors, unlabelled: 0, usage: {}, code: { added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 } })
    const size = (report: OutboxReport): number => Buffer.byteLength(JSON.stringify({ ...report, install: uuid(2) }))
    const long = '\u0416'.repeat(300)
    const small = of([group(0), group(1)])
    expect(fitted(small).errors).toHaveLength(2)

    const withLines = fitted(of(Array.from({ length: 50 }, (_, index) => group(index, { context: Array<string>(40).fill(long) }))))
    expect(size(withLines)).toBeLessThanOrEqual(REPORT_BYTES_MAX)
    expect(withLines.errors).toHaveLength(50)
    expect(withLines.errors.every(({ examples }) => examples.length === 1)).toBe(true)
    // The most frequent error keeps its lines the longest.
    expect(withLines.errors[0]).toMatchObject({ count: 50, context: expect.any(Array) as string[] })
    expect(withLines.errors.at(-1)?.context).toBeUndefined()

    const withExamples = fitted(of(Array.from({ length: 50 }, (_, index) => group(index, { context: [long], examples: [long, long, long] }))))
    expect(size(withExamples)).toBeLessThanOrEqual(REPORT_BYTES_MAX)
    expect(withExamples.errors).toHaveLength(50)
    expect(withExamples.errors.some(({ context }) => context !== undefined)).toBe(false)
    expect(withExamples.errors[0]?.examples).toHaveLength(3)
    expect(withExamples.errors.at(-1)?.examples).toEqual([])

    // On the disk too.
    expect(statSync(writeReport(insights('outbox'), of(Array.from({ length: 50 }, (_, index) => group(index, { context: Array<string>(40).fill(long) }))), NOON)).size).toBeLessThanOrEqual(REPORT_BYTES_MAX)

    const only = fitted(of([group(0), group(1), group(2)]), size(of([group(1), group(2)])) + 20)
    expect(only.errors.map(({ count }) => count)).toEqual([3, 2])
    expect(outboxReportSchema.safeParse(withLines).success).toBe(true)
  })
})

describe('a count that begins in the middle of a day', () => {
  const HOUR = 60 * 60_000
  const gone = (time: number, process: string): string => JSON.stringify({ time: new Date(time).toISOString(), process, reason: 'crashed', exitCode: 5 })

  it('leaves out what the logs say of the time before it, over a restart too', async () => {
    writeFileSync(join(folder, 'process-gone.jsonl'), `${gone(NOON - HOUR, 'GPU')}\n${gone(NOON + HOUR, 'Utility')}\n`)
    const blocks = [blockLine({ at: NOON - HOUR, ms: 5_000, label: 'timer:early' }), blockLine({ at: NOON + HOUR, ms: 5_000, label: 'timer:late' })]
    writeFileSync(join(folder, 'diagnostics', 'main-thread.log'), `${blocks.map((line) => line.trimEnd()).join('\n')}\n`)
    collector().stop()
    const made = collector()
    made.take(record('[update] the late one', { at: NOON + 1 }))
    await round(() => countOf() === 1)
    const { errors } = await report(made)
    expect(errors.map(({ examples }) => examples).flat().sort()).toEqual(['Utility: crashed, exit code 5', '[update] the late one', 'the longest took 5000 ms'])
    expect(errors.map(({ label }) => label)).not.toContain('timer:early')
    expect(JSON.stringify(errors)).not.toContain('early')
  })

  it.each([
    ['while worfy ran', false],
    ['while worfy was away', true],
  ])('by a clock that was ahead and was put right %s: from then on everything counts', async (_name, restart) => {
    const since: number[] = []
    const merged: MergedLines = { count: (_days, from) => Promise.resolve(since.push(from) > 0), of: () => ({ added: { code: 0, tests: 0, docs: 0 }, deleted: { code: 0, tests: 0, docs: 0 }, branches: 0, tickets: 0 }) }
    vi.setSystemTime(NOON + 5 * HOUR)
    let made = collector(MAC, { merged })
    if (restart) made.stop()
    vi.setSystemTime(NOON)
    if (restart) made = collector(MAC, { merged })
    else made.look()
    writeFileSync(join(folder, 'process-gone.jsonl'), `${gone(NOON + HOUR, 'Utility')}\n`)
    expect((await report(made)).errors.map(({ examples }) => examples)).toEqual([['Utility: crashed, exit code 5']])
    expect(since).toEqual([NOON])
  })

  it('and its end, by whatever way, ends the count of the merged lines, which writes a file of its own', () => {
    const none = { code: 0, tests: 0, docs: 0 }
    for (const way of ['stop', 'drop'] as const) {
      const drop = vi.fn()
      collector(MAC, { merged: { count: () => Promise.resolve(true), of: () => ({ added: none, deleted: none, branches: 0, tickets: 0 }), drop } })[way]()
      expect(drop, way).toHaveBeenCalledTimes(1)
    }
  })

  it('and one that is dropped writes nothing any more, not at the quit either', async () => {
    const made = collector()
    made.take(record('[update] it failed'))
    made.drop()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    made.stop()
    expect(existsSync(insights())).toBe(false)
  })
})
