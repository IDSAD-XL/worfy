// Which Attention item a scheduled run closes (worfy-polish ticket 344): the real ScheduledRuns over the real AttentionCore
// and its file, joined as src/main/schedules/app.ts joins them; the Session is a stand-in the test drives.
// - A run closes its own item only: an answer, an Error, the 2 hours and a restart that ends it Interrupted leave the item
//   of another run, of the day before or of the same day, and an item about the Schedule itself.
// - The item of a run that ended Needs you stays, whatever the runs after it do.
// - A run worfy continues after a restart waits for nobody: the item of its request closes, and its next request opens it.
// Every Project, Schedule and text is invented.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttentionCore } from '../../src/main/assistant/core/attention-core'
import { scheduleAttention, scheduleAttentionResolved } from '../../src/main/assistant/core/sources'
import { attentionFileStore, attentionPaths } from '../../src/main/assistant/core/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { ScheduledRuns, type RunSession } from '../../src/main/schedules/run'
import type { AgentEvent } from '../../src/shared/agent/events'
import type { Schedule, ScheduledRun } from '../../src/shared/schedules/schedule'
import { removeTestTree } from '../remove'

const PROJECT = 'shop-0001'
const SCHEDULE_ID = '0b5f2d1c-7a3e-4c8b-9d6f-1e2a3b4c5d6e'
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** 07:40 in Berlin on 4 December 2026. */
const MORNING = Date.UTC(2026, 11, 4, 6, 40)

const schedule = {
  id: SCHEDULE_ID,
  name: 'Nightly audit',
  projectId: PROJECT,
  vendor: 'claude',
  model: 'a-model',
  modelAlias: null,
  prompt: 'Audit.',
  rule: { timeZone: 'Europe/Berlin' },
  limits: 'global',
  slug: 'nightly-audit',
  handledUntil: MORNING,
  paused: null,
  consent: { fingerprint: 'f', acceptedAt: 0, from: { kind: 'form' } },
} as unknown as Schedule

class FakeSession implements RunSession {
  readonly nodeId = 'node-1'
  private listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  sessionId = (): string => 'session-1'
  observe = (listener: (sessionId: string, event: AgentEvent) => void): (() => void) => {
    this.listener = listener
    return () => (this.listener = null)
  }
  giveBack = (): Promise<void> => Promise.resolve()
  close = (): Promise<void> => Promise.resolve()
  interrupt = (): Promise<void> => Promise.resolve()
  emit(event: Record<string, unknown>): void {
    this.listener?.('session-1', { at: now, ...event } as unknown as AgentEvent)
  }
}

let scratch: string
let now: number
let departing: boolean
let core: AttentionCore
let runs: ScheduledRuns
let session: FakeSession
let lines: ScheduledRun[]

/** The core and the runs of a start of worfy: over the same files. */
function startWorfy(): void {
  departing = false
  core = new AttentionCore({ now: () => now, store: attentionFileStore(attentionPaths((id) => join(scratch, 'projects', id), scratch)), settings: () => ({ timeZone: 'Europe/Berlin' }), projects: () => [PROJECT] })
  const approval = { launch: { mode: () => 'off', environment: () => ({}), judge: () => Promise.reject(new Error('not asked')) }, close: () => Promise.resolve() } as unknown as ScheduleApproval
  runs = new ScheduledRuns({
    store: {
      get: () => schedule,
      history: () => [...lines].reverse(),
      putRun: (_id, line) => {
        const index = lines.findIndex((each) => each.id === line.id)
        if (index === -1) lines.push(line)
        else lines[index] = line
      },
      pause: () => schedule,
      dropConsent: () => schedule,
    },
    project: () => ({ name: 'shop', root: '/projects/shop' }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: () => true,
    mayStart: () => ({ ok: true }),
    worktrees: {
      isRepository: () => Promise.resolve(true),
      make: () => Promise.resolve({ path: '/projects/shop/.claude/worktrees/schedule-nightly-audit', branch: 'schedule/nightly-audit/x', base: 'abc123', offline: false }),
      removeIfClean: () => Promise.resolve(false),
    },
    worktreeInUse: () => Promise.resolve(null),
    sessionLiveIn: () => false,
    removeTemp: () => Promise.resolve(),
    approval: () => Promise.resolve(approval),
    startSession: () => Promise.resolve((session = new FakeSession())),
    attention: { raise: (item) => scheduleAttention(core, item), resolve: (...of) => scheduleAttentionResolved(core, ...of) },
    notify: () => undefined,
    now: () => now,
    departing: () => departing,
    log: () => undefined,
  })
}

const asks = (requestId: string, toolName = 'Bash'): void => session.emit({ type: 'permission_request', requestId, toolName, input: {}, parked: { since: now } })
const answered = (requestId: string): void => session.emit({ type: 'permission_resolved', requestId, decision: 'allow' })
const turnEnds = (over: Record<string, unknown> = {}): void => session.emit({ type: 'result', isError: false, error: null, interrupted: false, ...over })

/** The items about the Schedule, oldest first: what each says and whether it still waits. */
const items = (): [string, string][] => core.items(PROJECT).map((item) => [item.text.replace('Nightly audit needs you: ', ''), item.state])

/** A run that asked with `tool` and ended before an answer: Needs you, and its item waits. */
async function runLeftToThePerson(tool: string): Promise<void> {
  const { ended } = await runs.start(SCHEDULE_ID, 'scheduled', now)
  asks(`left-${tool}`, tool)
  turnEnds()
  expect((await ended).outcome).toEqual({ kind: 'needs-you', reason: `${tool} waited for your answer when the run ended` })
}
const LEFT: [string, string] = ['Write waited for your answer when the run ended', 'new']

/** worfy quits under the run, and starts again over the same files; answers the line it cut off. */
async function restart(): Promise<ScheduledRun> {
  departing = true
  session.emit({ type: 'state', state: 'closed', error: null })
  await vi.waitFor(() => expect(runs.running(SCHEDULE_ID)).toBe(false))
  now += 60_000
  startWorfy()
  return lines.at(-1)!
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worfy-344-'))
  now = MORNING
  lines = []
  startWorfy()
})

