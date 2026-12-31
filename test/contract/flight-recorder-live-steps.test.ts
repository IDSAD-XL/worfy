// The steps of a live Run that a window holds open (worfy-perf ticket 10): each takes the new lines only, and the view
// they make is the one a whole read makes. Over the Journal, the transcripts and the gate logs of a Run written here, with
// the transcripts read in this thread and in a real worker of the transcript index (test/contract/index-worker-bundle.ts):
// - after 100 appended lines, and after random changes of every file of the Run — lines appended, half written, finished,
//   files cut shorter, replaced, deleted, coming late; Waves with and without a Session; a second window; the Run closed and opened
//   again; the Run's end — the view a window has by its patches, and the one sent whole, is `view()` of a service made anew;
// - a step with nothing new opens no file, lists and states none where the index runs, and sends nothing;
// - the prompt of a Wave that names no Session is found with no transcript of the folder read whole, at the times a whole
//   read finds;
// - a worker that dies; an event of the file system that was lost; the Journals of other Runs; who keeps a Run's tail.
// No real Claude Code or Codex runs, git and gh are stand-ins.
import { appendFile, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { readNewLines } from '../../src/main/claude-home/tail'
import { JournalTail } from '../../src/main/flight-recorder/journal-tail'
import { RunTimelines } from '../../src/main/flight-recorder/run-timelines'
import { FlightRecorder, type FlightRecorderOptions, type RunProfile, type RunSubscriber } from '../../src/main/flight-recorder/service'
import { readRunTranscripts, streamLines, WAVE_SLACK_MS, type TranscriptRun } from '../../src/main/flight-recorder/transcripts'
import { DISORDER_MS, PROBE_BYTES, WavePrompts, type WavePrompt } from '../../src/main/flight-recorder/wave-prompts'
import { LOOK_AGAIN_MS, RunReads } from '../../src/main/usage/run-reads'
import { plainAgentFs } from '../../src/main/usage/transcript-index/agents'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { indexedAgentFs } from '../../src/main/usage/transcript-index/protocol'
import type { HistoryPart } from '../../src/main/vendors/history'
import { listDir, statOf } from '../../src/main/work-track/transcripts'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { journalFacts } from '../../src/shared/flight-recorder/from-journal'
import { wavePromptTimes } from '../../src/shared/flight-recorder/from-transcript'
import type { RunFacts } from '../../src/shared/flight-recorder/spans'
import { applyRunPatch, runPatchSchema, runViewSchema, type RunPatch, type RunView } from '../../src/shared/ipc/runs'
import type { TranscriptEntry } from '../../src/shared/transcript/parse'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'

/** The files this thread opened to read, by every way its readers use, and how many bytes were read of each by its handle. */
const opened = vi.hoisted(() => ({ files: [] as string[], bytes: new Map<string, number>() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const open = async (path: string, ...rest: never[]) => {
    opened.files.push(String(path))
    const handle = await (real.open as (...each: unknown[]) => ReturnType<typeof real.open>)(path, ...rest)
    const read = handle.read.bind(handle) as (...each: unknown[]) => Promise<{ bytesRead: number }>
    handle.read = (async (...each: unknown[]) => {
      const answer = await read(...each)
      opened.bytes.set(String(path), (opened.bytes.get(String(path)) ?? 0) + answer.bytesRead)
      return answer
    }) as unknown as typeof handle.read
    return handle
  }
  const readWhole = ((path: never, ...rest: never[]) => (opened.files.push(String(path)), (real.readFile as (...each: never[]) => unknown)(path, ...rest))) as unknown as typeof real.readFile
  return { ...real, default: { ...real, open, readFile: readWhole }, open, readFile: readWhole }
})
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const createReadStream = ((path: never, ...rest: never[]) => (opened.files.push(String(path)), (real.createReadStream as (...each: never[]) => unknown)(path, ...rest))) as unknown as typeof real.createReadStream
  return { ...real, default: { ...real, createReadStream }, createReadStream }
})

const PROJECT = 'live-0a1b2c3d'
const SESSION = 'aaaaaaaa-0000-4000-8000-000000000001'
const OTHER = 'bbbbbbbb-0000-4000-8000-000000000002'
const SECOND = 'cccccccc-0000-4000-8000-000000000003'
const TEXT = '/worfy:epic-wave tickets 01 of epic e'
const T0 = Date.parse('2026-11-01T10:00:00.000Z')
const at = (seconds: number): string => new Date(T0 + seconds * 1000).toISOString()
const PROFILE: RunProfile = { name: 'worfy', mode: 'full', finish: 'local-green', pipeline: DEFAULT_PIPELINE, account: null, accountReason: null, crossMachineGate: null, reason: null }

let bundles: string
let workerFile: string
beforeAll(async () => {
  bundles = await realpath(await mkdtemp(join(tmpdir(), 'worfy-fr-steps-worker-')))
  workerFile = (await bundleIndexWorker(bundles, UNWATCHED_INDEX_WORKER)).file
})
afterAll(() => removeTestTree(bundles))

let base: string
let data: string
let home: string
let root: string
let harness: string
let run: string
let folder: string
let journalFile: string
let now: number
let indexes: WorkerIndex[]

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-fr-steps-')))
  data = join(base, 'data')
  home = join(base, 'claude')
  root = join(base, 'repo')
  harness = join(base, 'harness')
  run = makeRunId(new Date(T0), 'eeeeee')
  folder = join(home, 'projects', projectDirName(root))
  journalFile = join(data, 'autopilot', `${run}.jsonl`)
  now = T0 + 24 * 3_600_000
  indexes = []
  await mkdir(join(data, 'autopilot'), { recursive: true })
  await mkdir(join(folder, SESSION, 'subagents'), { recursive: true })
  await mkdir(join(root, '.claude', 'worktrees', '01'), { recursive: true })
  opened.files.length = 0
  opened.bytes.clear()
})
afterEach(async () => {
  for (const index of indexes) await index.close()
  await removeTestTree(base)
})

const transcript = (session: string): string => join(folder, `${session}.jsonl`)
const subagentFile = (session: string, agent: string): string => join(folder, session, 'subagents', `agent-${agent}.jsonl`)
const entry = (kind: string, seconds: number, fields: Record<string, unknown> = {}, of = run, project = PROJECT): string => formatJournalLine({ at: at(seconds), run: of, project, epic: 'e', kind, ...fields } as JournalEvent)
const wave = (number: number, seconds: number, fields: Record<string, unknown> = {}): string => entry('wave-started', seconds, { wave: number, tickets: ['01'], text: TEXT, session: SESSION, ...fields })
const line = (session: string, seconds: number, value: Record<string, unknown>, cwd = root): string => `${JSON.stringify({ timestamp: at(seconds), cwd, sessionId: session, isSidechain: false, ...value })}\n`
const says = (session: string, seconds: number, text: string, cwd = root): string => line(session, seconds, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }, cwd)
const prompt = (session: string, seconds: number, text = TEXT, cwd = root): string => line(session, seconds, { type: 'user', message: { role: 'user', content: text } }, cwd)
const launch = (session: string, seconds: number, agent: string): string =>
  line(session, seconds, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `c-${agent}`, name: 'Agent', input: { name: 'impl-01', subagent_type: 'worfy:implementer', run_in_background: true } }] } }) +
  launched(session, seconds, agent)
