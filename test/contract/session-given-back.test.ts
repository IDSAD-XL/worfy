// The process of a run a person took over (Session.becomeAttended; worfy-polish ticket 442), on both Vendors: Claude Code
// on the fake agent, Codex on the fake app-server (WORFY_CODEX=fake, which test/setup-contract.ts sets), each over its real
// driver and the real Session registry. The variables of a run (WORFY_UNATTENDED, and WORFY_SCHEDULED_RUN of a scheduled
// one) are in the environment of its process and tell the guard of the Harness that no person is there:
// - the first message of a person after the give-back goes to a new process without them, the same conversation resumed,
//   and the old process is gone before the new one starts;
// - before the give-back, and for a message of worfy's own, the process stays the run's;
// - live background tasks and an open request of a Subagent keep the process, and the chat says so once;
// - the report of a task that ended reaches the agent, in a turn of its own, before the process goes.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeReleases, fakeQueryFactory } from '../../src/main/agent/fake-query'
import { limitsStay, REPORT_COMING, REPORT_COMING_PAST_HELD, REPORT_WAIT_MS, SessionRegistry, type Session } from '../../src/main/agent/session'
import { hasExited } from '../../src/main/agent/session/process'
import type { QueryRequest } from '../../src/main/agent/session/types'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { scheduleLaunch } from '../../src/main/schedules/run'
import { claudeSessions } from '../../src/main/vendors/claude/session'
import { codexSessions } from '../../src/main/vendors/codex/session'
import { SCHEDULED_RUN_VARIABLE, UNATTENDED_VARIABLE } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { DEFAULT_SETTINGS } from '../../src/shared/agent/settings'
import { sessionsOf } from '../../src/main/ipc/update'
import { idle as nothingWorks } from '../../src/main/update/idle'
import { removeTestTree } from '../remove'
import { scriptNode } from '../script-node'
import { ms } from '../time-scale'

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/nowhere', on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}))

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** How long a fake app-server, a process of its own, may take to start and answer. */
const UNTIL = { timeout: ms(10_000) }
/** Long enough for a process or a message that must not come to come all the same. */
const settled = () => new Promise((done) => setTimeout(done, ms(100)))

type Vendor = 'claude' | 'codex'
/** A script of three turns for a new conversation, and one that takes messages of a resumed one. */
const SCRIPTS = {
  claude: ['masking-three-turns', 'masking-three-turns'],
  codex: ['masking-three-turns', 'masking-resume'],
} as const

/** The policy of a scheduled run, in Off: its launch adds nothing but the run's own mark. */
const approval: ScheduleApproval = {
  runTemp: '/nowhere/run-temp',
  launch: { mode: () => 'off', environment: () => ({}), judge: () => Promise.resolve({ outcome: 'deny', rule: 'off', hint: null, targets: [] }) },
  judgePush: () => Promise.resolve({ answer: 'ask', decision: { outcome: 'park', rule: 'git-push', hint: null, targets: [] } }),
  close: () => Promise.resolve(),
}

let scratch: string
let repo: string
let registries: SessionRegistry[] = []
let children: ChildProcess[] = []

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worfy-given-back-')))
  repo = join(scratch, 'repo')
  mkdirSync(repo)
  mkdirSync(join(scratch, 'claude-home'))
  vi.stubEnv('WORFY_CLAUDE_HOME', join(scratch, 'claude-home'))
  // The test itself may run in a Session of worfy: its variables would reach the fake app-server.
  vi.stubEnv(UNATTENDED_VARIABLE, undefined)
  vi.stubEnv(SCHEDULED_RUN_VARIABLE, undefined)
})

afterEach(async () => {
  for (const registry of registries) registry.closeAll()
  registries = []
  for (const child of children) {
    if (child.pid === undefined || hasExited(child)) continue
    const exited = new Promise<void>((done) => child.once('exit', () => done()))
    child.kill('SIGKILL')
    await exited
  }
  children = []
  vi.unstubAllEnvs()
  removeTestTree(scratch)
})

/** What a process of the agent started with, and got. */
interface Process {
  unattended: boolean
  scheduled: boolean
  resumed: string | null
  texts: string[]
  /** Whether every process before it was closed when it started. */
  alone: boolean
}

