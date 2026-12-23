// What a scheduled run does with work and words that outlive its first turn (worfy-polish ticket 316; ADR-0118, item 8;
// ADR-0029), over the real Layout store, Session registry, Node Sessions and Vendor drivers on the fake agents:
// - live background tasks (Claude Code; Codex tells worfy of none) hold the run past its `result`, until the turn their
//   end starts, or until no turn comes; a task that never ends runs into the limit of 2 hours;
// - an Interrupt of a person gives them the Session at once, on both Vendors, and the next date is free;
// - a message a person wrote is answered in the Session, which is theirs from then on: attended, before the message goes.
// The worktree and the policy are stand-ins; the outcome's own rules: test/unit/schedule-run-outcome.test.ts.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { FakeReleases } from '../../src/main/agent/fake-releases'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { canvasRunSessions, ScheduledRuns, type RunStarted } from '../../src/main/schedules/run'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import type { Schedule, ScheduledRun } from '../../src/shared/schedules/schedule'
import type { VendorId } from '../../src/shared/vendors/vendor'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const AGENT_SCRIPTS = join(REPO, 'test', 'fixtures', 'agent-scripts')
const PROJECT = 'demo-00000316'
const SCHEDULE_ID = '3160c2d4-1f3b-4a5c-8d7e-9f0a1b2c3d4e'
const WAIT_MS = ms(10_000)
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const PROMPT = 'Audit the dependencies.'
const WORDS = 'Also check the changelog.'

let scratch: string
let worktree: string
let registry: SessionRegistry | null = null
const children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sch316-')))
  worktree = join(scratch, 'repo', '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  registry?.closeAll()
  registry = null
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

const scheduleOf = (vendor: VendorId): Schedule => ({
  id: SCHEDULE_ID,
  name: 'Nightly audit',
  projectId: PROJECT,
  vendor,
  model: vendor === 'claude' ? 'claude-opus-5-5' : 'gpt-5.5-codex',
  modelAlias: null,
  prompt: PROMPT,
  rule: { freq: 'DAILY', interval: 1, byDay: [], byMonthDay: [], byHour: [7], byMinute: [40], count: null, until: null, start: '2026-12-01T07:40', timeZone: 'Europe/Berlin' } as unknown as Schedule['rule'],
  limits: 'global',
  slug: 'audit',
  handledUntil: 0,
  paused: null,
  consent: { fingerprint: 'f', acceptedAt: 0, from: { kind: 'form' } },
})

/** The background script up to the end of its first turn: two live tasks, and the wait for `tasks`. */
const backgroundTurn = (): string[] => {
  const lines = readFileSync(join(AGENT_SCRIPTS, 'autopilot-background.jsonl'), 'utf8').split(/\r?\n/u)
  return lines.slice(0, lines.findIndex((line) => line.includes('wait_release')) + 1)
}

/** A run of `vendor` on `script` under way; `lines` in place of a script of the fixtures. */
async function startRun(vendor: VendorId, script: string, { lines, tasksGraceMs }: { lines?: readonly string[]; tasksGraceMs?: number } = {}) {
  const scriptsDir = lines === undefined ? AGENT_SCRIPTS : join(scratch, 'agent-scripts')
  if (lines !== undefined) {
    mkdirSync(scriptsDir)
    writeFileSync(join(scriptsDir, `${script}.jsonl`), `${lines.join('\n')}\n`)
  }
  const calls: FakeCall[] = []
  const releases = new FakeReleases()
  const log = join(scratch, 'codex.log')
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir, script, record: (call) => calls.push(call), releases }))
  const codex = codexSessions(() =>
    Promise.resolve({
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script, WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }),
  )
  const sessions = new SessionRegistry({ sessionsOf: (each) => (each === 'claude' ? claude : codex) })
  registry = sessions
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const settings = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
  const nodes = new NodeSessions({
    layout,
    projectPath: () => join(scratch, 'repo'),
    registry: sessions,
    settings,
    claude: () => Promise.resolve({ live: [], history: [] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: () => undefined,
  })
  const events: AgentEvent[] = []
  sessions.observe((_id, event) => events.push(event))
  const removed: string[] = []
  let policyClosed = false
  const approval: ScheduleApproval = {
    runTemp: '/nowhere/run-temp',
    launch: { mode: () => 'off', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'deny', rule: 'off', hint: null, targets: [] }) },
    judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
    close: () => {
      policyClosed = true
      return Promise.resolve()
    },
  }
  const schedule = scheduleOf(vendor)
  const runs = new ScheduledRuns({
    store: { get: () => schedule, putRun: () => undefined, pause: () => schedule, dropConsent: () => schedule },
    project: () => ({ name: 'demo', root: join(scratch, 'repo') }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: () => true,
    mayStart: () => ({ ok: true }),
    worktrees: {
      isRepository: () => Promise.resolve(true),
      make: () => Promise.resolve({ path: worktree, branch: 'schedule/audit/2026-12-04-0740', base: 'abc', offline: false }),
      removeIfClean: (_root, made) => {
        removed.push(made.path)
        return Promise.resolve(true)
      },
    },
    approval: () => Promise.resolve(approval),
    startSession: canvasRunSessions(nodes),
    attention: { raise: () => undefined, resolve: () => undefined },
    notify: () => undefined,
    now: () => PLANNED,
    log: () => undefined,
    ...(tasksGraceMs === undefined ? {} : { tasksGraceMs }),
  })
  const started: RunStarted = await runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
  const nodeId = started.line.nodeId ?? ''
  /** The person's own pick for the Node: they are asked, unlike the run. */
  const pickAsk = (): void => settings.write(PROJECT, nodeId, { ...DEFAULT_SETTINGS, model: schedule.model, permissionMode: 'default' })
  /** The Session of the run, under the id it has now. */
  const session = () => {
    const view = nodes.list(PROJECT).find((each) => each.nodeId === nodeId)
    if (view?.sessionId == null) throw new Error('the Node of the run has no Session')
    return sessions.get(view.sessionId)
  }
  const results = (): Extract<AgentEvent, { type: 'result' }>[] => events.filter((event): event is Extract<AgentEvent, { type: 'result' }> => event.type === 'result')
  const codexTurns = (): { input: { text?: string }[]; approvalPolicy?: string; sandboxPolicy?: { type: string } }[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { method?: string; params?: never })
      .filter((message) => message.method === 'turn/start')
      .map((message) => message.params as never)
  return { runs, ended: started.ended, session, events, results, calls, releases, removed, codexTurns, pickAsk, policyClosed: () => policyClosed }
}

