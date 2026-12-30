// The main-thread watchdog (worfy-perf ticket 03; src/main/perf/watchdog.ts) on a test clock: a callback "blocks"
// by moving the clock forward, so no test waits. The hook is the real async_hooks one, so a label is shown to follow
// a task across `await` into an fs callback, a promise continuation and a timer.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { stat as statCallback } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineHandler, registerIpc } from '../../src/main/ipc/index'
import {
  BLOCK_LOG_FILE,
  BlockLog,
  blockLine,
  readBlockDays,
  countBlockDays,
  labelled,
  parseBlockLine,
  runLabelled,
  startAppWatchdog,
  startWatchdog,
  type Block,
  type DelayHistogram,
  type Watchdog,
} from '../../src/main/perf/watchdog'
import { diagnosticsDir } from '../../src/main/storage/paths'
import { diagnosticsOpenFolder } from '../../src/shared/ipc/diagnostics'
import { removeTestTree } from '../remove'

const BASE = Date.parse('2026-12-01T10:00:00.000Z')

let root: string
let now: number
/** The CPU time the process spent, ms: a block spends it, a suspended or napping process does not. */
let cpu: number
let dog: Watchdog | undefined
let written: Block[]

/** A histogram that saw nothing, unless a test says otherwise. */
const histogram = (maxMs = 0): DelayHistogram => ({ max: maxMs * 1e6, reset: () => undefined, enable: () => true, disable: () => true })

const watch = (options: { histogram?: DelayHistogram; write?: (block: Block) => void } = {}): Watchdog => {
  dog = startWatchdog({
    write: options.write ?? ((block) => void written.push(block)),
    clock: () => now,
    wallNow: () => BASE + now,
    cpuTime: () => cpu,
    histogram: options.histogram ?? histogram(),
    schedule: () => () => undefined,
  })
  return dog
}

/** Holds the main thread for `ms` of the test clock. */
const block = (ms: number): void => {
  now += ms
  cpu += ms
}

const nextTimer = (callback: () => void): Promise<void> =>
  new Promise((resolve) =>
    setTimeout(() => {
      callback()
      resolve()
    }, 0),
  )

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-watchdog-'))
  now = 0
  cpu = 0
  written = []
})

afterEach(() => {
  dog?.stop()
  dog = undefined
  vi.restoreAllMocks()
  removeTestTree(root)
})

