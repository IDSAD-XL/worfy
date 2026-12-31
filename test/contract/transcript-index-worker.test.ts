// The worker thread of the transcript index (worfy-polish ticket 193; src/main/usage/transcript-index/worker.ts),
// bundled here as electron-vite bundles it for the app (one file of its own) and run in a real worker thread of plain
// Node: it loads nothing of Electron, and its answers, cloned across the thread, are those of the readers reading every
// file from its start. The app's own wiring (`?modulePath`) is checked by `pnpm build`.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, realpath, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { LedgerQuestion } from '../../src/main/usage/ledger-view'
import { readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import { inThread, QUESTION_DEADLINE_MS, tookTooLong, WorkerIndex, withFallback, workerStopped } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { SavedIndex, savedName } from '../../src/main/usage/transcript-index/store'
import { readNewLines } from '../../src/main/claude-home/tail'
import { fileLines, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { limitsStateSchema } from '../../src/shared/agent/limits'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { SubagentReader } from '../../src/main/claude-home/subagents'
import { BindingSignalReaderBefore04, SubagentReaderBefore04 } from './agents-before-04'
import { copyClaudeHome } from './claude-home-fixture'
import { bundleIndexWorker } from './index-worker-bundle'
import { ledgerHome, LEDGER_ROOT, S1, S5 } from './limits-ledger-fixture'
import { writeHeavyUser } from './perf/heavy-user'

const midnight = (month: number, day: number): string => new Date(2026, month - 1, day).toISOString()
const INPUT: ProjectTranscriptsInput = { root: LEDGER_ROOT, period: { kind: 'week', start: midnight(3, 2) }, now: '2026-03-06T12:00:00.000Z', canvas: [{ id: S5, title: 'Side quest', hidden: false }] }

/** A ledger question of a week with a known window, as LedgerService asks it with no Run (ledger-view.ts). */
const QUESTION: LedgerQuestion = {
  projectId: 'shop-0a1b2c3d',
  scope: { kind: 'period', period: INPUT.period },
  now: Date.parse(INPUT.now),
  root: LEDGER_ROOT,
  platform: 'linux',
  canvas: [{ id: S5, title: 'Side quest', hidden: false, orchestrator: false }],
  limits: limitsStateSchema.parse({ windows: { seven_day: { utilization: 0.4, resetsAt: Date.parse('2026-03-09T00:00:00.000Z') / 1000, status: 'allowed', receivedAt: Date.parse(INPUT.now), source: 'sdk' } } }),
  assistant: null,
  runs: [],
  over: [],
  live: [],
  codex: null,
  exclude: [],
  bindings: [],
}
const CACHE_QUESTION = { projectId: QUESTION.projectId, session: S1, now: QUESTION.now, root: LEDGER_ROOT, platform: 'linux' as const, canvas: QUESTION.canvas, limits: QUESTION.limits, assistant: null, exclude: [] }

let base: string
let bundle: string
let inputs: string[]
let claude: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-index-worker-')))
  ;({ file: bundle, inputs } = await bundleIndexWorker(base))
  claude = await ledgerHome(base, 'claude')
})
afterAll(() => {
  removeTestTree(base)
})

/** Every file under a folder with its size and modification time: what a read must leave as it was. */
async function snapshot(folder: string): Promise<string[]> {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
  return (await Promise.all(files.map(async (file) => `${file} ${(await stat(file)).size} ${(await stat(file)).mtimeMs}`))).sort()
}

let folders = 0
/** A name no other test, and no repeat of this one, has used. */
const fresh = (name: string): string => `${name}-${++folders}`
/** A worker of the bundle over `home`, its index on disk in a folder of its own (`folder`). */
const start = (home = claude, folder = join(base, `index-${++folders}`)) => () => new Worker(bundle, { workerData: { home, folder } })

