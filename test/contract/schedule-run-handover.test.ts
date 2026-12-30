// What a scheduled run does with work and words that outlive its first turn (worfy-polish ticket 316; ADR-0118, item 8;
// ADR-0029), over the real Layout store, Session registry, Node Sessions and Vendor drivers on the fake agents:
// - live background tasks hold the run past its `result`, until the turn their end starts, or until no turn comes; on Codex,
//   where they are Subagents and start none, until the last one ends; a task that never ends runs into the limit of 2 hours;
// - an Interrupt of a person gives them the Session at once, on both Vendors, and the next date is free;
// - a message a person wrote is answered in the Session, which is theirs from then on: attended, before the message goes;
// - the run's own message is no person's: an agent that dies before its first turn ends a run, new or continued after a
//   restart, as Error.
// The worktree and the policy are stand-ins; the outcome's own rules: test/unit/schedule-run-outcome.test.ts.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeQueryFactory, type FakeCall } from '../../src/main/agent/fake-query'
import { fakePreToolUse } from '../../src/main/vendors/claude/query'
import { Continuity } from '../../src/main/agent/continuity'
import { FakeReleases } from '../../src/main/agent/fake-releases'
import { LiveSessions } from '../../src/main/agent/live-sessions'
import { NodeSessions } from '../../src/main/agent/node-sessions'
import { Session, SessionRegistry } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import { SessionSettingsStore } from '../../src/main/agent/session-settings'
import { interruptWork } from '../../src/main/diagnostics/memory-watch-app'
import { LayoutStore } from '../../src/main/layout/store'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { canvasRunResume, canvasRunSessions, GIVE_BACK_WAIT_MS, ScheduledRuns, type RunStarted } from '../../src/main/schedules/run'
import { runQueues } from '../../src/main/schedules/run-queue'
import { sessionOptions } from '../../src/main/vendors/claude/options'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { SESSION_NODE_KIND } from '../../src/shared/ipc/sessions'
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
const CODEX_SCRIPTS = join(REPO, 'test', 'fixtures', 'codex-scripts')
const PROJECT = 'demo-00000316'
const SCHEDULE_ID = '3160c2d4-1f3b-4a5c-8d7e-9f0a1b2c3d4e'
const WAIT_MS = ms(10_000)
const runtime = { packaged: false, resourcesPath: '/nowhere', platform: process.platform, arch: process.arch }
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const PROMPT = 'Audit the dependencies.'
const WORDS = 'Also check the changelog.'
const CONTINUE = 'worfy restarted: go on.'

let scratch: string
let worktree: string
let registry: SessionRegistry | null = null
const children: ChildProcess[] = []
const watchers: LiveSessions[] = []

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(join(tmpdir(), 'worfy-sch316-')))
  worktree = join(scratch, 'repo', '.claude', 'worktrees', 'schedule-audit-20261204-0740')
  mkdirSync(worktree, { recursive: true })
  mkdirSync(join(scratch, 'data', PROJECT), { recursive: true })
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  registry?.closeAll()
  registry = null
  for (const child of children.splice(0)) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  for (const live of watchers.splice(0)) {
    live.stop()
    await live.settled()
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

/** The lines of a script of the fixtures, up to and with the first one that has `last` in it. */
const linesUpTo = (dir: string, script: string, last: string): string[] => {
  const lines = readFileSync(join(dir, `${script}.jsonl`), 'utf8').split(/\r?\n/u)
  return lines.slice(0, lines.findIndex((line) => line.includes(last)) + 1)
}

/** The background script up to the end of its first turn: two live tasks, and the wait for `tasks`. */
const backgroundTurn = (): string[] => linesUpTo(AGENT_SCRIPTS, 'autopilot-background', 'wait_release')

/** The Session told of no live task any more. */
const NO_TASKS = JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: '{{session}}', uuid: '00000000-0000-4000-8000-000000003161' })

/**
 * A run of `vendor` on `script` under way; `lines` in place of a script of the fixtures. `continued`: a run a restart of
 * worfy cut off, on the Node it had, going on. `startAfter`: the agent's process starts once it settles. `resumed`: the
 * script of a Codex process after the first, which resumes the thread. `left`: the line of the run the start of worfy before
 * left, on whose data folder this one goes on: its Session is resumed, or not (`goesOn` false), after `first`.
 */
