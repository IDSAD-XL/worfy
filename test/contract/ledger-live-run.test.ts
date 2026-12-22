// The Limits ledger of a live Run (worfy-perf ticket 09): the Run's transcripts are read and parsed in the worker thread
// of the transcript index, and no line of them in this one. A real worker of the bundled code
// (test/contract/index-worker-bundle.ts) over a copy of the ledger fixture's Claude home and a Journal in temporary
// folders:
// - this thread opens no transcript for a read of the ledger — not a Run's, not a Session's for its Binding signals —
//   and no record of a Run goes to the worker;
// - the same numbers as the path before the ticket (ledger-before-09.ts), in every scope, while the Run's files grow,
//   are cut shorter, are replaced and the Run ends; and the same Work track;
// - a worker that dies between two reads or in the middle of one: no line is lost or counted twice;
// - a Run's file with no change told by the file system is not opened again;
// - a Run that is over (audit-2026-12-21 ticket 07): of the folder only the transcripts with its Waves' prompts are read
//   whole, a transcript is compacted while it is streamed, and only the answers of the last Runs and of those a question
//   waits for are kept.
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { projectDirName } from '../../src/main/claude-home/project-dir'
import { readNewLines } from '../../src/main/claude-home/tail'
import type { LedgerQuestion, RunSource } from '../../src/main/usage/ledger-view'
import { LiveUsage } from '../../src/main/usage/live'
import { readRunTranscripts, streamLines, TranscriptCompactor } from '../../src/main/flight-recorder/transcripts'
import { PROBE_BYTES } from '../../src/main/flight-recorder/wave-prompts'
import { ENDED_RUNS_KEPT, RunReads } from '../../src/main/usage/run-reads'
import { canvasBindings, LedgerService, type LedgerCanvasSession } from '../../src/main/usage/service'
import { inThread, WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { indexedAgentFs } from '../../src/main/usage/transcript-index/protocol'
import type { HistoryPart } from '../../src/main/vendors/history'
import { fileLines, readProjectTranscripts, TranscriptCache, type ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { ledgerViewSchema, type LedgerScope } from '../../src/shared/ipc/ledger'
import type { UsageRecord } from '../../src/shared/usage/response.mjs'
import type { Period } from '../../src/shared/work-track/facts'
import { removeTestTree } from '../remove'
import { bundleIndexWorker, UNWATCHED_INDEX_WORKER } from './index-worker-bundle'
import { LedgerServiceBefore09 } from './ledger-before-09'
import { ledgerHome, LEDGER_ROOT, S1, S5 } from './limits-ledger-fixture'

/** The files this thread opened to read, by every way the readers of transcripts use. */
const opened = vi.hoisted(() => [] as string[])
/** The files of them streamed whole, with their streams. */
const streamed = vi.hoisted(() => [] as { path: string; stream: { bytesRead: number } }[])
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const open: typeof real.open = (path, ...rest) => (opened.push(String(path)), real.open(path, ...rest))
  const noted = ((path: never, ...rest: never[]) => (opened.push(String(path)), (real.readFile as (...each: never[]) => unknown)(path, ...rest))) as unknown as typeof real.readFile
  return { ...real, default: { ...real, open, readFile: noted }, open, readFile: noted }
})
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const createReadStream = ((path: never, ...rest: never[]) => {
    opened.push(String(path))
    const stream = (real.createReadStream as (...each: never[]) => { bytesRead: number })(path, ...rest)
    streamed.push({ path: String(path), stream })
    return stream
  }) as unknown as typeof real.createReadStream
  return { ...real, default: { ...real, createReadStream }, createReadStream }
})

