// The Limits ledger service (src/main/usage/service.ts, Epic worfy-limits-ledger ticket 07) on fixtures in temporary
// folders: the Claude home of the readers' tests (test/contract/limits-ledger-fixture.ts: Session S1 of the Project with
// its Subagent u1, S5 in a worktree, the other Projects' S2, S3, S4) as WORFY_CLAUDE_HOME, and a data folder
// (WORFY_DATA_DIR) with limits.json, the Assistant's usage.json and the Journal of one Run whose Wave sent Ticket
// shop/05 to S1. The answer passes the channel's schema (src/shared/ipc/ledger.ts):
// - a period: the slices with the Assistant's calls as their own role, the Orchestrator as a row of its Epic, the other
//   folders as one row; the cache losses by cause; k with its spread and the U it is counted from;
// - an Assistant wake's call counts at the time of its wake, as the Assistant's own screen counts it;
// - U below the minimum: no estimate, and the reason named;
// - a Run: the Journal's `actual` and «Not counted» (actual less the estimate);
// - a Ticket and a Session: their own responses only;
// - the transcripts of the Assistant's folders are not read, and a file of another folder that cannot be read is
//   counted as unreadable;
// - Codex: the live responses of a Session of the Project count as Vendor codex, those of another folder do not; a
//   Codex Session hands its responses on with its folder (CodexServerOptions.usage);
// - the Bindings of the Canvas: a Session bound to a Ticket by hand, with no Run, and the Subagents of a Wave run by
//   hand (their Ticket path in their task) are on that Ticket, with the rework round after a REJECTED verifier;
// - a Limits wait of a Run's Journal is the cause of a loss only in the conversations of that Run's Sessions;
// - a Run of another Vendor has no estimate and no «Not counted»; a Run with no `actual`, or one that counted only
//   some of its Waves, has its estimate and no «Not counted»; a Subagent begun in a Run's Wave answers on its Ticket
//   after the Run stopped (the Wave is its parent in Work track); a Codex Subagent bound by hand is on its Ticket;
// - a Run outside the period has its transcripts not read; the other folders are read from the window start;
// - the live Codex store keeps a response 8 days, counts a response noted twice once, and a Run's scope takes its
//   Sessions' live responses within the Run's time only;
// - the lines before a cache loss (ticket 11): k, a Session's last response and the start of the latest new Session;
// - nothing in the data folder or the Claude home changes.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { BindingSignalReader } from '../../src/main/claude-home/binding-signals'
import { projectDirName } from '../../src/main/claude-home/registry'
import { readRunTranscripts } from '../../src/main/flight-recorder/transcripts'
import { LiveUsage } from '../../src/main/usage/live'
import { ENDED_RUNS_KEPT, type RunReads } from '../../src/main/usage/run-reads'
import { canvasBindings, LedgerService, type LedgerCanvasSession, type LedgerServiceOptions } from '../../src/main/usage/service'
import { assistantSessionDir } from '../../src/main/storage/own-sessions'
import { connectorCheckDir } from '../../src/main/vendors/claude/connector-check'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import type { CodexUsageRecord } from '../../src/main/vendors/codex/items'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { HistoryPart } from '../../src/main/vendors/history'
import type { SessionHandle } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { UsageLedger } from '../../src/shared/assistant/budget'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import type { ManualBinding } from '../../src/shared/ipc/bindings'
import { ledgerCacheViewSchema, ledgerViewSchema, type LedgerScope, type LedgerView } from '../../src/shared/ipc/ledger'
import { newStartEstimate } from '../../src/shared/usage/cache-loss'
import type { TranscriptEntry } from '../../src/shared/transcript/parse'
import { costOf } from '../../src/shared/usage/response.mjs'
import { estimateShare, REASONS, shareOf, type ShareEstimate } from '../../src/shared/usage/share-estimate.mjs'
import type { Period } from '../../src/shared/work-track/facts'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { ledgerHome, LEDGER_ROOT, OTHER_RESPONSES, S1, S1_RESPONSES, S5, S5_RESPONSES } from './limits-ledger-fixture'

// The Run reader as it is, watched: a Run outside the period must not have its transcripts read.
vi.mock('../../src/main/flight-recorder/transcripts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/main/flight-recorder/transcripts')>()
  return { ...original, readRunTranscripts: vi.fn(original.readRunTranscripts) }
})

const PROJECT = 'shop-0a1b2c3d'
const NOW = Date.parse('2026-03-06T12:00:00.000Z')
/** A local midnight, as a Work track period starts (src/shared/work-track/facts.ts). */
const midnight = (day: number): string => new Date(2026, 2, day).toISOString()
const WEEK: Period = { kind: 'week', start: midnight(2) }
/** The 7-day window: it resets on 2026-03-09, so it began on 2026-03-02. */
const RESETS_AT = Date.parse('2026-03-09T00:00:00.000Z') / 1000
const RUN = makeRunId(new Date('2026-03-03T09:00:00.000Z'), 'aaaaaa')
const ACTUAL = { share: 0.1, waves: 1, counted: 1 }
const CANVAS: LedgerCanvasSession[] = [{ id: S5, title: 'Side quest', hidden: false, orchestrator: false }]

const tokens = (input: number, output: number) => ({ inputTokens: input, outputTokens: output, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 })
/** A wake at 23:59 local time whose call ended after midnight, and a conversation the next morning. */
const ASSISTANT: UsageLedger = {
  wakes: [{ id: 'w1', at: new Date(2026, 2, 4, 23, 59).getTime(), urgent: false }],
  calls: [
    { at: new Date(2026, 2, 5, 0, 5).getTime(), kind: 'wake', source: null, wakeId: 'w1', model: 'claude-opus-5-5', usage: tokens(100, 50), costUsd: 0.5 },
    { at: new Date(2026, 2, 5, 10, 0).getTime(), kind: 'conversation', source: null, wakeId: null, model: 'claude-opus-5-5', usage: tokens(10, 5), costUsd: 0.25 },
  ],
  otherCost: {},
  otherTotals: {},
}
const CALLS = ASSISTANT.calls.map(({ at, costUsd }) => ({ at, costUsd }))

let base: string
let claude: string
let data: string

async function put(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}

/** The Journal of a Run of the Project in Epic shop. */
async function journal(run: string, events: Record<string, unknown>[]): Promise<void> {
  const lines = events.map((event) => formatJournalLine({ run, project: PROJECT, epic: 'shop', ...event } as JournalEvent))
  await put(join(data, 'autopilot', `${run}.jsonl`), lines.join(''))
}

const limitsJson = (utilization: number) => JSON.stringify({ windows: { seven_day: { utilization, resetsAt: RESETS_AT, status: 'allowed', receivedAt: NOW, source: 'sdk' } } })