/** What worfy asked a fake app-server for, by its log. */
function codexLog(log: string): { texts: string[]; resumed: string | null } {
  let text = ''
  try {
    text = readFileSync(log, 'utf8')
  } catch {
    // It has not started yet.
  }
  const calls = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as { method?: string; params?: { threadId?: string; input?: { text?: string }[] } })
  return {
    texts: calls.filter((each) => each.method === 'turn/start').map((each) => (each.params?.input ?? []).flatMap((item) => item.text ?? []).join('\n')),
    resumed: calls.find((each) => each.method === 'thread/resume')?.params?.threadId ?? null,
  }
}

/** A scheduled run's Session of `vendor` over its fake: its n-th process plays the n-th script, the last one from then on; the first starts once up() is called. */
function runOf(vendor: Vendor, scripts: readonly string[] = SCRIPTS[vendor], held = false) {
  let up: () => void = () => undefined
  const gate = held ? new Promise<void>((done) => (up = done)) : Promise.resolve()
  const releases = new FakeReleases()
  const script = (n: number): string => scripts[Math.min(n, scripts.length - 1)] ?? ''

  const claudeProcesses: Process[] = []
  const requests: QueryRequest[] = []
  const closed = new Set<number>()
  const fake = fakeQueryFactory({
    scriptsDir: join(REPO_ROOT, 'test', 'fixtures', 'agent-scripts'),
    script: () => script(claudeProcesses.length),
    releases,
    record: (call) => {
      if (call.kind === 'message') claudeProcesses.at(-1)?.texts.push(call.text)
    },
  })
  const claude = claudeSessions(async (request: QueryRequest) => {
    await gate
    requests.push(request)
    const query = await fake(request)
    const n = claudeProcesses.length
    claudeProcesses.push({
      unattended: request.unattended === true,
      scheduled: request.environment?.[SCHEDULED_RUN_VARIABLE] === '1',
      resumed: request.resume ?? null,
      texts: [],
      alone: closed.size === n,
    })
    const close = query.close.bind(query)
    query.close = () => {
      closed.add(n)
      close()
    }
    return query
  })

  const codexProcesses: { env: NodeJS.ProcessEnv; log: string; alone: boolean }[] = []
  const codex = codexSessions(async () => {
    await gate
    const n = codexProcesses.length
    const log = join(scratch, `codex-${n + 1}.log`)
    return {
      runtime: { packaged: false, resourcesPath: '/Resources', platform: process.platform, arch: process.arch },
      appPath: REPO_ROOT,
      clientVersion: '9.9.9',
      env: { ...process.env, WORFY_CODEX_SCRIPT: script(n), WORFY_CODEX_LOG: log },
      spawnProcess: (_file: string, args: readonly string[], options: SpawnOptions): ChildProcess => {
        codexProcesses.push({ env: options.env ?? {}, log, alone: children.every(hasExited) })
        const child = spawn(scriptNode(), args, options)
        children.push(child)
        return child
      },
      log: () => undefined,
    }
  })

  const registry = new SessionRegistry({ sessionsOf: (each) => (each === 'claude' ? claude : codex) })
  registries.push(registry)
  const events: AgentEvent[] = []
  const session = registry.start(repo, undefined, (_id, event) => events.push(event), DEFAULT_SETTINGS, scheduleLaunch(approval), undefined, vendor)
  /** Every process so far. */
  const processes = (): Process[] =>
    vendor === 'claude'
      ? claudeProcesses.map((each) => ({ ...each, texts: [...each.texts] }))
      : codexProcesses.map(({ env, log, alone }) => ({ unattended: env[UNATTENDED_VARIABLE] === '1', scheduled: env[SCHEDULED_RUN_VARIABLE] === '1', alone, ...codexLog(log) }))
  const texts = (): string[][] => processes().map((each) => each.texts)
  const notices = (): string[] => events.flatMap((event) => (event.type === 'notice' ? [event.text] : []))
  const results = (): number => events.filter((event) => event.type === 'result').length
  /** How many background tasks lived, at each change. */
  const taskLists = (): number[] => events.flatMap((event) => (event.type === 'background_tasks' ? [event.tasks.length] : []))
  return { registry, session, processes, texts, notices, results, taskLists, releases, requests, up: () => up() }
}

const idle = (session: Session) => vi.waitFor(() => expect(session.state).toBe('idle'), UNTIL)
/** The settings of the Node the Session goes back to a person with. */
const NODE = { model: null, effort: null, permissionMode: DEFAULT_SETTINGS.permissionMode }