async function startRun(vendor: VendorId, script: string, { lines, tasksGraceMs, continued = false, startAfter, resumed = script, left, goesOn = true, first }: { lines?: readonly string[]; tasksGraceMs?: number; continued?: boolean; startAfter?: Promise<void>; resumed?: string; left?: ScheduledRun; goesOn?: boolean; first?: (nodes: NodeSessions, layout: LayoutStore) => unknown } = {}) {
  const scriptsDir = lines === undefined ? (vendor === 'claude' ? AGENT_SCRIPTS : CODEX_SCRIPTS) : join(scratch, 'agent-scripts')
  if (lines !== undefined) {
    mkdirSync(scriptsDir, { recursive: true })
    writeFileSync(join(scriptsDir, `${script}.jsonl`), `${lines.join('\n')}\n`)
  }
  const calls: FakeCall[] = []
  const releases = new FakeReleases()
  const log = join(scratch, 'codex.log')
  // The hooks Claude Code gets of worfy's, the push hook of the run among them, run by the fake agent.
  let hooks: ReturnType<typeof fakePreToolUse>
  const preToolUse: NonNullable<Parameters<typeof fakeQueryFactory>[0]['preToolUse']> = (request) => {
    hooks = fakePreToolUse(sessionOptions({ cwd: request.cwd, env: {}, runtime, unattended: request.unattended === true, ...(request.pushGuard === undefined ? {} : { pushGuard: request.pushGuard }) }).hooks)
    return Promise.resolve(hooks)
  }
  /** A `git push` of a background Subagent, beside the messages of the script: it waits in park. */
  const pushOfSubagent = async (): Promise<void> => {
    void hooks?.({ toolName: 'Bash', toolUseId: 'toolu_sub_push', input: { command: 'git push -u origin HEAD' }, cwd: worktree }, new AbortController().signal)
    await vi.waitFor(() => expect(events.some((event) => event.type === 'permission_request' && event.parked !== undefined)).toBe(true), { timeout: WAIT_MS })
  }
  const fake = fakeQueryFactory({ scriptsDir, script, record: (call) => calls.push(call), releases, preToolUse })
  const claude = claudeSessions(startAfter === undefined ? fake : async (request) => (await startAfter, fake(request)))
  const codex = codexSessions(async () => {
    await startAfter
    return {
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: children.length === 0 ? script : resumed, WORFY_CODEX_SCRIPTS: scriptsDir, WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }
  })
  const sessions = new SessionRegistry({ sessionsOf: (each) => (each === 'claude' ? claude : codex) })
  registry = sessions
  const live = liveSessions(sessions)
  const layout = new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 })
  const settings = new SessionSettingsStore((projectId) => join(scratch, 'data', projectId))
  const nodes = new NodeSessions({
    layout,
    projectPath: () => join(scratch, 'repo'),
    registry: sessions,
    settings,
    claude: () => Promise.resolve({ live: [], history: left?.sessionId == null ? [] : [{ sessionId: left.sessionId, cwd: worktree }] }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: (view) => live.node(view),
    restartSettled: (projectId, id, rest, run) => {
      if (run && !rest) live.releaseRun(projectId, id)
    },
  })
  const queues = runQueues({ live, nodes, now: () => Date.now(), log: () => undefined })
  /** The line of the run as it was last written. */
  let line: ScheduledRun | null = null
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
    store: { get: () => schedule, history: () => [], putRun: (_id, each) => void (line = structuredClone(each)), pause: () => schedule, dropConsent: () => schedule },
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
    worktreeInUse: () => Promise.resolve(null),
    sessionLiveIn: () => false,
    removeTemp: () => Promise.resolve(),
    approval: () => Promise.resolve(approval),
    startSession: canvasRunSessions(nodes),
    attention: { raise: () => undefined, resolve: () => undefined },
    notify: () => undefined,
    now: () => PLANNED,
    departing: () => sessions.isDeparting(),
    log: () => undefined,
    queues,
    ...(tasksGraceMs === undefined ? {} : { tasksGraceMs }),
  })
  const goOn = async (): Promise<RunStarted> => {
    if (left !== undefined) {
      await first?.(nodes, layout)
      const resumedAt = { projectId: PROJECT, nodeId: left.nodeId ?? '', sessionId: left.sessionId ?? '', cwd: worktree, vendor, text: CONTINUE }
      return runs.afterRestart(SCHEDULE_ID, left, goesOn ? canvasRunResume(nodes, resumedAt, queues) : null)
    }
    const sessionId = vendor === 'claude' ? '3160c2d4-0000-4000-8000-000000000001' : 'thr_fake_1'
    const { nodes: made } = layout.apply(PROJECT, { op: 'create', node: { kind: SESSION_NODE_KIND, x: 0, y: 0, w: 400, h: 300, data: { origin: 'worfy', vendor, sessionId } } }).layout
    const cut: ScheduledRun = { id: '3160c2d4-0000-4000-8000-000000000002', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId, nodeId: made[0]!.id, worktree, branch: 'schedule/audit/2026-12-04-0740', base: 'abc', pr: null }
    return runs.afterRestart(SCHEDULE_ID, cut, canvasRunResume(nodes, { projectId: PROJECT, nodeId: made[0]!.id, sessionId, cwd: worktree, vendor, text: CONTINUE }))
  }
  const started: RunStarted = await (continued || left !== undefined ? goOn() : runs.start(SCHEDULE_ID, 'scheduled', PLANNED))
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
  const codexCalls = (method: string): { input: { text?: string }[]; threadId?: string; approvalPolicy?: string; sandbox?: string }[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { method?: string; params?: never })
      .filter((message) => message.method === method)
      .map((message) => message.params as never)
  /** worfy quits, as src/main/quit-grace.ts does it: the record of live Sessions stops, then the Sessions close. */
  const quit = async (): Promise<void> => {
    sessions.depart()
    live.stop()
    await live.settled()
    layout.flushAll()
    sessions.closeAll()
  }
  /** worfy crashes: what the record of live Sessions holds stays as it is, and nothing of the run is written any more. */
  const crash = async (): Promise<ScheduledRun> => {
    await live.settled()
    live.stop()
    layout.flushAll()
    const last = structuredClone(line!)
    sessions.closeAll()
    return last
  }
  return { runs, nodes, live, layout, nodeId, quit, crash, line: () => line!, ended: started.ended, session, events, results, calls, releases, removed, codexCalls, pickAsk, pushOfSubagent, policyClosed: () => policyClosed }
}

/** The watcher of live Sessions of one start of worfy, over the data folder of the test. */
function liveSessions(sessions: SessionRegistry): LiveSessions {
  const live = new LiveSessions({
    observe: (sink) => sessions.observe(sink),
    observeInput: (listener) => sessions.observeInput(listener),
    session: (id) => sessions.find(id) ?? null,
    dirOf: ((dir: string) => () => dir)(join(scratch, 'data', PROJECT)),
  })
  watchers.push(live)
  return live
}