describe('the worker thread of the transcript index', () => {
  it('loads no module of Electron: what it bundles is its own code, the shared modules and Node', () => {
    expect(inputs.some((input) => input.endsWith('src/main/usage/transcript-index/worker.ts'))).toBe(true)
    expect(inputs.filter((input) => /(^|\/)node_modules\/(electron|chokidar)\//u.test(input) || /(^|\/)src\/(renderer|preload)\//u.test(input))).toEqual([])
    // No import of a module Node does not have is left for the thread to load.
    expect(inputs.filter((input) => input.includes('node_modules') && !input.includes('node_modules/zod/'))).toEqual([])
  })

  it('answers in a thread of plain Node what the readers give from the start', async () => {
    const workerIndex = new WorkerIndex(start())
    const index = workerIndex.port
    try {
      const expected = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines })
      const read = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (input, platform) => index.projectTranscripts(input, platform) })
      expect(read).toEqual(expected)
      expect(read.usage.length).toBeGreaterThan(3)
      const since = '2026-03-01T00:00:00.000Z'
      const others = await index.otherProjects({ root: LEDGER_ROOT, since, exclude: [] }, 'linux')
      expect(others).toEqual({ usage: await readOtherProjectsUsage({ root: LEDGER_ROOT, since }, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', cache: new TranscriptCache(), lines: fileLines }), unreadable: 0 })
      // The ledger is computed there: the view comes back, as this thread computes it.
      const local = inThread(new TranscriptIndex({ home: claude }))
      const view = await index.ledgerView(QUESTION)
      expect(view).toEqual(await local.ledgerView(QUESTION))
      expect(view.ledger.total.responses).toBeGreaterThan(3)
      expect(await index.ledgerSessions(QUESTION)).toEqual(await local.ledgerSessions(QUESTION))
      expect(await index.ledgerCache(CACHE_QUESTION)).toEqual(await local.ledgerCache(CACHE_QUESTION))
      expect((await index.workTrackTranscripts(INPUT, 'linux')).usage).toEqual([])
      // The fixture is older than what the index keeps on disk (HORIZON_MS): nothing to save, and the answer comes.
      expect(workerIndex.flushSync(5_000)).toBe(true)
    } finally {
      await workerIndex.close()
    }
  })

  it('saves its index on the app\'s quit, in its own folder, the Claude home only read', async () => {
    // The fixture written today: within what the index keeps on disk.
    const home = await ledgerHome(base, fresh('claude-today'))
    const today = new Date()
    for (const entry of await readdir(home, { recursive: true, withFileTypes: true })) if (entry.isFile()) await utimes(join(entry.parentPath, entry.name), today, today)
    const before = await snapshot(home)
    const folder = join(base, fresh('index-saved'))
    const workerIndex = new WorkerIndex(start(home, folder))
    const index = workerIndex.port
    try {
      const input: ProjectTranscriptsInput = { ...INPUT, period: { kind: 'week', start: new Date(today.getTime() - 3 * 24 * 60 * 60_000).toISOString() }, now: today.toISOString() }
      await index.projectTranscripts(input, 'linux')
      await index.otherProjects({ root: LEDGER_ROOT, since: input.period.start }, 'linux')
      expect(workerIndex.flushSync(5_000)).toBe(true)
      expect((await readdir(join(folder, 'files'))).length).toBeGreaterThan(3)
      expect(await snapshot(home)).toEqual(before)
    } finally {
      await workerIndex.close()
    }
  })

  it('passes a reader\'s error back with its code', async () => {
    const home = await ledgerHome(base, fresh('claude-folder'))
    await mkdir(join(home, 'projects', '-work-acme-shop', 'ffff0007-0000-4000-8000-000000000007.jsonl'))
    const workerIndex = new WorkerIndex(start(home))
    const index = workerIndex.port
    try {
      await expect(index.projectTranscripts(INPUT, 'linux')).rejects.toMatchObject({ code: 'EISDIR' })
    } finally {
      await workerIndex.close()
    }
  })

  it('that cannot start leaves the index to this thread, said once', async () => {
    const warnings: string[] = []
    let locals = 0
    const port = withFallback(
      new WorkerIndex(() => new Worker(join(base, 'no-such-worker.cjs'))).port,
      () => {
        locals++
        return inThread(new TranscriptIndex({ home: claude }))
      },
      (message) => warnings.push(message),
    )
    const expected = await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, cache: new TranscriptCache(), platform: 'linux', lines: fileLines })
    expect(await readProjectTranscripts(INPUT, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', claude: (input, platform) => port.projectTranscripts(input, platform) })).toEqual(expected)
    await port.otherProjects({ root: LEDGER_ROOT, since: '2026-03-01T00:00:00.000Z' }, 'linux')
    expect(locals).toBe(1)
    expect(warnings).toHaveLength(1)
  })
})

// worfy-polish ticket 193, review of #2482: the worker file the app loads is the one electron-vite builds
// (`./worker?modulePath` of app-index.ts). CI runs the tests with no build, so this needs `pnpm build` first: it is
// skipped, and says so, without an out/ as new as the sources.
const OUT = join(__dirname, '..', '..', 'out', 'main')
const SOURCES = join(__dirname, '..', '..', 'src', 'main', 'usage')
/** The newest modification time of the files under a folder. */
const newest = (folder: string): number =>
  Math.max(...readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => statSync(join(entry.parentPath, entry.name)).mtimeMs))