type World = Awaited<ReturnType<typeof startRun>>

const resultsCome = (world: World, count: number): Promise<void> => vi.waitFor(() => expect(world.results()).toHaveLength(count), { timeout: WAIT_MS })
const closes = (world: World): FakeCall[] => world.calls.filter((call) => call.kind === 'close')
/** Lets a run that ended at the last event end whole: its end takes no timer and no process. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise<void>((done) => setImmediate(done))
}

/** The run went to a person: Needs you, the live Session theirs in its worktree, the policy closed, the next date free. */
async function expectHandedOver(world: World, reason: string): Promise<ScheduledRun> {
  const line = await world.ended
  expect(line.outcome).toEqual({ kind: 'needs-you', reason })
  expect(line).toMatchObject({ worktree, branch: 'schedule/audit/2026-12-04-0740' })
  expect(world.removed).toEqual([])
  expect(world.policyClosed()).toBe(true)
  expect(world.session().unattended).toBe(false)
  expect(world.session().state).not.toBe('closed')
  expect(world.runs.running(SCHEDULE_ID)).toBe(false)
  return line
}

describe('a scheduled run whose agent left background tasks', () => {
  it('goes on past its turn until the last task and the turn its end starts, then closes as ever', async () => {
    const world = await startRun('claude', 'autopilot-background')
    for (const turn of [1, 2]) {
      await resultsCome(world, turn)
      await settle()
      expect(world.runs.running(SCHEDULE_ID)).toBe(true)
      expect(closes(world)).toEqual([])
      expect(world.removed).toEqual([])
      world.releases.release('tasks')
    }
    expect((await world.ended).outcome).toEqual({ kind: 'done' })
    expect(world.results()).toHaveLength(3)
    // Nothing was cut off: a close with live tasks is recorded with their ids.
    expect(closes(world)).toEqual([])
    expect(world.removed).toEqual([worktree])
    expect(() => world.session()).toThrow()
  })

  it('ends by its last turn when no turn follows the end of the last task', async () => {
    const world = await startRun('claude', 'no-further-turn', {
      lines: [...backgroundTurn(), JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000003161' }), '{"fake": "wait_message"}'],
      tasksGraceMs: 20,
    })
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    world.releases.release('tasks')
    expect((await world.ended).outcome).toEqual({ kind: 'done' })
    expect(world.removed).toEqual([worktree])
  })

  it('a task that never ends runs into the limit: Timed out, and the Session closes with it', async () => {
    const world = await startRun('claude', 'autopilot-background', { tasksGraceMs: 1 })
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    await world.runs.timeOut(SCHEDULE_ID, 20)
    expect((await world.ended).outcome).toEqual({ kind: 'timed-out' })
    expect(closes(world)).toEqual([{ kind: 'close', backgroundTasks: ['task_impl_0001', 'task_impl_0002'] }])
  })

  it('a person who writes while the tasks run takes the Session, and the tasks live on in it', async () => {
    const world = await startRun('claude', 'autopilot-background')
    await resultsCome(world, 1)
    await settle()
    world.session().send(WORDS)
    await expectHandedOver(world, 'you wrote in its Session')
    expect(world.session().backgroundTasks()).toHaveLength(2)
    expect(closes(world)).toEqual([])
    expect(world.calls).toContainEqual(expect.objectContaining({ kind: 'message', text: WORDS }))
  })
})

describe('a scheduled run a person interrupted', () => {
  for (const vendor of ['claude', 'codex'] as const) {
    it(`${vendor}: the Session is theirs at once, and the next date is free`, async () => {
      const world = await startRun(vendor, 'interrupt')
      await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
      await world.session().interrupt()
      await expectHandedOver(world, 'its turn was interrupted')
      expect(world.results()).toEqual([expect.objectContaining({ interrupted: true })])
    })
  }

  it("worfy's own Interrupt at the limit is Timed out as ever, and the Session closes", async () => {
    const world = await startRun('claude', 'interrupt')
    await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
    await world.runs.timeOut(SCHEDULE_ID, WAIT_MS)
    expect((await world.ended).outcome).toEqual({ kind: 'timed-out' })
    expect(world.results()).toEqual([expect.objectContaining({ interrupted: true })])
    expect(world.removed).toEqual([worktree])
    expect(() => world.session()).toThrow()
  })
})

describe('a scheduled run a person wrote to during its turn', () => {
  it('claude: the Session is attended before the message goes, and answers it', async () => {
    const world = await startRun('claude', 'masking-three-turns')
    world.pickAsk()
    expect(world.session().send(WORDS)).toBe('queued')
    await expectHandedOver(world, 'you wrote in its Session')
    await resultsCome(world, 2)
    const order = world.calls.filter((call) => call.kind === 'message' || call.kind === 'setPermissionMode')
    expect(order).toMatchObject([{ kind: 'message', text: PROMPT }, { kind: 'setPermissionMode', mode: 'default' }, { kind: 'message', text: WORDS }])
  })

  it('codex: the turn of the message has the approvals of an attended Session, never the Full access of the run', async () => {
    const world = await startRun('codex', 'masking-three-turns')
    world.pickAsk()
    expect(world.session().send(WORDS)).toBe('queued')
    await expectHandedOver(world, 'you wrote in its Session')
    await resultsCome(world, 2)
    const [, second] = world.codexTurns()
    expect(second?.input).toEqual(expect.arrayContaining([expect.objectContaining({ text: WORDS })]))
    expect(second?.approvalPolicy).not.toBe('never')
    expect(second?.approvalPolicy).toBeTypeOf('string')
    expect(second?.sandboxPolicy?.type).not.toBe('dangerFullAccess')
  })
})