describe('the watchdog of the main thread', () => {
  it('writes a 250 ms block of a labelled task as one line with its time, label and ms; a 150 ms block writes nothing', async () => {
    const dir = join(root, 'diagnostics')
    const log = new BlockLog({ dir })
    watch({ write: (each) => log.write(each) })

    await runLabelled('timer:short', () => nextTimer(() => block(150)))
    dog!.tick()
    expect(readdirSync(root)).toEqual([])

    await runLabelled('timer:long', () => nextTimer(() => block(250)))
    dog!.tick()
    expect(readFileSync(join(dir, BLOCK_LOG_FILE), 'utf8')).toBe('2026-12-01T10:00:00.150Z 250 timer:long\n')
  })

  it('writes a block outside any labelled task as `unknown`', async () => {
    watch()
    await nextTimer(() => block(250))
    dog!.tick()
    expect(written).toEqual([{ at: BASE, label: 'unknown', ms: 250 }])
  })

  it('labels a block that begins in an fs.stat callback after an await of the task, and one in the continuation of that await', async () => {
    watch()
    await runLabelled('registry.sessions', async () => {
      await stat(root)
      block(300)
      await new Promise<void>((resolve) =>
        statCallback(root, () => {
          block(250)
          resolve()
        }),
      )
    })
    dog!.tick()
    expect(written.map(({ label, ms }) => ({ label, ms }))).toEqual([
      { label: 'registry.sessions', ms: 300 },
      { label: 'registry.sessions', ms: 250 },
    ])
  })

  it('labels a timer callback wrapped with labelled(), and a timer the labelled task sets itself', async () => {
    watch()
    const tick = labelled('timer:stages.refresh', () => block(210))
    await nextTimer(tick)
    await runLabelled('workflow.tickets', () => new Promise<void>((resolve) => setImmediate(() => void nextTimer(() => block(220)).then(resolve))))
    dog!.tick()
    expect(written.map(({ label }) => label)).toEqual(['timer:stages.refresh', 'workflow.tickets'])
  })

  it('writes a delay the hook did not see (JS that native code ran outside any callback) as `unknown`, and nothing more when the hook saw one', async () => {
    let seen = histogram(320)
    watch({ histogram: { get max() { return seen.max }, reset: () => undefined, enable: () => true, disable: () => true } })
    cpu += 320
    dog!.tick()
    expect(written).toEqual([{ at: BASE - 320, label: 'unknown', ms: 320 }])

    written = []
    await runLabelled('claudeHome.subagents', () => nextTimer(() => block(400)))
    seen = histogram(400)
    dog!.tick()
    expect(written.map(({ label, ms }) => ({ label, ms }))).toEqual([{ label: 'claudeHome.subagents', ms: 400 }])
  })

  // Why test/e2e/epic-overview.spec.ts lets the ticks of the start go by before it notes when its measure starts
  // (worfy-polish ticket 277): a block of the start counted as one of the opening.
  it('dates a delay only the histogram saw by the tick, up to a tick after it happened; a tick before a moment keeps it before that moment', () => {
    watch({ histogram: histogram(214) })
    // The delay was over by 550 ms, a measure started at 560 ms, the tick comes at 1000 ms.
    const measured = BASE + 560
    cpu = 214
    now = 1000
    dog!.tick()
    expect(written).toEqual([{ at: BASE + 786, label: 'unknown', ms: 214 }])
    expect(written[0]!.at).toBeGreaterThan(measured)
    // A measure that starts after that tick does not count it.
    expect(written.filter((each) => each.at >= BASE + 1010)).toEqual([])
  })

  it('a 200 ms block writes nothing and a 201 ms block writes, through the hook', async () => {
    watch()
    await nextTimer(() => block(200))
    dog!.tick()
    expect(written).toEqual([])
    await nextTimer(() => block(201))
    dog!.tick()
    expect(written.map(({ ms }) => ms)).toEqual([201])
  })

  it('a 200 ms delay writes nothing and a 201 ms delay writes, through the histogram', () => {
    let seen = histogram(200)
    watch({ histogram: { get max() { return seen.max }, reset: () => undefined, enable: () => true, disable: () => true } })
    cpu += 200
    dog!.tick()
    expect(written).toEqual([])
    seen = histogram(201)
    cpu += 201
    dog!.tick()
    expect(written.map(({ label, ms }) => ({ label, ms }))).toEqual([{ label: 'unknown', ms: 201 }])
  })

  it('a delay the process spent suspended (sleep, SIGSTOP, App Nap, a debugger pause) is no block: no CPU went into it', () => {
    let seen = histogram(709)
    watch({ histogram: { get max() { return seen.max }, reset: () => undefined, enable: () => true, disable: () => true } })
    cpu += 5
    dog!.tick()
    expect(written).toEqual([])
    // A delay with less than half of its length in CPU time is not written either.
    seen = histogram(800)
    cpu += 399
    dog!.tick()
    expect(written).toEqual([])
    // Half of it is: a block that waited on a synchronous call spends less CPU than its length.
    cpu += 400
    dog!.tick()
    expect(written.map(({ ms }) => ms)).toEqual([800])
  })

  it('a delay the hook did not see that is longer than 10 s is no block, even with CPU spent', () => {
    let seen = histogram(10_001)
    watch({ histogram: { get max() { return seen.max }, reset: () => undefined, enable: () => true, disable: () => true } })
    cpu += 10_001
    dog!.tick()
    expect(written).toEqual([])
    seen = histogram(10_000)
    cpu += 10_000
    dog!.tick()
    expect(written.map(({ ms }) => ms)).toEqual([10_000])
  })

  it('stops seeing blocks once stopped', async () => {
    watch().stop()
    await runLabelled('timer:late', () => nextTimer(() => block(500)))
    dog!.tick()
    expect(written).toEqual([])
  })
})

describe('the label of an IPC call', () => {
  it('a block inside an IPC handler is written with the channel name', async () => {
    watch()
    const handlers = new Map<string, (event: IpcMainInvokeEvent, input?: unknown) => unknown>()
    await registerIpc(
      { handle: (channel, listener) => void handlers.set(channel, listener) },
      { isTrustedSender: () => true, modules: { './fake.ts': async () => [defineHandler(diagnosticsOpenFolder, () => block(260))] } },
    )
    const result = await handlers.get('worfy:diagnostics.openFolder')!({ senderFrame: { url: 'app://index.html' } } as unknown as IpcMainInvokeEvent)
    expect(result).toEqual({ ok: true, value: undefined })
    dog!.tick()
    expect(written.map(({ label, ms }) => ({ label, ms }))).toEqual([{ label: 'diagnostics.openFolder', ms: 260 }])
  })
})