/** The built chunk that starts the worker, and the worker file it names; null without a build as new as the sources. */
function built(): { chunk: string; worker: string } | null {
  if (!existsSync(OUT)) return null
  const chunks = readdirSync(OUT).filter((name) => name.endsWith('.js')).map((name) => join(OUT, name))
  const chunk = chunks.find((file) => readFileSync(file, 'utf8').includes('worfy transcript index'))
  if (chunk === undefined || statSync(chunk).mtimeMs < newest(SOURCES)) return null
  const named = /join\(import\.meta\.dirname, "\.\/(worker-[\w-]+\.js)"\)/u.exec(readFileSync(chunk, 'utf8'))?.[1]
  return { chunk, worker: named === undefined ? '' : join(OUT, named) }
}
const build = built()
if (build === null) console.warn('transcript-index-worker.test.ts: the built worker is not tested — run `pnpm build` first (no out/main as new as src/main/usage)')

describe.skipIf(build === null)('the worker file electron-vite builds for the app', () => {
  it('is the file the app starts, and answers there with no fallback to this thread', async () => {
    expect(build!.worker).toMatch(/worker-[\w-]+\.js$/u)
    expect(existsSync(build!.worker)).toBe(true)
    const warnings: string[] = []
    const workerIndex = new WorkerIndex(() => new Worker(build!.worker, { workerData: { home: claude, folder: join(base, fresh('index-built')) } }))
    const port = withFallback(workerIndex.port, () => inThread(new TranscriptIndex({ home: claude })), (message) => warnings.push(message))
    try {
      const local = inThread(new TranscriptIndex({ home: claude }))
      expect(await port.ledgerView(QUESTION)).toEqual(await local.ledgerView(QUESTION))
      expect(await port.projectTranscripts(INPUT, 'linux')).toEqual(await local.projectTranscripts(INPUT, 'linux'))
      expect(warnings).toEqual([])
    } finally {
      await workerIndex.close()
    }
  })
})

// worfy-polish ticket 193, review of #2482: a worker that stops or hangs never holds the questions after it.
describe('the Subagents and Binding signals the worker reads (worfy-perf ticket 04)', () => {
  /** Every Session transcript of a Claude home: the `.jsonl` files right in the folders of its projects/. */
  async function sessionsOf(home: string): Promise<string[]> {
    const projects = join(home, 'projects')
    const out: string[] = []
    for (const folder of await readdir(projects)) {
      for (const name of await readdir(join(projects, folder))) if (name.endsWith('.jsonl')) out.push(join(projects, folder, name))
    }
    return out.sort()
  }

  it('gives the Subagent trees, their statuses and the Binding signals the readers before the ticket gave, the Claude home only read', async () => {
    const fixture = await copyClaudeHome(join(base, fresh('agents-home')))
    // The heavy user of the budget test, smaller: a transcript of several chunks and its Subagents, a running one among them.
    const heavy = writeHeavyUser(join(base, fresh('heavy')), { seed: 20261201, scale: 0.02 })
    const unknown = async (): Promise<'unknown'> => 'unknown'
    for (const home of [fixture, heavy.claudeHome]) {
      const before = await snapshot(home)
      const workerIndex = new WorkerIndex(start(home))
      try {
        const reader = new SubagentReader({ processState: unknown, index: workerIndex.port })
        const bindings = new BindingSignalReader({ index: workerIndex.port })
        const old = new SubagentReaderBefore04({ processState: unknown })
        const oldBindings = new BindingSignalReaderBefore04()
        let files = 0
        let signals = 0
        for (const path of await sessionsOf(home)) {
          const tree = await reader.session(path)
          expect(tree, path).toEqual(await old.session(path))
          files += tree.files.length
          const session = await bindings.session(path)
          expect(session, path).toEqual(await oldBindings.session(path))
          signals += session.subagents.length
          expect(await bindings.file(path, false), path).toEqual(await oldBindings.file(path, false))
          // The branches of the Session end with the one its Binding goes by (worfy-insights ticket 03).
          expect((await bindings.branches(path)).at(-1) ?? null, path).toBe(session.session.gitBranch)
          // Asked again with nothing changed: the answer kept, not a copy.
          const again = await reader.session(path)
          expect(again.files).toBe(tree.files)
          expect(await bindings.session(path)).toBe(session)
        }
        expect(files).toBeGreaterThan(home === fixture ? 8 : 30)
        expect(signals).toBeGreaterThan(home === fixture ? 6 : 30)
      } finally {
        await workerIndex.close()
      }
      expect(await snapshot(home)).toEqual(before)
    }
  })
})