/** An agent started with no name and no type: what it is called comes with its meta file. */
const launchUnnamed = (session: string, seconds: number, agent: string): string =>
  line(session, seconds, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: `c-${agent}`, name: 'Agent', input: { run_in_background: true } }] } }) +
  launched(session, seconds, agent)
const launched = (session: string, seconds: number, agent: string): string =>
  line(session, seconds, { type: 'user', toolUseResult: { status: 'async_launched', agentId: agent }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `c-${agent}`, content: 'Async agent launched' }] } })
const agentSays = (session: string, seconds: number, agent: string, text: string): string =>
  `${JSON.stringify({ timestamp: at(seconds), cwd: join(root, '.claude', 'worktrees', '01'), sessionId: session, isSidechain: true, agentId: agent, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`

/** A live Run of one Wave: its Journal and its Orchestrator's transcript. */
async function liveRun(fields: Record<string, unknown> = {}): Promise<void> {
  await writeFile(journalFile, entry('run-started', 0) + wave(1, 1, fields))
  await writeFile(transcript(SESSION), prompt(SESSION, 1) + launch(SESSION, 2, 'a1'))
  await writeFile(subagentFile(SESSION, 'a1'), agentSays(SESSION, 3, 'a1', 'started'))
}

function recorder(over: Partial<FlightRecorderOptions> = {}): FlightRecorder {
  return new FlightRecorder({
    env: { WORFY_DATA_DIR: data, WORFY_CLAUDE_HOME: home },
    harnessHome: harness,
    projectRoot: () => root,
    profile: async () => PROFILE,
    gh: async () => '[]',
    running: () => true,
    git: async () => ({ code: 128, stdout: '' }),
    now: () => now,
    schedule: () => () => undefined,
    ...over,
  })
}
/** The view as a service made anew reads it: every file of the Run from its start, in this thread. */
const whole = (): Promise<RunView> => recorder().view(PROJECT, run)
const worker = (): WorkerIndex => {
  const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { home } }))
  indexes.push(index)
  return index
}
/** A view with no number of its own, as JSON carries it. */
const plain = (view: RunView | undefined): unknown => {
  const { rev, ...rest } = view!
  expect(rev === undefined || Number.isInteger(rev)).toBe(true)
  return JSON.parse(JSON.stringify(rest)) as unknown
}

/** A window that takes patches, as the renderer does: its view, and what came for it. */
function patched(id: number) {
  const window = {
    id,
    view: undefined as RunView | undefined,
    patches: [] as RunPatch[],
    wholes: 0,
    send: (view: RunView) => {
      window.wholes++
      window.view = runViewSchema.parse(view)
    },
    patch: (patch: RunPatch) => {
      const sent = runPatchSchema.parse(JSON.parse(JSON.stringify(patch)))
      window.patches.push(sent)
      window.view = applyRunPatch(window.view!, sent)
    },
  }
  return window
}
/** A window of an older worfy: the whole view each time. */
function older(id: number) {
  const window = { id, views: [] as RunView[], send: (view: RunView) => void window.views.push(view) } satisfies RunSubscriber & { views: RunView[] }
  return window
}