const PROJECT = 'shop-0a1b2c3d'
const NOW = Date.parse('2026-03-06T12:00:00.000Z')
const WEEK: Period = { kind: 'week', start: new Date(2026, 2, 2).toISOString() }
const RUN = makeRunId(new Date('2026-03-03T09:00:00.000Z'), 'aaaaaa')
const CANVAS: LedgerCanvasSession[] = [{ id: S1, title: 'Orchestrator', hidden: false, orchestrator: true }]
const SCOPES: LedgerScope[] = [
  { kind: 'run', run: RUN },
  { kind: 'period', period: WEEK },
  { kind: 'ticket', ticket: 'shop/05', period: WEEK },
  { kind: 'session', session: S1, period: WEEK },
]
const STARTED = [
  { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
  { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
]

let bundles: string
let worker: string
beforeAll(async () => {
  bundles = await realpath(await mkdtemp(join(tmpdir(), 'worfy-ledger-live-worker-')))
  worker = (await bundleIndexWorker(bundles, UNWATCHED_INDEX_WORKER)).file
})
afterAll(() => removeTestTree(bundles))

let base: string
let claude: string
let data: string
let live: boolean
/** The messages to the worker, as they were posted. */
let posted: { method: string; args: unknown[] }[]
let workers: Worker[]
let index: WorkerIndex

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-ledger-live-')))
  claude = await ledgerHome(base, 'claude')
  data = join(base, 'data')
  live = true
  posted = []
  workers = []
  index = new WorkerIndex(() => {
    const started = new Worker(worker, { workerData: { home: claude } })
    const post = started.postMessage.bind(started)
    started.postMessage = (message: { method: string; args: unknown[] }) => {
      posted.push(message)
      post(message)
    }
    workers.push(started)
    return started
  })
  await journal(STARTED)
  const week = { utilization: 0.4, resetsAt: Date.parse('2026-03-09T00:00:00.000Z') / 1000, status: 'allowed', receivedAt: NOW, source: 'sdk' }
  await put(join(data, 'limits.json'), JSON.stringify({ windows: { seven_day: week } }))
})
afterEach(async () => {
  await index.close()
  await removeTestTree(base)
})

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}
async function journal(events: Record<string, unknown>[]): Promise<void> {
  await put(join(data, 'autopilot', `${RUN}.jsonl`), events.map((event) => formatJournalLine({ run: RUN, project: PROJECT, epic: 'shop', ...event } as JournalEvent)).join(''))
}
const projects = (): string => join(claude, 'projects')
const transcript = (session: string): string => join(projects(), projectDirName(LEDGER_ROOT), `${session}.jsonl`)
const subagentFile = (session: string, agentId: string): string => join(projects(), projectDirName(LEDGER_ROOT), session, 'subagents', `agent-${agentId}.jsonl`)
/** A model response as Claude Code writes it. */
const response = (session: string, id: string, at: string, rest: Record<string, unknown> = {}, content: unknown[] = [{ type: 'text', text: 'SECRET' }]): string =>
  `${JSON.stringify({ type: 'assistant', sessionId: session, cwd: LEDGER_ROOT, timestamp: at, isSidechain: false, ...rest, message: { type: 'message', role: 'assistant', id, model: 'claude-opus-5-5', content, usage: { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 300, cache_creation_input_tokens: 20 } } })}\n`
const agentCall = (id: string) => ({ type: 'tool_use', id, name: 'Agent', input: { name: 'impl-05', subagent_type: 'worfy:implementer', description: 'SECRET', prompt: 'Ticket: .scratch/shop/issues/05-five.md' } })
const agentDone = (tool: string, agentId: string, at: string): string =>
  `${JSON.stringify({ type: 'user', sessionId: S1, cwd: LEDGER_ROOT, timestamp: at, isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: [{ type: 'text', text: 'SECRET' }] }] }, toolUseResult: { status: 'completed', agentId, agentType: 'worfy:implementer' } })}\n`

const common = () => ({
  env: { WORFY_CLAUDE_HOME: claude, WORFY_DATA_DIR: data },
  projectRoot: () => LEDGER_ROOT,
  canvas: () => Promise.resolve(CANVAS),
  running: () => live,
  live: new LiveUsage(() => NOW),
  platform: 'linux' as const,
  now: () => NOW,
})
/** The service as the app makes it: over the index in its worker, the Binding signals asked there too. */
function service(asked: (session: string, transcript: string | null) => void = () => undefined, codex: HistoryPart | null = null): LedgerService {
  const reader = new BindingSignalReader({ index: index.port })
  return new LedgerService({
    ...common(),
    index: index.port,
    bindings: canvasBindings({ stored: () => [], signals: async (_root, session, path) => (asked(session, path), path === null ? null : reader.session(path)), workflow: () => Promise.resolve(undefined) }),
    codex: () => codex,
  })
}
/** The service before the ticket, in this thread: its Binding signals are read from the Session's file in the Project's own folder. */
function serviceBefore(): LedgerServiceBefore09 {
  const reader = new BindingSignalReader()
  const bindings = canvasBindings({
    stored: () => [],
    signals: async (_root, session) => {
      const path = transcript(session)
      return (await stat(path).catch(() => null)) === null ? null : reader.session(path)
    },
    workflow: () => Promise.resolve(undefined),
  })
  return new LedgerServiceBefore09({ ...common(), bindings, transcriptCache: new TranscriptCache(), otherCache: new TranscriptCache() })
}
const views = async (ledger: { read(projectId: string, scope: LedgerScope): Promise<unknown> }) => {
  const out = []
  for (const scope of SCOPES) out.push(ledgerViewSchema.parse(await ledger.read(PROJECT, scope)))
  return out
}