describe.each<Vendor>(['claude', 'codex'])('a run a person took over, on %s', (vendor) => {
  it("the person's first message after the give-back goes to a new process without the run's variables, the same conversation resumed", async () => {
    const { session, processes, texts } = runOf(vendor)
    await idle(session)
    session.send('Audit.', [], { own: true })
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.']]), UNTIL)
    await idle(session)
    const conversation = session.sdkId
    expect(conversation).not.toBeNull()
    expect(processes()[0]).toMatchObject({ unattended: true, scheduled: true, resumed: null })

    await session.becomeAttended(NODE)
    await settled()
    // The give-back alone restarts nothing.
    expect(processes()).toHaveLength(1)

    expect(session.send('Push it.')).toBe('sent')
    expect(session.state).toBe('busy')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
    expect(processes()[1]).toMatchObject({ unattended: false, scheduled: false, resumed: conversation, alone: true })
    await idle(session)
    expect(session.sdkId).toBe(conversation)

    // Once: the process is the person's from now on.
    session.send('And the tests.')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.', 'And the tests.']]), UNTIL)
  })

  it('no person at it: a message before the give-back, and one of worfy itself after it, stay in the process of the run', async () => {
    const { session, processes, texts } = runOf(vendor)
    await idle(session)
    session.send('Audit.')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.']]), UNTIL)
    await idle(session)
    session.send('Continue.')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.', 'Continue.']]), UNTIL)
    await idle(session)

    await session.becomeAttended(NODE)
    session.send('worfy goes on.', [], { own: true })
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.', 'Continue.', 'worfy goes on.']]), UNTIL)
    expect(processes()).toHaveLength(1)
    expect(processes()[0]).toMatchObject({ unattended: true, scheduled: true })
  })

  it('a message that waits in the queue at the give-back goes to the new process', async () => {
    const { session, processes, texts } = runOf(vendor)
    await idle(session)
    session.send('Audit.', [], { own: true })
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.']]), UNTIL)
    await idle(session)
    await session.becomeAttended(NODE)
    session.adoptQueue({ items: [{ id: 'q1', text: 'Push it.', attachments: [] }], paused: false })
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
    expect(processes()[1]).toMatchObject({ unattended: false, scheduled: false, alone: true })
  })

  it('a message of worfy that an Interrupt held goes to the new process once the person sends it with "Send queued"', async () => {
    const { session, processes, texts, up } = runOf(vendor, ['masking-three-turns', SCRIPTS[vendor][1]], true)
    session.send('Audit.', [], { own: true })
    expect(await session.interrupt()).toBe(true)
    await session.becomeAttended(NODE)
    up()
    await idle(session)
    expect(session.queued()).toMatchObject({ items: [{ text: 'Audit.' }], paused: true })
    session.sendQueued()
    await vi.waitFor(() => expect(processes()).toHaveLength(2), UNTIL)
    expect(texts()[0]).toEqual([])
    expect(processes()[1]).toMatchObject({ scheduled: false, alone: true })
  })

  it('given back while its process is still being started: the message goes to one process alone, without the variables', async () => {
    const { session, processes, texts, up } = runOf(vendor, [SCRIPTS[vendor][0]], true)
    await session.becomeAttended(NODE)
    expect(session.send('Push it.')).toBe('sent')
    up()
    await vi.waitFor(() => expect(texts().flat()).toEqual(['Push it.']), UNTIL)
    await idle(session)
    expect(processes().map(({ scheduled, texts: got }) => ({ scheduled, got }))).toEqual([
      { scheduled: true, got: [] },
      { scheduled: false, got: ['Push it.'] },
    ])
    expect(processes()[1]?.alone).toBe(true)
  })
})