/** The next start of worfy: what the quit left goes on by itself (continuity.ts); answers the Session of `nodeId` then. */
async function nextStart(nodeId: string): Promise<{ session: Session; sent: string[] }> {
  const calls: FakeCall[] = []
  const claude = claudeSessions(fakeQueryFactory({ scriptsDir: AGENT_SCRIPTS, script: 'interrupt', record: (call) => calls.push(call) }))
  const sessions = new SessionRegistry({ sessionsOf: () => claude })
  registry = sessions
  const live = liveSessions(sessions)
  const nodes = new NodeSessions({
    layout: new LayoutStore((projectId) => join(scratch, 'data', projectId), { delayMs: 0 }),
    projectPath: () => join(scratch, 'repo'),
    registry: sessions,
    settings: new SessionSettingsStore((projectId) => join(scratch, 'data', projectId)),
    claude: () => Promise.resolve({ live: [], history: live.before(PROJECT).map((record) => ({ sessionId: record.vendorSessionId ?? '', cwd: worktree })) }),
    isDirectory: async (path) => (await stat(path).catch(() => null))?.isDirectory() === true,
    broadcast: () => undefined,
    publish: (view) => live.node(view),
  })
  const outcomes = await new Continuity({
    projects: () => [{ id: PROJECT, root: join(scratch, 'repo'), dataDir: join(scratch, 'data', PROJECT) }],
    before: (project) => live.before(project.id),
    decided: (projectId, id) => live.decided(projectId, id),
    release: (projectId, id) => live.release(projectId, id),
    transcript: () => Promise.reject(new Error('no turn was cut off')),
    previous: () => Promise.resolve(null),
    exited: () => Promise.resolve(true),
    kill: () => undefined,
    orchestrator: () => Promise.reject(new Error('no Orchestrator in this test')),
    node: (projectId, id, sessionId) => nodes.started(projectId, id, sessionId),
    keptSession: (projectId, id) => nodes.keptSessionOf(projectId, id),
    interrupted: (projectId, id, mark) => nodes.interrupted(projectId, id, mark),
    noteContinued: () => undefined,
    updatedAt: () => Promise.resolve(null),
    now: () => Date.now(),
    clock: () => '07:40',
    log: () => undefined,
  }).run()
  expect(outcomes).toMatchObject([{ nodeId, kind: 'session-node', outcome: 'continued', reason: null }])
  const view = nodes.list(PROJECT).find((each) => each.nodeId === nodeId)
  return { session: sessions.get(view?.sessionId ?? ''), sent: calls.flatMap((call) => (call.kind === 'message' ? [call.text] : [])) }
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
      lines: [...backgroundTurn(), NO_TASKS, '{"fake": "wait_message"}'],
      tasksGraceMs: 20,
    })
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    world.releases.release('tasks')
    expect((await world.ended).outcome).toEqual({ kind: 'done' })
    expect(world.removed).toEqual([worktree])
  })

  it('on Codex, which starts no turn with the end of a task, it ends with the last one at once (worfy-polish ticket 601)', async () => {
    // One of the two Subagents works on after the turn. The wait for a turn is the real one: two minutes.
    const world = await startRun('codex', 'subagents-turn')
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    // The fake ends the Subagent after this request.
    await world.session().commands()
    expect((await world.ended).outcome).toEqual({ kind: 'done' })
    expect(world.results()).toHaveLength(1)
    expect(world.removed).toEqual([worktree])
  })

  it('on Codex, an agent that dies with its task after the turn is an Error, not the end of its last turn', async () => {
    // The end of the task and that of the Session come one right after the other.
    const lines = linesUpTo(CODEX_SCRIPTS, 'subagents-turn', '"id":"turn_1","items":[],"status":"completed"')
    const world = await startRun('codex', 'died-after-turn', { lines: [...lines, '{"expect":"skills/list","result":{"data":[]}}', '{"exit":1}'] })
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    void world.session().commands().catch(() => undefined)
    expect((await world.ended).outcome).toMatchObject({ kind: 'error' })
  })

  it('waits for the turn that a task starts by its end inside the turn before it', async () => {
    const first = backgroundTurn()
    const end = first.findIndex((line) => line.includes('"type": "result"'))
    const [init = '', text = '', result = ''] = readFileSync(join(AGENT_SCRIPTS, 'autopilot-background.jsonl'), 'utf8').split(/\r?\n/u).filter((line) => line !== '').slice(-3)
    const world = await startRun('claude', 'ended-in-turn', { lines: [...first.slice(0, end), NO_TASKS, first[end]!, '{"fake": "wait_release", "name": "turn"}', init, text, result] })
    await resultsCome(world, 1)
    await settle()
    expect(world.runs.running(SCHEDULE_ID)).toBe(true)
    expect(world.removed).toEqual([])
    world.releases.release('turn')
    expect((await world.ended).outcome).toEqual({ kind: 'done' })
    expect(world.results()).toHaveLength(2)
    expect(world.removed).toEqual([worktree])
  })

  for (const background of [true, false]) {
    it(`a push of a Subagent in park over the clean end of the turn, ${background ? 'its task alive' : 'no background task told of'}: Needs you with the true reason`, async () => {
      const first = backgroundTurn()
      const end = first.findIndex((line) => line.includes('"type": "result"'))
      const turn = [...first.slice(0, end), '{"fake": "wait_release", "name": "end"}', first[end]!].filter((line) => background || !line.includes('"task_impl_'))
      const world = await startRun('claude', 'parked-over-the-end', { lines: [...turn, '{"fake": "wait_release", "name": "tasks"}', NO_TASKS, '{"fake": "wait_message"}'], tasksGraceMs: 20 })
      await vi.waitFor(() => expect(world.events.some((event) => event.type === (background ? 'background_tasks' : 'init'))).toBe(true), { timeout: WAIT_MS })
      await world.pushOfSubagent()
      world.releases.release('end')
      await resultsCome(world, 1)
      await settle()
      const told = world.events.slice(world.events.findIndex((event) => event.type === 'result')).flatMap((event) => (event.type === 'state' ? [event.state] : event.type === 'result' || event.type === 'permission_resolved' ? [event.type] : []))
      expect(told).toEqual(['result', 'permission_resolved', 'busy', 'idle'])
      expect(world.runs.running(SCHEDULE_ID)).toBe(background)
      world.releases.release('tasks')
      await expectHandedOver(world, background ? 'Bash stopped waiting before you answered' : 'Bash waited for your answer when the run ended')
    })
  }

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
  // "Interrupt" of the warning that the memory runs out ends the background tasks too (worfy-polish ticket 550).
  for (const works of ['after its turn', 'in a turn that never answers'] as const) {
    it(`with background tasks, ${works}: Needs you, never Done, and nothing works in the Session they get`, async () => {
      const first = backgroundTurn()
      const end = first.findIndex((line) => line.includes('"type": "result"'))
      const world = await startRun('claude', 'interrupted-tasks', { lines: works === 'after its turn' ? [...first, '{"fake": "wait_message"}'] : [...first.slice(0, end), '{"fake": "wait_release", "name": "never"}', '{"fake": "wait_message"}'] })
      await vi.waitFor(() => expect(world.session().backgroundTasks()).toHaveLength(2), { timeout: WAIT_MS })
      if (works === 'after its turn') await resultsCome(world, 1)
      await settle()
      expect(world.runs.running(SCHEDULE_ID)).toBe(true)
      expect(await interruptWork(registry!, world.session().id, 2, 50)).toBe(true)
      await expectHandedOver(world, 'its turn was interrupted')
      expect(world.session().backgroundTasks()).toEqual([])
    })
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`${vendor}: the Session is theirs at once, and the next date is free`, async () => {
      const world = await startRun(vendor, 'interrupt')
      await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
      await world.session().interrupt()
      await expectHandedOver(world, 'its turn was interrupted')
      expect(world.results()).toEqual([expect.objectContaining({ interrupted: true })])
    })
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`${vendor}: while its agent still starts, the run ends too, and its prompt runs in no process (worfy-polish ticket 443)`, async () => {
      let up: () => void = () => undefined
      const world = await startRun(vendor, 'interrupt', { startAfter: new Promise<void>((done) => (up = done)) })
      expect(world.session().state).toBe('busy')
      expect(await world.session().interrupt()).toBe(true)
      up()
      await expectHandedOver(world, 'its turn was interrupted')
      await vi.waitFor(() => expect(world.session().state).toBe('idle'), { timeout: WAIT_MS })
      await settle()
      expect(world.session().queued()).toMatchObject({ items: [{ text: expect.any(String) }], paused: true })
      expect(world.events.filter((event) => event.type === 'init' || event.type === 'delta')).toEqual([])
    })
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`${vendor}: a message their Interrupt held stays held in the Session they get`, async () => {
      const world = await startRun(vendor, 'interrupt')
      await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
      expect(world.session().send(WORDS)).toBe('queued')
      await world.session().interrupt()
      await expectHandedOver(world, 'its turn was interrupted')
      await settle()
      expect(world.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: true })
      expect(world.session().state).toBe('idle')
    })
  }

  it('claude: while a push waits for their answer, the reason is the Interrupt, not the 60 minutes', async () => {
    const push = linesUpTo(AGENT_SCRIPTS, 'schedule-push', 'toolu_sch_push_1')
    const interrupted = readFileSync(join(AGENT_SCRIPTS, 'permission-interrupt.jsonl'), 'utf8').split(/\r?\n/u)
    const world = await startRun('claude', 'push-interrupted', { lines: [...push, ...interrupted.slice(interrupted.findIndex((line) => line.includes('wait_interrupt')))] })
    await vi.waitFor(() => expect(world.events.some((event) => event.type === 'permission_request' && event.parked !== undefined)).toBe(true), { timeout: WAIT_MS })
    await world.session().interrupt()
    await expectHandedOver(world, 'its turn was interrupted')
  })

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
    const world = await startRun('codex', 'masking-three-turns', { resumed: 'masking-resume' })
    world.pickAsk()
    expect(world.session().send(WORDS)).toBe('queued')
    await expectHandedOver(world, 'you wrote in its Session')
    await resultsCome(world, 2)
    expect(world.codexCalls('thread/start')).toMatchObject([{ approvalPolicy: 'never', sandbox: 'danger-full-access' }])
    // The message goes to a new process, which resumes the thread in the person's own setting (worfy-polish ticket 442).
    const [resumed, ...more] = world.codexCalls('thread/resume')
    expect(more).toEqual([])
    expect(resumed?.threadId).toBe('thr_fake_1')
    expect(resumed?.approvalPolicy).toBeTypeOf('string')
    expect(resumed?.approvalPolicy).not.toBe('never')
    expect(resumed?.sandbox).toBeTypeOf('string')
    expect(resumed?.sandbox).not.toBe('danger-full-access')
    const [, second] = world.codexCalls('turn/start')
    expect(second?.input).toEqual(expect.arrayContaining([expect.objectContaining({ text: WORDS })]))
    expect(second?.approvalPolicy).not.toBe('never')
  })
})