describe('what the main process reads of a live Run', () => {
  it('opens no transcript for a read of the ledger, before and after a line is appended, and the line counts', async () => {
    const ledger = service()
    opened.length = 0
    const before = await views(ledger)
    await appendFile(transcript(S1), response(S1, 'msg_new', '2026-03-03T09:58:00.000Z'))
    const after = await views(ledger)
    expect(opened.filter((path) => path.startsWith(projects() + sep))).toEqual([])
    for (const n of SCOPES.keys()) expect(after[n]!.ledger.total.responses, JSON.stringify(SCOPES[n])).toBe(before[n]!.ledger.total.responses + (SCOPES[n]!.kind === 'ticket' ? 0 : 1))
    // The meter sees what this thread does open: the Journal and limits.json.
    expect(opened.some((path) => path.startsWith(join(data, 'autopilot')))).toBe(true)
  })

  it('sends no record of the Run to the worker, and asks for the Binding signals there', async () => {
    await views(service())
    const asked = posted.map((message) => message.method)
    expect(asked).toContain('ledgerView')
    expect(asked).toContain('bindingSignals')
    // Each read of the ledger asks for its Run by a question of its own, before the others.
    const reads = asked.filter((method) => method === 'readRun' || method === 'ledgerSessions' || method === 'ledgerView')
    expect(reads).toEqual(SCOPES.flatMap(() => ['readRun', 'ledgerSessions', 'ledgerView']))
    // The fixture's responses are `msg_…`, its Subagent is u1: none of them in a question.
    expect(JSON.stringify(posted)).not.toMatch(/msg_0|msg_u|"subagent":"u1"/u)
  })

  it('takes the Binding signals of every Session of the scope, each from the transcript the worker named', async () => {
    const inFolder = async (session: string): Promise<string | undefined> => (await readdir(projects(), { recursive: true })).map((name) => join(projects(), name)).find((path) => path.endsWith(`${session}.jsonl`))
    const asked: [string, string | null][] = []
    const ledger = service((session, path) => asked.push([session, path]))
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(new Map(asked).get(S1)).toBe(transcript(S1))
    // S5 has a folder of its own, its worktree's.
    expect(new Map(asked).get(S5)).toBe(await inFolder(S5))
    asked.length = 0
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(asked).toEqual([[S1, transcript(S1)]])
  })

  it('sends the facts of a Run on Codex, which it reads itself, once', async () => {
    await journal([{ ...STARTED[0]!, vendor: 'codex' }, { ...STARTED[1]!, session: 'thr_run_1' }])
    // A thread the history cannot read: its Wave is a fact `lost` of the Orchestrator and one of the Ticket.
    const ledger = service(undefined, { list: () => Promise.resolve([]), read: () => Promise.reject(new Error('no such thread')) })
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    const lost = posted.flatMap(({ method, args }) => (method === 'ledgerSessions' || method === 'ledgerView' ? [[method, (args[0] as LedgerQuestion).runs[0]!.facts.lost.length]] : []))
    expect(lost).toEqual([
      ['ledgerSessions', 0],
      ['ledgerView', 2],
    ])
  })
})