describe('the log of blocks', () => {
  const MiB = 1024 * 1024
  const line: Block = { at: BASE, label: 'timer:x', ms: 250 }

  it('lies in the diagnostics folder of the data folder, and nothing else is written', async () => {
    const data = join(root, 'data')
    const dir = diagnosticsDir({ WORFY_DATA_DIR: data })
    const log = new BlockLog({ dir })
    watch({ write: (each) => log.write(each) })
    await nextTimer(() => block(250))
    dog!.stop()
    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    expect(files).toEqual([join('data', 'diagnostics', BLOCK_LOG_FILE)])
  })

  it('rotates at 1 MiB and keeps three older files, at most 4 MiB in all', () => {
    const dir = join(root, 'diagnostics')
    mkdirSync(dir)
    const full = 'x'.repeat(MiB - 10) + '\n'
    for (const name of [BLOCK_LOG_FILE, `${BLOCK_LOG_FILE}.1`, `${BLOCK_LOG_FILE}.2`, `${BLOCK_LOG_FILE}.3`]) writeFileSync(join(dir, name), `${name}\n${full}`)
    const log = new BlockLog({ dir })
    log.write(line)

    expect(readFileSync(join(dir, BLOCK_LOG_FILE), 'utf8')).toBe('2026-12-01T10:00:00.000Z 250 timer:x\n')
    expect(readFileSync(join(dir, `${BLOCK_LOG_FILE}.1`), 'utf8').split('\n')[0]).toBe(BLOCK_LOG_FILE)
    expect(readFileSync(join(dir, `${BLOCK_LOG_FILE}.3`), 'utf8').split('\n')[0]).toBe(`${BLOCK_LOG_FILE}.2`)
    const names = readdirSync(dir).sort()
    expect(names).toEqual([BLOCK_LOG_FILE, `${BLOCK_LOG_FILE}.1`, `${BLOCK_LOG_FILE}.2`, `${BLOCK_LOG_FILE}.3`])
    expect(names.reduce((sum, name) => sum + statSync(join(dir, name)).size, 0)).toBeLessThanOrEqual(4 * MiB)
  })

  it('a line that makes the log exactly 1 MiB does not rotate it; the next line does', () => {
    const dir = join(root, 'diagnostics')
    mkdirSync(dir)
    const bytes = Buffer.byteLength(`${blockLine(line)}\n`)
    writeFileSync(join(dir, BLOCK_LOG_FILE), 'x'.repeat(MiB - bytes - 1) + '\n')
    const log = new BlockLog({ dir })
    log.write(line)
    expect(readdirSync(dir)).toEqual([BLOCK_LOG_FILE])
    expect(statSync(join(dir, BLOCK_LOG_FILE)).size).toBe(MiB)
    log.write(line)
    expect(readdirSync(dir).sort()).toEqual([BLOCK_LOG_FILE, `${BLOCK_LOG_FILE}.1`])
    expect(statSync(join(dir, `${BLOCK_LOG_FILE}.1`)).size).toBe(MiB)
    expect(statSync(join(dir, BLOCK_LOG_FILE)).size).toBe(bytes)
  })

  it('a new log counts its size from zero bytes: half a MiB and one byte, then half a MiB, rotates', () => {
    const dir = join(root, 'diagnostics')
    const log = new BlockLog({ dir })
    // A line is 30 bytes and its label: `<24-character time> 250 <label>\n`.
    const sized = (bytes: number): Block => ({ ...line, label: 'x'.repeat(bytes - 30) })
    log.write(sized(MiB / 2 + 1))
    log.write(sized(MiB / 2))
    expect(readdirSync(dir).sort()).toEqual([BLOCK_LOG_FILE, `${BLOCK_LOG_FILE}.1`])
    expect(statSync(join(dir, BLOCK_LOG_FILE)).size).toBe(MiB / 2)
  })

  it('a log under 1 MiB is appended to, not rotated', () => {
    const dir = join(root, 'diagnostics')
    const log = new BlockLog({ dir })
    log.write(line)
    log.write({ ...line, ms: 300 })
    expect(readdirSync(dir)).toEqual([BLOCK_LOG_FILE])
    expect(readFileSync(join(dir, BLOCK_LOG_FILE), 'utf8').split('\n')).toHaveLength(3)
  })

  it('a rotation that fails is said once, and the lines go on into the same file', () => {
    const dir = join(root, 'diagnostics')
    mkdirSync(dir)
    writeFileSync(join(dir, BLOCK_LOG_FILE), 'x'.repeat(MiB))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const log = new BlockLog({ dir, rename: () => { throw new Error('EBUSY') } })
    log.write(line)
    log.write(line)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(statSync(join(dir, BLOCK_LOG_FILE)).size).toBe(MiB + 2 * Buffer.byteLength('2026-12-01T10:00:00.000Z 250 timer:x\n'))
  })

  it('a line of the app names its build; one without it, of an earlier worfy, reads as before', async () => {
    const dir = join(root, 'diagnostics')
    const stop = startAppWatchdog(dir, '3522')
    await nextTimer(() => {
      const until = performance.now() + 260
      while (performance.now() < until);
    })
    stop()
    const lines = readFileSync(join(dir, BLOCK_LOG_FILE), 'utf8').trimEnd().split('\n')
    expect(lines.length).toBeGreaterThan(0)
    for (const each of lines) expect(parseBlockLine(each)?.build).toBe('3522')
    expect(parseBlockLine(blockLine({ ...line, build: '-' }))).toEqual({ ...line, build: '-' })
    expect(parseBlockLine(blockLine(line))).toEqual(line)
    expect(parseBlockLine(`${blockLine(line)} no build`)).toBeNull()
  })

  it('the watchdog module reaches no network and no other folder: it imports only fs, path, async_hooks, perf_hooks and the file that rotates', () => {
    // A Windows checkout may end the lines with \r\n.
    const source = readFileSync(join(__dirname, '../../src/main/perf/watchdog.ts'), 'utf8')
    const imports = [...source.matchAll(/^import .* from '([^']+)'\r?$/gm)].map((match) => match[1])
    expect(imports.sort()).toEqual(['../../shared/ipc/diagnostics', '../storage/rotating-file', 'node:async_hooks', 'node:fs/promises', 'node:path', 'node:perf_hooks'])
  })
})