describe('a scheduled run whose agent hangs as its Session goes to a person (worfy-polish ticket 465)', () => {
  for (const late of ['answers after the limit', 'refuses after the limit'] as const) {
    it(`the message they wrote is back in the queue at the limit, held; the agent ${late}: it goes once, by Send queued`, async () => {
      let answer: () => void = () => undefined
      const hangs = new Promise<void>((done) => (answer = done))
      const attended = Session.prototype.becomeAttended
      vi.spyOn(Session.prototype, 'becomeAttended').mockImplementation(async function (this: Session, settings) {
        await hangs
        if (late === 'refuses after the limit') throw new Error('refused')
        return attended.call(this, settings)
      })
      const world = await startRun('claude', 'masking-three-turns')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      expect(world.session().send(WORDS)).toBe('queued')
      await resultsCome(world, 1)
      await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS)
      vi.useRealTimers()
      expect((await world.ended).outcome).toEqual({ kind: 'needs-you', reason: 'you wrote in its Session' })
      const held = { items: [{ text: WORDS }], paused: true }
      expect(world.session().queued()).toMatchObject(held)
      expect(world.runs.running(SCHEDULE_ID)).toBe(false)

      answer()
      await settle()
      expect(world.session().unattended).toBe(late === 'refuses after the limit')
      expect(world.session().queued()).toMatchObject(held)
      const sent = (): number => world.calls.filter((call) => call.kind === 'message' && call.text === WORDS).length
      expect(sent()).toBe(0)
      world.session().sendQueued()
      await resultsCome(world, 2)
      expect(sent()).toBe(1)
      expect(world.session().queued().items).toEqual([])
    })
  }

  for (const quits of ['while worfy waits for the agent', 'after the limit', 'after the agent refused'] as const) {
    it(`worfy quits ${quits}: the message they wrote is back after the start, in the same Session, once, held for Send queued (worfy-polish ticket 476)`, async () => {
      vi.spyOn(Session.prototype, 'becomeAttended').mockImplementation(() => (quits === 'after the agent refused' ? Promise.reject(new Error('refused')) : new Promise(() => undefined)))
      const world = await startRun('claude', 'masking-three-turns')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      expect(world.session().send(WORDS)).toBe('queued')
      await resultsCome(world, 1)
      if (quits === 'after the limit') await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS)
      vi.useRealTimers()
      await settle()
      const held = { items: [{ text: WORDS }], paused: true }
      // In the queue of the chat meanwhile too.
      expect(world.session().queued()).toMatchObject(held)
      const { sdkId } = world.session()
      await world.quit()
      vi.restoreAllMocks()

      const { session, sent } = await nextStart(world.nodeId)
      expect(session).toMatchObject({ sdkId, cwd: worktree, unattended: false })
      expect(session.queued()).toMatchObject(held)
      expect([...world.calls.flatMap((call) => (call.kind === 'message' ? [call.text] : [])), ...sent]).toEqual([PROMPT])
    })
  }
})