describe('the same numbers as before the ticket', () => {
  it('in every scope, while the Run grows, its files are cut shorter and replaced, and it ends', async () => {
    const ledger = service()
    const before = serviceBefore()
    const check = async (step: string): Promise<number> => {
      const now = await views(ledger)
      // The old path read on from its last read, and the old path reading every file from its start.
      expect(now, step).toEqual(await views(before))
      expect(now, `${step}, from the start`).toEqual(await views(serviceBefore()))
      return now[0]!.ledger.total.responses
    }
    const first = await check('at first')
    expect(first).toBeGreaterThan(3)

    await appendFile(transcript(S1), response(S1, 'msg_g1', '2026-03-03T09:55:00.000Z', {}, [agentCall('toolu_n1')]))
    expect(await check('the Run answers')).toBe(first + 1)
    await put(subagentFile(S1, 'n1'), response(S1, 'msg_n1', '2026-03-03T09:56:00.000Z', { isSidechain: true, agentId: 'n1' }))
    await appendFile(transcript(S1), agentDone('toolu_n1', 'n1', '2026-03-03T09:57:00.000Z'))
    expect(await check('a Subagent of it answers')).toBe(first + 2)
    // Half a line counts once its line end is there, and once.
    const line = response(S1, 'msg_n2', '2026-03-03T09:56:30.000Z', { isSidechain: true, agentId: 'n1' })
    await appendFile(subagentFile(S1, 'n1'), line.slice(0, 60))
    expect(await check('half a line')).toBe(first + 2)
    await appendFile(subagentFile(S1, 'n1'), line.slice(60))
    expect(await check('the whole line')).toBe(first + 3)

    const whole = await readFile(transcript(S1), 'utf8')
    const lines = whole.split('\n')
    await writeFile(transcript(S1), lines.slice(0, Math.ceil(lines.length / 2)).join('\n') + '\n')
    expect(await check('cut shorter')).toBeLessThan(first + 3)
    await writeFile(`${transcript(S1)}.tmp`, whole + response(S1, 'msg_r1', '2026-03-03T09:59:00.000Z'))
    await rename(`${transcript(S1)}.tmp`, transcript(S1))
    expect(await check('replaced by another file')).toBe(first + 4)

    const finished = [...STARTED, { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] }]
    await journal([...finished, { at: '2026-03-04T14:00:00.000Z', kind: 'wave-started', wave: 2, tickets: ['06'], session: S5 }])
    await check('another Wave, in another Session')
    await journal([...finished, { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: { share: 0.1, waves: 1, counted: 1 } }])
    live = false
    expect(await check('the Run ended')).toBe(first + 4)
    expect(await check('the ended Run, read again')).toBe(first + 4)

    const input: ProjectTranscriptsInput = { root: LEDGER_ROOT, period: WEEK, now: new Date(NOW).toISOString(), canvas: [{ id: S5, title: 'Side quest', hidden: false }] }
    const env = { WORFY_CLAUDE_HOME: claude }
    const track = await readProjectTranscripts(input, { env, platform: 'linux', claude: (asked, platform) => index.port.workTrackTranscripts(asked, platform) })
    expect(track.facts.length).toBeGreaterThan(3)
    expect({ ...track, usage: [] }).toEqual({ ...(await readProjectTranscripts(input, { env, cache: new TranscriptCache(), platform: 'linux', lines: fileLines })), usage: [] })
  })

  it('for a live Run with a Wave that names no Session', async () => {
    const text = '/worfy:epic-wave tickets 05 of epic shop'
    await journal([STARTED[0]!, { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], text }])
    const prompt = { type: 'user', sessionId: S1, cwd: LEDGER_ROOT, timestamp: '2026-03-03T09:00:01.000Z', isSidechain: false, message: { role: 'user', content: text } }
    await appendFile(transcript(S1), `${JSON.stringify(prompt)}\n`)
    const ledger = service()
    const before = await views(ledger)
    expect(before).toEqual(await views(serviceBefore()))
    await appendFile(transcript(S1), response(S1, 'msg_new', '2026-03-03T09:58:00.000Z'))
    const after = await views(ledger)
    expect(after).toEqual(await views(serviceBefore()))
    expect(after[0]!.ledger.total.responses).toBe(before[0]!.ledger.total.responses + 1)
  })
})

describe('a worker that dies while a Run goes on', () => {
  it('between two reads: the next one starts another, which counts every line once', async () => {
    const ledger = service()
    await views(ledger)
    await workers[0]!.terminate()
    await appendFile(transcript(S1), response(S1, 'msg_new', '2026-03-03T09:58:00.000Z'))
    expect(await views(ledger)).toEqual(await views(serviceBefore()))
    expect(workers).toHaveLength(2)
  })

  it('in the middle of a read: that read fails or answers, and the next one counts every line once', async () => {
    const ledger = service()
    await ledger.read(PROJECT, SCOPES[0]!)
    let failed = 0
    for (let round = 0; round < 6; round++) {
      await appendFile(transcript(S1), response(S1, `msg_d${round}`, `2026-03-03T09:5${round}:30.000Z`))
      const at = posted.length
      const reading = ledger.read(PROJECT, SCOPES[round % SCOPES.length]!).then(
        () => false,
        () => true,
      )
      while (posted.length === at) await turn()
      for (let each = 0; each < round; each++) await turn()
      await workers.at(-1)!.terminate()
      if (await reading) failed++
      expect(await views(ledger), `round ${round}`).toEqual(await views(serviceBefore()))
    }
    expect(failed).toBeGreaterThan(0)
  })
})