describe('the worker thread of the transcript index, when it stops or hangs', () => {
  /** A worker that answers its first question (with `answer`) and quits; or, `mute`, one that never answers. */
  const fake = (mode: 'once' | 'mute', answer: unknown = { usage: [], unreadable: 0 }) =>
    new Worker(
      mode === 'mute'
        ? "require('node:worker_threads').parentPort.on('message', () => undefined)"
        : "const { parentPort, workerData } = require('node:worker_threads'); parentPort.once('message', (m) => { parentPort.postMessage({ id: m.id, ok: true, answer: workerData }); setImmediate(() => process.exit(0)) })",
      { eval: true, workerData: answer },
    )
  const OTHERS = { root: LEDGER_ROOT, since: '2026-03-01T00:00:00.000Z' }

  it('that quit after an answer is started again by the next question, which it answers', async () => {
    // Its exit is listened for from the start: it may come before the answer is looked at.
    const started: Promise<unknown>[] = []
    const index = new WorkerIndex(() => {
      const worker = fake('once', { usage: [], unreadable: started.length })
      started.push(once(worker, 'exit'))
      return worker
    }, 2_000)
    try {
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 0 })
      await started[0]
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 1 })
      expect(started).toHaveLength(2)
    } finally {
      await index.close()
    }
  })

  it('that does not answer within its deadline is stopped: the question fails, and the next one starts another worker', async () => {
    const started: Worker[] = []
    const index = new WorkerIndex(() => {
      const worker = fake(started.length === 0 ? 'mute' : 'once')
      started.push(worker)
      return worker
    }, 300)
    try {
      const error: unknown = await index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/did not answer otherProjects within 300 ms/u)
      expect(workerStopped(error)).toBe(true)
      // Asked at once, while the stopped worker may not have quit yet: a new worker answers.
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 0 })
      expect(started).toHaveLength(2)
    } finally {
      await index.close()
    }
  })

  /** A worker that runs `code`, where `port` is its port to this thread. */
  const running = (code: string) => new Worker(`const port = require('node:worker_threads').parentPort; ${code}`, { eval: true })

  // worfy-polish ticket 619: the main thread stood still, and its timer came before the answer that was there already.
  it('whose answer came while this thread stood still answered in time: it is not stopped', async () => {
    const DEADLINE = 1_000
    let started = 0
    const answered = new Int32Array(new SharedArrayBuffer(4))
    const index = new WorkerIndex(() => {
      started++
      return new Worker(
        "const { parentPort, workerData } = require('node:worker_threads'); parentPort.on('message', (m) => { parentPort.postMessage({ id: m.id, ok: true, answer: { usage: [], unreadable: 5 } }); Atomics.store(workerData, 0, 1); Atomics.notify(workerData, 0) })",
        { eval: true, workerData: answered },
      )
    }, DEADLINE)
    try {
      const asked = index.port.otherProjects(OTHERS, 'linux')
      // The thread stands still until the answer is there, and then past the deadline of the question.
      const from = performance.now()
      Atomics.wait(answered, 0, 0, ms(10_000))
      expect(Atomics.load(answered, 0)).toBe(1)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, DEADLINE * 1.2 - (performance.now() - from)))
      expect(await asked).toEqual({ usage: [], unreadable: 5 })
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 5 })
      expect(started).toBe(1)
    } finally {
      await index.close()
    }
  })

  it('that says it works on is not stopped for a question longer than the deadline', async () => {
    let started = 0
    const DEADLINE = ms(700)
    const index = new WorkerIndex(() => {
      started++
      return running(`port.on('message', (m) => { let left = 30; const timer = setInterval(() => { if (left-- > 0) return port.postMessage({ working: true }); clearInterval(timer); port.postMessage({ id: m.id, ok: true, answer: { usage: [], unreadable: 6 } }) }, ${DEADLINE / 10}) })`)
    }, DEADLINE)
    try {
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 6 })
      expect(started).toBe(1)
    } finally {
      await index.close()
    }
  })

  it('that works on and never answers one question loses that question alone', async () => {
    let started = 0
    // The first question is never answered; every later one is, at once.
    const index = new WorkerIndex(
      () => {
        started++
        return running("setInterval(() => port.postMessage({ working: true }), 20); let first = true; port.on('message', (m) => { if (first) { first = false; return } port.postMessage({ id: m.id, ok: true, answer: { usage: [], unreadable: 8 } }) })")
      },
      ms(700),
      ms(900),
    )
    try {
      const lost: unknown = await index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      expect(lost).toBeInstanceOf(Error)
      expect((lost as Error).message).toMatch(/did not answer otherProjects within/u)
      expect([workerStopped(lost), tookTooLong(lost)]).toEqual([false, true])
      expect(await index.port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 8 })
      expect(started).toBe(1)
    } finally {
      await index.close()
    }
  })

  it('that this thread did not hear for a sleep of the computer is given a moment to speak before it is judged', async () => {
    // Both threads stand still, as in a sleep, past every limit of the question. The worker says that it works soon after they
    // wake, and answers past the grace: the sleep is no wait of the question, or it would have taken too long.
    const GRACE = ms(400)
    const LONGEST = ms(2_000)
    let started = 0
    const woken = new Int32Array(new SharedArrayBuffer(4))
    const index = new WorkerIndex(
      () => {
        started++
        return new Worker(
          `const { parentPort, workerData } = require('node:worker_threads'); parentPort.on('message', (m) => { Atomics.wait(workerData, 0, 0); setInterval(() => parentPort.postMessage({ working: true }), 50); setTimeout(() => parentPort.postMessage({ id: m.id, ok: true, answer: { usage: [], unreadable: 9 } }), ${GRACE * 1.5}) })`,
          { eval: true, workerData: woken },
        )
      },
      ms(700),
      LONGEST,
      GRACE,
    )
    try {
      const asked = index.port.otherProjects(OTHERS, 'linux')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LONGEST * 1.1)
      Atomics.store(woken, 0, 1)
      Atomics.notify(woken, 0)
      expect(await asked).toEqual({ usage: [], unreadable: 9 })
      expect(started).toBe(1)
    } finally {
      await index.close()
    }
  })

  it('that says nothing after a sleep of the computer either is stopped', async () => {
    const GRACE = 200
    const index = new WorkerIndex(() => fake('mute'), 300, ms(60_000), GRACE)
    try {
      const asked = index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300 + GRACE + 200)
      expect(workerStopped(await asked)).toBe(true)
    } finally {
      await index.close()
    }
  })

  it('that only tells of changed Sessions is not heard: it hangs all the same, and is stopped', async () => {
    const index = new WorkerIndex(() => running("port.on('message', () => setInterval(() => port.postMessage({ changed: null }), 20))"), 300, ms(20_000))
    try {
      const lost: unknown = await index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      expect(workerStopped(lost)).toBe(true)
    } finally {
      await index.close()
    }
  })

  it('says itself that it works while it reads', async () => {
    const worker = start()()
    const notes: unknown[] = []
    worker.on('message', (message: Record<string, unknown>) => notes.push(message))
    const index = new WorkerIndex(() => worker)
    try {
      await index.port.otherProjects(OTHERS, 'linux')
      const answer = notes.findIndex((note) => (note as { ok?: boolean }).ok === true)
      expect(notes.slice(0, answer)).toContainEqual({ working: true })
    } finally {
      await index.close()
    }
  })

  it('that this side stopped is told to the next one; one that died itself is not', async () => {
    const told: boolean[] = []
    const modes = ['mute', 'dies', 'mute', 'once'] as const
    const stoppedNow: Promise<unknown>[] = []
    const index = new WorkerIndex((stopped) => {
      const mode = modes[told.length]!
      told.push(stopped)
      const worker = mode === 'dies' ? running("port.postMessage({ ready: true }); port.on('message', () => process.exit(3))") : fake(mode)
      stoppedNow.push(once(worker, 'exit'))
      return worker
    }, ms(300))
    try {
      for (let n = 0; n < 2; n++) expect(workerStopped(await index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught))).toBe(true)
      await stoppedNow[1]
      const last = index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      await index.close()
      expect(workerStopped(await last)).toBe(true)
      await index.port.otherProjects(OTHERS, 'linux')
      expect(told).toEqual([false, true, false, true])
    } finally {
      await index.close()
    }
  })
  /** `starts` in turn behind the fallback, with what it did. */
  const fallingBack = (starts: readonly (() => Worker)[], deadlineMs: number) => {
    const seen = { started: 0, locals: 0, warnings: [] as string[] }
    const index = new WorkerIndex(() => starts[seen.started++]!(), deadlineMs)
    const local = () => {
      seen.locals++
      return inThread(new TranscriptIndex({ home: claude }))
    }
    return { index, seen, port: withFallback(index.port, local, (message) => seen.warnings.push(message)) }
  }

  // audit-2026-12-21 ticket 06: only a worker that could not be loaded leaves the index to this thread.
  it.each<[how: string, first: () => Worker, deadlineMs: number, error: RegExp]>([
    ['hangs', () => fake('mute'), 300, /did not answer otherProjects within 300 ms/u],
    ['throws', () => running("port.postMessage({ ready: true }); port.on('message', () => { throw new Error('heap limit') })"), 10_000, /heap limit/u],
    // The app's own worker.ts, which says itself that it loaded.
    ['quits', () => new Worker(`require(${JSON.stringify(bundle)}); require('node:worker_threads').parentPort.on('message', () => process.exit(3))`, { eval: true, workerData: { home: claude, folder: null } }), 10_000, /exit code 3/u],
  ])('that loaded and %s at its first question fails it; the next one starts another worker, never this thread', async (_how, first, deadlineMs, error) => {
    const { index, port, seen } = fallingBack([first, () => fake('once', { usage: [], unreadable: 7 })], deadlineMs)
    try {
      const caught: unknown = await port.otherProjects(OTHERS, 'linux').catch((failed: unknown) => failed)
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toMatch(error)
      expect(workerStopped(caught)).toBe(true)
      expect(await port.otherProjects(OTHERS, 'linux')).toEqual({ usage: [], unreadable: 7 })
      expect(seen).toEqual({ started: 2, locals: 0, warnings: [] })
    } finally {
      await index.close()
    }
  })

  it.each<[how: string, first: () => Worker]>([
    ['cannot be made', () => { throw new Error('no thread') }],
    ['throws while it loads', () => running("throw new Error('no module')")],
    ['quits while it loads', () => running('process.exit(1)')],
  ])('that %s leaves the index to this thread, said once', async (_how, first) => {
    const { port, seen } = fallingBack([first], 10_000)
    expect((await port.otherProjects(OTHERS, 'linux')).unreadable).toBe(0)
    expect((await port.otherProjects(OTHERS, 'linux')).unreadable).toBe(0)
    expect(seen).toMatchObject({ started: 1, locals: 1 })
    expect(seen.warnings).toHaveLength(1)
  })

  it('that is closed before its first message fails its question, and this thread does not answer it', async () => {
    const { index, port, seen } = fallingBack([() => fake('mute')], 10_000)
    const asked = port.otherProjects(OTHERS, 'linux').catch((failed: unknown) => failed)
    await index.close()
    expect(workerStopped(await asked)).toBe(true)
    expect(seen).toEqual({ started: 1, locals: 0, warnings: [] })
  })

  it('that answered once is never replaced by this thread', async () => {
    const local = () => inThread(new TranscriptIndex({ home: claude }))
    let starts = 0
    let locals = 0
    const stopped: Promise<unknown>[] = []
    const answered = withFallback(
      new WorkerIndex(() => {
        if (++starts > 1) throw new Error('the worker file is gone')
        const worker = fake('once')
        stopped.push(once(worker, 'exit'))
        return worker
      }, 2_000).port,
      () => {
        locals++
        return local()
      },
      () => undefined,
    )
    await answered.otherProjects(OTHERS, 'linux')
    await stopped[0]
    await expect(answered.otherProjects(OTHERS, 'linux')).rejects.toThrow('the worker file is gone')
    expect(locals).toBe(0)
  })
})