describe('an Interrupt while the agent answers the change of hands (worfy-polish ticket 478)', () => {
  for (const interrupts of [true, false]) {
    it(`${interrupts ? 'pressed' : 'not pressed'}: once the agent has answered, the message ${interrupts ? 'stays held, after an Interrupt' : 'goes by itself'}`, async () => {
      let answer: () => void = () => undefined
      const answered = new Promise<void>((done) => (answer = done))
      const attended = Session.prototype.becomeAttended
      vi.spyOn(Session.prototype, 'becomeAttended').mockImplementation(async function (this: Session, settings) {
        await answered
        return attended.call(this, settings)
      })
      const linesOf = (script: string): string[] => readFileSync(join(AGENT_SCRIPTS, `${script}.jsonl`), 'utf8').split(/\r?\n/u).filter((line) => line !== '')
      // The turn of the run, then one the agent starts by itself, as with the report of a background task.
      const world = await startRun('claude', 'report-turn', { lines: [...linesOf('masking-three-turns').slice(0, 4), '{"fake": "wait_release", "name": "report"}', ...linesOf('interrupt').slice(1), '{"fake": "wait_message"}'] })
      expect(world.session().send(WORDS)).toBe('queued')
      await resultsCome(world, 1)
      expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true })
      world.releases.release('report')
      await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
      if (interrupts) {
        await world.session().interrupt()
        await resultsCome(world, 2)
      }
      answer()
      await expectHandedOver(world, 'you wrote in its Session')
      await settle()
      if (interrupts) {
        expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true, interrupted: true })
        expect(world.calls.filter((call) => call.kind === 'message' && call.text === WORDS)).toEqual([])
      } else {
        expect(world.session().queued()).toMatchObject({ paused: false })
        await world.session().interrupt()
      }
    })
  }
})