/** The Run as a question names it, of the read of the ledger numbered `version`. */
const source = (version: number, live = true): RunSource => ({
  file: 'journal-of-the-run',
  version,
  live,
  run: { epic: 'shop', root: LEDGER_ROOT, startedAt: '2026-03-03T09:00:00.000Z', stoppedAt: live ? null : '2026-03-03T10:00:00.000Z', waves: [{ number: 1, startedAt: '2026-03-03T09:00:00.000Z', finishedAt: null, tickets: ['shop/05'], session: S1 }] },
})
/** The index with a watch that tells only what the test says. */
function toldIndex(): { files: TranscriptIndex; tell: (path: string | null) => void } {
  let tell: (path: string | null) => void = () => undefined
  const files = new TranscriptIndex({ home: claude, watch: (_root, changed) => ((tell = changed), { close: () => undefined }) })
  return { files, tell: (path) => tell(path) }
}

describe('the reads of a Run where the index runs', () => {
  it('open a transcript of a live Run again only when the file system told of a change, and read its new lines once', async () => {
    const { files, tell } = toldIndex()
    const read: string[] = []
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude }, fs: indexedAgentFs(files), tail: (file, cursor, options) => (read.push(file), readNewLines(file, cursor, options)) })
    const ids = async (version: number) => (await reads.read(source(version), 'linux')).usage.map((record) => record.id)
    const first = await ids(1)
    expect(new Set(read)).toEqual(new Set([transcript(S1), subagentFile(S1, 'u1')]))
    read.length = 0
    expect(await ids(2)).toEqual(first)
    expect(read).toEqual([])
    // Not told yet: nothing is opened, and nothing is lost either.
    await appendFile(transcript(S1), response(S1, 'msg_new', '2026-03-03T09:58:00.000Z'))
    expect(await ids(3)).toEqual(first)
    expect(read).toEqual([])
    tell(transcript(S1))
    expect(await ids(4)).toEqual([...first, 'msg_new'])
    expect(read).toEqual([transcript(S1)])
    expect(await ids(5)).toEqual([...first, 'msg_new'])
    expect(read).toEqual([transcript(S1)])
    // An event that was lost: a sweep takes the stamps anew, and only the changed file is opened.
    read.length = 0
    await appendFile(subagentFile(S1, 'u1'), response(S1, 'msg_swept', '2026-03-03T09:59:00.000Z', { isSidechain: true, agentId: 'u1' }))
    files.invalidate()
    expect(await ids(6)).toEqual([...first, 'msg_new', 'msg_swept'])
    expect(read).toEqual([subagentFile(S1, 'u1')])
    files.close()
  })

  it('read a transcript over 1 MB to its end, chunk after chunk, at one stamp', async () => {
    const { files, tell } = toldIndex()
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude }, fs: indexedAgentFs(files) })
    const before = (await reads.read(source(1), 'linux')).usage.length
    const big = 3
    for (let n = 0; n < big; n++) await appendFile(transcript(S1), response(S1, `msg_big${n}`, `2026-03-03T09:5${n}:00.000Z`, {}, [{ type: 'text', text: 'x'.repeat(700_000) }]))
    tell(transcript(S1))
    expect((await reads.read(source(2), 'linux')).usage).toHaveLength(before + big)
    files.close()
  })

  it('keep an answer by its version, one pass for the questions of one read, and let go of a Run that is over', async () => {
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude } })
    const one = reads.read(source(1), 'linux')
    expect(reads.read(source(1), 'linux')).toBe(one)
    const two = reads.read(source(2), 'linux')
    expect(two).not.toBe(one)
    expect(reads.tailed).toBe(1)
    reads.over(['journal-of-the-run'])
    expect(reads.tailed).toBe(0)
    const ended = reads.read(source(3, false), 'linux')
    expect(reads.read(source(3, false), 'linux')).toBe(ended)
    expect((await ended).usage).toEqual((await two).usage)
    expect(reads.tailed).toBe(0)
    // Told again that it is over: what was read of it since stays.
    reads.over(['journal-of-the-run'])
    expect(reads.read(source(3, false), 'linux')).toBe(ended)
  })

  it('give a read that began earlier the answer of a later one: two reads at once make one pass each, and an ended Run is not tailed again', async () => {
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude } })
    // Two reads of the ledger, each asking readRun, then its Sessions and its view.
    const one = reads.read(source(1), 'linux')
    const two = reads.read(source(2), 'linux')
    expect(reads.read(source(1), 'linux')).toBe(two)
    expect(reads.read(source(2), 'linux')).toBe(two)
    expect(one).not.toBe(two)
    const ended = reads.read(source(3, false), 'linux')
    expect(reads.read(source(2), 'linux')).toBe(ended)
    expect(reads.tailed).toBe(0)
    // Going on again: a read of its own.
    expect(reads.read(source(4), 'linux')).not.toBe(ended)
  })

  it('take one file of a tail by one read at a time: two scopes asked at once count each line once', async () => {
    let at = 0
    let most = 0
    const reads = new RunReads({
      env: { WORFY_CLAUDE_HOME: claude },
      tail: async (file, cursor, options) => {
        if (file !== transcript(S1)) return readNewLines(file, cursor, options)
        most = Math.max(most, ++at)
        try {
          return await readNewLines(file, cursor, options)
        } finally {
          at--
        }
      },
    })
    const alone = (await new RunReads({ env: { WORFY_CLAUDE_HOME: claude } }).read(source(1), 'linux')) as unknown
    expect(await Promise.all([reads.read(source(1), 'linux'), reads.read(source(2), 'linux')])).toEqual([alone, alone])
    expect(most).toBe(1)
    await appendFile(transcript(S1), response(S1, 'msg_new', '2026-03-03T09:58:00.000Z'))
    const [first, second] = await Promise.all([reads.read(source(3), 'linux'), reads.read(source(4), 'linux')])
    expect(second).toEqual(first)
    expect(second).toEqual(await new RunReads({ env: { WORFY_CLAUDE_HOME: claude } }).read(source(1), 'linux'))
  })
})