describe('the view the steps of a live Run make', () => {
  it('is the one a whole read makes, after 100 appended lines', async () => {
    await liveRun()
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    expect(window.view.timeline.live).toBe(true)
    for (let n = 0; n < 100; n++) {
      if (n % 3 === 0) await appendFile(subagentFile(SESSION, 'a1'), agentSays(SESSION, 10 + n, 'a1', `work ${n}`))
      else if (n % 10 === 1) await appendFile(transcript(SESSION), launch(SESSION, 10 + n, `b${n}`))
      else if (n % 10 === 2) await appendFile(journalFile, entry('background-tasks', 10 + n, { tasks: [] }))
      else await appendFile(transcript(SESSION), says(SESSION, 10 + n, `turn ${n}`))
      if (n % 7 === 0) await live.tick()
    }
    await live.tick()
    expect(plain(window.view)).toEqual(plain(await whole()))
    expect(window.view!.timeline.spans.length).toBeGreaterThan(10)
    // Patches only, each with the spans that are new or changed and no others.
    expect(window.wholes).toBe(0)
    expect(window.patches.length).toBeGreaterThan(10)
    const put = window.patches.findLast((patch) => patch.timeline.spans !== undefined)!.timeline.spans!.flatMap((piece) => ('put' in piece ? piece.put : []))
    expect(put.length).toBeLessThan(window.view!.timeline.spans.length)
    live.dispose()
  })

  it('is the one a whole read makes, a step with no change of the timeline too: the summary and the rest of the view', async () => {
    await liveRun()
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    // A line the Journal's reader skips, and a refusal of the guard.
    await appendFile(journalFile, 'not a line of a Journal\n')
    await live.tick()
    expect(window.view!.skippedLines).toBe(1)
    expect(window.patches.at(-1)!.set).toEqual({ skippedLines: 1 })
    expect(plain(window.view)).toEqual(plain(await whole()))
    live.dispose()
  })

  it('is the one a whole read makes when a file of the Run is emptied', async () => {
    await liveRun()
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    for (const file of [subagentFile(SESSION, 'a1'), transcript(SESSION)]) {
      await writeFile(file, '')
      await live.tick()
      expect(plain(window.view)).toEqual(plain(await whole()))
    }
    expect(window.patches).toHaveLength(2)
    live.dispose()
  })

  describe.each([
    ['in this thread', 14, () => ({})],
    ['in the worker of the transcript index', 5, () => ({ index: worker().port })],
  ] as const)('%s', (_where, seeds, over) => {
    it.each(Array.from({ length: seeds }, (_, n) => n + 1))('is the one a whole read makes after every one of 30 random changes (seed %i)', { timeout: ms(60_000) }, async (seed) => {
      const random = rng(seed)
      const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
      await liveRun(seed % 3 === 0 ? { session: undefined } : {})
      const live = recorder(over())
      const first = patched(1)
      const second = older(2)
      first.view = await live.open(PROJECT, run, first)
      let secondOpen = false
      const agents = ['a1']
      let waves = 1
      let seconds = 10
      /** The second half of a line a file ends with. */
      const halves = new Map<string, string>()
      const append = async (file: string, text: string): Promise<void> => {
        const before = halves.get(file) ?? ''
        halves.delete(file)
        await appendFile(file, before + text)
      }
      const half = async (file: string, text: string): Promise<void> => {
        const cut = Math.max(2, Math.floor(text.length / 2))
        await append(file, text.slice(0, cut))
        halves.set(file, text.slice(cut))
      }
      const exists = (file: string): Promise<boolean> => stat(file).then(() => true, () => false)
      const gateRun = async (): Promise<void> => {
        const worktree = join(root, '.claude', 'worktrees', '01')
        const name = `${at(seconds).replace(/\.\d+Z$/u, 'Z').replaceAll(':', '-')}-77`
        const dir = join(harness, 'gate', 'state', 'logs', 'tag', name)
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'timings.json'), JSON.stringify({ version: 1, profile: 'fast', worktree, head: null, outcome: 'green', at: at(seconds + 2), total_ms: 1500, steps: [{ step: 'lint', script: 'lint', ms: 1200, exit: 0 }] }))
      }
      const sessions = [SESSION, OTHER]
      const changes: Record<string, () => Promise<void>> = {
        'a turn': () => append(transcript(SESSION), says(SESSION, seconds, `turn ${seconds}`)),
        'an agent starts': async () => {
          const agent = `n${seconds}`
          agents.push(agent)
          await append(transcript(SESSION), (random() < 0.5 ? launch : launchUnnamed)(SESSION, seconds, agent))
        },
        'an agent works': async () => {
          const agent = pick(agents)
          await append(subagentFile(SESSION, agent), agentSays(SESSION, seconds, agent, `work ${seconds}`))
        },
        'an agent gets its meta file': () => writeFile(join(folder, SESSION, 'subagents', `agent-${pick(agents)}.meta.json`), JSON.stringify({ agentType: 'worfy:reviewer', name: `review-${seconds}`, description: `n ${seconds}`, ...(random() < 0.5 ? { stoppedByUser: true } : {}) })),
        'a file deleted': async () => {
          const file = pick([transcript(SESSION), transcript(OTHER), subagentFile(SESSION, pick(agents)), join(folder, SESSION, 'subagents', `agent-${pick(agents)}.meta.json`)])
          halves.delete(file)
          await rm(file, { force: true })
        },
        'half a line': () => half(transcript(SESSION), says(SESSION, seconds, `half ${seconds}`)),
        'half a line of an agent': () => half(subagentFile(SESSION, 'a1'), agentSays(SESSION, seconds, 'a1', `half ${seconds}`)),
        'half a line of the Journal': async () => half(journalFile, entry('background-tasks', seconds, { tasks: [] })),
        'a line of the Journal': async () => {
          await gateRun()
          await append(journalFile, entry('background-tasks', seconds, { tasks: [] }))
        },
        'the next Wave': async () => {
          waves += 1
          await append(journalFile, entry('wave-finished', seconds, { wave: waves - 1, tickets: ['01'] }) + wave(waves, seconds, { session: pick([SESSION, OTHER, undefined]), text: pick([TEXT, 'another text']) }))
        },
        'the transcript of the other Session': async () => {
          if (await exists(transcript(OTHER))) await append(transcript(OTHER), says(OTHER, seconds, `turn ${seconds}`))
          else await writeFile(transcript(OTHER), prompt(OTHER, seconds) + says(OTHER, seconds, 'hello'))
        },
        'a prompt again': async () => {
          const session = pick(sessions)
          if (await exists(transcript(session))) await append(transcript(session), prompt(session, seconds))
        },
        'a file cut shorter': async () => {
          const file = pick([transcript(SESSION), subagentFile(SESSION, 'a1')])
          if (!(await exists(file))) return
          const lines = (await readFile(file, 'utf8')).split('\n').filter((each) => each.endsWith('}'))
          halves.delete(file)
          await writeFile(file, lines.slice(0, Math.max(1, Math.floor(lines.length / 2))).map((each) => `${each}\n`).join(''))
        },
        'a file replaced': async () => {
          const file = pick([transcript(SESSION), subagentFile(SESSION, 'a1')])
          if (!(await exists(file))) return
          const kept = (await readFile(file, 'utf8')).split('\n').filter((each) => each.endsWith('}') && random() > 0.2)
          halves.delete(file)
          const text = kept.map((each) => `${each}\n`).join('') + (file === transcript(SESSION) ? says(SESSION, seconds, `new ${'x'.repeat(seconds)}`) : agentSays(SESSION, seconds, 'a1', `new ${'x'.repeat(seconds)}`))
          await writeFile(`${file}.tmp`, text)
          await rename(`${file}.tmp`, file)
        },
        'a second window': async () => {
          if (secondOpen) live.close(PROJECT, run, 2)
          else second.views.push(await live.open(PROJECT, run, second))
          secondOpen = !secondOpen
        },
        'closed and opened again': async () => {
          live.close(PROJECT, run, 1)
          first.view = await live.open(PROJECT, run, first)
        },
        'nothing': async () => undefined,
      }
      for (let n = 0; n < 30; n++) {
        seconds += 5
        const change = pick(Object.keys(changes))
        // Only a line of the Journal moves the clock: an open span of the last timeline stretches to the time it was made.
        if (change.includes('Journal') || change === 'the next Wave' || change === 'closed and opened again') now += 5_000
        await changes[change]!()
        const told = first.patches.length + first.wholes + second.views.length
        await live.tick()
        const expected = plain(await whole())
        expect(plain(first.view), `seed ${seed}, ${n}: ${change}`).toEqual(expected)
        if (secondOpen) expect(plain(second.views.at(-1)), `seed ${seed}, ${n}: ${change}, the second window`).toEqual(expected)
        if (change === 'nothing') expect(first.patches.length + first.wholes + second.views.length).toBe(told)
      }
      expect(first.patches.length).toBeGreaterThan(5)
      // The Run ends while its windows hold it open.
      now += 5_000
      await append(journalFile, entry('run-stopped', seconds + 5, { reason: 'tickets-done' }))
      await live.tick()
      expect(first.view!.timeline.live).toBe(false)
      expect(plain(first.view)).toEqual(plain(await whole()))
      live.dispose()
    })
  })

  it('is the one a whole read makes for a Run on Codex, read through its history at each recompute', async () => {
    await writeFile(journalFile, entry('run-started', 0, { vendor: 'codex' }) + wave(1, 1, { session: 'thr_1' }))
    const texts = ['first']
    const history: HistoryPart = {
      list: () => Promise.resolve([]),
      read: () => Promise.resolve(texts.map((text, n): TranscriptEntry => ({ timestamp: at(2 + n), sidechain: false, event: { type: 'text', text, messageId: `m${n}`, parentToolUseId: null, synthetic: false } }))),
    }
    const over = { history: () => history }
    const live = recorder(over)
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    texts.push('second')
    await appendFile(journalFile, entry('background-tasks', 20, { tasks: [] }))
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await recorder(over).view(PROJECT, run)))
    // Nothing new in its Journal: the history is not read, and nothing is sent.
    await live.tick()
    expect(window.patches).toHaveLength(1)
    live.dispose()
  })

  it('takes the last line of a Run on Codex although the worker stopped, and stopped again, in the step that read it', async () => {
    await writeFile(journalFile, entry('run-started', 0, { vendor: 'codex' }) + wave(1, 1, { session: 'thr_1' }))
    const over = { history: (): HistoryPart => ({ list: () => Promise.resolve([]), read: () => Promise.resolve([]) }) }
    const starts = { fail: false }
    const index = new WorkerIndex(() => {
      if (starts.fail) throw new Error('no thread')
      return new Worker(workerFile, { workerData: { home } })
    })
    indexes.push(index)
    const live = recorder({ ...over, index: index.port })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await index.close()
    starts.fail = true
    await appendFile(journalFile, entry('run-stopped', 20, { reason: 'tickets-done' }))
    await live.tick()
    await live.tick()
    expect([window.patches.length, window.wholes, window.view.timeline.live]).toEqual([0, 0, true])
    starts.fail = false
    await live.tick()
    expect([window.wholes, window.view.timeline.live, window.view.error]).toEqual([1, false, null])
    expect(plain(window.view)).toEqual(plain(await recorder(over).view(PROJECT, run)))
    live.dispose()
  })

  it('goes on after a question a working worker took too long for: the next step asks it again', async () => {
    await writeFile(journalFile, entry('run-started', 0, { vendor: 'codex' }) + wave(1, 1, { session: 'thr_1' }))
    const over = { history: (): HistoryPart => ({ list: () => Promise.resolve([]), read: () => Promise.resolve([]) }) }
    const timelines = new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home } }))
    // The error such a question fails with, as the index gives it (test/contract/transcript-index-worker.test.ts).
    const busy = new WorkerIndex(() => new Worker("const { parentPort } = require('node:worker_threads'); setInterval(() => parentPort.postMessage({ working: true }), 20)", { eval: true }), ms(10_000), 50)
    indexes.push(busy)
    const asks = { slow: false }
    const index = { runGrew: timelines.runGrew.bind(timelines), runClose: timelines.runClose.bind(timelines), runTimeline: (...each: Parameters<RunTimelines['runTimeline']>) => (asks.slow ? busy.port.runTimeline(...each) : timelines.runTimeline(...each)) }
    const live = recorder({ ...over, index })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    asks.slow = true
    await appendFile(journalFile, entry('run-stopped', 20, { reason: 'tickets-done' }))
    await live.tick()
    await live.tick()
    expect([window.patches.length, window.wholes, window.view.timeline.live]).toEqual([0, 0, true])
    asks.slow = false
    await live.tick()
    expect([window.patches.length + window.wholes, window.view.timeline.live, window.view.error]).toEqual([1, false, null])
    live.dispose()
  })

  it('takes the last line of the Journal although a second window\'s open read it and failed', async () => {
    await writeFile(journalFile, entry('run-started', 0, { vendor: 'codex' }) + wave(1, 1, { session: 'thr_1' }))
    const over = { history: (): HistoryPart => ({ list: () => Promise.resolve([]), read: () => Promise.resolve([]) }) }
    const timelines = new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home } }))
    const asks = { fail: false }
    const index = { runGrew: timelines.runGrew.bind(timelines), runClose: timelines.runClose.bind(timelines), runTimeline: (...each: Parameters<RunTimelines['runTimeline']>) => (asks.fail ? Promise.reject(new Error('no timeline')) : timelines.runTimeline(...each)) }
    const live = recorder({ ...over, index })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await appendFile(journalFile, entry('run-stopped', 20, { reason: 'tickets-done' }))
    asks.fail = true
    await expect(live.open(PROJECT, run, patched(2))).rejects.toThrow('no timeline')
    asks.fail = false
    await live.tick()
    expect([window.patches.length, window.view.timeline.live]).toEqual([1, false])
    live.dispose()
  })

  it.each([
    ['in this thread', () => ({})],
    ['in the worker of the transcript index', () => ({ index: worker().port })],
  ] as const)('shows the transcript of a Wave with no Session as deleted once it is: %s', async (_where, over) => {
    await liveRun({ session: undefined })
    const live = recorder(over())
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    expect(JSON.stringify(window.view.timeline)).not.toMatch(/transcript[- ]deleted/u)
    await rm(transcript(SESSION))
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    expect(JSON.stringify(window.view.timeline)).toMatch(/transcript[- ]deleted/u)
    // Deleted is known: the next step says nothing.
    await live.tick()
    expect(window.patches).toHaveLength(1)
    live.dispose()
  })

  it('takes a meta file that comes alone, for an agent started with no name, and one that says the owner stopped it', async () => {
    await liveRun()
    await appendFile(transcript(SESSION), launchUnnamed(SESSION, 4, 'a2'))
    await writeFile(subagentFile(SESSION, 'a2'), agentSays(SESSION, 5, 'a2', 'started'))
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    const meta = join(folder, SESSION, 'subagents', 'agent-a2.meta.json')
    for (const [n, value] of [{ agentType: 'worfy:reviewer', name: 'review-01' }, { agentType: 'worfy:reviewer', name: 'review-01', stoppedByUser: true }].entries()) {
      await writeFile(meta, JSON.stringify(value))
      await live.tick()
      expect(window.patches).toHaveLength(n + 1)
      expect(plain(window.view)).toEqual(plain(await whole()))
      expect(window.view.timeline.spans.some((span) => span.kind === 'agent' && span.name === 'review-01')).toBe(true)
    }
    live.dispose()
  })

  it('has the line the ledger read first', async () => {
    await liveRun()
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: home } })
    const live = recorder({ index: new RunTimelines(reads) })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    const asked = { epic: 'e', root, startedAt: at(0), stoppedAt: null, waves: journalFacts({ run, lines: (await readFile(journalFile, 'utf8')).split('\n').filter((each) => each !== '') })!.waves }
    for (let n = 0; n < 3; n++) {
      await appendFile(transcript(SESSION), launch(SESSION, 60 + n, `late${n}`))
      await reads.read({ file: journalFile, version: n + 1, live: true, run: asked }, process.platform)
      await live.tick()
      expect(window.patches).toHaveLength(n + 1)
      expect(plain(window.view)).toEqual(plain(await whole()))
    }
    live.dispose()
  })

  it('ends with the reason when the transcripts cannot be read, not only when the worker stopped', async () => {
    await liveRun()
    const timelines = new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home } }))
    const asks = { fail: false, closed: 0 }
    const refuse = (): Promise<never> => Promise.reject(new Error('no read'))
    const index = {
      runGrew: (...each: Parameters<RunTimelines['runGrew']>) => (asks.fail ? refuse() : timelines.runGrew(...each)),
      runTimeline: (...each: Parameters<RunTimelines['runTimeline']>) => (asks.fail ? refuse() : timelines.runTimeline(...each)),
      runClose: (file: string) => (asks.closed++, timelines.runClose(file)),
    }
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const live = recorder({ index })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    asks.fail = true
    await live.tick()
    expect([window.wholes, window.view.timeline.live]).toEqual([1, false])
    expect(window.view.error).toContain('no read')
    // What was kept of it is let go, with the window still there.
    expect(asks.closed).toBe(1)
    // An open that failed leaves nothing there either, nor one let go before it failed.
    live.close(PROJECT, run, 1)
    asks.closed = 0
    await expect(live.open(PROJECT, run, patched(3))).rejects.toThrow('no read')
    expect(asks.closed).toBe(1)
    const opening = live.open(PROJECT, run, patched(4))
    const failed = expect(opening).rejects.toThrow('no read')
    live.drop(4)
    asks.closed = 0
    await failed
    expect(asks.closed).toBe(1)
    warned.mockRestore()
    live.dispose()
  })
})