describe('a message written while the agent answers the change of hands (worfy-polish ticket 484)', () => {
  const MORE = 'And look at the second finding'
  /** A run of `vendor` that ends as its turn is interrupted, with the messages of `queued` held then; the agent answers the change of hands once `answer` is called. */
  const handing = async (vendor: VendorId, queued: readonly string[] = [], { refuses = false, lines }: { refuses?: boolean; lines?: readonly string[] } = {}): Promise<{ world: World; answer: () => void; prompts: { text: string; unattended: boolean }[] }> => {
    let answer: () => void = () => undefined
    const answered = new Promise<void>((done) => (answer = done))
    const attended = Session.prototype.becomeAttended
    vi.spyOn(Session.prototype, 'becomeAttended').mockImplementation(async function (this: Session, settings) {
      await answered
      if (refuses) throw new Error('refused')
      return attended.call(this, settings)
    })
    const world = await startRun(vendor, lines === undefined ? 'interrupt' : 'interrupt-twice', lines === undefined ? {} : { lines })
    world.pickAsk()
    await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
    for (const text of queued) expect(world.session().send(text)).toBe('queued')
    await world.session().interrupt()
    await vi.waitFor(() => expect(world.session().state).toBe('idle'), { timeout: WAIT_MS })
    await settle()
    /** The messages given to the agent from now on, and whether the rules of the run answered for the person then. */
    const prompts: { text: string; unattended: boolean }[] = []
    registry!.observe((_id, event) => {
      if (event.type === 'prompt') prompts.push({ text: event.text, unattended: world.session().unattended })
    })
    return { world, answer, prompts }
  }

  for (const vendor of ['claude', 'codex'] as const) {
    it(`${vendor}: it waits until the Session is theirs, then goes by itself, once`, async () => {
      const { world, answer, prompts } = await handing(vendor)
      expect(world.session().send(WORDS)).toBe('queued')
      expect(world.session().send(MORE)).toBe('queued')
      await settle()
      expect(world.session().unattended).toBe(true)
      expect(prompts).toEqual([])
      answer()
      await expectHandedOver(world, 'its turn was interrupted')
      await vi.waitFor(() => expect(prompts).toEqual([{ text: WORDS, unattended: false }]), { timeout: WAIT_MS })
      expect(world.session().queued()).toMatchObject({ items: [{ text: MORE }], paused: false })
    })

    it(`${vendor}: it goes past the message their Interrupt held, which stays held`, async () => {
      const { world, answer, prompts } = await handing(vendor, [WORDS])
      expect(world.session().send(MORE)).toBe('queued')
      await settle()
      expect(prompts).toEqual([])
      answer()
      await expectHandedOver(world, 'its turn was interrupted')
      await vi.waitFor(() => expect(prompts).toEqual([{ text: MORE, unattended: false }]), { timeout: WAIT_MS })
      expect(world.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: true, interrupted: true })
    })

    for (const removed of ['before they write', 'after the first message'] as const) {
      it(`${vendor}: the held message is taken out ${removed}: nothing holds what they write any more, and it goes in its order`, async () => {
        const { world, answer, prompts } = await handing(vendor, [WORDS])
        const takeOut = () => expect(world.session().removeQueued(world.session().queued().items[0]!.id)).toBe(true)
        if (removed === 'before they write') takeOut()
        expect(world.session().send(MORE)).toBe('queued')
        if (removed === 'after the first message') takeOut()
        expect(world.session().send('Then the docs')).toBe('queued')
        await settle()
        expect(prompts).toEqual([])
        answer()
        await expectHandedOver(world, 'its turn was interrupted')
        await vi.waitFor(() => expect(prompts).toEqual([{ text: MORE, unattended: false }]), { timeout: WAIT_MS })
        expect(world.session().queued()).toMatchObject({ items: [{ text: 'Then the docs' }], paused: false })
      })
    }

    it(`${vendor}: Send queued meanwhile waits for the Session to be theirs too`, async () => {
      const { world, answer, prompts } = await handing(vendor, [WORDS])
      world.session().sendQueued()
      expect(world.session().send(MORE)).toBe('queued')
      await settle()
      expect(prompts).toEqual([])
      answer()
      await expectHandedOver(world, 'its turn was interrupted')
      await vi.waitFor(() => expect(prompts).toEqual([{ text: WORDS, unattended: false }]), { timeout: WAIT_MS })
      expect(world.session().queued()).toMatchObject({ items: [{ text: MORE }], paused: false })
    })
  }

  for (const queued of [[], [WORDS]]) {
    it(`the agent refuses, ${queued.length === 0 ? 'nothing' : 'a message'} held before: it stays, held for Send queued`, async () => {
      const { world, answer, prompts } = await handing('claude', queued, { refuses: true })
      expect(world.session().send(MORE)).toBe('queued')
      answer()
      expect((await world.ended).outcome).toEqual({ kind: 'needs-you', reason: 'its turn was interrupted' })
      await settle()
      expect(prompts).toEqual([])
      expect(world.session().queued()).toMatchObject({ items: [...queued, MORE].map((text) => ({ text })), paused: true })
      expect(world.session().queuedMarks().every((mark) => mark.held)).toBe(true)
    })
  }

  const linesOf = (script: string): string[] => readFileSync(join(AGENT_SCRIPTS, `${script}.jsonl`), 'utf8').split(/\r?\n/u).filter((line) => line !== '')
  const HOLDS = {
    'the agent dies': async (world: World) => {
      world.releases.release('dies')
      await vi.waitFor(() => expect(world.session().state).toBe('error'), { timeout: WAIT_MS })
    },
    'the Session is halted': async (world: World) => void (await world.session().halt()),
  }
  for (const [holds, make] of Object.entries(HOLDS)) {
    it(`${holds} after it: it stays held once the Session is theirs`, async () => {
      const { world, answer, prompts } = await handing('claude', [], { lines: [...linesOf('interrupt'), '{"fake": "wait_release", "name": "dies"}', '{"fake": "crash", "error": "Claude Code died"}'] })
      expect(world.session().send(WORDS)).toBe('queued')
      const session = world.session()
      await make(world)
      answer()
      expect((await world.ended).outcome).toEqual({ kind: 'needs-you', reason: 'its turn was interrupted' })
      await settle()
      expect(session.unattended).toBe(false)
      expect(prompts).toEqual([])
      expect(session.queued()).toMatchObject({ items: [{ text: WORDS }], paused: true })
    })
  }

  it('the agent dies after it, and they write once more: the second one goes past it, as to any Session whose agent died', async () => {
    const { world, answer, prompts } = await handing('claude', [], { lines: [...linesOf('interrupt'), '{"fake": "wait_release", "name": "dies"}', '{"fake": "crash", "error": "Claude Code died"}'] })
    expect(world.session().send(WORDS)).toBe('queued')
    await HOLDS['the agent dies'](world)
    expect(world.session().send(MORE)).toBe('queued')
    answer()
    await expectHandedOver(world, 'its turn was interrupted')
    await vi.waitFor(() => expect(prompts).toEqual([{ text: MORE, unattended: false }]), { timeout: WAIT_MS })
    expect(world.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: true })
  })

  it('an Interrupt after it, of a turn the agent began by itself, holds it', async () => {
    const { world, answer, prompts } = await handing('claude', [], { lines: [...linesOf('interrupt'), '{"fake": "wait_release", "name": "report"}', ...linesOf('interrupt').slice(1), '{"fake": "wait_message"}'] })
    expect(world.session().send(WORDS)).toBe('queued')
    world.releases.release('report')
    await vi.waitFor(() => expect(world.session().state).toBe('busy'), { timeout: WAIT_MS })
    await world.session().interrupt()
    await resultsCome(world, 2)
    answer()
    await expectHandedOver(world, 'its turn was interrupted')
    await settle()
    expect(prompts).toEqual([])
    expect(world.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: true, interrupted: true })
  })

  it('worfy quits meanwhile: it is back after the start, held for Send queued', async () => {
    const { world } = await handing('claude')
    expect(world.session().send(WORDS)).toBe('queued')
    await world.quit()
    vi.restoreAllMocks()
    const { session, sent } = await nextStart(world.nodeId)
    expect(session.queued()).toMatchObject({ items: [{ text: WORDS }], paused: true })
    expect(sent).toEqual([])
  })
})