// audit-2026-12-21 ticket 06: with no fallback to this thread, a worker that was stopped must leave the next one better off.
describe('the index on disk, when a worker is stopped in its work', () => {
  const NOW = Date.parse(INPUT.now)
  const OTHERS = { root: '/work/other/place', since: '2026-03-01T00:00:00.000Z' }

  it('keeps what a first build longer than the deadline has read, so the workers after it finish the build', async () => {
    const home = await ledgerHome(base, fresh('claude-slow'))
    const folder = join(home, 'projects', '-work-acme-shop')
    // 300 more transcripts, READ_MS each: two and a half deadlines of reading. Several are read at once, and even so the
    // changes never pause for SETTLE_MS.
    const READ_MS = 250
    for (let n = 100; n < 400; n++) {
      const copy = join(folder, `aaaa0${n}-0000-4000-8000-000000000000.jsonl`)
      await copyFile(join(folder, `${S1}.jsonl`), copy)
      await utimes(copy, NOW / 1000 - 3600, NOW / 1000 - 3600)
    }
    const expected = await inThread(new TranscriptIndex({ home, now: () => NOW })).otherProjects(OTHERS, 'linux')
    const saves = join(base, fresh('index-slow'))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW })
    try {
      /** The answer of one worker, or null when the deadline stopped it, with no flush; and the files it read. */
      const worker = async () => {
        const read: string[] = []
        const deadline = Date.now() + QUESTION_DEADLINE_MS
        let stopped = (): void => undefined
        const stop = new Promise<null>((resolve) => (stopped = () => resolve(null)))
        const index = new SavedIndex({
          home,
          folder: saves,
          tail: async (file, cursor, options) => {
            read.push(savedName(file, process.platform))
            const chunk = await readNewLines(file, cursor, options)
            if (Date.now() + READ_MS >= deadline) {
              stopped()
              return new Promise(() => undefined)
            }
            vi.advanceTimersByTime(READ_MS)
            return chunk
          },
        })
        const answer = await Promise.race([index.otherProjects(OTHERS, 'linux'), stop])
        // Its thread is gone: what it was still reading sets no save off.
        index.flush = () => undefined
        index.close()
        return { answer, read }
      }
      const first = await worker()
      expect(first.answer).toBeNull()
      const kept = await readdir(join(saves, 'files'))
      expect(kept.length).toBeGreaterThan(0)
      let last = await worker()
      // The second one reads none of what the first saved, and goes on.
      expect(last.read.filter((name) => kept.includes(name))).toEqual([])
      expect(last.read.length).toBeGreaterThan(0)
      for (let n = 0; n < 6 && last.answer === null; n++) last = await worker()
      expect(last.answer).toEqual(expected)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sets aside the saved file whose load was cut off, so the next worker does not stop on it too', async () => {
    const home = await ledgerHome(base, fresh('claude-cut'))
    const folder = join(base, fresh('index-cut'))
    const open = (now: () => number, warnings: string[] = []) => new SavedIndex({ home, folder, now, warn: (message) => warnings.push(message) })
    const first = open(() => NOW)
    const expected = await first.otherProjects(OTHERS, 'linux')
    first.flush()
    first.close()
    const files = (await readdir(join(folder, 'files'))).length
    expect(files).toBeGreaterThan(1)
    // The clock is asked in the middle of a file's load: here the load ends, as when its worker runs out of memory.
    const cut = open(() => {
      throw new Error('stopped')
    })
    await expect(cut.otherProjects(OTHERS, 'linux')).rejects.toThrow('stopped')
    cut.close()

    const warnings: string[] = []
    const next = open(() => NOW, warnings)
    expect(await next.otherProjects(OTHERS, 'linux')).toEqual(expected)
    next.flush()
    next.close()
    expect(warnings).toEqual([expect.stringMatching(/set aside \(its last load did not end\)/u)])
    expect(await readdir(join(folder, 'set-aside'))).toHaveLength(1)
    expect(await readdir(join(folder, 'files'))).toHaveLength(files)
    // A load that ended leaves nothing to set aside.
    const after = open(() => NOW, warnings)
    await after.otherProjects(OTHERS, 'linux')
    after.close()
    expect(warnings).toHaveLength(1)
  })

  // worfy-polish ticket 619: 269 whole files were set aside in three days, each for a load the main process had stopped.
  /** An index saved over a home of its own; `load` runs a worker's load of it, cut off in the middle of its first file or whole. */
  const savedHome = async (name: string) => {
    const home = await ledgerHome(base, fresh(`claude-${name}`))
    const folder = join(base, fresh(`index-${name}`))
    const first = new SavedIndex({ home, folder, now: () => NOW, warn: () => undefined })
    const expected = await first.otherProjects(OTHERS, 'linux')
    first.flush()
    first.close()
    const files = (await readdir(join(folder, 'files'))).sort()
    expect(files.length).toBeGreaterThan(1)
    const load = async (stopped: boolean, cut: boolean) => {
      const warnings: string[] = []
      const read: string[] = []
      const now = cut
        ? () => {
            throw new Error('cut off')
          }
        : () => NOW
      const tail: typeof readNewLines = (file, cursor, options) => {
        read.push(savedName(file, process.platform))
        return readNewLines(file, cursor, options)
      }
      const index = new SavedIndex({ home, folder, now, stopped, tail, warn: (message) => warnings.push(message) })
      const answer = await index.otherProjects(OTHERS, 'linux').catch(() => null)
      if (!cut) index.flush()
      index.close()
      const aside = await readdir(join(folder, 'set-aside')).catch(() => [])
      return { answer, warnings, read, aside: aside.length, files: (await readdir(join(folder, 'files'))).sort() }
    }
    return { home, folder, expected, files, load }
  }

  it('keeps every saved file when the main process stopped the worker in its load', async () => {
    const { expected, files, load } = await savedHome('stopped')
    expect((await load(false, true)).answer).toBeNull()
    // The files are read from the disk, none of the transcripts again.
    expect(await load(true, false)).toEqual({ answer: expected, warnings: [], read: [], aside: 0, files })
  })

  it('sets aside the file two workers in a row were stopped in: it holds the load itself', async () => {
    const { expected, files, load } = await savedHome('twice')
    await load(false, true)
    expect(await load(true, true)).toMatchObject({ answer: null, warnings: [], aside: 0 })
    const third = await load(true, false)
    expect(third).toMatchObject({ answer: expected, warnings: [expect.stringMatching(/set aside \(its last two loads did not end\)/u)], aside: 1, files })
    expect(third.read).toHaveLength(1)
  })

  it('sets aside nothing when the app quit in the load', async () => {
    const { home, folder, expected, files, load } = await savedHome('quit')
    let asked = 0
    // The clock is asked in the middle of a file's load: there the app quits, as flushSync has the worker told.
    const index: SavedIndex = new SavedIndex({
      home,
      folder,
      now: () => {
        if (asked++ === 0) index.quit()
        if (asked > 2) throw new Error('its thread is gone')
        return NOW
      },
    })
    await index.otherProjects(OTHERS, 'linux').catch(() => null)
    index.close()
    expect(await load(false, false)).toEqual({ answer: expected, warnings: [], read: [], aside: 0, files })
  })

  it('goes by what the worker is started with: the file of a stopped load stays, that of a dead worker does not', async () => {
    const home = await ledgerHome(base, fresh('claude-told'))
    const folder = join(base, fresh('index-told'))
    const today = new Date()
    for (const entry of await readdir(home, { recursive: true, withFileTypes: true })) if (entry.isFile()) await utimes(join(entry.parentPath, entry.name), today, today)
    const ask = async (stopped: boolean) => {
      const index = new WorkerIndex(() => new Worker(bundle, { workerData: { home, folder, stopped } }))
      try {
        await index.port.otherProjects(OTHERS, 'linux')
        expect(index.flushSync(ms(5_000))).toBe(true)
      } finally {
        await index.close()
      }
      return (await readdir(join(folder, 'set-aside')).catch(() => [])).length
    }
    await ask(false)
    const [cut] = await readdir(join(folder, 'files'))
    await writeFile(join(folder, 'loading'), `${cut}\n`)
    expect(await ask(true)).toBe(0)
    await writeFile(join(folder, 'loading'), `${cut}\n`)
    expect(await ask(false)).toBe(1)
  })
})