describe('the blocks by day', () => {
  const at = (day: number, hour: number): string => new Date(2026, 11, day, hour).toISOString()

  it('counts the last 14 local days, the newest first, with the three most frequent labels of each', () => {
    const text = [
      `${at(1, 9)} 250 claudeHome.subagents`,
      `${at(1, 10)} 300 claudeHome.subagents`,
      `${at(1, 11)} 210 bindings.signals`,
      `${at(1, 12)} 220 unknown`,
      `${at(1, 13)} 230 timer:stages.refresh`,
      `${at(1, 14)} 240 timer:stages.refresh`,
      `${at(1, 15)} 260 claudeHome.subagents`,
      'not a line',
      new Date(2026, 10, 18, 12).toISOString() + ' 900 too.old',
      new Date(2026, 10, 20, 12).toISOString() + ' 205 registry.sessions',
    ].join('\n')
    expect(countBlockDays(text, new Date(2026, 11, 3, 18).getTime())).toEqual([
      {
        day: '2026-12-01',
        blocks: 7,
        labels: [
          { label: 'claudeHome.subagents', blocks: 3 },
          { label: 'timer:stages.refresh', blocks: 2 },
          { label: 'bindings.signals', blocks: 1 },
        ],
      },
      { day: '2026-11-20', blocks: 1, labels: [{ label: 'registry.sessions', blocks: 1 }] },
    ])
  })

  it('the window starts at local midnight 13 days back and ends now', () => {
    const now = new Date(2026, 11, 14, 18).getTime()
    const text = [
      `${new Date(2026, 11, 1, 0, 0, 0, 0).toISOString()} 250 first.moment`,
      `${new Date(2026, 10, 30, 23, 59, 59, 999).toISOString()} 250 day.before`,
      `${new Date(now).toISOString()} 250 now`,
      `${new Date(now + 1).toISOString()} 250 future`,
    ].join('\n')
    expect(countBlockDays(text, now).map(({ day, labels }) => [day, labels.map(({ label }) => label)])).toEqual([
      ['2026-12-14', ['now']],
      ['2026-12-01', ['first.moment']],
    ])
  })

  it('reads the rotated files of the log too', async () => {
    const dir = join(root, 'diagnostics')
    mkdirSync(dir)
    const day = (hour: number, label: string): string => `${blockLine({ at: new Date(2026, 11, 1, hour).getTime(), label, ms: 250 })}\n`
    writeFileSync(join(dir, BLOCK_LOG_FILE), day(12, 'current'))
    writeFileSync(join(dir, `${BLOCK_LOG_FILE}.1`), day(10, 'first'))
    writeFileSync(join(dir, `${BLOCK_LOG_FILE}.3`), day(8, 'third') + day(9, 'third'))
    const days = await readBlockDays(dir, new Date(2026, 11, 1, 18).getTime())
    expect(days).toEqual([
      {
        day: '2026-12-01',
        blocks: 4,
        labels: [
          { label: 'third', blocks: 2 },
          { label: 'current', blocks: 1 },
          { label: 'first', blocks: 1 },
        ],
      },
    ])
  })

  it('an empty log has no days', () => {
    expect(countBlockDays('', BASE)).toEqual([])
  })
})