afterEach(() => {
  removeTestTree(scratch)
})

describe.each([
  ['of the day before', DAY],
  ['of the same day', HOUR],
])('a run after one %s that waits for a person', (_when, after) => {
  beforeEach(async () => {
    await runLeftToThePerson('Write')
    now += after
  })

  it('the person answers its request: its item closes, the one before stays', async () => {
    const { ended } = await runs.start(SCHEDULE_ID, 'scheduled', now)
    asks('r1')
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'new']])
    answered('r1')
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'closed']])
    turnEnds()
    expect((await ended).outcome).toEqual({ kind: 'done' })
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'closed']])
  })

  it('it ends in an Error or at the 2 hours, its request open: nobody is waited for, and its item closes', async () => {
    const failed = await runs.start(SCHEDULE_ID, 'scheduled', now)
    asks('r1')
    turnEnds({ isError: true, error: 'API Error: 500' })
    expect((await failed.ended).outcome?.kind).toBe('error')
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'closed']])
    now += DAY
    const long = await runs.start(SCHEDULE_ID, 'scheduled', now)
    asks('r2', 'WebFetch')
    await runs.timeOut(SCHEDULE_ID)
    expect((await long.ended).outcome?.kind).toBe('timed-out')
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'closed'], ['WebFetch waits for your answer', 'closed']])
  })

  it('a restart cut it off at its request and worfy does not continue it: Interrupted, and its item closes', async () => {
    await runs.start(SCHEDULE_ID, 'scheduled', now)
    asks('r1')
    const line = await restart()
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'new']])
    expect((await runs.afterRestart(SCHEDULE_ID, line, null)).line.outcome).toEqual({ kind: 'interrupted' })
    expect(items()).toEqual([LEFT, ['Bash waits for your answer', 'closed']])
  })

  it('it ends Needs you too: both wait, each with an item of its own', async () => {
    await runLeftToThePerson('Bash')
    expect(items()).toEqual([LEFT, ['Bash waited for your answer when the run ended', 'new']])
  })
})

it('a run worfy continues after a restart: the request of before waits for nobody, and the next one asks again', async () => {
  await runs.start(SCHEDULE_ID, 'scheduled', now)
  asks('r1')
  const line = await restart()
  session = new FakeSession()
  const { ended } = await runs.afterRestart(SCHEDULE_ID, line, () => Promise.resolve(session))
  expect(items()).toEqual([['Bash waits for your answer', 'closed']])
  // The same run on the same day: its one item, open again.
  asks('r2', 'Write')
  expect(items()).toEqual([['Write waits for your answer', 'new']])
  answered('r2')
  turnEnds()
  expect((await ended).outcome).toEqual({ kind: 'done' })
  expect(items()).toEqual([['Write waits for your answer', 'closed']])
})

it('a run that asked before midnight and after it has two items, and its answer closes both', async () => {
  now = Date.UTC(2026, 11, 4, 22, 50)
  await runs.start(SCHEDULE_ID, 'run now', now)
  asks('r1')
  now += 20 * 60_000
  asks('r2', 'Write')
  expect(items().map(([, state]) => state)).toEqual(['new', 'new'])
  answered('r1')
  answered('r2')
  expect(items().map(([, state]) => state)).toEqual(['closed', 'closed'])
  turnEnds()
})

it('an item about the Schedule itself is no run’s: an answer leaves it', async () => {
  runs.tell(SCHEDULE_ID, { kind: 'missed-long', count: 2 }, 'missed-1')
  await runs.start(SCHEDULE_ID, 'scheduled', now)
  asks('r1')
  answered('r1')
  expect(items()).toEqual([
    ['Nightly audit: Missed 2 runs in shop', 'new'],
    ['Bash waits for your answer', 'closed'],
  ])
  turnEnds()
})