describe('a run a person took over while its background tasks live', () => {
  it('the process goes on with them and the chat says so once; the message after their end goes to a new one', async () => {
    // Claude Code alone names its background tasks. Two turns, a task that lives over both.
    const { session, processes, texts, notices, results, releases } = runOf('claude', ['given-back-tasks', 'masking-three-turns'])
    await idle(session)
    session.send('Audit.', [], { own: true })
    await vi.waitFor(() => expect(session.backgroundTasks()).toHaveLength(1), UNTIL)
    await idle(session)
    await session.becomeAttended(NODE)
    expect(notices()).toEqual([])

    for (const [n, text] of ['How is it going?', 'And now?'].entries()) {
      session.send(text)
      await vi.waitFor(() => expect(texts()[0]).toHaveLength(n + 2), UNTIL)
      await idle(session)
    }
    expect(texts()).toEqual([['Audit.', 'How is it going?', 'And now?']])
    expect(session.backgroundTasks()).toHaveLength(1)
    expect(notices()).toEqual([limitsStay('claude', true)])
    const turns = results()

    // The task ends just before the message: Claude Code starts a turn with its report, and the message waits for it.
    releases.release('task')
    await vi.waitFor(() => expect(session.backgroundTasks()).toEqual([]), UNTIL)
    expect(session.send('Push it.')).toBe('queued')
    expect(session.send('And the tests.')).toBe('queued')
    await settled()
    expect(processes()).toHaveLength(1)
    expect(notices()).toEqual([limitsStay('claude', true), REPORT_COMING])
    releases.release('report')
    await vi.waitFor(() => expect(texts()[1]).toEqual(['Push it.', 'And the tests.']), UNTIL)
    // The report's turn ended in the old process, which got neither message.
    expect(results()).toBeGreaterThan(turns)
    expect(texts()[0]).toHaveLength(3)
    expect(processes()[1]).toMatchObject({ unattended: false, scheduled: false, alone: true })
    expect(notices()).toHaveLength(2)
  })

  /** A run given back after a turn in which its task ended, `longer` ms after that; the report has not come. */
  async function endedInTurn(script = 'given-back-task-ended', longer = 0) {
    const run = runOf('claude', [script, 'masking-three-turns'])
    await idle(run.session)
    run.session.send('Audit.', [], { own: true })
    if (longer > 0) {
      await vi.waitFor(() => expect(run.taskLists()).toEqual([1, 0]), UNTIL)
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + longer })
    }
    run.releases.release('turn')
    await vi.waitFor(() => expect(run.results()).toBe(1), UNTIL)
    await idle(run.session)
    expect(run.session.backgroundTasks()).toEqual([])
    await run.session.becomeAttended(NODE)
    return run
  }

  it('a task that ended inside the turn: its report still comes before the process goes', async () => {
    const { session, processes, texts, notices, results, releases } = await endedInTurn()
    expect(session.send('Push it.')).toBe('queued')
    expect(session.queued()).toMatchObject({ items: [{ text: 'Push it.' }], paused: false })
    await settled()
    expect(processes()).toHaveLength(1)
    expect(notices()).toEqual([REPORT_COMING])
    releases.release('report')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
    expect(results()).toBeGreaterThanOrEqual(2)
    expect(processes()[1]).toMatchObject({ unattended: false, alone: true })
  })

  it('a turn that went on after the task ended takes nothing off the wait', async () => {
    try {
      const { session, processes } = await endedInTurn('given-back-task-ended', 2 * REPORT_WAIT_MS)
      expect(session.send('Push it.')).toBe('queued')
      expect(processes()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a report that never comes holds the message for its 30 seconds alone', async () => {
    const { session, processes, texts } = await endedInTurn()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      expect(session.send('Push it.')).toBe('queued')
      expect(REPORT_WAIT_MS).toBe(30_000)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(processes()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(10_000)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
    expect(processes()[1]).toMatchObject({ unattended: false, alone: true })
  })

  it("a message of worfy's own does not wait for the report, and its turn is not taken for the report's", async () => {
    const { session, processes, texts, results, releases } = await endedInTurn('given-back-task-own')
    expect(session.send('worfy goes on.', [], { own: true })).toBe('sent')
    expect(session.send('Push it.')).toBe('queued')
    await vi.waitFor(() => expect(results()).toBe(2), UNTIL)
    await settled()
    expect(texts()).toEqual([['Audit.', 'worfy goes on.']])
    releases.release('report')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.', 'worfy goes on.'], ['Push it.']]), UNTIL)
    expect(processes()).toHaveLength(2)
  })

  it('Codex begins no turn with the end of a task: the message goes to a new process at once (worfy-polish ticket 601)', async () => {
    // One of its two Subagents works on after the turn.
    const { session, processes, texts, notices, taskLists } = runOf('codex', ['subagents-turn', 'masking-resume'])
    await idle(session)
    session.send('Audit.', [], { own: true })
    await vi.waitFor(() => expect(taskLists()).toEqual([1]), UNTIL)
    await idle(session)
    await session.becomeAttended(NODE)
    // The fake ends the Subagent after this request.
    await session.commands()
    await vi.waitFor(() => expect(taskLists()).toEqual([1, 0]), UNTIL)
    expect(session.send('Push it.')).toBe('sent')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
    expect(processes()[1]).toMatchObject({ unattended: false, scheduled: false, alone: true })
    expect(notices()).toEqual([])
  })

  // What else may be in the queue, and what may end the wait. Without held messages: the tests above; with them, held by an
  // Interrupt or put off by Start now: the message goes by itself, past them.
  //   the report's turn ends, or 30 seconds pass   the message goes, what is held stays held
  //   Interrupt in the report's turn, or a crash   every message is held
  //   "Send queued" during the wait                every message goes after the report, in order
  //   close                                        nothing goes
  // A /clear is a message as any other: it waits behind the first.
  describe('beside messages held in the queue', () => {
    const texted = (session: Session): string[] => session.queued().items.map((item) => item.text)
    /** endedInTurn() with "Old." held by an Interrupt before the hand-over. */
    async function withHeld(script = 'given-back-task-ended') {
      const run = runOf('claude', [script, 'masking-three-turns'])
      await idle(run.session)
      run.session.send('Audit.', [], { own: true })
      await vi.waitFor(() => expect(run.taskLists().at(-1)).toBe(0), UNTIL)
      expect(run.session.send('Old.')).toBe('queued')
      const interrupted = run.session.interrupt()
      run.releases.release('turn')
      await interrupted
      await idle(run.session)
      await run.session.becomeAttended(NODE)
      expect(run.session.queued()).toMatchObject({ items: [{ text: 'Old.' }], paused: true })
      return run
    }

    it('"Restart when idle" waits for the message that waits for the report, and not for the held one (worfy-polish ticket 477)', async () => {
      const { registry, session, texts, releases } = await withHeld()
      const quiet = (): boolean => nothingWorks({ sessions: () => sessionsOf(registry), autopilot: () => [] })
      expect(texted(session)).toEqual(['Old.'])
      expect(quiet()).toBe(true)
      expect(session.send('Push it.')).toBe('queued')
      expect(session.state).toBe('idle')
      expect(quiet()).toBe(false)
      releases.release('report')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
      await vi.waitFor(() => expect(quiet()).toBe(true), UNTIL)
      expect(texted(session)).toEqual(['Old.'])
    })

    it('held by an Interrupt: after the report the messages go in their order, and the held one only with "Send queued"', async () => {
      const { session, texts, notices, releases } = await withHeld()
      expect(session.send('Push it.')).toBe('queued')
      expect(session.send('/clear')).toBe('queued')
      expect(notices()).toEqual([REPORT_COMING_PAST_HELD])
      await settled()
      expect(texts()).toEqual([['Audit.']])
      releases.release('report')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.', '/clear']]), UNTIL)
      await idle(session)
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }], paused: true })
      session.sendQueued()
      await vi.waitFor(() => expect(texts()[1]).toEqual(['Push it.', '/clear', 'Old.']), UNTIL)
    })

    it('no report comes: the message goes after its 30 seconds all the same', async () => {
      const { session, processes, texts } = await withHeld()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        expect(session.send('Push it.')).toBe('queued')
        await vi.advanceTimersByTimeAsync(REPORT_WAIT_MS - 1000)
        expect(processes()).toHaveLength(1)
        await vi.advanceTimersByTimeAsync(1000)
      } finally {
        vi.useRealTimers()
      }
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }], paused: true })
    })

    it.each(['before', 'after'])('messages put off by Start now come back %s it: they stay held, first, and it goes', async (when) => {
      const { session, texts, releases } = await endedInTurn()
      const putOff = { items: [{ id: 'put-off', text: 'Later.', attachments: [] }], paused: true }
      if (when === 'before') session.adoptQueue(putOff)
      expect(session.send('Push it.')).toBe('queued')
      if (when === 'after') session.adoptQueue(putOff)
      expect(texted(session)).toEqual(['Later.', 'Push it.'])
      releases.release('report')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.']]), UNTIL)
      await idle(session)
      expect(session.queued()).toMatchObject({ items: [{ text: 'Later.' }], paused: true })
    })

    it("an Interrupt in the report's turn holds them all", async () => {
      const { session, texts, releases } = await withHeld('given-back-two-reports')
      session.send('Push it.')
      releases.release('report')
      await vi.waitFor(() => expect(session.state).toBe('busy'), UNTIL)
      const interrupted = session.interrupt()
      releases.release('end')
      expect(await interrupted).toBe(true)
      await idle(session)
      releases.release('report')
      await settled()
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }, { text: 'Push it.' }], paused: true })
      expect(texts()).toEqual([['Audit.']])
    })

    it('a crash holds them all; what is written after it goes at once', async () => {
      const { session, texts, releases } = await withHeld('given-back-task-crash')
      session.send('Push it.')
      releases.release('report')
      await vi.waitFor(() => expect(session.state).toBe('error'), UNTIL)
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }, { text: 'Push it.' }], paused: true })
      expect(session.send('Go on.')).toBe('sent')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Go on.']]), UNTIL)
      await idle(session)
      expect(texted(session)).toEqual(['Old.', 'Push it.'])
    })

    it('"Send queued" during the wait: they all go after the report, in their order', async () => {
      const { session, texts, releases } = await withHeld()
      session.send('Push it.')
      session.sendQueued()
      await settled()
      expect(texts()).toEqual([['Audit.']])
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }, { text: 'Push it.' }], paused: false })
      releases.release('report')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Old.', 'Push it.']]), UNTIL)
    })

    it('a Session closed during the wait sends nothing', async () => {
      const { session, processes } = await withHeld()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        session.send('Push it.')
        session.close()
        await vi.advanceTimersByTimeAsync(2 * REPORT_WAIT_MS)
      } finally {
        vi.useRealTimers()
      }
      await settled()
      expect(processes()).toHaveLength(1)
    })

    it.each([
      ['one after the other', 'given-back-two-reports'],
      ['in one event', 'given-back-two-at-once'],
    ])('two tasks that ended in one turn, %s, give two reports: the message waits for both, and one written meanwhile goes behind it', async (_how, script) => {
      const { session, processes, texts, notices, results, releases } = await withHeld(script)
      session.send('Push it.')
      releases.release('report')
      await vi.waitFor(() => expect(session.state).toBe('busy'), UNTIL)
      expect(session.send('And the tests.')).toBe('queued')
      releases.release('end')
      await vi.waitFor(() => expect(results()).toBe(2), UNTIL)
      await settled()
      expect(processes()).toHaveLength(1)
      releases.release('report')
      await vi.waitFor(() => expect(texts()).toEqual([['Audit.'], ['Push it.', 'And the tests.']]), UNTIL)
      expect(notices()).toEqual([REPORT_COMING_PAST_HELD])
      expect(texted(session)).toEqual(['Old.'])
    })

    it('the timer is late, as after a sleep of the computer: the next message goes behind the first, and an Interrupt puts both back in their place', async () => {
      const { session, processes } = await withHeld()
      session.send('Push it.')
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * REPORT_WAIT_MS })
      try {
        expect(session.send('And the tests.')).toBe('queued')
        // The first has gone, to a process still being started.
        expect(session.state).toBe('busy')
        expect(texted(session)).toEqual(['Old.', 'And the tests.'])
        expect(await session.interrupt()).toBe(true)
      } finally {
        vi.useRealTimers()
      }
      expect(session.queued()).toMatchObject({ items: [{ text: 'Old.' }, { text: 'Push it.' }, { text: 'And the tests.' }], paused: true })
      await idle(session)
      await settled()
      expect(processes()[1]?.texts).toEqual([])
    })
  })

  it('the chat names the limit of the Vendor whose agent goes on, and what keeps it', () => {
    expect(limitsStay('claude', true)).toMatch(/background tasks .* protected area/u)
    expect(limitsStay('codex', false)).toMatch(/Subagent .* GitHub/u)
    expect(limitsStay('claude', false)).not.toMatch(/GitHub|Codex/u)
  })

  it('a Subagent whose request the person has not answered keeps the process too; the message after the answer goes to a new one', async () => {
    const { session, processes, texts, notices, requests } = runOf('claude')
    await idle(session)
    session.send('Audit.', [], { own: true })
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.']]), UNTIL)
    await idle(session)
    await session.becomeAttended({ ...NODE, permissionMode: 'default' })
    const answer = requests[0]?.canUseTool('Bash', { command: 'ls build' }, { signal: new AbortController().signal, toolUseID: 'toolu_sub_1', agentID: 'agent_sub_1' })
    await vi.waitFor(() => expect(session.openRequests()).toHaveLength(1), UNTIL)

    session.send('How is it going?')
    await vi.waitFor(() => expect(texts()).toEqual([['Audit.', 'How is it going?']]), UNTIL)
    await idle(session)
    expect(notices()).toEqual([limitsStay('claude', false)])
    expect(session.answerPermission(session.openRequests()[0]?.requestId ?? '', 'allow')).toBe(true)
    expect(await answer).toMatchObject({ behavior: 'allow' })

    session.send('Push it.')
    await vi.waitFor(() => expect(texts()[1]).toEqual(['Push it.']), UNTIL)
    expect(processes()[1]).toMatchObject({ unattended: false, alone: true })
  })
})