describe('a step with nothing new', () => {
  it.each([
    ['every Wave names its Session', {}],
    ['a Wave names none', { session: undefined }],
  ])('opens no file and sends nothing: %s', async (_name, fields) => {
    await liveRun(fields)
    await writeFile(transcript(OTHER), prompt(OTHER, 500))
    const live = recorder()
    const [window, second] = [patched(1), older(2)]
    window.view = await live.open(PROJECT, run, window)
    second.views.push(await live.open(PROJECT, run, second))
    const told = window.patches.length
    opened.files.length = 0
    for (let n = 0; n < 3; n++) {
      now += 5_000
      await live.tick()
    }
    expect(opened.files).toEqual([])
    expect([window.patches.length, window.wholes, second.views.length]).toEqual([told, 0, 1])
    // Half a line: looked at once, and it is nothing new.
    await appendFile(transcript(SESSION), '{"type":"assistant","timestamp":')
    for (let n = 0; n < 3; n++) await live.tick()
    expect([...new Set(opened.files)]).toEqual([transcript(SESSION)])
    // Another Session of the folder writes: where its Wave names its Session no file is opened, else its new lines are read.
    opened.files.length = 0
    await appendFile(transcript(OTHER), says(OTHER, 600, 'not of the Run'))
    await live.tick()
    expect(opened.files).toEqual('session' in fields ? [transcript(OTHER)] : [])
    expect([window.patches.length, window.wholes, second.views.length]).toEqual([told, 0, 1])
    live.dispose()
  })

  it('lists and states no file of the Run where the index runs and no event told of a change; a lost event is caught within a minute', async () => {
    await liveRun()
    const asked: string[] = []
    let clock = 0
    const files = new TranscriptIndex({
      home,
      now: () => clock,
      list: (dir) => (asked.push(dir), listDir(dir)),
      stat: (file) => (asked.push(file), statOf(file)),
      watch: () => ({ close: () => undefined }),
    })
    const live = recorder({ index: new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home }, fs: indexedAgentFs(files), now: () => clock })) })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    expect(asked).toContain(transcript(SESSION))
    asked.length = 0
    opened.files.length = 0
    for (let n = 0; n < 5; n++) {
      clock += 5_000
      await live.tick()
    }
    expect([asked, opened.files, window.patches]).toEqual([[], [], []])
    await appendFile(transcript(SESSION), says(SESSION, 60, 'told by no event'))
    clock += 5_000
    await live.tick()
    expect(window.patches).toHaveLength(0)
    clock += LOOK_AGAIN_MS
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    files.close()
    live.dispose()
  })

  it('catches a lost event of a transcript that now holds the nearer prompt of a Wave with no Session within a minute', async () => {
    await liveRun({ session: undefined })
    await writeFile(transcript(SESSION), prompt(SESSION, 21) + launch(SESSION, 22, 'a1'))
    await writeFile(transcript(OTHER), says(OTHER, 0, 'no prompt yet'))
    let clock = 0
    const files = new TranscriptIndex({ home, now: () => clock, list: listDir, stat: statOf, watch: () => ({ close: () => undefined }) })
    const live = recorder({ index: new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home }, fs: indexedAgentFs(files), now: () => clock })) })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await appendFile(transcript(OTHER), prompt(OTHER, 11) + says(OTHER, 12, 'nearer'))
    clock += 5_000
    await live.tick()
    expect(window.patches).toHaveLength(0)
    clock += LOOK_AGAIN_MS
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    // A transcript of the folder that came with no event.
    await writeFile(transcript(SECOND), prompt(SECOND, 1) + says(SECOND, 3, 'the nearest'))
    clock += 5_000
    await live.tick()
    expect(window.patches).toHaveLength(1)
    clock += LOOK_AGAIN_MS
    await live.tick()
    expect(window.patches).toHaveLength(2)
    expect(plain(window.view)).toEqual(plain(await whole()))
    files.close()
    live.dispose()
  })

  it('catches a lost event of the first transcript of the folder within a minute', async () => {
    await writeFile(journalFile, entry('run-started', 0) + wave(1, 1, { session: undefined }))
    let clock = 0
    const files = new TranscriptIndex({ home, now: () => clock, list: listDir, stat: statOf, watch: () => ({ close: () => undefined }) })
    const live = recorder({ index: new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home }, fs: indexedAgentFs(files), now: () => clock })) })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await writeFile(transcript(SESSION), prompt(SESSION, 1) + launch(SESSION, 2, 'a1'))
    clock += 5_000
    await live.tick()
    expect(window.patches).toHaveLength(0)
    clock += LOOK_AGAIN_MS
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    files.close()
    live.dispose()
  })

  it('reads the Journals of other Runs no more than once, and its own from the last line on', async () => {
    const other = (day: number): string => makeRunId(new Date(T0 + day * 86_400_000), 'dddddd')
    await liveRun()
    // An earlier Run of the Project, a later one of another Project, and a later file with no readable line yet.
    const [earlier, later, empty] = [other(-1), other(1), other(2)]
    const file = (id: string): string => join(data, 'autopilot', `${id}.jsonl`)
    await writeFile(file(earlier), entry('run-started', -86_400, {}, earlier))
    await writeFile(file(later), entry('run-started', 86_400, {}, later, 'p-2'))
    await writeFile(file(empty), '{"half')
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    expect(window.view.timeline.live).toBe(true)
    opened.files.length = 0
    opened.bytes.clear()
    const added = entry('background-tasks', 20, { tasks: [] })
    await appendFile(journalFile, added)
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(opened.files.filter((path) => path.startsWith(data) && path !== journalFile)).toEqual([])
    // The appended line, the byte before it, and no more.
    expect(opened.bytes.get(journalFile)).toBe(Buffer.byteLength(added) + 1)
    // A later Run of the Project starts: this one is not live any more.
    await writeFile(file(empty), entry('run-started', 2 * 86_400, {}, empty))
    await appendFile(journalFile, entry('background-tasks', 21, { tasks: [] }))
    await live.tick()
    expect(window.view!.timeline.live).toBe(false)
    live.dispose()
  })
})