/** A Session of the Assistant with one heavy response: usage.json counts it already. */
async function assistantTranscript(folder: string, id: string): Promise<void> {
  const usage = { input_tokens: 9_000, output_tokens: 9_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const line = { type: 'assistant', sessionId: id, cwd: folder, timestamp: '2026-03-05T12:00:00.000Z', message: { id: `msg-${id}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage } }
  await put(join(claude, 'projects', projectDirName(folder), `${id}.jsonl`), `${JSON.stringify(line)}\n`)
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-ledger-service-')))
  claude = await ledgerHome(base, 'claude')
  data = join(base, 'data')

  vi.mocked(readRunTranscripts).mockClear()
  // The Run: one Wave of Ticket 05 sent to S1, over when the Journal says how much of the week it took.
  await journal(RUN, [
    { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
    { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
    { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
  ])
  await put(join(data, 'limits.json'), limitsJson(0.4))
  await put(join(data, 'assistant', 'usage.json'), JSON.stringify(ASSISTANT))

  // The Assistant's folders, and a «file» of another Project that cannot be read (a folder by that name).
  await assistantTranscript(assistantSessionDir(data), 'ffff0007-0000-4000-8000-000000000007')
  await assistantTranscript(connectorCheckDir(data), 'ffff0008-0000-4000-8000-000000000008')
  await mkdir(join(claude, 'projects', '-work-other-place', 'ffff0006-0000-4000-8000-000000000006.jsonl'), { recursive: true })
})

afterEach(() => removeTestTree(base))

/**
 * The Bindings of the Canvas as the app resolves them (canvasBindings): these stored ones, and the signals of the
 * Sessions' transcripts in the Project's own folder; no workflow model.
 */
function bindings(stored: readonly ManualBinding[] = []): LedgerServiceOptions['bindings'] {
  const reader = new BindingSignalReader()
  return canvasBindings({
    stored: () => stored,
    signals: async (root, sessionId) => {
      const path = join(claude, 'projects', projectDirName(root), `${sessionId}.jsonl`)
      return (await stat(path).catch(() => null)) === null ? null : reader.session(path)
    },
    workflow: () => Promise.resolve(undefined),
  })
}

function service(live = new LiveUsage(() => NOW), options: Partial<LedgerServiceOptions> = {}): LedgerService {
  return new LedgerService({
    env: { WORFY_CLAUDE_HOME: claude, WORFY_DATA_DIR: data },
    projectRoot: (projectId) => {
      if (projectId !== PROJECT) throw new Error(`no Project ${projectId}`)
      return LEDGER_ROOT
    },
    canvas: () => Promise.resolve(CANVAS),
    running: () => false,
    exclude: () => [assistantSessionDir(data), connectorCheckDir(data)],
    live,
    platform: 'linux',
    now: () => NOW,
    bindings: bindings(),
    ...options,
  })
}

async function read(scope: LedgerScope, live?: LiveUsage, options?: Partial<LedgerServiceOptions>): Promise<LedgerView> {
  return ledgerViewSchema.parse(await service(live, options).read(PROJECT, scope))
}

/** What the calibration should give from the fixture: every Claude response of this Machine in the window, and the Assistant's calls. */
function expectedEstimate(utilization: number): ShareEstimate {
  const estimate = estimateShare({ utilization, resetsAt: RESETS_AT, receivedAt: NOW, windowMinutes: 7 * 24 * 60, records: [...S1_RESPONSES, ...S5_RESPONSES, ...OTHER_RESPONSES], calls: CALLS })
  if (!estimate.estimate) throw new Error('the fixture should give an estimate')
  return estimate
}

const row = (rows: LedgerView['ledger']['roles'], key: string) => rows.find((item) => item.key === key)
const weightOf = (records: typeof S1_RESPONSES) => records.reduce((all, record) => all + costOf(record).cost, 0)
const S1_COUNTED = S1_RESPONSES.filter((record) => !record.limitsRefused)

describe('the ledger of a period', () => {
  // worfy-polish ticket 371: the Session of the Assistant's Chat keeps its transcript, and usage.json counts it.
  it("does not count the Assistant's own transcript twice when worfy's data folder lies in the Project", async () => {
    // In the paths of the fixture's Project, on every system.
    const own = `${LEDGER_ROOT}/worfy-data/assistant/session`
    const before = await read({ kind: 'period', period: WEEK })
    await assistantTranscript(own, 'ffff0009-0000-4000-8000-000000000009')
    const exclude = [assistantSessionDir(data), connectorCheckDir(data)]
    const after = await read({ kind: 'period', period: WEEK }, undefined, { exclude: () => [...exclude, own] })
    expect(after.ledger.total).toEqual(before.ledger.total)
    expect((await read({ kind: 'period', period: WEEK }, undefined, { exclude: () => exclude })).ledger.total.responses).toBe(before.ledger.total.responses + 1)
  })

  it('gives the slices with the Assistant as its own role, the cache losses by cause, and k with its spread and U', async () => {
    const view = await read({ kind: 'period', period: WEEK })
    const { ledger } = view

    // S1 and its Subagent (the refusal is no model call), S5, the Assistant's two calls, the other folders' three.
    expect(ledger.total.responses).toBe(S1_COUNTED.length + 1 + 2 + OTHER_RESPONSES.length)
    expect(row(ledger.roles, 'assistant')).toMatchObject({ label: 'Assistant', responses: 2, weight: 0.75 })
    expect(row(ledger.roles, 'implementer')).toMatchObject({ responses: 2 })
    expect(row(ledger.roles, 'orchestrator')).toMatchObject({ responses: 3 })
    expect(row(ledger.roles, 'session')).toMatchObject({ responses: 1 })
    expect(row(ledger.tickets, 'shop/05')).toMatchObject({ responses: 2 })
    expect(row(ledger.tickets, 'orchestrator:shop')).toMatchObject({ label: 'Orchestrator · shop', responses: 3 })
    expect(row(ledger.epics, 'other-projects')).toMatchObject({ label: 'Other Projects on this Machine', responses: OTHER_RESPONSES.length })

    // The compaction made S1's first response after it write its context again.
    expect(view.cacheLosses.total).toMatchObject({ losses: 1, tokens: 2000 })
    expect(view.cacheLosses.byCause.find((item) => item.cause === 'compaction')).toMatchObject({ losses: 1, tokens: 2000 })
    expect(view.cacheLosses.byCause.map((item) => item.cause)).toEqual(['compaction', 'model-switch', 'limits-wait', 'idle', 'tools-changed', 'unknown'])

    // k = U / W over every Claude response of this Machine in the window: the Assistant's folders are not read, and
    // the «file» that is a folder is one unreadable.
    const expected = expectedEstimate(0.4)
    expect(view.calibration).toMatchObject({ estimate: true, utilization: 0.4, since: Date.parse('2026-03-02T00:00:00.000Z'), until: NOW, unreadable: 1 })
    if (!view.calibration.estimate) throw new Error('an estimate was expected')
    expect(view.calibration.weight).toBeCloseTo(expected.weight, 12)
    expect(view.calibration.k).toBeCloseTo(expected.k, 12)
    expect(view.calibration.low).toBeCloseTo(expected.low, 12)
    expect(view.calibration.high).toBeCloseTo(expected.high, 12)
    expect(view.calibration.low).toBeLessThan(view.calibration.k)
    expect(view.calibration.high).toBeGreaterThan(view.calibration.k)
    const share = shareOf(expected, ledger.total.weight)!
    expect(view.share!.share).toBeCloseTo(share.share, 12)
    expect(view.run).toBeNull()
    expect(JSON.stringify(view)).not.toMatch(/SECRET|other-place|\/work\/other/u)
  })

  it('counts a call of an Assistant wake at the time of its wake, as the Assistant counts it', async () => {
    const wakeDay = await read({ kind: 'period', period: { kind: 'day', start: midnight(4) } })
    expect(row(wakeDay.ledger.roles, 'assistant')).toMatchObject({ responses: 1, weight: 0.5 })
    const nextDay = await read({ kind: 'period', period: { kind: 'day', start: midnight(5) } })
    expect(row(nextDay.ledger.roles, 'assistant')).toMatchObject({ responses: 1, weight: 0.25 })
  })

  it('gives no estimate below the minimum share of the window, and names the reason', async () => {
    await put(join(data, 'limits.json'), limitsJson(0.03))
    const view = await read({ kind: 'period', period: WEEK })
    expect(view.calibration).toMatchObject({ estimate: false, reason: 'below-minimum', why: REASONS['below-minimum'], utilization: 0.03 })
    expect(view.share).toBeNull()
    // The tokens are there all the same.
    expect(view.ledger.total.tokens).toBeGreaterThan(0)
  })

  it('gives no estimate without limits.json', async () => {
    await rm(join(data, 'limits.json'))
    const view = await read({ kind: 'period', period: WEEK })
    expect(view.calibration).toMatchObject({ estimate: false, reason: 'no-window', why: REASONS['no-window'] })
  })
})

// worfy-accounts ticket 07: the window is one per Vendor account. A Project on the first account and one on the account
// "Work" (a made-up id) share the Machine's two Claude Code folders: each Project's share is of its own account's window,
// over the other Sessions of its account's folder only, and the Assistant's calls count only in the first account's.
describe('the window of the Project Vendor account', () => {
  const WORK = 'work0000example'
  const ON_WORK = 'side-0a1b2c3d'
  const WORK_SESSION = 'abab0009-0000-4000-8000-000000000009'
  let workFolder: string

  beforeEach(async () => {
    workFolder = join(base, 'claude-work')
    const usage = { input_tokens: 500, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const line = { type: 'assistant', sessionId: WORK_SESSION, cwd: '/work/fourth', timestamp: '2026-03-04T09:00:00.000Z', message: { id: 'msg-work-1', model: 'claude-opus-5-5', role: 'assistant', content: [], usage } }
    await put(join(workFolder, 'projects', '-work-fourth', `${WORK_SESSION}.jsonl`), `${JSON.stringify(line)}\n`)
    await put(join(data, `limits-${WORK}.json`), limitsJson(0.6))
  })

  const twoAccounts = (): Partial<LedgerServiceOptions> => ({
    projectRoot: (projectId) => {
      if (projectId !== PROJECT && projectId !== ON_WORK) throw new Error(`no Project ${projectId}`)
      return LEDGER_ROOT
    },
    account: (projectId) => (projectId === ON_WORK ? WORK : 'claude-first'),
    homes: () => Promise.resolve([{ folder: claude, account: null }, { folder: workFolder, account: WORK }]),
  })
  const readOf = async (projectId: string): Promise<LedgerView> => ledgerViewSchema.parse(await service(undefined, twoAccounts()).read(projectId, { kind: 'period', period: WEEK }))

  it('a Project on the first account: limits.json, the first folder\'s other Sessions and the Assistant', async () => {
    const view = await readOf(PROJECT)
    expect(view.calibration).toMatchObject({ estimate: true, utilization: 0.4 })
    expect(row(view.ledger.epics, 'other-projects')).toMatchObject({ responses: OTHER_RESPONSES.length })
    expect(row(view.ledger.roles, 'assistant')).toMatchObject({ responses: 2 })
  })

  it('a Project on Work: its own Limits file, the Work folder\'s other Sessions only, and no Assistant', async () => {
    const view = await readOf(ON_WORK)
    expect(view.calibration).toMatchObject({ utilization: 0.6 })
    expect(row(view.ledger.epics, 'other-projects')).toMatchObject({ responses: 1 })
    expect(row(view.ledger.roles, 'assistant')).toBeUndefined()
    expect(JSON.stringify(view)).not.toMatch(/fourth/u)
  })

  // worfy-polish ticket 455: a Project moved from the first account to Work inside the window has its own transcripts in
  // both folders; the percent of a window is one account's, so only the responses of that account's folder weigh in it.
  describe('of a Project that moved from one account to the other', () => {
    const MOVED = 'cdcd0010-0000-4000-8000-000000000010'
    /** Its one response on Work: 700 in, 300 out. */
    const own = { ...S5_RESPONSES[0]!, session: MOVED, id: 'msg-moved', input: 700, output: 300 }
    const onWork = { ...own, id: 'msg-work-1', input: 500, output: 200 }

    beforeEach(() => put(join(workFolder, 'projects', projectDirName(LEDGER_ROOT), `${MOVED}.jsonl`), transcriptLine(MOVED, '2026-03-05T09:00:00.000Z', response('msg-moved', { input: 700, output: 300 }))))

    it("the weight of Work's window is that of Work's folder; the ledger still counts the work on both accounts", async () => {
      const view = await readOf(ON_WORK)
      expect(view.calibration).toMatchObject({ estimate: true, utilization: 0.6 })
      expect(view.calibration.weight).toBeCloseTo(weightOf([own, onWork]), 12)
      expect(view.ledger.total.responses).toBe(S1_COUNTED.length + S5_RESPONSES.length + 2)
      expect(view.ledger.sessions.map((each) => each.key)).toEqual(expect.arrayContaining([S1, S5, MOVED]))
      // The share of the Project's row weighs all of it at Work's k.
      if (!view.calibration.estimate) throw new Error('an estimate was expected')
      expect(view.share!.share).toBeCloseTo(view.calibration.k * view.ledger.total.weight, 12)
    })

    it("the weight of the first account's window leaves the work on Work out", async () => {
      const view = await readOf(PROJECT)
      expect(view.calibration.weight).toBeCloseTo(expectedEstimate(0.4).weight, 12)
      expect(view.ledger.sessions.map((each) => each.key)).toContain(MOVED)
    })

    it("the lines before a cache loss take that weight too, and find a Session of the other account's folder", async () => {
      const cache = async (projectId: string, session: string) => ledgerCacheViewSchema.parse(await service(undefined, twoAccounts()).cache(projectId, session))
      const view = await cache(ON_WORK, S1)
      expect(view.calibration.weight).toBeCloseTo(weightOf([own, onWork]), 12)
      expect(view.last).toMatchObject({ at: Date.parse('2026-03-03T09:50:05.000Z') })
      expect((await cache(PROJECT, MOVED)).last).toMatchObject({ at: Date.parse('2026-03-05T09:00:00.000Z') })
    })

    it('the lines before a cache loss are read from the start of the window, not over the last seven days', async () => {
      // The window began on 2026-03-02, seven days before now is 2026-02-27: both Sessions answered in between.
      const LONG = 'cdcd0011-0000-4000-8000-000000000011'
      const GONE = 'cdcd0012-0000-4000-8000-000000000012'
      const file = (session: string) => join(workFolder, 'projects', projectDirName(LEDGER_ROOT), `${session}.jsonl`)
      await put(file(LONG), transcriptLine(LONG, '2026-02-28T09:00:00.000Z', response('msg-long-1', { input: 3, write: 9000 })) + transcriptLine(LONG, '2026-03-05T10:00:00.000Z', response('msg-long-2', { input: 5, write: 400 })))
      await put(file(GONE), transcriptLine(GONE, '2026-02-28T10:00:00.000Z', response('msg-gone', { input: 3, write: 800 })))
      const cache = async (session: string) => ledgerCacheViewSchema.parse(await service(undefined, twoAccounts()).cache(ON_WORK, session))
      expect((await cache(GONE)).last).toBeNull()
      const { last, newStart } = await cache(LONG)
      expect(last).toMatchObject({ at: Date.parse('2026-03-05T10:00:00.000Z') })
      // The latest Session of the window by its first response there: this one.
      expect(newStart).toMatchObject({ tokens: 5 + 400 })
    })
  })
})

describe('the ledger of a Run, a Ticket and a Session', () => {
  it('a Run: its responses, the Journal\'s actual and «Not counted» — the actual less the estimate', async () => {
    const view = await read({ kind: 'run', run: RUN })
    expect(view.ledger.total.responses).toBe(S1_COUNTED.length)
    expect(view.ledger.total.weight).toBeCloseTo(weightOf(S1_COUNTED), 12)
    expect(row(view.ledger.roles, 'assistant')).toBeUndefined()
    const estimate = shareOf(expectedEstimate(0.4), weightOf(S1_COUNTED))!
    expect(view.run!.actual).toEqual(ACTUAL)
    expect(view.run!.estimate!.share).toBeCloseTo(estimate.share, 12)
    expect(view.run!.notCounted).toBeCloseTo(ACTUAL.share - estimate.share, 12)
    expect(view.period).toEqual({ start: Date.parse('2026-03-03T09:00:00.000Z'), end: Date.parse('2026-03-03T10:00:00.000Z') + 1 })
  })

  it('a Run read once is read again when its Journal grows: the second read has the actual and the end of run-stopped', async () => {
    const s = service()
    const begun = [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ]
    await journal(RUN, begun)
    const first = ledgerViewSchema.parse(await s.read(PROJECT, { kind: 'run', run: RUN }))
    expect(first.run!.actual).toBeNull()
    // The same Run goes on: its Wave finishes and it stops with the share it took; the file is longer.
    await journal(RUN, [
      ...begun,
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    const second = ledgerViewSchema.parse(await s.read(PROJECT, { kind: 'run', run: RUN }))
    expect(second.run!.actual).toEqual(ACTUAL)
    expect(second.period.end).toBe(Date.parse('2026-03-03T10:00:00.000Z') + 1)
  })

  it('a Run the Project has no Journal of fails', async () => {
    await expect(service().read(PROJECT, { kind: 'run', run: makeRunId(new Date('2026-03-01T00:00:00.000Z'), 'bbbbbb') })).rejects.toThrow('has no Run')
  })

  it('a Ticket: the responses placed on it, with no Assistant, Orchestrator or other folder', async () => {
    const view = await read({ kind: 'ticket', ticket: 'shop/05', period: WEEK })
    expect(view.ledger.total.responses).toBe(2)
    expect(view.ledger.roles.map((item) => item.key)).toEqual(['implementer'])
    expect(view.cacheLosses.total.losses).toBe(0)
    expect(view.calibration.estimate).toBe(true)
  })

  it('a Session: its responses only', async () => {
    const view = await read({ kind: 'session', session: S5, period: WEEK })
    expect(view.ledger.total.responses).toBe(1)
    expect(view.ledger.sessions.map((item) => item.key)).toEqual([S5])
  })
})

describe('the live Codex responses', () => {
  const codexRecord = (session: string, id: string): CodexUsageRecord => ({
    vendor: 'codex',
    session,
    subagent: null,
    id,
    ts: Date.parse('2026-03-05T09:00:00.000Z'),
    model: 'gpt-5.5-codex',
    fast: false,
    input: 100,
    output: 20,
    cacheRead: 300,
    write5m: 0,
    write1h: 0,
    compacted: false,
    limitsRefused: false,
  })

  it('count as Vendor codex for a Session of the Project or its worktree, with tokens and no weight; another folder\'s do not', async () => {
    const live = new LiveUsage(() => NOW)
    live.note(codexRecord('thr_1', 'thr_1:420'), `${LEDGER_ROOT}/.claude/worktrees/07`)
    live.note(codexRecord('thr_2', 'thr_2:420'), '/work/other/place')
    const view = await read({ kind: 'period', period: WEEK }, live)
    expect(row(view.ledger.vendors, 'codex')).toMatchObject({ label: 'Codex', responses: 1, tokens: 420, weight: 0 })
  })

  it('come from a Codex Session with its folder (CodexServerOptions.usage)', async () => {
    const cwd = await realpath(await mkdtemp(join(base, 'codex-')))
    const got: { record: CodexUsageRecord; cwd: string }[] = []
    const children: ChildProcess[] = []
    const runtime: CodexRuntime = { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch }
    const part = codexSessions(() =>
      Promise.resolve({
        runtime,
        appPath: join(import.meta.dirname, '..', '..'),
        clientVersion: '9.9.9',
        env: { ...process.env, WORFY_CODEX_SCRIPT: 'usage-turn', WORFY_CODEX_LOG: join(cwd, 'codex.log') },
        spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
          const child = spawn(scriptNode(), [...args], options)
          children.push(child)
          return child
        },
        log: () => undefined,
        usage: (record: CodexUsageRecord, folder: string) => got.push({ record, cwd: folder }),
      }),
    )
    let handle: SessionHandle | undefined
    try {
      handle = await part.resume('thr_fake_1', {
        cwd,
        settings: DEFAULT_SETTINGS,
        unattended: false,
        orchestrator: false,
        permissions: { ask: () => Promise.resolve(null), askQuestions: () => Promise.resolve({ outcome: 'cancelled' }) },
        refused: () => undefined,
        stderr: () => undefined,
        spawned: () => undefined,
      })
      const events: AgentEvent[] = []
      void (async () => {
        try {
          for await (const event of handle.events) events.push(event)
        } catch {
          // The process ended; the test looks at what came.
        }
      })()
      await handle.send({ text: 'Say hello', attachments: [] })
      const deadline = Date.now() + ms(10_000)
      while (!events.some((event) => event.type === 'result')) {
        if (Date.now() > deadline) throw new Error(`no result in time: ${JSON.stringify(events)}`)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    } finally {
      handle?.close()
      for (const child of children) {
        if (child.pid === undefined || hasExited(child)) continue
        const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
        child.kill('SIGKILL')
        await exited
      }
    }
    // The turn's two responses of the thread and the one of its Subagent (test/fixtures/codex-scripts/usage-turn.jsonl).
    expect(got.map((each) => [each.record.id, each.record.subagent, each.cwd])).toEqual([
      ['thr_fake_1:41360', null, cwd],
      ['thr_sub_1:5030', 'thr_sub_1', cwd],
      ['thr_fake_1:82440', null, cwd],
    ])
  })
})

/** A line of a Claude Code transcript of the Project. */
const transcriptLine = (session: string, at: string, rest: Record<string, unknown>, cwd = LEDGER_ROOT): string => `${JSON.stringify({ sessionId: session, cwd, timestamp: at, isSidechain: false, ...rest })}\n`
/** A model response with its usage; `content` is its text or tool calls. */
const response = (id: string, usage: { input: number; output?: number; read?: number; write?: number }, content: unknown[] = [{ type: 'text', text: 'SECRET' }]) => ({
  type: 'assistant',
  message: {
    type: 'message',
    role: 'assistant',
    id,
    model: 'claude-opus-5-5',
    content,
    usage: { input_tokens: usage.input, output_tokens: usage.output ?? 1, cache_read_input_tokens: usage.read ?? 0, cache_creation_input_tokens: usage.write ?? 0 },
  },
})
const userText = (text: string) => ({ type: 'user', message: { role: 'user', content: text } })
const transcriptFile = (session: string, folder = LEDGER_ROOT) => join(claude, 'projects', projectDirName(folder), `${session}.jsonl`)

describe('the Bindings of the Canvas outside a Run', () => {
  const S6 = 'ffff0006-0000-4000-8000-000000000016'
  const TASK = 'Ticket: .scratch/shop/issues/07-seven.md SECRET-TASK'
  const WORKTREE = `${LEDGER_ROOT}/.claude/worktrees/07`

  /** A Subagent of S6 started with the Ticket path in its task. */
  const agentCall = (tool: string, name: string, type: string, background: boolean) => ({ type: 'tool_use', id: tool, name: 'Agent', input: { name, description: `${name} SECRET`, subagent_type: type, prompt: TASK, ...(background ? { run_in_background: true } : {}) } })
  const completed = (tool: string, agentId: string, type: string) => ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: [{ type: 'text', text: 'SECRET-REPORT' }] }] },
    toolUseResult: { status: 'completed', agentId, agentType: type, description: 'SECRET', content: [{ type: 'text', text: 'SECRET-REPORT' }], prompt: TASK },
  })
  async function subagent(agentId: string, lines: [string, Record<string, unknown>][]): Promise<void> {
    const text = lines.map(([at, rest]) => transcriptLine(S6, at, { ...rest, isSidechain: true, agentId }, WORKTREE)).join('')
    await put(join(claude, 'projects', projectDirName(LEDGER_ROOT), S6, 'subagents', `agent-${agentId}.jsonl`), text)
  }

  /**
   * A Wave of Ticket shop/07 run by hand in Session S6 on 2026-03-05, in no Run: the implementer h1, the verifier h2
   * that ends REJECTED, the implementer h3 of the rework round; each Subagent's task holds the Ticket's path.
   */
  async function handWave(): Promise<void> {
    const main: [string, Record<string, unknown>][] = [
      ['2026-03-05T10:00:00.000Z', userText('SECRET run ticket 07 by hand')],
      ['2026-03-05T10:00:05.000Z', response('msg_s6a', { input: 10 }, [agentCall('toolu_h1', 'impl-07', 'worfy:implementer', false)])],
      ['2026-03-05T10:20:00.000Z', completed('toolu_h1', 'h1', 'worfy:implementer')],
      ['2026-03-05T10:20:10.000Z', response('msg_s6b', { input: 10 }, [agentCall('toolu_h2', 'verify-07', 'worfy:verifier', true)])],
      [
        '2026-03-05T10:20:11.000Z',
        {
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_h2', content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: h2' }] }] },
          toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'h2', description: 'SECRET', prompt: TASK },
        },
      ],
      ['2026-03-05T10:40:00.000Z', userText('<task-notification>\n<task-id>h2</task-id>\n<tool-use-id>toolu_h2</tool-use-id>\n<status>completed</status>\n<summary>Agent "SECRET" completed</summary>\n<result>REJECTED: SECRET-REASON</result>\n</task-notification>')],
      ['2026-03-05T10:41:00.000Z', response('msg_s6c', { input: 10 }, [agentCall('toolu_h3', 'impl-07', 'worfy:implementer', false)])],
      ['2026-03-05T11:00:00.000Z', completed('toolu_h3', 'h3', 'worfy:implementer')],
      ['2026-03-05T11:00:05.000Z', response('msg_s6d', { input: 10 })],
    ]
    await put(transcriptFile(S6), main.map(([at, rest]) => transcriptLine(S6, at, rest)).join(''))
    await subagent('h1', [
      ['2026-03-05T10:00:06.000Z', userText(TASK)],
      ['2026-03-05T10:19:50.000Z', response('msg_h1', { input: 20 })],
    ])
    await subagent('h2', [
      ['2026-03-05T10:20:12.000Z', userText(TASK)],
      ['2026-03-05T10:39:58.000Z', response('msg_h2', { input: 30 }, [{ type: 'text', text: 'REJECTED: SECRET-REASON' }])],
    ])
    await subagent('h3', [
      ['2026-03-05T10:41:06.000Z', userText(TASK)],
      ['2026-03-05T10:59:50.000Z', response('msg_h3', { input: 40 })],
    ])
  }

  it('a Session bound to a Ticket on the Canvas has its responses on that Ticket', async () => {
    const stored: ManualBinding[] = [{ sessionId: S5, agentId: null, target: { kind: 'ticket', epic: 'shop', num: 5 } }]
    const view = await read({ kind: 'ticket', ticket: 'shop/05', period: WEEK }, undefined, { bindings: bindings(stored) })
    // The Run's two responses of the implementer, and S5's.
    expect(view.ledger.total.responses).toBe(3)
    expect(row(view.ledger.roles, 'session')).toMatchObject({ responses: 1 })
    expect(view.ledger.sessions.map((item) => item.key).sort()).toEqual([S1, S5].sort())
  })

  it('the Subagents of a Wave run by hand are on its Ticket, the implementer after a REJECTED verifier in the rework round', async () => {
    await handWave()
    const view = await read({ kind: 'ticket', ticket: 'shop/07', period: WEEK })
    expect(view.ledger.total.responses).toBe(3)
    expect(row(view.ledger.roles, 'implementer')).toMatchObject({ responses: 2 })
    expect(row(view.ledger.roles, 'verifier')).toMatchObject({ responses: 1 })
    expect(row(view.ledger.rounds, 'first')).toMatchObject({ responses: 1 })
    expect(row(view.ledger.rounds, 'rework:rejected')).toMatchObject({ responses: 1 })
    // The Session that sent them is on no Ticket: its task names none.
    const period = await read({ kind: 'period', period: WEEK })
    expect(row(period.ledger.tickets, 'shop/07')).toMatchObject({ responses: 3 })
  })

  it('without the Bindings the hand Wave is on no Ticket', async () => {
    await handWave()
    const view = await read({ kind: 'ticket', ticket: 'shop/07', period: WEEK }, undefined, { bindings: undefined })
    expect(view.ledger.total.responses).toBe(0)
  })
})

describe('the Waves of a Run in Work track', () => {
  it('make a Subagent of the Wave Session, begun in the Wave, answer on its Ticket after the Run stopped', async () => {
    // The Run stops at 09:30; u1, launched by S1 at 09:00 in the Wave of Ticket 05, answers again at 09:49. The Run
    // places only its first response; Work track places the second by its parent, the Wave.
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T09:30:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T09:30:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    const view = await read({ kind: 'ticket', ticket: 'shop/05', period: WEEK })
    expect(view.ledger.total.responses).toBe(2)
    expect(row(view.ledger.roles, 'implementer')).toMatchObject({ responses: 2 })
  })
})

describe('a Subagent bound by hand with no transcript of its own', () => {
  it('is on its Ticket: a Codex Subagent the user bound', async () => {
    const store = new LiveUsage(() => NOW)
    const record: CodexUsageRecord = { vendor: 'codex', session: 'thr_1', subagent: 'thr_sub_1', id: 'thr_sub_1:1', ts: Date.parse('2026-03-05T09:00:00.000Z'), model: 'gpt-5.5-codex', fast: false, input: 100, output: 20, cacheRead: 300, write5m: 0, write1h: 0, compacted: false, limitsRefused: false }
    store.note(record, LEDGER_ROOT)
    const stored = [{ sessionId: 'thr_1', agentId: 'thr_sub_1', target: { kind: 'ticket', epic: 'shop', num: 5 } }] as ManualBinding[]
    const view = await read({ kind: 'ticket', ticket: 'shop/05', period: WEEK }, store, { bindings: bindings(stored) })
    // The Run's two responses of u1, and the Codex Subagent's.
    expect(view.ledger.total.responses).toBe(3)
    expect(row(view.ledger.vendors, 'codex')).toMatchObject({ responses: 1 })
  })
})

describe('a Limits wait of a Run', () => {
  const S7 = 'ffff0007-0000-4000-8000-000000000017'

  beforeEach(async () => {
    // The Run waited for the Limits from 09:51 to 09:57.
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T09:51:00.000Z', kind: 'limits-hit', window: 'seven_day', resetsAt: null },
      { at: '2026-03-03T09:57:00.000Z', kind: 'resumed' },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    // S1 writes its context again after the wait; S7, a Session of no Run, after a pause over the same minutes.
    await appendFile(transcriptFile(S1), transcriptLine(S1, '2026-03-03T09:58:00.000Z', response('msg_05', { input: 3, write: 3000 })))
    await put(
      transcriptFile(S7),
      [transcriptLine(S7, '2026-03-03T09:50:30.000Z', response('msg_71', { input: 3, write: 1000 })), transcriptLine(S7, '2026-03-03T09:58:30.000Z', response('msg_72', { input: 3, write: 1100 }))].join(''),
    )
  })

  const cause = (view: LedgerView, name: string) => view.cacheLosses.byCause.find((item) => item.cause === name)!.losses

  it('is the cause of a loss of the Run\'s conversation, and not of a Session outside the Run', async () => {
    const view = await read({ kind: 'period', period: WEEK })
    expect(cause(view, 'limits-wait')).toBe(1)
    expect(cause(view, 'idle')).toBe(1)
    expect(cause(view, 'compaction')).toBe(1)
    const s7 = await read({ kind: 'session', session: S7, period: WEEK })
    expect(cause(s7, 'idle')).toBe(1)
    expect(cause(s7, 'limits-wait')).toBe(0)
    const run = await read({ kind: 'run', run: RUN })
    expect(cause(run, 'limits-wait')).toBe(1)
  })
})

// worfy-polish ticket 455: only the first response of a conversation is no loss, not the first one of a period.
describe('the first response of a period in a conversation begun before it', () => {
  const S8 = 'ffff0008-0000-4000-8000-000000000018'
  const at = (day: number, hour: number, minute = 0): string => new Date(2026, 2, day, hour, minute).toISOString()
  const DAY: Period = { kind: 'day', start: midnight(5) }
  const cause = (view: LedgerView, name: string) => view.cacheLosses.byCause.find((item) => item.cause === name)!.losses
  const inSubagent = (id: string, time: string, write: number) => transcriptLine(S8, time, { ...response(id, { input: 3, write }), isSidechain: true, agentId: 'u8' })

  it('is a loss when it wrote the context again, and the response before it goes into no total', async () => {
    await put(transcriptFile(S8), transcriptLine(S8, at(4, 22), response('msg_81', { input: 3, write: 5000 })) + transcriptLine(S8, at(5, 9), response('msg_82', { input: 3, write: 5100 })))
    await put(join(dirname(transcriptFile(S8)), S8, 'subagents', 'agent-u8.jsonl'), inSubagent('msg_u81', at(4, 23, 58), 700) + inSubagent('msg_u82', at(5, 0, 1), 800))
    for (const scope of [{ kind: 'period', period: DAY }, { kind: 'session', session: S8, period: DAY }] as const) {
      const view = await read(scope)
      expect(view.cacheLosses.total).toMatchObject({ losses: 2, tokens: 5100 + 800 })
      // Eleven hours for the Session; three minutes, within the life of the cache, for its Subagent.
      expect([cause(view, 'idle'), cause(view, 'unknown')]).toEqual([1, 1])
      expect(row(view.ledger.sessions, S8)).toMatchObject({ responses: 2 })
    }
    // The day before has the first response of each conversation, and no loss.
    const before = await read({ kind: 'session', session: S8, period: { kind: 'day', start: midnight(4) } })
    expect(before.cacheLosses.total.losses).toBe(0)
    expect(row(before.ledger.sessions, S8)).toMatchObject({ responses: 2 })
  })

  it('is a loss of a Codex Session seen live too', async () => {
    const live = new LiveUsage(() => NOW)
    const seen = (id: string, time: string, write5m: number): CodexUsageRecord => ({ vendor: 'codex', session: 'thr_8', subagent: null, id, ts: Date.parse(time), model: 'gpt-5.5-codex', fast: false, input: 1, output: 1, cacheRead: 0, write5m, write1h: 0, compacted: false, limitsRefused: false })
    for (const record of [seen('x1', at(4, 22), 50), seen('x2', at(5, 9), 60)]) live.note(record, LEDGER_ROOT)
    expect((await read({ kind: 'session', session: 'thr_8', period: DAY }, live)).cacheLosses.total).toMatchObject({ losses: 1, tokens: 60, cost: 0 })
  })

  it('is a loss of a Run when its Wave went to a Session that had worked before the Run', async () => {
    await journal(RUN, [
      { at: '2026-03-04T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-04T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S8 },
      { at: '2026-03-04T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-04T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    await put(transcriptFile(S8), transcriptLine(S8, '2026-03-04T06:00:00.000Z', response('msg_81', { input: 3, write: 5000 })) + transcriptLine(S8, '2026-03-04T09:05:00.000Z', response('msg_82', { input: 3, write: 5100 })))
    const view = await read({ kind: 'run', run: RUN })
    expect(view.cacheLosses.total).toMatchObject({ losses: 1, tokens: 5100 })
    expect(cause(view, 'idle')).toBe(1)
    expect(view.ledger.total.responses).toBe(1)
  })

  it('a response between the start of the Run and the Wave its Session got is judged by, and is not in the sum of the Run', async () => {
    // The person worked in S8 by hand while the first Wave ran in S1; then the second Wave went to S8.
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-started', wave: 2, tickets: ['06'], session: S8 },
      { at: '2026-03-03T11:00:00.000Z', kind: 'wave-finished', wave: 2, tickets: ['06'] },
      { at: '2026-03-03T11:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: { ...ACTUAL, waves: 2, counted: 2 } },
    ])
    await put(transcriptFile(S8), transcriptLine(S8, '2026-03-03T09:20:00.000Z', response('msg_81', { input: 3, write: 5000 })) + transcriptLine(S8, '2026-03-03T10:05:00.000Z', response('msg_82', { input: 3, write: 5100 })))
    const view = await read({ kind: 'run', run: RUN })
    expect(row(view.ledger.sessions, S8)).toMatchObject({ responses: 1 })
    expect(view.ledger.total.responses).toBe(S1_COUNTED.length + 1)
    // The loss of the Wave's first response is still found by it.
    expect(cause(view, 'idle')).toBe(1)
  })
})

describe('the estimate of a Run', () => {
  it('is none, nor «Not counted», for a Run of Codex', async () => {
    const codexRun = makeRunId(new Date('2026-03-04T09:00:00.000Z'), 'cccccc')
    const actual = { share: 0.08, waves: 1, counted: 1 }
    await journal(codexRun, [
      { at: '2026-03-04T09:00:00.000Z', kind: 'run-started', vendor: 'codex' },
      { at: '2026-03-04T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['06'], session: 'thr_run_1' },
      { at: '2026-03-04T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['06'] },
      { at: '2026-03-04T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual },
    ])
    const view = await read({ kind: 'run', run: codexRun })
    expect(view.run).toEqual({ actual, estimate: null, notCounted: null })
  })

  it('is there for a Claude Run with no run-stopped line, with no «Not counted»', async () => {
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
    ])
    const view = await read({ kind: 'run', run: RUN })
    const estimate = shareOf(expectedEstimate(0.4), weightOf(S1_COUNTED))!
    expect(view.run!.actual).toBeNull()
    expect(view.run!.estimate!.share).toBeCloseTo(estimate.share, 12)
    expect(view.run!.notCounted).toBeNull()
  })

  it('has its estimate and no «Not counted» for a Run whose actual counted only some of its Waves', async () => {
    const actual = { share: 0.1, waves: 2, counted: 1 }
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T09:30:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
      { at: '2026-03-03T09:30:00.000Z', kind: 'wave-started', wave: 2, tickets: ['05'], session: S1 },
      { at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 2, tickets: ['05'] },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual },
    ])
    const view = await read({ kind: 'run', run: RUN })
    const estimate = shareOf(expectedEstimate(0.4), weightOf(S1_COUNTED))!
    expect(view.run!.actual).toEqual(actual)
    expect(view.run!.estimate!.share).toBeCloseTo(estimate.share, 12)
    expect(view.run!.notCounted).toBeNull()
    expect(view.ledger.total.responses).toBe(S1_COUNTED.length)
  })
})

// worfy-polish ticket 449: the ledger keeps a Run that is over, but not a failed read of its Codex threads.
describe('a Run on Codex whose threads Codex did not give', () => {
  const entry = (timestamp: string, event: TranscriptEntry['event']): TranscriptEntry => ({ timestamp, sidechain: false, event })
  const runs = ['cccccc', 'dddddd'].map((id, index) => ({ run: makeRunId(new Date(`2026-03-04T0${8 + index}:00:00.000Z`), id), thread: `thr_${index + 1}`, hour: `0${8 + index}`, ticket: `0${6 + index}` }))
  const [first, second] = runs as [(typeof runs)[0], (typeof runs)[0]]

  /** Codex that gives the thread of each Run and of its Subagent `<thread>_sub`, but for those in `failing`. */
  function flakyCodex() {
    const failing = new Set<string>()
    const asked: string[] = []
    const history: HistoryPart = {
      list: async () => [],
      read: async (id) => {
        asked.push(id)
        if (failing.has(id)) throw new Error('codex app-server did not answer in 30 s')
        const { hour, ticket } = runs.find(({ thread }) => id.startsWith(thread))!
        if (id.endsWith('_sub')) return [entry(`2026-03-04T${hour}:10:00.000Z`, { type: 'notice', kind: 'user', text: `Ticket ${ticket}` })]
        return [
          entry(`2026-03-04T${hour}:00:01.000Z`, { type: 'notice', kind: 'user', text: 'Run the Wave' }),
          entry(`2026-03-04T${hour}:10:00.000Z`, { type: 'subagent', phase: 'started', taskId: `${id}_sub`, toolUseId: 'call-1', description: `impl-${ticket}`, subagentType: null, status: null, summary: null }),
          entry(`2026-03-04T${hour}:30:00.000Z`, { type: 'subagent', phase: 'finished', taskId: `${id}_sub`, toolUseId: 'call-2', description: null, subagentType: null, status: 'completed', summary: null, result: 'Done' }),
        ]
      },
    }
    return { failing, asked, history }
  }

  /** The ledger's service over that Codex, each Run's Subagent with one live response. */
  async function withRuns() {
    let now = NOW
    const store = new LiveUsage(() => NOW)
    for (const { run, thread, hour, ticket } of runs) {
      await journal(run, [
        { at: `2026-03-04T${hour}:00:00.000Z`, kind: 'run-started', vendor: 'codex' },
        { at: `2026-03-04T${hour}:00:00.000Z`, kind: 'wave-started', wave: 1, tickets: [ticket], session: thread },
        { at: `2026-03-04T${hour}:50:00.000Z`, kind: 'wave-finished', wave: 1, tickets: [ticket] },
        { at: `2026-03-04T${hour}:50:00.000Z`, kind: 'run-stopped', reason: 'tickets-done' },
      ])
      store.note({ vendor: 'codex', session: thread, subagent: `${thread}_sub`, id: `${thread}:1`, ts: Date.parse(`2026-03-04T${hour}:20:00.000Z`), model: 'gpt-5.5-codex', fast: false, input: 100, output: 20, cacheRead: 300, write5m: 0, write1h: 0, compacted: false, limitsRefused: false }, LEDGER_ROOT)
    }
    const codex = flakyCodex()
    const ledger = service(store, { codex: () => codex.history, now: () => now })
    /** Reads the ledger `later` ms after the last read: a minute, the pause between two tries of a thread, by default. */
    const read = async (scope: LedgerScope, later = 60_000) => {
      now += later
      codex.asked.length = 0
      const view = await ledger.read(PROJECT, scope)
      return { asked: [...codex.asked], implementer: row(view.ledger.roles, 'implementer')?.responses ?? 0 }
    }
    return { ...codex, read }
  }

  it('is read again by the next read of the ledger, then kept', async () => {
    const { failing, read } = await withRuns()
    const scope: LedgerScope = { kind: 'run', run: first.run }
    failing.add(first.thread)
    expect(await read(scope)).toEqual({ asked: [first.thread], implementer: 0 })
    // Still not given: asked for once, and the Run stays as it was read.
    expect(await read(scope)).toEqual({ asked: [first.thread], implementer: 0 })
    failing.clear()
    expect((await read(scope)).implementer).toBe(1)
    expect(await read(scope)).toEqual({ asked: [], implementer: 1 })
  })

  it('asks for the thread of a Subagent again too', async () => {
    const { failing, read } = await withRuns()
    const scope: LedgerScope = { kind: 'run', run: first.run }
    failing.add(`${first.thread}_sub`)
    await read(scope)
    expect((await read(scope)).asked).toEqual([`${first.thread}_sub`])
    failing.clear()
    expect((await read(scope)).asked).toContain(`${first.thread}_sub`)
    expect((await read(scope)).asked).toEqual([])
  })

  it('costs a read of a period one try while Codex still fails, the next one another Run, and all of them once it answers', async () => {
    const { failing, read } = await withRuns()
    const scope: LedgerScope = { kind: 'period', period: WEEK }
    for (const { thread } of runs) failing.add(thread)
    const before = await read(scope)
    expect(before.asked.sort()).toEqual([first.thread, second.thread])
    const tries = [await read(scope), await read(scope)]
    expect(tries.map(({ asked }) => asked.length)).toEqual([1, 1])
    expect(tries.flatMap(({ asked }) => asked).sort()).toEqual([first.thread, second.thread])
    failing.clear()
    // Both Runs' Subagents are implementers now, beside the Claude ones of the fixture.
    expect((await read(scope)).implementer).toBe(before.implementer + 2)
    expect((await read(scope)).asked).toEqual([])
  })

  it('is left alone for a minute, and one try in vain ends those of the other Runs for a minute', async () => {
    const { failing, read } = await withRuns()
    const scope: LedgerScope = { kind: 'period', period: WEEK }
    for (const { thread } of runs) failing.add(thread)
    await read(scope)
    expect((await read(scope, 59_999)).asked).toEqual([])
    const [tried] = (await read(scope, 1)).asked
    expect((await read(scope, 30_000)).asked).toEqual([])
    const { asked } = await read(scope, 30_000)
    expect(asked).toHaveLength(1)
    expect(asked).not.toEqual([tried])
  })

  it('is asked for by one of two reads at a time', async () => {
    const { failing, history, read } = await withRuns()
    failing.add(first.thread)
    failing.add(second.thread)
    await read({ kind: 'period', period: WEEK })
    const whole = history.read
    let answer = (): void => {}
    // The first try hangs until the other read of the ledger is over.
    const started = new Promise<void>((begun) => {
      history.read = async (id, root) => {
        history.read = whole
        await new Promise<void>((done) => {
          answer = done
          begun()
        })
        return whole(id, root)
      }
    })
    const hanging = read({ kind: 'run', run: first.run })
    await started
    expect((await read({ kind: 'run', run: second.run }, 0)).asked).toEqual([])
    answer()
    expect((await hanging).asked).toEqual([first.thread])
  })

  it('that never answers keeps no other thread of its own Run from being asked for', async () => {
    const { failing, read } = await withRuns()
    // A Run of two Waves, each in a thread of its own; the first Wave's never answers.
    const run = makeRunId(new Date('2026-03-04T08:00:00.000Z'), 'eeeeee')
    await journal(run, [
      { at: '2026-03-04T08:00:00.000Z', kind: 'run-started', vendor: 'codex' },
      ...runs.flatMap(({ thread, hour, ticket }, index): { at: string; [key: string]: unknown }[] => [
        { at: `2026-03-04T${hour}:00:00.000Z`, kind: 'wave-started', wave: index + 1, tickets: [ticket], session: thread },
        { at: `2026-03-04T${hour}:50:00.000Z`, kind: 'wave-finished', wave: index + 1, tickets: [ticket] },
      ]),
      { at: '2026-03-04T09:50:00.000Z', kind: 'run-stopped', reason: 'tickets-done' },
    ])
    const scope: LedgerScope = { kind: 'run', run }
    for (const { thread } of runs) failing.add(thread)
    expect(await read(scope)).toEqual({ asked: [first.thread, second.thread], implementer: 0 })
    failing.delete(second.thread)
    expect(await read(scope)).toEqual({ asked: [first.thread], implementer: 0 })
    const again = await read(scope)
    expect(again.asked[0]).toBe(second.thread)
    expect(again.implementer).toBe(1)
  })

  it('is no thread at all when the spawn of a Subagent failed: the id of the call is never asked for', async () => {
    const { failing, history, read } = await withRuns()
    const whole = history.read
    // What Codex's history gives of a spawn that failed (src/main/vendors/codex/history.ts): the call's id as the Subagent's.
    const failed = { type: 'subagent', taskId: 'call-9', toolUseId: 'call-9', description: null, subagentType: null } as const
    history.read = async (id, root) => [
      ...(await whole(id, root)),
      ...(id === first.thread
        ? [
            entry('2026-03-04T08:40:00.000Z', { ...failed, phase: 'started', status: null, summary: null }),
            entry('2026-03-04T08:41:00.000Z', { ...failed, phase: 'finished', status: 'failed', summary: 'no free thread' }),
          ]
        : []),
    ]
    failing.add('call-9')
    const scope: LedgerScope = { kind: 'run', run: first.run }
    expect(await read(scope)).toEqual({ asked: [first.thread, `${first.thread}_sub`], implementer: 1 })
    expect(await read(scope)).toEqual({ asked: [], implementer: 1 })
  })
})

describe('what a period reads', () => {
  it('reads no transcript of a Run outside the period', async () => {
    const old = makeRunId(new Date('2026-02-10T09:00:00.000Z'), 'dddddd')
    await journal(old, [
      { at: '2026-02-10T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-02-10T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['01'], session: 'ffff0009-0000-4000-8000-000000000019' },
      { at: '2026-02-10T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['01'] },
      { at: '2026-02-10T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done' },
    ])
    await read({ kind: 'period', period: WEEK })
    const read1 = vi.mocked(readRunTranscripts).mock.calls.map(([input]) => input.startedAt)
    expect(read1).toEqual(['2026-03-03T09:00:00.000Z'])
  })

  it('reads no transcript of an older Run with no run-stopped while a newer Run of its Epic goes on', async () => {
    // Run A broke off on March 5th without run-stopped; Run B of the same Epic began on March 6th and is the one going on.
    const a = makeRunId(new Date('2026-03-05T12:00:00.000Z'), 'eeeeee')
    const b = makeRunId(new Date('2026-03-06T09:00:00.000Z'), 'ffffff')
    await journal(a, [
      { at: '2026-03-05T12:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-05T12:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['02'], session: S5 },
    ])
    await journal(b, [
      { at: '2026-03-06T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-06T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['03'], session: S1 },
    ])
    await read({ kind: 'period', period: { kind: 'day', start: midnight(6) } }, undefined, { running: () => true })
    const started = vi.mocked(readRunTranscripts).mock.calls.map(([input]) => input.startedAt)
    expect(started).toContain('2026-03-06T09:00:00.000Z')
    expect(started).not.toContain('2026-03-05T12:00:00.000Z')
  })

  it('reads the other folders from the window start: the period\'s row has none of them from before it', async () => {
    // A response of another Project on March 1st, in the month but before the window began (March 2nd).
    const early = 'ffff000a-0000-4000-8000-00000000001a'
    await put(transcriptFile(early, '/work/other/place'), transcriptLine(early, '2026-03-01T12:00:00.000Z', response('msg_early', { input: 5 }), '/work/other/place'))
    const view = await read({ kind: 'period', period: { kind: 'month', start: midnight(1) } })
    expect(row(view.ledger.epics, 'other-projects')).toMatchObject({ responses: OTHER_RESPONSES.length })
  })
})

describe('the live Codex store', () => {
  const live = (session: string, id: string, at: string): CodexUsageRecord => ({
    vendor: 'codex',
    session,
    subagent: null,
    id,
    ts: Date.parse(at),
    model: 'gpt-5.5-codex',
    fast: false,
    input: 100,
    output: 20,
    cacheRead: 300,
    write5m: 0,
    write1h: 0,
    compacted: false,
    limitsRefused: false,
  })

  it('keeps a response 8 days: the 7-day window and a day of margin', () => {
    const DAY = 24 * 60 * 60_000
    const first = Date.parse('2026-03-01T00:00:00.000Z')
    let now = first
    const store = new LiveUsage(() => now)
    store.note(live('thr_1', 'thr_1:1', '2026-03-01T00:00:00.000Z'), LEDGER_ROOT)
    // Seven and a half days on, the first response is still there.
    now = first + 7.5 * DAY
    store.note(live('thr_1', 'thr_1:2', new Date(now).toISOString()), LEDGER_ROOT)
    expect(store.of(LEDGER_ROOT, 'linux').map((record) => record.id)).toEqual(['thr_1:1', 'thr_1:2'])
    // Past eight days it is let go when the next one comes.
    now = first + 8 * DAY + 60_000
    store.note(live('thr_1', 'thr_1:3', new Date(now).toISOString()), LEDGER_ROOT)
    expect(store.of(LEDGER_ROOT, 'linux').map((record) => record.id)).toEqual(['thr_1:2', 'thr_1:3'])
  })

  it('counts a response noted twice once', async () => {
    const store = new LiveUsage(() => NOW)
    store.note(live('thr_1', 'thr_1:420', '2026-03-05T09:00:00.000Z'), LEDGER_ROOT)
    store.note(live('thr_1', 'thr_1:420', '2026-03-05T09:00:00.000Z'), LEDGER_ROOT)
    const view = await read({ kind: 'period', period: WEEK }, store)
    expect(row(view.ledger.vendors, 'codex')).toMatchObject({ responses: 1, tokens: 420 })
  })

  it('gives a Run the live responses of its Sessions within its time only', async () => {
    const store = new LiveUsage(() => NOW)
    store.note(live(S1, 'live:in', '2026-03-03T09:30:00.000Z'), LEDGER_ROOT)
    store.note(live(S1, 'live:after', '2026-03-03T11:00:00.000Z'), LEDGER_ROOT)
    store.note(live(S5, 'live:other', '2026-03-03T09:30:00.000Z'), LEDGER_ROOT)
    const view = await read({ kind: 'run', run: RUN }, store)
    expect(row(view.ledger.vendors, 'codex')).toMatchObject({ responses: 1 })
    expect(view.ledger.total.responses).toBe(S1_COUNTED.length + 1)
  })
})

describe('what the ledger writes', () => {
  /** Every file under a folder with its size, modification time and a hash of its contents. */
  async function snapshot(root: string): Promise<string[]> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true })
    const lines = await Promise.all(
      entries.map(async (entry) => {
        const path = join(entry.parentPath, entry.name)
        if (!entry.isFile()) return `${path} (folder)`
        const info = await stat(path)
        const hash = createHash('sha256')
          .update(await readFile(path))
          .digest('hex')
        return `${path} ${info.size} ${info.mtimeMs} ${hash}`
      }),
    )
    return lines.sort()
  }

  it('is nothing: the data folder and the Claude home are as they were', async () => {
    // A usage.json that does not parse is not set aside either: that is its owner's to do.
    await put(join(data, 'assistant', 'usage.json'), '{ not json')
    const before = [await snapshot(data), await snapshot(claude)]
    const ledger = service()
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    await ledger.read(PROJECT, { kind: 'ticket', ticket: 'shop/05', period: WEEK })
    await ledger.cache(PROJECT, S1)
    expect([await snapshot(data), await snapshot(claude)]).toEqual(before)
  })
})

// worfy-limits-ledger ticket 11: the lines before a cache loss read k, the Session's last response — when it was, on
// which model, what its cache lives and what context it sent — and what a new Session starts with: the first response
// of the Orchestrator's latest Session, else of the Project's latest Session.
describe('what the lines before a cache loss read', () => {
  const S1_LAST = Date.parse('2026-03-03T09:50:05.000Z')

  it('gives k, the Session`s last response with the lifetime of its last write, and the start of the latest Session', async () => {
    const view = ledgerCacheViewSchema.parse(await service().cache(PROJECT, S1))
    const expected = expectedEstimate(0.4)
    expect(view.calibration).toMatchObject({ estimate: true, utilization: 0.4, unreadable: 1 })
    if (!view.calibration.estimate) throw new Error('an estimate was expected')
    expect(view.calibration.k).toBeCloseTo(expected.k, 12)
    // msg_04 read its context from the cache; the last write before it (msg_02) was a 5-minute one.
    expect(view.last).toEqual({ at: S1_LAST, model: 'claude-opus-5-5', lifetime: '5m', context: 3 + 2400 })
    // No Orchestrator on the Canvas: the Project's latest Session, S5 in its worktree.
    expect(view.newStart).toEqual({ ...newStartEstimate(S5_RESPONSES), orchestrator: false })
    expect(JSON.stringify(view)).not.toMatch(/SECRET|other-place|\/work\/other/u)
  })

  it('takes the start of the Orchestrator`s latest Session before any other, and a Subagent`s response is never the last', async () => {
    const canvas: LedgerCanvasSession[] = [{ id: S1, title: 'Orchestrator', hidden: false, orchestrator: true }, ...CANVAS]
    // The Subagent u1 answers after S1's own last response (msg_04): that answer is u1's cache, never S1's last one.
    const subagent = join(claude, 'projects', projectDirName(LEDGER_ROOT), S1, 'subagents', 'agent-u1.jsonl')
    await appendFile(subagent, transcriptLine(S1, '2026-03-03T09:55:00.000Z', { ...response('msg_u3', { input: 4, read: 9000 }), isSidechain: true, agentId: 'u1' }, `${LEDGER_ROOT}/.claude/worktrees/05`))
    const view = ledgerCacheViewSchema.parse(await service(undefined, { canvas: () => Promise.resolve(canvas) }).cache(PROJECT, S1))
    expect(view.newStart).toEqual({ ...newStartEstimate(S1_RESPONSES.filter((record) => record.subagent === null)), orchestrator: true })
    expect(view.last).toEqual({ at: S1_LAST, model: 'claude-opus-5-5', lifetime: '5m', context: 3 + 2400 })
  })

  it('a Session with no response has no last one; without a window k is missing and the Project`s last week is read', async () => {
    await rm(join(data, 'limits.json'))
    const view = ledgerCacheViewSchema.parse(await service(undefined, { now: () => Date.parse('2026-03-08T12:00:00.000Z') }).cache(PROJECT, 'no-such-session'))
    expect(view.last).toBeNull()
    expect(view.calibration).toMatchObject({ estimate: false, reason: 'no-window' })
    expect(view.newStart).toEqual({ ...newStartEstimate(S5_RESPONSES), orchestrator: false })
  })
})