describe('a Run that is over', () => {
  const TEXT = '/worfy:epic-wave tickets 05 of epic shop'
  /** A tool result as Claude Code writes it: of all its text the facts need nothing. */
  const toolOutput = (session: string, at: number, chars: number): string =>
    `${JSON.stringify({ type: 'user', sessionId: session, cwd: LEDGER_ROOT, timestamp: new Date(at).toISOString(), isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_read', content: 'x'.repeat(chars) }] } })}\n`

  it('whose Wave names no Session reads whole only the transcript with the prompt of the Wave, and gives what a read of all of them gives', async () => {
    const started = Date.parse('2026-03-03T09:00:00.000Z')
    await appendFile(transcript(S1), `${JSON.stringify({ type: 'user', sessionId: S1, cwd: LEDGER_ROOT, timestamp: '2026-03-03T09:00:01.000Z', isSidechain: false, message: { role: 'user', content: TEXT } })}\n`)
    // Six more transcripts of the Project, over 1 MB each: 160 records of 8 KB, three hours apart, the Wave in their middle.
    const others = Array.from({ length: 6 }, (_, n) => transcript(`ffff000${n}-0000-4000-8000-000000000077`))
    for (const [n, file] of others.entries()) await put(file, Array.from({ length: 160 }, (_each, at) => toolOutput(`ffff000${n}`, started + (at - 80) * 3 * 3_600_000, 8_000)).join(''))
    const ended = source(1, false)
    const run = { ...ended.run, waves: ended.run.waves.map((wave) => ({ ...wave, session: undefined, text: TEXT })) }
    const all = await readRunTranscripts(run, { env: { WORFY_CLAUDE_HOME: claude }, platform: 'linux', readLines: streamLines })
    expect(all.usage.length).toBeGreaterThan(3)

    const bytes = new Map<string, number>()
    const reads = new RunReads({
      env: { WORFY_CLAUDE_HOME: claude },
      tail: async (file, cursor, options) => {
        const chunk = await readNewLines(file, cursor, options)
        bytes.set(file, (bytes.get(file) ?? 0) + chunk.bytesRead)
        return chunk
      },
    })
    streamed.length = 0
    expect(await reads.read({ ...ended, run }, 'linux')).toEqual(all)
    expect(streamed.map(({ path }) => path).filter((path) => path.endsWith('.jsonl'))).toEqual([transcript(S1), subagentFile(S1, 'u1')])
    // Of the others a few looks near the Wave's start.
    for (const file of others) {
      expect((await stat(file)).size).toBeGreaterThan(16 * PROBE_BYTES)
      expect(bytes.get(file)).toBeLessThanOrEqual(4 * PROBE_BYTES)
    }
  })

  it('is compacted while its transcript is streamed: the raw lines read and not compacted yet are a small part of the file', async () => {
    // Windows may check the fixture out with CRLF, and the reader hands on a line without its end: LF here, to count its bytes by.
    await writeFile(transcript(S1), (await readFile(transcript(S1), 'utf8')).replaceAll('\r\n', '\n'))
    await appendFile(transcript(S1), Array.from({ length: 800 }, (_, n) => toolOutput(S1, Date.parse('2026-03-03T09:50:00.000Z') + n, 20_000)).join(''))
    const { size } = await stat(transcript(S1))
    expect(size).toBeGreaterThan(16_000_000)
    streamed.length = 0
    let taken = 0
    let compacted = 0
    let ahead = 0
    const line = TranscriptCompactor.prototype.line
    const spy = vi.spyOn(TranscriptCompactor.prototype, 'line').mockImplementation(function (this: TranscriptCompactor, raw) {
      const reading = streamed.at(-1)!
      if (reading.path === transcript(S1)) {
        ahead = Math.max(ahead, reading.stream.bytesRead - taken)
        taken += Buffer.byteLength(raw) + 1
        compacted++
      }
      return line.call(this, raw)
    })
    try {
      await new RunReads({ env: { WORFY_CLAUDE_HOME: claude } }).read(source(1, false), 'linux')
    } finally {
      spy.mockRestore()
    }
    expect(compacted).toBeGreaterThan(800)
    expect(taken).toBe(size)
    expect(ahead).toBeLessThan(size / 8)
  })

  it('is found by a transcript the index was told nothing of', async () => {
    const { files } = toldIndex()
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude }, fs: indexedAgentFs(files) })
    const of = source(1, false)
    const ask = (file: string) => reads.read({ ...of, file, run: { ...of.run, waves: of.run.waves.map((wave) => ({ ...wave, session: undefined, text: TEXT })) } }, 'linux')
    expect((await ask('before')).lost).toContainEqual(expect.objectContaining({ kind: 'orchestrator-turn', source: 'transcript-deleted' }))
    // Its event was lost: the names of the folder the index keeps are without it.
    const session = 'ffff0008-0000-4000-8000-000000000078'
    const prompt = { type: 'user', sessionId: session, cwd: LEDGER_ROOT, timestamp: '2026-03-03T09:00:01.000Z', isSidechain: false, message: { role: 'user', content: TEXT } }
    await put(transcript(session), `${JSON.stringify(prompt)}\n${response(session, 'msg_untold', '2026-03-03T09:10:00.000Z')}`)
    const after = await ask('after')
    expect(after.lost).toEqual([])
    expect(after.usage.map((record) => record.id)).toEqual(['msg_untold'])
    files.close()
  })

  it('keeps its answer until the question it was read for is answered, then among those of the last Runs asked for', async () => {
    const reads = new RunReads({ env: { WORFY_CLAUDE_HOME: claude } })
    const named = (file: string, isLive = false): RunSource => {
      const of = source(1, isLive)
      return { ...of, file, run: { ...of.run, waves: [] } }
    }
    const ask = (file: string, isLive = false) => reads.read(named(file, isLive), 'linux')
    const answered = (...names: string[]) => reads.answered(names.map((file) => named(file)))
    const names = Array.from({ length: ENDED_RUNS_KEPT + 6 }, (_, n) => `run-${n}`)
    const going = ask('live', true)
    const answers = names.map((name) => ask(name))
    // Another question is answered meanwhile: these wait for theirs, however many they are.
    const other = ask('other')
    answered('other')
    for (const [n, name] of names.entries()) expect(ask(name)).toBe(answers[n])
    // Theirs is answered: all of them stay for the next read of the same period, and the one asked for before them goes.
    answered(...names)
    // Asked for again by a next question, they wait for its answer too.
    for (const name of names) void ask(name)
    void ask('other too')
    answered('other too')
    for (const [n, name] of names.entries()) expect(ask(name)).toBe(answers[n])
    answered(...names)
    const otherAgain = ask('other')
    expect(otherAgain).not.toBe(other)
    // The next question names one Run: the last ENDED_RUNS_KEPT asked for stay with it among them, and the live one.
    expect(ask(names[0]!)).toBe(answers[0])
    answered('live', names[0]!, 'other')
    expect(ask('live', true)).toBe(going)
    expect(ask(names[0]!)).toBe(answers[0])
    expect(ask('other')).toBe(otherAgain)
    const oldest = names.length - (ENDED_RUNS_KEPT - 2)
    expect(ask(names[oldest]!)).toBe(answers[oldest])
    expect(ask(names[oldest - 1]!)).not.toBe(answers[oldest - 1])
    await Promise.all([going, other, otherAgain, ...answers])
  })
})