describe('a Wave that names no Session', () => {
  /** A transcript of `lines` lines, one a second from `from` on, with a prompt at each of `prompts`. */
  const big = (session: string, lines: number, from: number, prompts: readonly number[], cwd = root): string =>
    Array.from({ length: lines }, (_, n) => (prompts.includes(n) ? prompt(session, from + n, TEXT, cwd) : says(session, from + n, `line ${n} ${'x'.repeat(400)}`, cwd))).join('')

  it('finds its prompt with no transcript of the folder read whole, and reads on only what it must', async () => {
    const started = 40_000
    await writeFile(journalFile, entry('run-started', started - 1) + wave(1, started, { session: undefined }))
    await mkdir(join(folder, SESSION, 'subagents'), { recursive: true })
    // The Run's own, small; three of 8000 lines over the Wave's start, one long before it, one of another Project.
    await writeFile(transcript(SESSION), prompt(SESSION, started) + launch(SESSION, started + 1, 'a1'))
    const names = [1, 2, 3, 4, 5].map((n) => `cccccccc-0000-4000-8000-00000000000${n}`)
    const texts = [big(names[0]!, 16_000, started - 8_000, [100]), big(names[1]!, 16_000, started - 12_000, [12_040]), big(names[2]!, 16_000, started - 1, []), big(names[3]!, 16_000, started - 39_000, [5]), big(names[4]!, 16_000, started - 8_000, [8_001], join(base, 'elsewhere'))]
    for (const [n, name] of names.entries()) await writeFile(transcript(name), texts[n]!)
    const live = recorder()
    const window = patched(1)
    opened.files.length = 0
    opened.bytes.clear()
    window.view = await live.open(PROJECT, run, window)
    for (const [n, name] of names.entries()) {
      const size = Buffer.byteLength(texts[n]!)
      expect(size).toBeGreaterThan(6 * 1024 * 1024)
      expect(opened.files.filter((path) => path === transcript(name)).length, name).toBeGreaterThan(0)
      // A probe holds some 120 of these lines; the records of DISORDER_MS before the Wave's start and after it are 7200.
      expect(opened.bytes.get(transcript(name)), name).toBeLessThan(0.6 * size)
    }
    // Opened only to look for the prompt: no stream reads one of them whole.
    expect(window.view.timeline.spans.some((span) => span.kind === 'agent' && span.name === 'impl-01')).toBe(true)
    expect(plain(window.view)).toEqual(plain(await whole()))
    // A transcript whose records lie past the Wave's start grows: no more than a probe of it is read.
    opened.bytes.clear()
    await appendFile(transcript(names[0]!), says(names[0]!, started + 9_000, 'y'.repeat(300_000)))
    await live.tick()
    expect(opened.bytes.get(transcript(names[0]!))).toBeLessThan(400_000)
    expect(window.patches).toHaveLength(0)
    // A transcript that comes late, with the prompt nearest the Wave's start.
    await writeFile(transcript(OTHER), prompt(OTHER, started) + says(OTHER, started + 2, 'late'))
    await writeFile(transcript(SESSION), prompt(SESSION, started + 20))
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    live.dispose()
  })

  it('finds the prompt in a transcript of 20 MB by reading less than 1 MB of it when its records are days apart', async () => {
    await writeFile(journalFile, entry('run-started', 0) + wave(1, 1, { session: undefined }))
    const day = 86_400
    const lines = Array.from({ length: 45_000 }, (_, n) => says(SESSION, (n - 30_000) * (day / 2_000), `line ${n} ${'x'.repeat(300)}`))
    lines.splice(30_000, 0, prompt(SESSION, 2))
    await writeFile(transcript(SESSION), lines.join(''))
    const found = new WavePrompts(plainAgentFs)
    opened.bytes.clear()
    const times = await found.times({ dir: folder, sessionOf: (name) => (name.endsWith('.jsonl') ? name.slice(0, -6) : null), text: TEXT, at: T0 + 1_000, slackMs: WAVE_SLACK_MS, ofProject: () => true })
    expect([...times]).toEqual([[SESSION, [at(2)]]])
    expect((await stat(transcript(SESSION))).size).toBeGreaterThan(18 * 1024 * 1024)
    expect(opened.bytes.get(transcript(SESSION))).toBeLessThan(30 * PROBE_BYTES)
  })

  it('finds the times a whole read finds, while the files change', { timeout: ms(60_000) }, async () => {
    let foundAny = 0
    for (let seed = 1; seed <= 20; seed++) foundAny += await changing(seed)
    // The search had something to find.
    expect(foundAny).toBeGreaterThan(50)
  })

  /** One transcript under random changes: the search after each is the whole read; how many times were found in all. */
  async function changing(seed: number): Promise<number> {
    const random = rng(1000 + seed)
    const prompts = new WavePrompts(plainAgentFs)
    const start = T0 + 5 * 3_600_000
    const file = transcript(SESSION)
    const ask = { dir: folder, sessionOf: (name: string) => (name.endsWith('.jsonl') ? name.slice(0, -6) : null), text: TEXT, at: start, slackMs: WAVE_SLACK_MS, ofProject: (cwd: string) => cwd === root }
    let clock = T0 + random() * 4 * 3_600_000
    const more = (count: number): string =>
      Array.from({ length: count }, () => {
        clock += random() * 120_000
        // Out of order by less than DISORDER_MS: a record of an earlier time after a later one.
        const when = clock - (random() < 0.1 ? random() * (DISORDER_MS / 2) : 0)
        const seconds = (when - T0) / 1000
        const near = Math.abs(when - start) < 5 * 60_000
        return random() < (near ? 0.6 : 0.1) ? prompt(SESSION, seconds, random() < 0.8 ? TEXT : 'another prompt') : says(SESSION, seconds, 'x'.repeat(Math.floor(random() * 3_000)))
      }).join('')
    const expected = async (): Promise<string[]> => wavePromptTimes((await streamLines(file)) ?? [], TEXT).filter((time) => Math.abs(Date.parse(time) - start) <= WAVE_SLACK_MS)
    let text = more(Math.floor(random() * 300))
    await writeFile(file, text)
    let foundAny = 0
    for (let n = 0; n < 12; n++) {
      const found = (await prompts.times(ask)).get(SESSION) ?? []
      expect(found, `seed ${seed}, ${n}`).toEqual(await expected())
      foundAny += found.length
      const step = random()
      if (step < 0.7) {
        const added = more(Math.floor(random() * 60))
        text += added
        await appendFile(file, added)
      } else {
        // Rewritten from its start, of another size.
        text = text.split('\n').slice(0, -1).filter(() => random() > 0.1).map((each) => `${each}\n`).join('') + more(1)
        await writeFile(`${file}.tmp`, text)
        await rename(`${file}.tmp`, file)
      }
    }
    return foundAny
  }

  const asking = (over: Partial<WavePrompt> = {}): WavePrompt => ({ dir: folder, sessionOf: (name) => (name.endsWith('.jsonl') ? name.slice(0, -6) : null), text: TEXT, at: T0 + 1_000, slackMs: WAVE_SLACK_MS, ofProject: (cwd) => cwd === root, ...over })

  it('searches a transcript whose first lines name no folder once they do', async () => {
    const prompts = new WavePrompts(plainAgentFs)
    await writeFile(transcript(SESSION), `${JSON.stringify({ type: 'summary', summary: 'no folder here' })}\n`)
    expect([...(await prompts.times(asking()))]).toEqual([])
    await appendFile(transcript(SESSION), prompt(SESSION, 2))
    expect([...(await prompts.times(asking()))]).toEqual([[SESSION, [at(2)]]])
    expect(prompts.version).toBe(1)
    await appendFile(transcript(SESSION), prompt(SESSION, 3))
    expect([...(await prompts.times(asking()))]).toEqual([[SESSION, [at(2), at(3)]]])
  })

  it('keeps what it found of two Waves of one text apart', async () => {
    const prompts = new WavePrompts(plainAgentFs)
    await writeFile(transcript(SESSION), prompt(SESSION, 2))
    await writeFile(transcript(OTHER), prompt(OTHER, 502))
    for (let n = 0; n < 2; n++) {
      expect([...(await prompts.times(asking()))]).toEqual([[SESSION, [at(2)]]])
      expect([...(await prompts.times(asking({ at: T0 + 501_000 })))]).toEqual([[OTHER, [at(502)]]])
    }
    expect(prompts.version).toBe(2)
    // One of them gone changes its Wave's answer only.
    await rm(transcript(OTHER))
    expect([...(await prompts.times(asking({ at: T0 + 501_000 })))]).toEqual([])
    expect(prompts.version).toBe(3)
    expect([...(await prompts.times(asking()))]).toEqual([[SESSION, [at(2)]]])
    expect(prompts.version).toBe(3)
  })

  // worfy-polish ticket 460: a Machine with several folders of Claude Code (CLAUDE_CONFIG_DIR, a Vendor account).
  it('keeps what it found in two folders of transcripts apart: a search of one leaves the other', async () => {
    const second = join(base, 'claude-second', 'projects', projectDirName(root))
    await mkdir(second, { recursive: true })
    await writeFile(transcript(SESSION), prompt(SESSION, 2))
    await writeFile(join(second, `${OTHER}.jsonl`), prompt(OTHER, 3))
    const prompts = new WavePrompts(plainAgentFs)
    const both = async () => [[...(await prompts.times(asking()))], [...(await prompts.times(asking({ dir: second })))]]
    expect(await both()).toEqual([[[SESSION, [at(2)]]], [[OTHER, [at(3)]]]])
    const { version } = prompts
    opened.files.length = 0
    expect(await both()).toEqual([[[SESSION, [at(2)]]], [[OTHER, [at(3)]]]])
    // Nothing of either changed: no search found another answer, and no transcript was opened again.
    expect(prompts.version).toBe(version)
    expect(opened.files).toEqual([])
    // A transcript of one folder that is gone takes its own times only.
    await rm(join(second, `${OTHER}.jsonl`))
    expect(await both()).toEqual([[[SESSION, [at(2)]]], []])
  })

  it('a live Run whose Project has transcripts in two folders is not read again while nothing of it changes', async () => {
    await liveRun({ session: undefined })
    const secondHome = join(base, 'claude-second')
    const second = join(secondHome, 'projects', projectDirName(root))
    await mkdir(second, { recursive: true })
    await writeFile(join(second, `${OTHER}.jsonl`), prompt(OTHER, 30) + says(OTHER, 31, 'nearer? no'))
    const asked: TranscriptRun = { epic: 'e', root, startedAt: at(0), stoppedAt: null, waves: [{ number: 1, startedAt: at(1), finishedAt: null, tickets: ['e/01'], text: TEXT }] }
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: home }, homes: () => [home, secondHome] })
    const first = await reads.facts('journal', asked, process.platform)
    opened.files.length = 0
    const next = await reads.facts('journal', asked, process.platform)
    expect(next.gen).toBe(first.gen)
    expect(next.transcripts).toEqual(first.transcripts)
    expect(opened.files).toEqual([])
  })

  it('takes no number for the time of a record', async () => {
    const start = 2 * 86_400
    const numbered = (n: number): string => `${JSON.stringify({ timestamp: 9_000, cwd: root, sessionId: SESSION, note: `n ${n} ${'x'.repeat(2_000)}` })}\n`
    // Before and after the prompt every other record is one whose "timestamp" is a number: Date.parse reads a year of it.
    const around = (from: number): string => Array.from({ length: 400 }, (_, n) => says(SESSION, from + n * 60, `line ${n} ${'x'.repeat(400)}`) + numbered(n)).join('')
    await writeFile(transcript(SESSION), around(start - 90_000) + prompt(SESSION, start) + around(start + 30_000))
    const found = await new WavePrompts(plainAgentFs).times(asking({ at: T0 + start * 1000 }))
    expect([...found]).toEqual([[SESSION, [at(start)]]])
  })

  it('takes the Session of a prompt that comes nearer the Wave\'s start, with no other file of the Run changed', async () => {
    await liveRun({ session: undefined })
    await writeFile(transcript(SESSION), prompt(SESSION, 21) + launch(SESSION, 22, 'a1'))
    const live = recorder()
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    expect(window.view.timeline.spans.some((span) => span.kind === 'agent' && span.name === 'impl-01')).toBe(true)
    await writeFile(transcript(OTHER), prompt(OTHER, 2) + says(OTHER, 3, 'nearer'))
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    // The Run is the other Session's now: the agent of the first one is not in it.
    expect(window.view.timeline.spans.some((span) => span.kind === 'agent' && span.name === 'impl-01')).toBe(false)
    live.dispose()
  })

  it('gives the facts a read of every transcript whole gives', async () => {
    await liveRun({ session: undefined })
    await writeFile(transcript(OTHER), prompt(OTHER, 30) + says(OTHER, 31, 'nearer? no'))
    const asked: TranscriptRun = { epic: 'e', root, startedAt: at(0), stoppedAt: null, waves: [{ number: 1, startedAt: at(1), finishedAt: null, tickets: ['e/01'], text: TEXT }] }
    const options = { env: { WORFY_CLAUDE_HOME: home } }
    const reads = new RunReads(options)
    expect(await reads.whole(asked, process.platform)).toEqual(await readRunTranscripts(asked, options))
    expect((await reads.facts('journal', asked, process.platform)).transcripts).toEqual(await readRunTranscripts(asked, options))
  })
})

