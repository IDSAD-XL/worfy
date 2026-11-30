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
// - nothing in the data folder or the Claude home changes.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hasExited } from '../../src/main/agent/session/process'
import { projectDirName } from '../../src/main/claude-home/registry'
import { LiveUsage } from '../../src/main/usage/live'
import { LedgerService, type LedgerCanvasSession } from '../../src/main/usage/service'
import { assistantSessionDir } from '../../src/main/vendors/claude/assistant-session'
import { connectorCheckDir } from '../../src/main/vendors/claude/connector-check'
import type { CodexRuntime } from '../../src/main/vendors/codex/binary'
import type { CodexUsageRecord } from '../../src/main/vendors/codex/items'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { SessionHandle } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { UsageLedger } from '../../src/shared/assistant/budget'
import { formatJournalLine, makeRunId, type JournalEvent } from '../../src/shared/autopilot/journal'
import { ledgerViewSchema, type LedgerScope, type LedgerView } from '../../src/shared/ipc/ledger'
import { costOf } from '../../src/shared/usage/response.mjs'
import { estimateShare, REASONS, shareOf, type ShareEstimate } from '../../src/shared/usage/share-estimate.mjs'
import type { Period } from '../../src/shared/work-track/facts'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'
import { ledgerHome, LEDGER_ROOT, OTHER_RESPONSES, S1, S1_RESPONSES, S5, S5_RESPONSES } from './limits-ledger-fixture'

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

const limitsJson = (utilization: number) => JSON.stringify({ windows: { seven_day: { utilization, resetsAt: RESETS_AT, status: 'allowed', receivedAt: NOW, source: 'sdk' } } })

/** A Session of the Assistant with one heavy response: had it a transcript, usage.json would already count it. */
async function assistantTranscript(folder: string, id: string): Promise<void> {
  const usage = { input_tokens: 9_000, output_tokens: 9_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  const line = { type: 'assistant', sessionId: id, cwd: folder, timestamp: '2026-03-05T12:00:00.000Z', message: { id: `msg-${id}`, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'SECRET' }], usage } }
  await put(join(claude, 'projects', projectDirName(folder), `${id}.jsonl`), `${JSON.stringify(line)}\n`)
}

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-ledger-service-')))
  claude = await ledgerHome(base, 'claude')
  data = join(base, 'data')

  // The Run: one Wave of Ticket 05 sent to S1, over when the Journal says how much of the week it took.
  const head = { run: RUN, project: PROJECT, epic: 'shop' }
  const events = [
    { ...head, at: '2026-03-03T09:00:00.000Z', kind: 'run-started' },
    { ...head, at: '2026-03-03T09:00:00.000Z', kind: 'wave-started', wave: 1, tickets: ['05'], session: S1 },
    { ...head, at: '2026-03-03T10:00:00.000Z', kind: 'wave-finished', wave: 1, tickets: ['05'] },
    { ...head, at: '2026-03-03T10:00:00.000Z', kind: 'run-stopped', reason: 'tickets-done', actual: ACTUAL },
  ]
  await put(join(data, 'autopilot', `${RUN}.jsonl`), events.map((event) => formatJournalLine(event as JournalEvent)).join(''))
  await put(join(data, 'limits.json'), limitsJson(0.4))
  await put(join(data, 'assistant', 'usage.json'), JSON.stringify(ASSISTANT))

  // The Assistant's folders, and a «file» of another Project that cannot be read (a folder by that name).
  await assistantTranscript(assistantSessionDir(data), 'ffff0007-0000-4000-8000-000000000007')
  await assistantTranscript(connectorCheckDir(data), 'ffff0008-0000-4000-8000-000000000008')
  await mkdir(join(claude, 'projects', '-work-other-place', 'ffff0006-0000-4000-8000-000000000006.jsonl'), { recursive: true })
})

afterEach(() => removeTestTree(base))

function service(live = new LiveUsage(() => NOW)): LedgerService {
  return new LedgerService({
    env: { WORFY_CLAUDE_HOME: claude, WORFY_DATA_DIR: data },
    projectRoot: (projectId) => {
      if (projectId !== PROJECT) throw new Error(`no Project ${projectId}`)
      return LEDGER_ROOT
    },
    canvas: () => Promise.resolve(CANVAS),
    running: () => false,
    exclude: [assistantSessionDir(data), connectorCheckDir(data)],
    live,
    platform: 'linux',
    now: () => NOW,
  })
}

async function read(scope: LedgerScope, live?: LiveUsage): Promise<LedgerView> {
  return ledgerViewSchema.parse(await service(live).read(PROJECT, scope))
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
    expect([await snapshot(data), await snapshot(claude)]).toEqual(before)
  })
})