describe('the questions of a Run through the port', () => {
  /** The question of the Run's ledger as the service posts it, its Run named `of`, and with no limits: no other transcript is read for it. */
  async function asked(of: RunSource): Promise<LedgerQuestion> {
    await service().read(PROJECT, { kind: 'run', run: RUN })
    const question = posted.find((message) => message.method === 'ledgerView')!.args[0] as LedgerQuestion
    return { ...question, limits: null, bindings: [], over: [], runs: question.runs.map((run) => ({ ...run, source: of })) }
  }
  const transcripts = (): string[] => opened.filter((path) => path.startsWith(projects() + sep) && path.endsWith('.jsonl'))

  it('readRun reads it and the ledger takes that answer; a read with no change opens no transcript; over lets the tail go', async () => {
    const { files } = toldIndex()
    const port = inThread(files)
    opened.length = 0
    await port.readRun(source(1), 'linux')
    expect(transcripts()).toContain(transcript(S1))
    const question = await asked(source(1))
    opened.length = 0
    const first = await port.ledgerView(question)
    expect(first.ledger.total.responses).toBeGreaterThan(0)
    expect(transcripts()).toEqual([])
    // Another read of the ledger: the cursors are kept, and no event told of a change.
    await port.readRun(source(2), 'linux')
    expect(transcripts()).toEqual([])
    // A read of a period the Run is not in tells that it is over: its next read, if it ever goes on again, starts over.
    await port.ledgerView({ ...question, scope: { kind: 'period', period: WEEK }, runs: [], over: ['journal-of-the-run'] })
    opened.length = 0
    await port.readRun(source(3), 'linux')
    expect(transcripts()).toContain(transcript(S1))
    files.close()
  })

  it('the ledger of more finished Runs than are kept opens no transcript of theirs again, nor does the next read of them', async () => {
    const { files } = toldIndex()
    const port = inThread(files)
    const question = await asked(source(1, false))
    const sources = Array.from({ length: ENDED_RUNS_KEPT + 6 }, (_, n) => ({ ...source(1, false), file: `journal-${n}` }))
    // Every Run of a question is read for its view, in the scope of a Run too, where no other transcript is.
    const many = { ...question, runs: sources.map((of) => ({ ...question.runs[0]!, source: of })) }
    for (const of of sources) await port.readRun(of, 'linux')
    // The ledger of another Run is answered in between.
    await port.readRun(source(1, false), 'linux')
    await port.ledgerView(question)
    opened.length = 0
    expect((await port.ledgerView(many)).ledger.total.responses).toBeGreaterThan(0)
    expect(transcripts()).toEqual([])
    for (const of of sources) await port.readRun(of, 'linux')
    await port.ledgerView(many)
    expect(transcripts()).toEqual([])
    // Another question answered, only the last ENDED_RUNS_KEPT are kept: the first ones are read again.
    await port.readRun(source(1, false), 'linux')
    await port.ledgerView(question)
    await port.readRun(sources[0]!, 'linux')
    expect(transcripts()).toContain(transcript(S1))
    files.close()
  })

  it('a period counts the live responses within it, and a week that ended before them counts none of them', async () => {
    const { files } = toldIndex()
    const port = inThread(files)
    const question = await asked(source(1))
    // A live Codex response of S1, seen now: inside WEEK, after the end of the week before it.
    const record: UsageRecord = {
      session: S1, subagent: null, id: 'resp_live_after_last_week', ts: NOW, model: 'gpt-5-codex', fast: false,
      input: 1200, output: 300, cacheRead: 0, write5m: 0, write1h: 0, compacted: false, limitsRefused: false,
    }
    const responses = async (period: Period, live: UsageRecord[]): Promise<number> =>
      (await port.ledgerView({ ...question, scope: { kind: 'period', period }, runs: [], live })).ledger.total.responses
    expect(await responses(WEEK, [record])).toBe((await responses(WEEK, [])) + 1)
    const lastWeek: Period = { kind: 'week', start: new Date(2026, 1, 23).toISOString() }
    expect(await responses(lastWeek, [record])).toBe(await responses(lastWeek, []))
    files.close()
  })
})