describe('the worker of the transcript index', () => {
  it('makes the timeline: this thread opens no transcript, at the open and at the steps', async () => {
    await liveRun()
    const live = recorder({ index: worker().port })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await appendFile(transcript(SESSION), says(SESSION, 60, 'more'))
    await live.tick()
    expect(window.patches).toHaveLength(1)
    expect(opened.files.filter((path) => path.startsWith(home))).toEqual([])
    live.dispose()
  })

  it('that dies between two steps, or in one, is started again: the window gets the whole view, every line counts once', async () => {
    await liveRun()
    const started: Worker[] = []
    const index = new WorkerIndex(() => {
      const each = new Worker(workerFile, { workerData: { home } })
      started.push(each)
      return each
    })
    indexes.push(index)
    const live = recorder({ index: index.port })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await started[0]!.terminate()
    await appendFile(transcript(SESSION), says(SESSION, 60, 'after the first'))
    await live.tick()
    expect(window.wholes).toBe(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    for (let n = 0; n < 5; n++) {
      await appendFile(transcript(SESSION), says(SESSION, 70 + n, `round ${n}`))
      const step = live.tick()
      for (let turns = 0; turns < n * 3; turns++) await new Promise((resolve) => setImmediate(resolve))
      await started.at(-1)!.terminate()
      await step
      await live.tick()
      expect(plain(window.view), `round ${n}`).toEqual(plain(await whole()))
    }
    live.dispose()
  })

  it('that cannot be started leaves the Run to the next step; the live timeline does not end', async () => {
    await liveRun()
    const starts = { fail: false }
    const index = new WorkerIndex(() => {
      if (starts.fail) throw new Error('no thread')
      return new Worker(workerFile, { workerData: { home } })
    })
    indexes.push(index)
    const live = recorder({ index: index.port })
    const window = patched(1)
    window.view = await live.open(PROJECT, run, window)
    await index.close()
    starts.fail = true
    await appendFile(journalFile, entry('background-tasks', 20, { tasks: [] }))
    await live.tick()
    expect([window.patches.length, window.wholes, window.view.error]).toEqual([0, 0, null])
    starts.fail = false
    await live.tick()
    expect(window.wholes).toBe(1)
    expect(plain(window.view)).toEqual(plain(await whole()))
    live.dispose()
  })
})

describe('what is kept of a live Run', () => {
  const asked = (): TranscriptRun => ({ epic: 'e', root, startedAt: at(0), stoppedAt: null, waves: [{ number: 1, startedAt: at(1), finishedAt: null, tickets: ['e/01'], session: SESSION }] })

  it('one tail for the ledger and the Flight Recorder: it stays while one of them reads the Run', async () => {
    await liveRun()
    const read: string[] = []
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: home }, tail: (file, cursor, options) => (read.push(file), readNewLines(file, cursor, options)) })
    const timelines = new RunTimelines(reads)
    const gen = await timelines.runGrew({ file: journalFile, run: asked() }, process.platform)
    expect(read).toHaveLength(2)
    const ledger = await reads.read({ file: journalFile, version: 1, live: true, run: asked() }, process.platform)
    expect(read).toHaveLength(2)
    expect(await timelines.runGrew({ file: journalFile, run: asked() }, process.platform)).toBe(gen)
    expect(ledger).toEqual(await readRunTranscripts(asked(), { env: { WORFY_CLAUDE_HOME: home } }))
    // The window closes: the ledger reads on from where the tail is.
    await timelines.runClose(journalFile)
    expect(reads.tailed).toBe(1)
    await appendFile(transcript(SESSION), says(SESSION, 60, 'more'))
    read.length = 0
    await reads.read({ file: journalFile, version: 2, live: true, run: asked() }, process.platform)
    expect(read).toEqual([transcript(SESSION)])
    reads.over([journalFile])
    expect(reads.tailed).toBe(0)
    // Only the Flight Recorder's: gone with its window.
    await timelines.runGrew({ file: journalFile, run: asked() }, process.platform)
    expect(reads.tailed).toBe(1)
    await timelines.runClose(journalFile)
    expect(reads.tailed).toBe(0)
  })

  it('a line appended while a file is read: the next read takes it', async () => {
    await liveRun()
    let more: string | null = null
    const reads = new RunReads({
      env: { WORFY_CLAUDE_HOME: home },
      tail: async (file, cursor, options) => {
        const chunk = await readNewLines(file, cursor, options)
        if (more !== null && file === transcript(SESSION)) {
          const text = more
          more = null
          await appendFile(file, text)
        }
        return chunk
      },
    })
    const whole = () => readRunTranscripts(asked(), { env: { WORFY_CLAUDE_HOME: home } })
    for (const when of ['the first read', 'a later read']) {
      if (when === 'a later read') await appendFile(transcript(SESSION), says(SESSION, 50, 'told'))
      more = launch(SESSION, when === 'the first read' ? 40 : 60, when === 'the first read' ? 'm1' : 'm2')
      const before = await reads.facts(journalFile, asked(), process.platform)
      expect(more, when).toBeNull()
      const after = await reads.facts(journalFile, asked(), process.platform)
      expect(after.gen, when).not.toBe(before.gen)
      expect(after.transcripts, when).toEqual(await whole())
    }
  })

  it('a timeline by its version: a question that names another one gets the whole timeline', async () => {
    await liveRun()
    const timelines = new RunTimelines(new RunReads({ env: { WORFY_CLAUDE_HOME: home } }))
    const facts: RunFacts = { run: { id: run, startedAt: at(0), stoppedAt: null, live: true }, now: at(100), pipeline: DEFAULT_PIPELINE, waves: asked().waves, ticketEvents: [], work: [], retryCauses: [], waits: [], turns: [], lost: [], orchestratorMarks: [] }
    const question = (known: string | null, live = true) => timelines.runTimeline({ file: journalFile, run: asked(), facts: { ...facts, run: { ...facts.run, live } }, known, keep: true }, process.platform)
    const first = await question(null)
    expect(first.timeline).toHaveProperty('whole')
    const second = await question(first.version)
    expect(second.timeline).toEqual({ patch: { live: true, now: Date.parse(at(100)) } })
    // Of a version that is not the last one: an answer that got lost, another thread's.
    for (const known of [first.version, null, 'another']) expect((await question(known)).timeline).toHaveProperty('whole')
    // Closed, and over: the timeline a version names is kept no more.
    const closed = await question(null)
    await timelines.runClose(journalFile)
    expect((await question(closed.version)).timeline).toHaveProperty('whole')
    const last = await question(null)
    const over = await question(last.version, false)
    expect(over.timeline).toHaveProperty('patch')
    for (const known of [last.version, over.version]) expect((await question(known)).timeline).toHaveProperty('whole')
  })

  it('nothing once no window holds the Run, it is over, or it was let go while a step computed it', async () => {
    await liveRun()
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: home } })
    const timelines = new RunTimelines(reads)
    const live = recorder({ index: timelines })
    const window = patched(1)
    await live.view(PROJECT, run)
    expect(reads.tailed).toBe(0)
    window.view = await live.open(PROJECT, run, window)
    expect(reads.tailed).toBe(1)
    live.close(PROJECT, run, 1)
    expect(reads.tailed).toBe(0)
    // Let go in the middle of an open, and of a step.
    const opening = live.open(PROJECT, run, window)
    live.close(PROJECT, run, 1)
    window.view = await opening
    expect(reads.tailed).toBe(0)
    window.view = await live.open(PROJECT, run, window)
    await appendFile(transcript(SESSION), says(SESSION, 60, 'more'))
    const step = live.tick()
    live.drop(1)
    await step
    expect(reads.tailed).toBe(0)
    window.view = await live.open(PROJECT, run, window)
    await appendFile(journalFile, entry('run-stopped', 90, { reason: 'tickets-done' }))
    await live.tick()
    expect(reads.tailed).toBe(0)
    live.dispose()
  })
})