describe('a message in the Session of a run that worfy goes under (worfy-polish ticket 478)', () => {
  const FILE = (): string => join(scratch, 'data', PROJECT, 'live-sessions.json')
  const recorded = (): { sessions: { nodeId: string }[]; runs?: { nodeId: string; queue: { items: { text: string }[]; held: boolean } }[] } => JSON.parse(readFileSync(FILE(), 'utf8')) as never
  const messages = (world: World): string[] => world.calls.flatMap((call) => (call.kind === 'message' ? [call.text] : []))
  /** A run in its first turn with a message of the person in its queue. */
  const written = async (vendor: VendorId = 'claude'): Promise<World> => {
    const world = await startRun(vendor, 'interrupt')
    await vi.waitFor(() => expect(world.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
    expect(world.session().send(WORDS)).toBe('queued')
    return world
  }
  const gone = { quit: async (world: World) => (await world.quit(), world.line()), crash: (world: World) => world.crash() }

  for (const how of ['quit', 'crash'] as const) {
    it(`after a ${how} the run goes on with the message: it ends as "you wrote in its Session", and the message goes once, to a Session that is theirs`, async () => {
      const before = await written()
      const left = await gone[how](before)
      expect(left).toMatchObject({ outcome: null, nodeId: before.nodeId })
      expect(recorded()).toMatchObject({ sessions: [], runs: [{ nodeId: before.nodeId, queue: { items: [{ text: WORDS }], held: false } }] })

      const world = await startRun('claude', 'masking-three-turns', { left })
      world.pickAsk()
      await expectHandedOver(world, 'you wrote in its Session')
      await resultsCome(world, 2)
      const order = world.calls.filter((call) => call.kind === 'message' || call.kind === 'setPermissionMode')
      expect(order).toMatchObject([{ kind: 'message', text: CONTINUE }, { kind: 'setPermissionMode', mode: 'default' }, { kind: 'message', text: WORDS }])
      expect(messages(before)).toEqual([PROMPT])
      expect(world.session().queued().items).toEqual([])
      await world.live.settled()
      expect(recorded().runs).toBeUndefined()
    })
  }

  it('codex: the message goes on with the run too, and its turn never has the Full access of the run', async () => {
    const before = await written('codex')
    const left = await gone.quit(before)
    const world = await startRun('codex', 'masking-resume', { left })
    world.pickAsk()
    // The script of the thread resumed ends with its first turn: the message waits for a new process.
    await expectHandedOver(world, 'you wrote in its Session')
    await vi.waitFor(() => expect(world.codexCalls('turn/start').flatMap((turn) => turn.input).filter((input) => input.text === WORDS)).toHaveLength(1), { timeout: WAIT_MS })
    const turn = world.codexCalls('turn/start').find((each) => each.input.some((input) => input.text === WORDS))
    expect(turn?.approvalPolicy).not.toBe('never')
  })

  it('a second quit before the run went on far enough keeps the message once more', async () => {
    const left = await gone.quit(await written())
    const second = await startRun('claude', 'interrupt', { left })
    await vi.waitFor(() => expect(second.events.some((event) => event.type === 'delta')).toBe(true), { timeout: WAIT_MS })
    expect(second.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: false })
    const again = await gone.quit(second)
    expect(recorded().runs).toMatchObject([{ queue: { items: [{ text: WORDS }], held: false } }])
    const third = await startRun('claude', 'masking-three-turns', { left: again })
    await expectHandedOver(third, 'you wrote in its Session')
    await resultsCome(third, 2)
    expect(messages(third)).toEqual([CONTINUE, WORDS])
  })

  it('a run that does not go on is Interrupted; its Node keeps the message over a further restart, and Continue gives it back held, in the worktree', async () => {
    const left = await gone.quit(await written())
    const cut = await startRun('claude', 'interrupt', { left, goesOn: false })
    expect((await cut.ended).outcome).toEqual({ kind: 'interrupted' })
    const chip = (world: World) => world.nodes.list(PROJECT).find((view) => view.nodeId === world.nodeId)
    expect(chip(cut)).toMatchObject({ state: 'closed', restart: { reason: expect.stringContaining('your message waits') } })
    expect(cut.live.waitingNodes(PROJECT)).toEqual(new Set([cut.nodeId]))
    await cut.quit()

    // Its line is over by then: nobody asks for the run any more.
    const world = await startRun('claude', 'interrupt', { left: { ...cut.line(), outcome: null, closing: { at: PLANNED, outcome: { kind: 'interrupted' } } }, goesOn: false })
    expect(chip(world)).toMatchObject({ state: 'closed', restart: {} })
    expect(messages(world)).toEqual([])
    await world.nodes.start(PROJECT, world.nodeId)
    expect(world.session()).toMatchObject({ cwd: worktree, unattended: false })
    expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true })
    await settle()
    expect(messages(world)).toEqual([])
    world.session().sendQueued()
    await vi.waitFor(() => expect(messages(world)).toEqual([WORDS]), { timeout: WAIT_MS })
    await world.live.settled()
    expect(recorded().runs).toBeUndefined()
  })

  it('an agent that dies as the run goes on hands its Session to the person: the message is in its queue, held, and nowhere else', async () => {
    const left = await gone.quit(await written())
    const world = await startRun('claude', 'crash-later', { left, lines: ['{"fake": "wait_message"}', '{"fake": "crash", "error": "Claude Code process exited with code 1"}'] })
    expect((await world.ended).outcome).toMatchObject({ kind: 'needs-you', reason: expect.stringContaining('you wrote in its Session') })
    expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true })
    expect(messages(world)).not.toContain(WORDS)
    await world.live.settled()
    expect(recorded()).toMatchObject({ sessions: [{ nodeId: world.nodeId, queue: { items: [{ text: WORDS }], held: true } }] })
    expect(recorded().runs).toBeUndefined()
  })

  it('a run past its 2 hours as worfy quits stays Timed out, its worktree stays, and the message waits at its Node', async () => {
    const before = await written()
    void before.runs.timeOut(SCHEDULE_ID, WAIT_MS)
    await before.quit()
    await vi.waitFor(() => expect(before.line().closing).toBeDefined(), { timeout: WAIT_MS })
    const world = await startRun('claude', 'interrupt', { left: before.line() })
    expect((await world.ended).outcome).toEqual({ kind: 'timed-out' })
    expect(world.removed).toEqual([])
    expect(world.nodes.keepsRestart(world.nodeId)).toBe(true)
  })

  it('a person who opened the Session before the run was decided on gets the message there, held; the run ends Interrupted', async () => {
    const left = await gone.quit(await written())
    const world = await startRun('claude', 'interrupt', { left, first: (nodes) => nodes.start(PROJECT, left.nodeId!) })
    expect((await world.ended).outcome).toEqual({ kind: 'interrupted' })
    expect(world.session().unattended).toBe(false)
    expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true })
    expect(messages(world)).toEqual([])
  })

  it('a Node archived meanwhile keeps the message: back on the Canvas, its Session gets it, held; a Node that was removed keeps none', async () => {
    const left = await gone.quit(await written())
    const world = await startRun('claude', 'interrupt', {
      left,
      goesOn: false,
      first: (_nodes, layout) => layout.apply(PROJECT, { op: 'archive', batch: 'b1', nodes: [{ id: left.nodeId!, rule: 'idle' }] }),
    })
    expect((await world.ended).outcome).toEqual({ kind: 'interrupted' })
    expect(recorded().runs).toHaveLength(1)
    await world.nodes.resume(PROJECT, left.sessionId!)
    expect(world.session().queued()).toEqual({ items: [expect.objectContaining({ text: WORDS })], paused: true })
    await world.live.settled()
    expect(recorded().runs).toBeUndefined()
    const next = await gone.quit(world)

    writeFileSync(FILE(), JSON.stringify({ version: 1, sessions: [], runs: [{ nodeId: next.nodeId, kind: 'session-node', vendor: 'claude', vendorSessionId: next.sessionId, state: 'busy', queue: { items: [{ text: WORDS, files: [], images: [] }], held: false }, runId: null, lastEventAt: 1, continuedAt: [] }] }))
    const removed = await startRun('claude', 'interrupt', { left, goesOn: false, first: (_nodes, layout) => layout.apply(PROJECT, { op: 'remove', id: left.nodeId! }) })
    expect((await removed.ended).outcome).toEqual({ kind: 'interrupted' })
    await removed.live.settled()
    expect(recorded().runs).toBeUndefined()
  })
})