// worfy-polish ticket 192: the renderer asks for the ledger every two minutes, and a read went over every transcript.
describe('the cost of a read', () => {
  it('two reads of one scope at once share one pass, and so do two reads of the lines before a cache loss', async () => {
    const canvas = vi.fn(() => Promise.resolve(CANVAS))
    const ledger = service(undefined, { canvas })
    const scope: LedgerScope = { kind: 'period', period: WEEK }
    const [one, two] = await Promise.all([ledger.read(PROJECT, scope), ledger.read(PROJECT, scope)])
    expect(two).toBe(one)
    expect(canvas).toHaveBeenCalledTimes(1)
    // Another scope at the same time is a pass of its own; a read after the first one is over reads again.
    const [again] = await Promise.all([ledger.read(PROJECT, scope), ledger.read(PROJECT, { kind: 'session', session: S5, period: WEEK })])
    expect(again).not.toBe(one)
    expect(again).toEqual(one)
    expect(canvas).toHaveBeenCalledTimes(3)
    const [first, second] = await Promise.all([ledger.cache(PROJECT, S1), ledger.cache(PROJECT, S1)])
    expect(second).toBe(first)
    expect(canvas).toHaveBeenCalledTimes(4)
  })

  it('a live Run is tailed: the read after the first parses only the lines appended to its transcript', async () => {
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ])
    const ledger = service(undefined, { running: () => true })
    const before = await ledger.read(PROJECT, { kind: 'run', run: RUN })
    await appendFile(transcriptFile(S1), transcriptLine(S1, '2026-03-03T09:58:00.000Z', response('msg_new', { input: 1 })))
    const after = await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(after.ledger.total.responses).toBe(before.ledger.total.responses + 1)
    // One pass over the Run per read of the ledger, whatever number of questions the read asks (run-reads.ts).
    const options = vi.mocked(readRunTranscripts).mock.calls.map(([, given]) => given!)
    expect(options).toHaveLength(2)
    expect(options[1]!.readLines).toBe(options[0]!.readLines)
    expect(options[1]!.parses).toBe(options[0]!.parses)
    expect(options[1]!.parses!.last.get(transcriptFile(S1))).toEqual({ from: 'cursor', lines: 1 })
  })

  // Carried over from the tests review of #2477 (worfy-polish ticket 193).
  it('a pass that failed is let go too: the next read of the scope reads again', async () => {
    let calls = 0
    const ledger = service(undefined, {
      projectRoot: () => {
        if (++calls === 1) throw new Error('the store is not ready')
        return LEDGER_ROOT
      },
    })
    const scope: LedgerScope = { kind: 'period', period: WEEK }
    await expect(ledger.read(PROJECT, scope)).rejects.toThrow('the store is not ready')
    await expect(ledger.cache(PROJECT, S1)).resolves.toMatchObject({ projectId: PROJECT })
    calls = 0
    await expect(ledger.cache(PROJECT, S1)).rejects.toThrow('the store is not ready')
    expect((await ledger.read(PROJECT, scope)).ledger.total.responses).toBeGreaterThan(0)
    expect((await ledger.cache(PROJECT, S1)).projectId).toBe(PROJECT)
  })

  it('what the tail of a live Run kept is let go when its read fails and when the Run stops, and kept while it goes on', async () => {
    const started = [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ]
    await journal(RUN, started)
    const ledger = service(undefined, { running: () => true })
    const reads = (ledger as unknown as { runReads: RunReads }).runReads
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(reads.tailed).toBe(1)
    // A line appended: with no file changed the transcripts are not read again (worfy-perf ticket 10).
    await appendFile(transcriptFile(S1), transcriptLine(S1, '2026-03-03T09:58:00.000Z', response('msg_new', { input: 1 })))
    vi.mocked(readRunTranscripts).mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }))
    await expect(ledger.read(PROJECT, { kind: 'run', run: RUN })).rejects.toMatchObject({ code: 'EIO' })
    expect(reads.tailed).toBe(0)
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    const options = vi.mocked(readRunTranscripts).mock.calls.map(([, given]) => given!)
    // The read after the failure starts over with a tail of its own.
    expect(options.at(-1)!.readLines).not.toBe(options[0]!.readLines)
    expect(reads.tailed).toBe(1)
    // A period the Run is not in: no read reaches it, and what was kept of it stays for the Run's next read, which reads
    // on from where the last one stopped (worfy-polish ticket 193, review of #2482).
    await ledger.read(PROJECT, { kind: 'period', period: { kind: 'week', start: midnight(23) } })
    expect(reads.tailed).toBe(1)
    await appendFile(transcriptFile(S1), transcriptLine(S1, '2026-03-03T09:59:00.000Z', response('msg_newer', { input: 1 })))
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    const kept = vi.mocked(readRunTranscripts).mock.calls.map(([, given]) => given!)
    expect(kept.at(-1)!.readLines).toBe(kept.at(-2)!.readLines)
    // The Run stops: the read of its Journal lets the tail go, even by a read of a period the Run is not in; the Run
    // is then read whole once and kept.
    await journal(RUN, [...started, { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL }])
    await ledger.read(PROJECT, { kind: 'period', period: { kind: 'week', start: midnight(23) } })
    expect(reads.tailed).toBe(0)
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(reads.tailed).toBe(0)
    expect(vi.mocked(readRunTranscripts).mock.calls.at(-1)![1]!.readLines).toBeUndefined()
  })

  it('a Run that stops is read whole once, in the first read after it and in none later', async () => {
    const started = [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ]
    await journal(RUN, started)
    const ledger = service(undefined, { running: () => true })
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    await journal(RUN, [...started, { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL }])
    vi.mocked(readRunTranscripts).mockClear()
    const first = await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(vi.mocked(readRunTranscripts).mock.calls).toHaveLength(1)
    expect((await ledger.read(PROJECT, { kind: 'run', run: RUN })).ledger).toEqual(first.ledger)
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(vi.mocked(readRunTranscripts).mock.calls).toHaveLength(1)
  })

  it('each Run of a period with more finished Runs than are kept is read once, by two reads of the period together', async () => {
    const count = ENDED_RUNS_KEPT + 6
    for (let n = 0; n < count; n++) {
      await journal(makeRunId(new Date('2026-03-03T09:00:00.000Z'), (0xb00000 + n).toString(16)), [
        { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
        { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'] },
        { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
      ])
    }
    const ledger = service()
    const reads = () => vi.mocked(readRunTranscripts).mock.calls.length
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    const first = reads()
    expect(first).toBeGreaterThanOrEqual(count)
    // The Journals of the suite's own Runs are read once each too.
    expect(new Set(vi.mocked(readRunTranscripts).mock.calls.map(([run]) => run)).size).toBe(first)
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(reads()).toBe(first)
    // A question about one Run lets the oldest of them go: the next read of the period reads those again, once each.
    await ledger.read(PROJECT, { kind: 'run', run: RUN })
    expect(reads()).toBe(first)
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(reads()).toBe(first + (first - ENDED_RUNS_KEPT))
  })

  it('a read of a Run that is over and that failed is not kept: the next one reads it', async () => {
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
      { at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
    ])
    const ledger = service()
    vi.mocked(readRunTranscripts).mockRejectedValueOnce(Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }))
    await expect(ledger.read(PROJECT, { kind: 'run', run: RUN })).rejects.toMatchObject({ code: 'EIO' })
    expect((await ledger.read(PROJECT, { kind: 'run', run: RUN })).ledger.total.responses).toBeGreaterThan(0)
  })

  it('a live Run whose Journal was deleted keeps no tail', async () => {
    await journal(RUN, [
      { at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
      { at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    ])
    const ledger = service(undefined, { running: () => true })
    const reads = (ledger as unknown as { runReads: RunReads }).runReads
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(reads.tailed).toBe(1)
    await rm(join(data, 'autopilot', `${RUN}.jsonl`))
    await ledger.read(PROJECT, { kind: 'period', period: WEEK })
    expect(reads.tailed).toBe(0)
  })
})