describe('the Journal of an open Run, parsed as it grows', () => {
  it('gives the facts of a whole read while it grows, is cut shorter, is replaced and is deleted', async () => {
    const tail = new JournalTail(journalFile, run)
    const check = async (step: string): Promise<void> => {
      const lines = (await readFile(journalFile, 'utf8')).split('\n').filter((each) => each.trim() !== '')
      expect((await tail.read()).facts, step).toEqual(journalFacts({ run, lines }))
    }
    await expect(tail.read()).rejects.toMatchObject({ code: 'ENOENT' })
    await writeFile(journalFile, '')
    expect(await tail.read()).toEqual({ facts: null, project: undefined })
    await writeFile(journalFile, entry('run-started', 0) + wave(1, 1))
    await check('first')
    expect((await tail.read()).project).toBe(PROJECT)
    const next = entry('wave-finished', 9, { wave: 1, tickets: ['01'] })
    await appendFile(journalFile, next.slice(0, 30))
    await check('half a line')
    await appendFile(journalFile, next.slice(30, -1))
    await check('the line without its end')
    await appendFile(journalFile, '\n')
    await check('its end')
    opened.files.length = 0
    await tail.read()
    expect(opened.files).toEqual([])
    await writeFile(journalFile, entry('run-started', 0) + wave(1, 1, { tickets: ['02', '03'] }))
    await check('cut shorter')
    await writeFile(`${journalFile}.tmp`, entry('run-started', 0, {}, run, 'p-2') + wave(1, 1) + next + entry('run-stopped', 10, { reason: 'stopped' }))
    await rename(`${journalFile}.tmp`, journalFile)
    await check('replaced')
    expect((await tail.read()).project).toBe('p-2')
  })
})

/** A small generator of its own seed (mulberry32). */
function rng(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}