describe('a scheduled run whose agent dies before its first turn', () => {
  /** The script of a Codex thread that is resumed, up to the answer to its turn, and the end of its process there. */
  const resumedUnbegun = (): string[] => [...linesUpTo(CODEX_SCRIPTS, 'resume', '"expect":"turn/start"'), '{"exit":1}']

  for (const { vendor, script } of [
    { vendor: 'claude', script: 'crash-before-init' },
    { vendor: 'claude', script: 'masking-unbegun' },
    { vendor: 'codex', script: 'masking-unbegun' },
  ] as const) {
    for (const continued of [false, true]) {
      it(`${vendor}, ${script}, ${continued ? 'continued after a restart' : 'a new run'}: Error, its Session closed and the clean worktree gone`, async () => {
        const world = await startRun(vendor, script, { continued, ...(vendor === 'codex' && continued ? { lines: resumedUnbegun() } : {}) })
        const { outcome } = await world.ended
        expect(outcome).toMatchObject({ kind: 'error' })
        expect(world.results()).toEqual([])
        expect(world.removed).toEqual([worktree])
        expect(world.policyClosed()).toBe(true)
        expect(() => world.session()).toThrow()
        // worfy's own message never waits in the queue as a person's; the transcript tells that it did not go.
        expect(world.events.flatMap((event) => (event.type === 'queue' ? event.items : []))).toEqual([])
        expect(world.events).toContainEqual(expect.objectContaining({ type: 'notice', text: expect.stringContaining('stopped before it began a turn') }))
      })
    }
  }

  it('a message a person wrote meanwhile is theirs all the same: alone in the queue, held, with the reason of the failure', async () => {
    const world = await startRun('claude', 'crash-later', { lines: ['{"fake": "wait_message"}', '{"fake": "wait_release", "name": "crash"}', '{"fake": "crash", "error": "Claude Code process exited with code 1"}'] })
    expect(world.session().send(WORDS)).toBe('queued')
    world.releases.release('crash')
    const { outcome } = await world.ended
    expect(outcome).toMatchObject({ kind: 'needs-you', reason: expect.stringMatching(/^you wrote in its Session, and its turn failed: .*exited with code 1/u) })
    expect(world.removed).toEqual([])
    expect(world.session().queued()).toMatchObject({ items: [{ text: WORDS }], paused: true })
  })
})
