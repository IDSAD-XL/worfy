// A scheduled run and what comes of it (worfy-schedules ticket 06; ADR-0118, items 7–9, and how Q1 of the spec holds;
// the spec's table of failures and what the user sees):
// - the events of the run's Session make its outcome: Done, Needs you, Error;
// - background tasks hold the end of the run, and an Interrupt or a message of a person gives them the Session
//   (worfy-polish ticket 316; over the real Sessions: test/contract/schedule-run-handover.test.ts);
// - a request in park raises the Attention item «needs you» and a notification at once, and one without an answer ends
//   the run as Needs you;
// - the hook on `git push`, `gh pr create` and every other write to GitHub asks the policy's judgePush first and then the
//   owner, in Off, Shadow and On alike: the owner's answer, the wait limit and a hard deny;
// - a run on Claude Code gets the Project's private skills, and one that could not be read is named on its line
//   (worfy-polish ticket 369);
// - notifications: none on Done, Missed and Skipped for the Limits or a run under way; one on Interrupted and on
//   Skipped for «Project not found», «model not available» and «consent lost»;
// - the Session starts unattended in the run's worktree with exactly the accepted text and WORFY_SCHEDULED_RUN.
// No git, no model: the worktrees and the Session are stand-ins (the real ones: test/contract/schedule-worktree.test.ts
// and test/contract/schedule-codex-start.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApprovalRequest, Decision } from '../../src/main/agent/auto-approve/policy'
import { PARK_LIMIT_MS, type ParkEnd, type ParkRequest } from '../../src/main/agent/auto-approve/park'
import { Session } from '../../src/main/agent/session'
import type { SessionLaunch } from '../../src/main/agent/session-settings'
import type { ScheduleApproval } from '../../src/main/schedules/approval'
import { ScheduledTurnRefused } from '../../src/main/agent/session/process'
import { isRunSession } from '../../src/main/schedules/run-sessions'
import type { ProjectSkills } from '../../src/main/schedules/skills'
import { TOUCH_MS } from '../../src/main/agent/live-sessions'
import { canvasRunResume, canvasRunSessions, GIVE_BACK_WAIT_MS, noticeOf, RunWatch, runRecord, scheduleLaunch, ScheduledRuns, silentGit, worktreeInUse, WRITE_RETRY_MAX_MS, WRITE_RETRY_MS, type RunSession, type RunSessionStart, type ScheduledRunDeps, type ScheduleItem, type ScheduleRunNote } from '../../src/main/schedules/run'
import { NOT_STARTED_MESSAGE } from '../../src/main/vendors/session'
import { POST_DENIED_MESSAGE, POST_UNANSWERED_MESSAGE, PUSH_DENIED_MESSAGE, scheduledPushGuard } from '../../src/main/vendors/claude/push-guard'
import { SCHEDULED_RUN_VARIABLE } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { TASKS_GRACE_MS } from '../../src/shared/autopilot/cycle'
import { sdkMessageToEvents } from '../../src/shared/vendors/claude/events'
import type { Schedule, ScheduledRun } from '../../src/shared/schedules/schedule'
import type { AutoApprovalMode } from '../../src/shared/settings/app-settings'
import type { SessionAccount } from '../../src/shared/vendors/account'
import { SCHEDULE_HISTORY_MAX, scheduledRunSchema } from '../../src/shared/schedules/schedule'

const SCHEDULE_ID = '0b5f2d1c-7a3e-4c8b-9d6f-1e2a3b4c5d6e'
const ROOT = '/projects/demo'
const WORKTREE = '/projects/demo/.claude/worktrees/schedule-nightly-audit-20261204-0740'
const BRANCH = 'schedule/nightly-audit/2026-12-04-0740'
const PLANNED = Date.UTC(2026, 11, 4, 6, 40)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** The notification of a run a restart cut off and worfy did not continue. */
const INTERRUPTED_BODY = 'Interrupted in demo: worfy restarted during the run and did not continue it'
/** A prompt with spaces at its ends and a line break: the Session gets it as it is. */
const PROMPT = '  Audit the dependencies.\nWrite what you find.  '

const at = (event: Record<string, unknown>): AgentEvent => ({ at: PLANNED, ...event }) as AgentEvent
const result = (more: Record<string, unknown> = {}): AgentEvent =>
  at({
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: 'Done.',
    costUsd: 0,
    durationMs: 1,
    numTurns: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: null,
    interrupted: false,
    ...more,
  })
const parked = (requestId: string): AgentEvent =>
  at({ type: 'permission_request', requestId, subject: 'Bash', toolName: 'Bash', toolUseId: 't1', input: { command: 'git push' }, title: null, description: null, blockedPath: null, suggestions: [], options: [{ id: 'allow', label: 'Allow', kind: 'allow' }], parked: { rule: 'git-push', targets: [] } })
const tasks = (...ids: string[]): AgentEvent => at({ type: 'background_tasks', tasks: ids.map((taskId) => ({ taskId, taskType: 'local_bash', description: null })) })
const queue = (...texts: string[]): AgentEvent => at({ type: 'queue', items: texts.map((text, index) => ({ id: `q${index}`, text })), paused: false })
const state = (value: string): AgentEvent => at({ type: 'state', state: value, error: null })
const resolved = (requestId: string, decision: string): AgentEvent => at({ type: 'permission_resolved', requestId, decision })

function schedule(more: Partial<Schedule> = {}): Schedule {
  return {
    id: SCHEDULE_ID,
    name: 'Nightly audit',
    projectId: 'demo-0001',
    vendor: 'claude',
    model: 'claude-opus-4-5',
    modelAlias: null,
    prompt: PROMPT,
    rule: { freq: 'DAILY', interval: 1, byDay: [], byMonthDay: [], byHour: [7], byMinute: [40], count: null, until: null, start: '2026-12-01T07:40', timeZone: 'Europe/Berlin' } as unknown as Schedule['rule'],
    limits: 'global',
    slug: 'nightly-audit',
    handledUntil: PLANNED,
    paused: null,
    consent: { fingerprint: 'f', acceptedAt: 0, from: { kind: 'form' } },
    ...more,
  }
}

/** A Session stand-in: the test sends its events. */
class FakeSession implements RunSession {
  readonly nodeId = 'node-1'
  account: SessionAccount | null = null
  listener: ((sessionId: string, event: AgentEvent) => void) | null = null
  closed = false
  givenBack = false
  interrupted = false
  id = 'session-1'
  /** What close() waits for: the exit of the process. */
  exit: Promise<void> = Promise.resolve()
  sessionId(): string {
    return this.id
  }
  /** An event under another id: the Vendor renamed the Session (a Codex thread id, an SDK session id). */
  emitAs(sessionId: string, event: AgentEvent): void {
    this.id = sessionId
    this.listener?.(sessionId, event)
  }
  observe(listener: (sessionId: string, event: AgentEvent) => void): () => void {
    this.listener = listener
    return () => (this.listener = null)
  }
  emit(event: AgentEvent): void {
    this.listener?.(this.id, event)
  }
  giveBack(): Promise<void> {
    this.givenBack = true
    return Promise.resolve()
  }
  close(): Promise<void> {
    this.closed = true
    return this.exit
  }
  interrupt(): Promise<void> {
    this.interrupted = true
    return Promise.resolve()
  }
}

const approvalStub = (mode: AutoApprovalMode = 'on', push: Awaited<ReturnType<ScheduleApproval['judgePush']>>['answer'] = 'ask'): ScheduleApproval & { closed: boolean; tempGone: boolean } => {
  const stub = {
    closed: false,
    /** Whether the run's folder for temporary files is removed. */
    tempGone: false,
    runTemp: '/data/schedule-tmp/run',
    launch: {
      mode: () => mode,
      environment: (): Record<string, string> => (mode === 'off' ? {} : { TMPDIR: '/data/schedule-tmp/run' }),
      judge: () => Promise.resolve<Decision>({ outcome: 'allow', rule: 'r', hint: null, targets: [] }),
      parks: () => !stub.closed,
    },
    judgePush: () => Promise.resolve({ answer: push, decision: { outcome: push === 'refuse' ? 'hard-deny' : 'park', rule: push === 'refuse' ? 'git-force-push' : 'git-push', hint: push === 'refuse' ? 'Never force-push.' : null, targets: [] } as Decision }),
    close: async (temp: 'keep' | Promise<unknown> | undefined = undefined) => {
      stub.closed = true
      if (temp === 'keep') return
      await temp
      stub.tempGone = true
    },
  }
  return stub
}

interface Harness {
  runs: ScheduledRuns
  lines: ScheduledRun[]
  items: ScheduleItem[]
  resolvedItems: string[]
  notes: ScheduleRunNote[]
  starts: RunSessionStart[]
  session: FakeSession
  approval: ReturnType<typeof approvalStub>
  removed: string[]
  paused: string[]
  dropped: string[]
}

function harness(over: Partial<ScheduledRunDeps> & { schedule?: Partial<Schedule>; clean?: boolean } = {}): Harness {
  const lines: ScheduledRun[] = []
  const items: ScheduleItem[] = []
  const resolvedItems: string[] = []
  const notes: ScheduleRunNote[] = []
  const starts: RunSessionStart[] = []
  const removed: string[] = []
  const paused: string[] = []
  const dropped: string[] = []
  const session = new FakeSession()
  const approval = approvalStub()
  const current = schedule(over.schedule)
  const deps: ScheduledRunDeps = {
    store: {
      get: () => current,
      history: () => [...lines].reverse(),
      putRun: (_id, line) => {
        const index = lines.findIndex((each) => each.id === line.id)
        if (index === -1) lines.push(line)
        else lines[index] = line
      },
      pause: (id) => {
        paused.push(id)
        return current
      },
      dropConsent: (id) => {
        dropped.push(id)
        return current
      },
    },
    project: () => ({ name: 'demo', root: ROOT }),
    model: (each) => Promise.resolve(each.model),
    consentHolds: () => true,
    mayStart: () => ({ ok: true }),
    worktrees: {
      isRepository: () => Promise.resolve(true),
      make: () => Promise.resolve({ path: WORKTREE, branch: BRANCH, base: 'abc123', offline: false }),
      removeIfClean: (_root, made) => {
        if (over.clean === false) return Promise.resolve(false)
        removed.push(made.path)
        return Promise.resolve(true)
      },
    },
    worktreeInUse: () => Promise.resolve(null),
    sessionLiveIn: () => false,
    removeTemp: () => Promise.resolve(),
    approval: () => Promise.resolve(approval),
    startSession: (start) => {
      starts.push(start)
      return Promise.resolve(session)
    },
    attention: {
      raise: (item) => items.push(item),
      resolve: (scheduleId, _projectId, run) => resolvedItems.push(`${scheduleId} ${run}`),
    },
    notify: (note) => notes.push(note),
    now: () => PLANNED,
    ...over,
  }
  return { runs: new ScheduledRuns(deps), lines, items, resolvedItems, notes, starts, session, approval, removed, paused, dropped }
}

describe('RunWatch: the events of the Session make the outcome', () => {
  it('the end of the turn without a request or an error is Done', () => {
    const watch = new RunWatch('Claude Code')
    expect(watch.take(at({ type: 'state', state: 'busy', error: null }))).toEqual([])
    expect(watch.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('a turn that ended with an error is Error, with its reason', () => {
    const watch = new RunWatch('Claude Code')
    expect(watch.take(result({ isError: true, error: 'API Error: 529 overloaded' }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'API Error: 529 overloaded' } }])
  })

  it('a failure without a text, or with a blank one, gets words: a line takes no empty reason (worfy-polish ticket 396)', () => {
    for (const error of [null, '', ' \n']) {
      expect(new RunWatch('Claude Code').take(result({ isError: true, error }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The turn ended with an error' } }])
      expect(new RunWatch('Codex').take(at({ type: 'state', state: 'error', error }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The Session stopped with an error' } }])
    }
  })

  it('a Session that failed, or closed before its turn ended, is Error', () => {
    expect(new RunWatch('Codex').take(at({ type: 'state', state: 'error', error: 'Codex exited' }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'Codex exited' } }])
    expect(new RunWatch('Codex').take(at({ type: 'state', state: 'closed', error: null }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The Session closed before its turn ended' } }])
  })

  it('a sign-in that failed is Needs you, at once and at the end', () => {
    const signedOut = new RunWatch('Claude Code')
    expect(signedOut.take(at({ type: 'account', loggedIn: false, subscriptionType: null, apiProvider: null, tokenSource: null }))).toEqual([{ kind: 'needs-you', reason: 'Claude Code is signed out' }])
    expect(signedOut.take(at({ type: 'state', state: 'error', error: 'not logged in' }))).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'Claude Code is signed out' } }])
  })

  // worfy-polish ticket 528. The shape of the event is that of the SDK's types (SDKRateLimitInfo), not of a recorded one.
  describe('a window the Vendor refuses', () => {
    const LIMITS = [{ kind: 'end', outcome: { kind: 'needs-you', reason: 'the Limits ran out' } }]
    const DONE = [{ kind: 'end', outcome: { kind: 'done' } }]
    const told = (watch: RunWatch, info: Record<string, unknown>): unknown[] =>
      sdkMessageToEvents({ type: 'rate_limit_event', uuid: 'u', session_id: 's', rate_limit_info: { rateLimitType: 'five_hour', resetsAt: PLANNED / 1000 + 7200, ...info } }, PLANNED).flatMap((event) => watch.take(event))
    const refused = (): RunWatch => {
      const watch = new RunWatch('Claude Code')
      expect(told(watch, { status: 'rejected' })).toEqual([])
      return watch
    }

    it('with a turn that went through on extra usage is Done, and nobody is told', () => {
      const watch = new RunWatch('Claude Code')
      expect(told(watch, { status: 'rejected', overageStatus: 'allowed', overageInUse: true, isUsingOverage: true })).toEqual([])
      expect(watch.take(result())).toEqual(DONE)
    })

    it('with a turn that ended with an error is Needs you: by any error, by a Session that failed, by one that closed', () => {
      expect(refused().take(result({ isError: true, error: "You've hit your limit · resets 3pm" }))).toEqual(LIMITS)
      expect(refused().take(result({ isError: true, error: 'rate limited' }))).toEqual(LIMITS)
      expect(refused().take(result({ isError: true, error: null }))).toEqual(LIMITS)
      expect(refused().take(at({ type: 'state', state: 'error', error: 'Claude Code exited' }))).toEqual(LIMITS)
      expect(refused().take(at({ type: 'state', state: 'closed', error: null }))).toEqual(LIMITS)
    })

    it('a quota of Codex and a refusal told only by its text are Needs you too', () => {
      const quota = new RunWatch('Codex')
      quota.take(at({ type: 'limit_reached', vendor: 'codex', windowId: null, resetsAt: null, reason: 'quota' }))
      expect(quota.take(result({ isError: true, error: 'refused' }))).toEqual(LIMITS)
      expect(new RunWatch('Claude Code').take(result({ isError: true, error: "You've hit your limit · resets 3pm" }))).toEqual(LIMITS)
    })

    it('an error that is not the refusal stays an Error: a passing 429, a status allowed since, a later turn', () => {
      const text = 'API Error: Rate limited (not your usage limit)'
      expect(refused().take(result({ isError: true, error: text }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: text } }])
      const crashed = [{ kind: 'end', outcome: { kind: 'error', reason: 'crashed' } }]
      const allowed = refused()
      told(allowed, { status: 'allowed' })
      expect(allowed.take(result({ isError: true, error: 'crashed' }))).toEqual(crashed)
      const later = refused()
      later.take(tasks('t1'))
      expect(later.take(result())).toEqual([])
      later.take(tasks())
      later.take(at({ type: 'state', state: 'busy', error: null }))
      expect(later.take(result({ isError: true, error: 'crashed' }))).toEqual(crashed)
      // Told between two turns: it is not of the next one.
      const between = new RunWatch('Claude Code')
      between.take(tasks('t1'))
      between.take(result())
      told(between, { status: 'rejected' })
      between.take(tasks())
      between.take(at({ type: 'state', state: 'busy', error: null }))
      expect(between.take(result({ isError: true, error: 'crashed' }))).toEqual(crashed)
    })

    it('a Session that closes after its turn went through on extra usage was not refused', () => {
      const watch = refused()
      watch.take(tasks('t1'))
      watch.take(result())
      expect(watch.take(at({ type: 'state', state: 'closed', error: null }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The Session closed before its turn ended' } }])
    })
  })

  it('a request in park needs you at once; answered, the run goes on to Done', () => {
    const watch = new RunWatch('Claude Code')
    expect(watch.take(parked('r1'))).toEqual([{ kind: 'needs-you', reason: 'Bash waits for your answer' }])
    expect(watch.take(resolved('r1', 'allow'))).toEqual([{ kind: 'answered' }])
    expect(watch.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  /** A watch with a request in park that was withdrawn after `waitedMs`. */
  const withdrawn = (waitedMs: number, ...before: AgentEvent[]): RunWatch => {
    let now = PLANNED
    const watch = new RunWatch('Claude Code', () => now)
    for (const event of [...before, parked('r1')]) watch.take(event)
    now += waitedMs
    expect(watch.take(resolved('r1', 'cancelled'))).toEqual([])
    return watch
  }
  const needsYou = (reason: string) => [{ kind: 'end', outcome: { kind: 'needs-you', reason } }]

  it('a request in park that got no answer in its 60 minutes ends the run as Needs you, whatever its turn ended with', () => {
    // A timer may fire a hair early by the clock of the Machine.
    for (const waitedMs of [PARK_LIMIT_MS, PARK_LIMIT_MS - 5]) {
      expect(withdrawn(waitedMs).take(result())).toEqual(needsYou('Bash got no answer in 60 minutes'))
      expect(withdrawn(waitedMs).take(result({ isError: true, error: 'x' }))).toEqual(needsYou('Bash got no answer in 60 minutes'))
    }
  })

  it('a request withdrawn before its 60 minutes names what ended it: the Interrupt, the failure, or that nobody answered', () => {
    expect(withdrawn(MINUTE).take(result({ interrupted: true }))).toEqual(needsYou('its turn was interrupted'))
    expect(withdrawn(59 * MINUTE).take(result())).toEqual(needsYou('Bash stopped waiting before you answered'))
    const failed = { kind: 'end', outcome: { kind: 'error', reason: 'API Error: 500' } }
    expect(withdrawn(MINUTE).take(result({ isError: true, error: 'API Error: 500' }))).toEqual([failed])
    expect(withdrawn(MINUTE).take(state('closed'))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The Session closed before its turn ended' } }])
  })

  it("a Subagent's request in park when the turn ends with live tasks: the run goes on, and ends as Needs you with the true reason", () => {
    // The Subagent was stopped after the `result`: its request goes, another task lives on.
    const open = (): RunWatch => {
      const watch = new RunWatch('Claude Code', () => PLANNED)
      for (const event of [tasks('t1'), parked('r1'), state('needs_permission')]) watch.take(event)
      expect(watch.take(result())).toEqual([])
      for (const event of [resolved('r1', 'cancelled'), state('busy'), state('idle')]) expect(watch.take(event)).toEqual([])
      expect(watch.take(tasks())).toEqual([])
      expect(watch.turnDue).toBe(true)
      return watch
    }
    expect(open().noTurnCame()).toEqual(needsYou('Bash stopped waiting before you answered'))
    const next = open()
    next.take(state('busy'))
    expect(next.take(result())).toEqual(needsYou('Bash stopped waiting before you answered'))
  })

  it("a Subagent's request that waits on after the turn: answered, the run goes on; a run a person took over says that it waited (worfy-polish ticket 408)", () => {
    const open = (): RunWatch => {
      const watch = new RunWatch('Claude Code', () => PLANNED)
      for (const event of [tasks('t1'), parked('r1'), state('needs_permission')]) watch.take(event)
      return watch
    }
    const answered = open()
    for (const event of [result(), state('idle')]) expect(answered.take(event)).toEqual([])
    expect(answered.take(resolved('r1', 'allow'))).toEqual([{ kind: 'answered' }])
    for (const event of [tasks(), state('busy')]) expect(answered.take(event)).toEqual([])
    expect(answered.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])

    const written = open()
    written.take(queue('And the docs?'))
    expect(written.take(result())).toEqual(needsYou('Bash waited for your answer when the run ended'))
  })

  it('a turn that starts while the request waits is a new turn: its own end is judged', () => {
    const watch = new RunWatch('Claude Code', () => PLANNED)
    for (const event of [tasks('t1', 't2'), parked('r1'), state('needs_permission'), result(), state('idle'), tasks('t1')]) watch.take(event)
    for (const event of [state('busy'), state('needs_permission'), resolved('r1', 'allow'), state('busy'), tasks()]) watch.take(event)
    expect(watch.turnDue).toBe(false)
    expect(watch.take(result({ isError: true, error: 'API Error: 500' }))).toEqual([])
    expect(watch.noTurnCame()).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'API Error: 500' } }])
  })

  it('a request still in park at the clean end of a turn is Needs you; at a failure the failure stands, at an Interrupt the Interrupt', () => {
    const open = (): RunWatch => {
      const watch = new RunWatch('Claude Code', () => PLANNED)
      for (const event of [parked('r1'), state('needs_permission')]) watch.take(event)
      return watch
    }
    // Codex lists no tasks: its Subagent may wait on in the Session, so the words do not say the wait is over.
    expect(open().take(result())).toEqual(needsYou('Bash waited for your answer when the run ended'))
    expect(open().take(result({ isError: true, error: 'API Error: 500' }))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'API Error: 500' } }])
    expect(open().take(result({ interrupted: true }))).toEqual(needsYou('its turn was interrupted'))
    const answered = open()
    for (const event of [resolved('r1', 'allow'), state('busy')]) answered.take(event)
    expect(answered.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('a request put in park between the turns and answered there holds nothing: the turn after it is judged by its own end', () => {
    const watch = new RunWatch('Claude Code', () => PLANNED)
    for (const event of [tasks('t1'), result(), state('idle'), parked('r1')]) watch.take(event)
    expect(watch.take(resolved('r1', 'allow'))).toEqual([{ kind: 'answered' }])
    watch.take(tasks())
    expect(watch.turnDue).toBe(true)
    watch.take(state('busy'))
    expect(watch.turnDue).toBe(false)
    expect(watch.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('a turn a task ended in is not the end: the turn the end of the task starts may come yet', () => {
    const watch = new RunWatch('Claude Code')
    // needs_permission and back is one turn.
    for (const event of [tasks('t1', 't2'), tasks(), state('needs_permission'), state('busy')]) watch.take(event)
    expect(watch.turnDue).toBe(false)
    expect(watch.take(result())).toEqual([])
    expect(watch.turnDue).toBe(true)
    for (const event of [state('idle'), state('busy')]) watch.take(event)
    expect(watch.turnDue).toBe(false)
    // No task ended in this one: it ends the run at once.
    expect(watch.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('so is a later turn a task ended in, with a request answered after that', () => {
    const watch = new RunWatch('Claude Code')
    for (const event of [tasks('t1'), result(), state('idle'), state('busy'), tasks(), state('needs_permission'), state('busy')]) watch.take(event)
    expect(watch.take(result())).toEqual([])
    expect(watch.turnDue).toBe(true)
  })

  it('a turn that only started tasks waits for them, and one that ends some of them waits for the rest', () => {
    const watch = new RunWatch('Claude Code')
    for (const event of [tasks('t1'), tasks('t1', 't2'), tasks('t2')]) watch.take(event)
    expect(watch.take(result())).toEqual([])
    expect(watch.turnDue).toBe(false)
    watch.take(tasks())
    expect(watch.noTurnCame()).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('an interrupted turn is Needs you, whatever error it carries: the person goes on in the Session', () => {
    expect(new RunWatch('Claude Code').take(result({ interrupted: true, isError: true, error: 'aborted' }))).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'its turn was interrupted' } }])
  })

  it('the end of a turn with live background tasks ends nothing; the end of the turn after them does', () => {
    const watch = new RunWatch('Claude Code')
    watch.take(tasks('t1', 't2'))
    expect(watch.take(result())).toEqual([])
    expect(watch.turnDue).toBe(false)
    watch.take(tasks('t2'))
    expect(watch.turnDue).toBe(false)
    watch.take(tasks())
    expect(watch.turnDue).toBe(true)
    watch.take(state('busy'))
    expect(watch.turnDue).toBe(false)
    expect(watch.noTurnCame()).toEqual([])
    expect(watch.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('an error of a turn with live tasks is kept: the next turn may make it good, and without one it is the end', () => {
    const failed = (): RunWatch => {
      const watch = new RunWatch('Claude Code')
      watch.take(tasks('t1'))
      expect(watch.take(result({ isError: true, error: 'API Error: 529' }))).toEqual([])
      watch.take(tasks())
      return watch
    }
    const good = failed()
    good.take(state('busy'))
    expect(good.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
    expect(failed().noTurnCame()).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'API Error: 529' } }])
  })

  it('a run that needs a person does not wait for its tasks: they go to the person with the Session', () => {
    const watch = new RunWatch('Claude Code')
    watch.take(tasks('t1'))
    watch.take(at({ type: 'limit_reached', vendor: 'claude', windowId: 'five_hour', resetsAt: null, reason: 'window' }))
    expect(watch.take(result({ isError: true, error: 'rate limited' }))).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'the Limits ran out' } }])
  })

  it('a message in the queue at the end of a turn is Needs you, with live tasks too; one taken out again is none', () => {
    const written = new RunWatch('Claude Code')
    written.take(tasks('t1'))
    written.take(queue('Also check the changelog.'))
    expect(written.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'you wrote in its Session' } }])
    const withdrawn = new RunWatch('Claude Code')
    withdrawn.take(queue('Also check the changelog.'))
    withdrawn.take(queue())
    expect(withdrawn.take(result())).toEqual([{ kind: 'end', outcome: { kind: 'done' } }])
  })

  it('a message behind a failure is Needs you with the reason of the failure', () => {
    const turn = new RunWatch('Claude Code')
    turn.take(queue('Go on.'))
    expect(turn.take(result({ isError: true, error: 'API Error: 500' }))).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'you wrote in its Session, and its turn failed: API Error: 500' } }])
  })

  it('a Session closed with a message in its queue is Error: nobody can go on in it', () => {
    const watch = new RunWatch('Claude Code')
    watch.take(queue('Go on.'))
    expect(watch.take(state('closed'))).toEqual([{ kind: 'end', outcome: { kind: 'error', reason: 'The Session closed before its turn ended' } }])
  })

  it('a message that starts a turn while the run waits for its tasks is Needs you at once', () => {
    const watch = new RunWatch('Claude Code')
    watch.take(tasks('t1'))
    watch.take(result())
    expect(watch.take(at({ type: 'prompt', text: 'How far are you?' }))).toEqual([{ kind: 'end', outcome: { kind: 'needs-you', reason: 'you wrote in its Session' } }])
  })

  it('after the end nothing more counts', () => {
    const watch = new RunWatch('Claude Code')
    watch.take(result())
    expect(watch.take(result({ isError: true, error: 'x' }))).toEqual([])
    expect(watch.take(at({ type: 'state', state: 'closed', error: null }))).toEqual([])
  })
})

describe('noticeOf: the table of failures, Attention items and notifications', () => {
  it('no notification on Done, Missed and Skipped for the Limits or a run under way', () => {
    expect(noticeOf({ kind: 'done' })).toEqual({ item: null, notify: false })
    expect(noticeOf({ kind: 'missed', reason: 'Mac asleep', count: 2 })).toEqual({ item: null, notify: false })
    expect(noticeOf({ kind: 'skipped', reason: 'Limits' })).toEqual({ item: null, notify: false })
    expect(noticeOf({ kind: 'skipped', reason: 'previous run still in progress' })).toEqual({ item: null, notify: false })
    // The pause of the Project (worfy-polish 183, ticket 05): the person paused it, so nothing tells them of it.
    expect(noticeOf({ kind: 'skipped', reason: 'Project is paused' })).toEqual({ item: null, notify: false })
  })

  it('a notification on Interrupted, Error, Timed out and Needs you; an item on Needs you', () => {
    expect(noticeOf({ kind: 'interrupted' })).toEqual({ item: null, notify: true })
    expect(noticeOf({ kind: 'error', reason: 'x' })).toEqual({ item: null, notify: true })
    expect(noticeOf({ kind: 'timed-out' })).toEqual({ item: null, notify: true })
    expect(noticeOf({ kind: 'needs-you', reason: 'x' })).toEqual({ item: 'needs-you', notify: true })
  })

  it('an item and a notification on Skipped for «Project not found», «model not available» and «consent lost»', () => {
    expect(noticeOf({ kind: 'skipped', reason: 'Project not found' })).toEqual({ item: 'project-not-found', notify: true })
    expect(noticeOf({ kind: 'skipped', reason: 'model not available' })).toEqual({ item: 'model-not-available', notify: true })
    expect(noticeOf({ kind: 'skipped', reason: 'consent lost' })).toEqual({ item: 'needs-accept', notify: true })
  })

  it('a Missed over 6 hours is an item without a notification; a pause after three failures is both', () => {
    expect(noticeOf({ kind: 'missed-long', count: 3 })).toEqual({ item: 'missed', notify: false })
    expect(noticeOf({ kind: 'paused-after-failures' })).toEqual({ item: 'paused-after-failures', notify: true })
  })
})

describe('scheduleLaunch and the push hook: the owner is asked in Off, Shadow and On', () => {
  const push: ApprovalRequest = { tool: 'Bash', input: { command: 'git push -u origin HEAD' } }
  const call = { toolUseId: 't1', signal: new AbortController().signal }

  for (const mode of ['off', 'shadow', 'on'] as const) {
    it(`${mode}: the launch is unattended with WORFY_SCHEDULED_RUN, and a push waits for the owner's answer`, async () => {
      const launch: SessionLaunch = scheduleLaunch(approvalStub(mode))
      expect(launch.unattended).toBe(true)
      expect(launch.approval?.environment()).toMatchObject({ [SCHEDULED_RUN_VARIABLE]: '1' })
      const asked: ParkRequest[] = []
      const judgePush = launch.approval?.judgePush
      if (judgePush === undefined) throw new Error('the launch carries no judgePush')
      const guard = scheduledPushGuard({
        active: () => true,
        judge: (request, where) => judgePush(request, { ...where, sessionId: 's', started: {} }),
        park: (request) => {
          asked.push(request)
          return Promise.resolve<ParkEnd>({ outcome: 'answered', option: 'allow', kind: 'allow' })
        },
      })
      expect(await guard('Bash', push.input, WORKTREE, call)).toEqual({ allow: true, asked: true })
      expect(asked).toHaveLength(1)
      expect(asked[0]).toMatchObject({ toolName: 'Bash', rule: 'git-push', agent: null })
      // A Subagent's push waits as the Subagent's (worfy-polish ticket 408).
      await guard('Bash', push.input, WORKTREE, { ...call, agent: 'a1b2' })
      expect(asked[1]).toMatchObject({ agent: 'a1b2' })
    })
  }

  const guardWith = (end: ParkEnd, answer: 'ask' | 'refuse' = 'ask', active = true) => {
    const asked: ParkRequest[] = []
    const judged: ApprovalRequest[] = []
    const guard = scheduledPushGuard({
      active: () => active,
      judge: (request) => {
        judged.push(request)
        return Promise.resolve({ answer, decision: { outcome: answer === 'refuse' ? 'hard-deny' : 'park', rule: answer === 'refuse' ? 'git-force-push' : 'git-push', hint: answer === 'refuse' ? 'Never force-push.' : null, targets: [] } })
      },
      park: (request) => {
        asked.push(request)
        return Promise.resolve(end)
      },
    })
    return { guard, asked, judged }
  }

  it("the owner's Deny refuses the push", async () => {
    const { guard } = guardWith({ outcome: 'answered', option: 'deny', kind: 'deny' })
    expect(await guard('Bash', { command: 'gh pr create --fill' }, WORKTREE, call)).toMatchObject({ allow: false })
  })

  it('no answer within the limit refuses it, and says that the owner did not answer', async () => {
    const { guard } = guardWith({ outcome: 'expired' })
    const decision = await guard('Bash', push.input, WORKTREE, call)
    expect(decision.allow).toBe(false)
    expect(decision).toMatchObject({ reason: expect.stringContaining('no answer') })
  })

  it('a hard deny is refused without a question, with the rule\'s hint', async () => {
    const { guard, asked } = guardWith({ outcome: 'answered', option: 'allow', kind: 'allow' }, 'refuse')
    expect(await guard('Bash', { command: 'git push --force origin main' }, WORKTREE, call)).toEqual({ allow: false, reason: expect.stringContaining('Never force-push.') })
    expect(asked).toEqual([])
  })

  it('a push inside another command is found; a command without one is not judged', async () => {
    const { guard, judged } = guardWith({ outcome: 'answered', option: 'allow', kind: 'allow' })
    expect(await guard('Bash', { command: 'git status' }, WORKTREE, call)).toEqual({ allow: true })
    expect(await guard('Read', { file_path: '/x' }, WORKTREE, call)).toEqual({ allow: true })
    expect(judged).toEqual([])
    expect(await guard('Bash', { command: 'git commit -m x && git push' }, WORKTREE, call)).toEqual({ allow: true, asked: true })
    expect(judged).toHaveLength(1)
  })

  it('a push through the PowerShell tool waits for the owner too', async () => {
    const { guard, asked } = guardWith({ outcome: 'answered', option: 'deny', kind: 'deny' })
    expect(await guard('PowerShell', { command: 'git push origin HEAD' }, WORKTREE, call)).toEqual({ allow: false, reason: PUSH_DENIED_MESSAGE })
    expect(asked).toHaveLength(1)
  })

  it('`gh pr new`, the alias of `gh pr create`, waits for the owner too', async () => {
    const { guard, asked } = guardWith({ outcome: 'answered', option: 'deny', kind: 'deny' })
    expect(await guard('Bash', { command: 'gh pr new --fill' }, WORKTREE, call)).toEqual({ allow: false, reason: PUSH_DENIED_MESSAGE })
    expect(asked).toHaveLength(1)
  })

  const POSTS = ['gh pr comment 7 --body "Looks good"', 'gh pr review 7 --request-changes --body-file r.md', 'gh api --method POST "repos/acme/shop/pulls/7/reviews" --input /tmp/review-7.json']

  it.each(POSTS)('a comment or a review waits for the owner as a push does: %s', async (command) => {
    const allowed = guardWith({ outcome: 'answered', option: 'allow', kind: 'allow' })
    expect(await allowed.guard('Bash', { command }, WORKTREE, call)).toEqual({ allow: true, asked: true })
    expect(allowed.judged).toEqual([{ tool: 'Bash', input: { command } }])
    expect(allowed.asked).toEqual([expect.objectContaining({ input: { command }, note: expect.stringMatching(/^A scheduled run wants to write to GitHub \(gh .+\): only the owner decides\.$/) as unknown })])

    expect(await guardWith({ outcome: 'answered', option: 'deny', kind: 'deny' }).guard('Bash', { command }, WORKTREE, call)).toEqual({ allow: false, reason: POST_DENIED_MESSAGE })
    expect(await guardWith({ outcome: 'expired' }).guard('Bash', { command }, WORKTREE, call)).toEqual({ allow: false, reason: POST_UNANSWERED_MESSAGE })
    // Allowed, but worfy could not let it start (worfy-polish ticket 504): not that nobody answered.
    for (const each of [command, 'git push origin main']) {
      expect(await guardWith({ outcome: 'not-started' }).guard('Bash', { command: each }, WORKTREE, call)).toEqual({ allow: false, reason: NOT_STARTED_MESSAGE })
    }
    const refused = guardWith({ outcome: 'answered', option: 'allow', kind: 'allow' }, 'refuse')
    expect(await refused.guard('Bash', { command }, WORKTREE, call)).toEqual({ allow: false, reason: expect.stringMatching(/^This write to GitHub is refused/) as unknown })
    expect(refused.asked).toEqual([])
  })

  it('reading a pull request asks no one', async () => {
    const { guard, judged, asked } = guardWith({ outcome: 'answered', option: 'deny', kind: 'deny' })
    for (const command of ['gh pr view 7 --comments', 'gh pr diff 7', 'gh api repos/acme/shop/pulls/7/comments --paginate']) {
      expect(await guard('Bash', { command }, WORKTREE, call), command).toEqual({ allow: true })
    }
    expect([judged, asked]).toEqual([[], []])
  })

  it('a Session a person leads now is never asked about: judgePush is not called', async () => {
    const { guard, judged, asked } = guardWith({ outcome: 'answered', option: 'allow', kind: 'allow' }, 'ask', false)
    expect(await guard('Bash', push.input, WORKTREE, call)).toEqual({ allow: true })
    expect(judged).toEqual([])
    expect(asked).toEqual([])
  })
})

describe("ScheduledRuns: the Project's private skills (worfy-polish 369)", () => {
  const FOLDER = '/harness home/projects/demo/state/human-review'
  const found = (): Promise<ProjectSkills> => Promise.resolve({ folder: FOLDER, names: ['human-review'], failed: null })
  const broken = (): Promise<ProjectSkills> => Promise.resolve({ folder: null, names: [], failed: 'profile failed with exit code 1' })

  it("a run on Claude Code gets the folder of the Project's root, and its line says nothing of it", async () => {
    const skills = vi.fn(found)
    const h = harness({ skills })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(skills.mock.calls).toEqual([[ROOT]])
    expect(h.starts[0]?.launch.privateSkills).toBe(FOLDER)
    expect(line).not.toHaveProperty('skillsMissing')
  })

  it('a read that failed holds no run: it starts without the folder, and its line keeps the reason to the end', async () => {
    const h = harness({ skills: broken })
    const { line, ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(h.starts).toHaveLength(1)
    expect(h.starts[0]?.launch).not.toHaveProperty('privateSkills')
    expect(line).toMatchObject({ skillsMissing: 'profile failed with exit code 1', sessionId: 'session-1' })
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, skillsMissing: 'profile failed with exit code 1' })
    expect(scheduledRunSchema.parse(h.lines.at(-1)).skillsMissing).toBe('profile failed with exit code 1')
  })

  it('a run on Codex, which loads no such folder, asks for none', async () => {
    const skills = vi.fn(broken)
    const h = harness({ skills, schedule: { vendor: 'codex', model: 'gpt-5.5-codex' } })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(skills).not.toHaveBeenCalled()
    expect(h.starts[0]?.launch).not.toHaveProperty('privateSkills')
    expect(line).not.toHaveProperty('skillsMissing')
  })

  it('a run worfy continues after a restart gets the folder read again, or the reason on its line', async () => {
    const cutOff: ScheduledRun = { id: 'c0ffee00-0000-4000-8000-000000000002', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId: 'session-1', nodeId: 'node-1', worktree: WORKTREE, branch: BRANCH, base: 'abc123', pr: null }
    for (const [skills, folder, missing] of [[found, FOLDER, undefined], [broken, undefined, 'profile failed with exit code 1']] as const) {
      const h = harness({ skills })
      const launches: SessionLaunch[] = []
      const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOff, (launch) => (launches.push(launch), Promise.resolve(h.session)))
      expect(launches.map((each) => each.privateSkills)).toEqual([folder])
      expect(line.skillsMissing).toBe(missing)
    }
  })
})

describe('ScheduledRuns: one run', () => {
  it('starts the Session unattended in the worktree with exactly the accepted text, and Done tells no one', async () => {
    const h = harness()
    const { line, ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).toMatchObject({ kind: 'scheduled', plannedAt: PLANNED, startedAt: PLANNED, outcome: null, worktree: WORKTREE, branch: BRANCH, sessionId: 'session-1', nodeId: 'node-1' })
    expect(h.starts).toHaveLength(1)
    expect(h.starts[0]).toMatchObject({ projectId: 'demo-0001', cwd: WORKTREE, vendor: 'claude', model: 'claude-opus-4-5' })
    expect(h.starts[0]?.text).toBe(PROMPT)
    expect(h.starts[0]?.launch.unattended).toBe(true)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    expect(isRunSession('session-1')).toBe(true)

    h.session.emit(result())
    const done = await ended
    expect(done).toMatchObject({ outcome: { kind: 'done' }, endedAt: PLANNED, worktree: null, branch: null })
    expect(h.removed).toEqual([WORKTREE])
    expect(h.session.closed).toBe(true)
    expect(h.approval.closed).toBe(true)
    expect(h.notes).toEqual([])
    expect(h.items).toEqual([])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
    expect(isRunSession('session-1')).toBe(false)
  })

  it('a worktree with changes is kept: its path and branch stay on the line', async () => {
    const h = harness({ clean: false })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'catch-up', PLANNED)
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, worktree: WORKTREE, branch: BRANCH })
  })

  it('a park raises the item and the notification at once; no answer ends the run as Needs you, the Session goes to a person', async () => {
    let now = PLANNED
    const h = harness({ now: () => now })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(parked('r1'))
    expect(h.items).toEqual([{ scheduleId: SCHEDULE_ID, name: 'Nightly audit', projectId: 'demo-0001', kind: 'needs-you', text: 'Nightly audit needs you: Bash waits for your answer', revision: expect.any(String), run: h.lines[0]?.id }])
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Needs you in demo: Bash waits for your answer', sessionId: 'session-1', root: ROOT }])
    now += PARK_LIMIT_MS
    h.session.emit(resolved('r1', 'cancelled'))
    h.session.emit(result())
    const line = await ended
    expect(line.outcome).toEqual({ kind: 'needs-you', reason: 'Bash got no answer in 60 minutes' })
    // The worktree stays for the person, and so does the live Session.
    expect(line.worktree).toBe(WORKTREE)
    expect(h.removed).toEqual([])
    expect(h.session.givenBack).toBe(true)
    expect(h.session.closed).toBe(false)
    expect(h.notes).toHaveLength(2)
    expect(h.notes.map((note) => note.body).join('\n')).not.toContain('Audit the dependencies')
  })

  describe('the folder for temporary files of the run, the TMPDIR of its Session (worfy-polish 446)', () => {
    const settled = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn++) await Promise.resolve()
    }

    it('stays while a person goes on in a Session that needs them, and goes once that Session closed and its process exited', async () => {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(result({ interrupted: true }))
      expect(await ended).toMatchObject({ outcome: { kind: 'needs-you' } })
      expect(h.approval).toMatchObject({ closed: true, tempGone: false })
      // The person's own turns, and one that failed: the Session takes a message after it.
      for (const event of [state('busy'), result(), state('idle'), state('error')]) h.session.emit(event)
      await settled()
      expect(h.approval.tempGone).toBe(false)
      expect(h.session.closed).toBe(false)

      let exits = (): void => undefined
      h.session.exit = new Promise((resolve) => (exits = resolve))
      h.session.emit(state('closed'))
      await settled()
      expect(h.approval.tempGone).toBe(false)
      exits()
      await settled()
      expect(h.approval.tempGone).toBe(true)
    })

    it('stays when the Session could not be given back: it lives on', async () => {
      const h = harness()
      h.session.giveBack = () => Promise.reject(new Error('no'))
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(result({ interrupted: true }))
      await ended
      await settled()
      expect(h.approval).toMatchObject({ closed: true, tempGone: false })
    })

    it('goes at the end of a run that needs a person only as its Session closed', async () => {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(at({ type: 'account', loggedIn: false, subscriptionType: null, apiProvider: null, tokenSource: null }))
      h.session.emit(state('closed'))
      expect(await ended).toMatchObject({ outcome: { kind: 'needs-you', reason: 'Claude Code is signed out' } })
      await settled()
      expect(h.approval).toMatchObject({ closed: true, tempGone: true })
    })

    it.each([
      ['Done', result()],
      ['an Error', result({ isError: true, error: 'API Error: 500' })],
    ])('goes at the end of the run: %s', async (_name, end) => {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(end)
      await ended
      expect(h.approval).toMatchObject({ closed: true, tempGone: true })
    })

    it('stays when worfy quits under the run, which goes on after the start with it; the end of the run removes it', async () => {
      let departing = false
      const h = harness({ departing: () => departing })
      await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      departing = true
      h.session.emit(state('closed'))
      await settled()
      expect(h.runs.running(SCHEDULE_ID)).toBe(false)
      expect(h.approval).toMatchObject({ closed: true, tempGone: false })

      const after = harness()
      const { ended } = await after.runs.afterRestart(SCHEDULE_ID, structuredClone(h.lines[0]!), () => Promise.resolve(after.session))
      expect(after.approval.tempGone).toBe(false)
      after.session.emit(result())
      await ended
      expect(after.approval.tempGone).toBe(true)
    })

    it('goes when the start after the quit ends the run as Interrupted', async () => {
      const cut = (): ScheduledRun => ({ id: 'c0ffee00-0000-4000-8000-000000000003', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId: 'session-1', nodeId: 'node-1', worktree: WORKTREE, branch: BRANCH, base: 'abc123', pr: null })
      const resumed = (): Promise<RunSession> => Promise.reject(new Error('no'))
      for (const [resume, over] of [[null, {}], [resumed, {}], [resumed, { approval: () => Promise.reject(new Error('no policy')) }]] as const) {
        const gone: string[] = []
        const h = harness({ ...over, removeTemp: (run) => (gone.push(run), Promise.reject(new Error('busy'))) })
        // A folder that could not be removed changes nothing else.
        expect((await h.runs.afterRestart(SCHEDULE_ID, cut(), resume)).line.outcome).toEqual({ kind: 'interrupted' })
        expect(gone).toEqual([cut().id])
      }
    })
  })

  describe('a clean worktree at the end of the run (worfy-polish 446)', () => {
    it('stays while another Session works in it, as one a person forked from the run: «worktree kept»', async () => {
      const asked: string[] = []
      const h = harness({ sessionLiveIn: (path) => (asked.push(path), true) })
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(result())
      expect(await ended).toMatchObject({ outcome: { kind: 'done' }, worktree: WORKTREE, branch: BRANCH })
      expect(asked).toEqual([WORKTREE])
      expect(h.removed).toEqual([])
    })

    it('goes when only the Session of the run was in it: worfy looks once that closed', async () => {
      const h: Harness = harness({ sessionLiveIn: () => !h.session.closed })
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(result())
      expect(await ended).toMatchObject({ outcome: { kind: 'done' }, worktree: null })
      expect(h.removed).toEqual([WORKTREE])
    })
  })

  it('a park the owner answered closes the item, and the run goes on to Done', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(parked('r1'))
    h.session.emit(resolved('r1', 'allow'))
    expect(h.resolvedItems).toEqual([`${SCHEDULE_ID} ${h.lines[0]?.id}`])
    h.session.emit(result())
    expect((await ended).outcome).toEqual({ kind: 'done' })
    expect(h.notes).toHaveLength(1)
  })

  describe('the Attention item of a request in park when the run ends without a person', () => {
    const failed = result({ isError: true, error: 'API Error: 500' })
    /** A run with a request in park that ends by `end`. */
    const endedWith = async (end: AgentEvent[] | 'timeout'): Promise<Harness> => {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(parked('r1'))
      if (end === 'timeout') await h.runs.timeOut(SCHEDULE_ID)
      else for (const event of end) h.session.emit(event)
      await ended
      return h
    }

    it.each([
      ['withdrawn, and the turn failed after that', [resolved('r1', 'cancelled'), failed], 'error'],
      ['open as the turn failed', [failed], 'error'],
      ['open at the 2 hours', 'timeout', 'timed-out'],
    ] as const)('%s: it closes', async (_name, end, kind) => {
      const h = await endedWith(end === 'timeout' ? end : [...end])
      expect(h.lines.at(-1)?.outcome?.kind).toBe(kind)
      expect(h.items).toHaveLength(1)
      expect(h.resolvedItems).toEqual([`${SCHEDULE_ID} ${h.lines.at(-1)?.id}`])
    })

    it('open at a clean end: Needs you, whose own item stays', async () => {
      const h = await endedWith([result()])
      expect(h.lines.at(-1)).toMatchObject({ outcome: { kind: 'needs-you', reason: 'Bash waited for your answer when the run ended' }, worktree: WORKTREE })
      expect(h.items.at(-1)?.text).toBe('Nightly audit needs you: Bash waited for your answer when the run ended')
      expect(h.resolvedItems).toEqual([])
      expect(h.removed).toEqual([])
    })

    it('a run that raised none closes none', async () => {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(failed)
      await ended
      expect(h.resolvedItems).toEqual([])
    })
  })

  it('an error of the turn is Error with a notification and no item', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result({ isError: true, error: 'API Error: 500' }))
    expect((await ended).outcome).toEqual({ kind: 'error', reason: 'API Error: 500' })
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Failed in demo: API Error: 500', sessionId: 'session-1', root: ROOT }])
    expect(h.items).toEqual([])
  })

  it('a worktree that cannot be made is Error before any Session, with a notification', async () => {
    const h = harness({ worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.reject(new Error('fatal: invalid reference')), removeIfClean: () => Promise.resolve(false) } })
    const { line, ended } = await h.runs.start(SCHEDULE_ID, 'run now', PLANNED)
    expect(line.outcome).toEqual({ kind: 'error', reason: 'The worktree could not be made: fatal: invalid reference' })
    expect(await ended).toBe(line)
    expect(h.starts).toEqual([])
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Failed in demo: The worktree could not be made: fatal: invalid reference', sessionId: null }])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('a Session the Vendor renamed is unmarked at the end: a person\'s Session under the new id is no run\'s', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emitAs('thread-2', at({ type: 'renamed', from: 'session-1' }))
    expect(isRunSession('thread-2')).toBe(true)
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, sessionId: 'thread-2' })
    expect(isRunSession('thread-2')).toBe(false)
    expect(isRunSession('session-1')).toBe(false)
  })

  it('Error closes the policy and the Session and removes a clean worktree', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(at({ type: 'state', state: 'error', error: 'crashed' }))
    expect(await ended).toMatchObject({ outcome: { kind: 'error', reason: 'crashed' }, worktree: null, branch: null })
    expect(h.removed).toEqual([WORKTREE])
    expect(h.approval.closed).toBe(true)
    expect(h.session.closed).toBe(true)
  })

  it('Timed out closes the policy and the Session and removes a clean worktree', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    await h.runs.timeOut(SCHEDULE_ID)
    expect(await ended).toMatchObject({ outcome: { kind: 'timed-out' }, worktree: null })
    expect(h.removed).toEqual([WORKTREE])
    expect(h.approval.closed).toBe(true)
    expect(h.session.closed).toBe(true)
  })

  it('a policy that cannot be opened is Error, with no Session, and the clean worktree goes', async () => {
    const h = harness({ approval: () => Promise.reject(new Error('the worktree is not listed')) })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).toMatchObject({ outcome: { kind: 'error', reason: 'The approval policy could not be opened: the worktree is not listed' }, worktree: null })
    expect(h.starts).toEqual([])
    expect(h.removed).toEqual([WORKTREE])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('a Session that cannot start is Error: the policy closes and the clean worktree goes', async () => {
    const h = harness({ startSession: () => Promise.reject(new Error('no claude')) })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).toMatchObject({ outcome: { kind: 'error', reason: 'The Session could not start: no claude' }, worktree: null })
    expect(h.approval.closed).toBe(true)
    expect(h.removed).toEqual([WORKTREE])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('Timed out interrupts the turn, ends the run and notifies', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    await h.runs.timeOut(SCHEDULE_ID)
    expect(h.session.interrupted).toBe(true)
    expect((await ended).outcome).toEqual({ kind: 'timed-out' })
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Timed out after 2 hours in demo', sessionId: 'session-1', root: ROOT }])
  })

  it('Timed out with a grace: the Session is stopped only after the grace, unless the interrupted turn ends first (ticket 05)', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      const timing = h.runs.timeOut(SCHEDULE_ID, 60_000)
      await vi.advanceTimersByTimeAsync(59_000)
      expect(h.session.interrupted).toBe(true)
      expect(h.session.closed).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      await timing
      expect(h.session.closed).toBe(true)
      expect((await ended).outcome).toEqual({ kind: 'timed-out' })

      const early = harness()
      const second = await early.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      const stopping = early.runs.timeOut(SCHEDULE_ID, 60_000)
      await vi.advanceTimersByTimeAsync(10_000)
      // The interrupted turn ends: the run ends Timed out now, not a minute later, and nothing else of the turn counts.
      early.session.emit(result({ interrupted: true }))
      await stopping
      expect(early.session.closed).toBe(true)
      expect((await second.ended).outcome).toEqual({ kind: 'timed-out' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('an interrupt that never answers (a hung agent) does not hold Timed out: after the grace the Session is stopped', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.session.interrupt = () => {
        h.session.interrupted = true
        return new Promise<void>(() => undefined)
      }
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      void h.runs.timeOut(SCHEDULE_ID, 60_000)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(h.session.interrupted).toBe(true)
      expect(h.session.closed).toBe(true)
      expect((await ended).outcome).toEqual({ kind: 'timed-out' })
      expect(h.runs.running(SCHEDULE_ID)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('an end the Session reaches while it is timed out is Timed out, not Error', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      const timing = h.runs.timeOut(SCHEDULE_ID, 60_000)
      await vi.advanceTimersByTimeAsync(1_000)
      h.session.emit(at({ type: 'state', state: 'closed' }))
      await vi.advanceTimersByTimeAsync(60_000)
      await timing
      expect((await ended).outcome).toEqual({ kind: 'timed-out' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ScheduledRuns: background tasks and a person (worfy-polish ticket 316)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A run that waits: its turn ended with one task alive. */
  const waiting = async (over: Parameters<typeof harness>[0] = {}) => {
    const h = harness(over)
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    for (const event of [state('busy'), tasks('t1'), result(), state('idle')]) h.session.emit(event)
    return { h, ended }
  }

  it('the turn after the last task has TASKS_GRACE_MS to start; without it the run ends as its last turn did', async () => {
    const { h, ended } = await waiting()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    h.session.emit(tasks())
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS - 1)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect((await ended).outcome).toEqual({ kind: 'done' })
    expect(h.session.closed).toBe(true)
    expect(h.removed).toEqual([WORKTREE])
    expect(h.notes).toEqual([])
  })

  it('a turn that starts in the grace, however long it goes, is judged by its own end', async () => {
    const { h, ended } = await waiting()
    h.session.emit(tasks())
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS - 1)
    h.session.emit(state('busy'))
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    h.session.emit(result({ isError: true, error: 'API Error: 500' }))
    expect((await ended).outcome).toEqual({ kind: 'error', reason: 'API Error: 500' })
  })

  it('each turn a task ended in has the whole TASKS_GRACE_MS after it, not what an earlier wait left', async () => {
    const { h, ended } = await waiting()
    h.session.emit(tasks())
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS - 1)
    for (const event of [state('busy'), tasks('t2'), tasks(), result(), state('idle')]) h.session.emit(event)
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS - 1)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect((await ended).outcome).toEqual({ kind: 'done' })
  })

  it('the limit reached in the grace is Timed out: the grace ends nothing after it', async () => {
    const { h, ended } = await waiting()
    h.session.emit(tasks())
    const timing = h.runs.timeOut(SCHEDULE_ID, 2 * TASKS_GRACE_MS)
    await vi.advanceTimersByTimeAsync(2 * TASKS_GRACE_MS)
    await timing
    expect((await ended).outcome).toEqual({ kind: 'timed-out' })
  })

  it('the limit ends the wait at the end of an ordinary turn, whatever tasks live on', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    for (const event of [state('busy'), tasks('t1')]) h.session.emit(event)
    const timing = h.runs.timeOut(SCHEDULE_ID, HOUR)
    // The turn ended by itself as the Interrupt came: no hour passes here.
    h.session.emit(result())
    await timing
    expect((await ended).outcome).toEqual({ kind: 'timed-out' })
    expect(h.session.closed).toBe(true)
  })

  it('a turn a task ended in waits TASKS_GRACE_MS too; a turn without a background task ends the run at once', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    for (const event of [state('busy'), tasks('t1'), tasks(), result(), state('idle')]) h.session.emit(event)
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS - 1)
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    expect(h.removed).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect((await ended).outcome).toEqual({ kind: 'done' })
    const plain = harness()
    const { ended: atOnce } = await plain.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    for (const event of [state('busy'), result(), state('idle')]) plain.session.emit(event)
    expect((await atOnce).outcome).toEqual({ kind: 'done' })
  })

  it('a quit while the run waits for its tasks cuts it off as in a turn: no outcome, for the start after to continue', async () => {
    let departing = false
    const { h } = await waiting({ departing: () => departing })
    departing = true
    h.session.emit(tasks())
    h.session.emit(state('closed'))
    await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS)
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
    expect(h.lines.at(-1)).toMatchObject({ outcome: null, endedAt: null, worktree: WORKTREE })
    expect(h.session.givenBack).toBe(false)
    expect(h.notes).toEqual([])
  })

  describe('a quit in the wait for the turn after the last task (worfy-polish ticket 403)', () => {
    /** worfy goes `ms` into the wait of a run whose last turn ended with `end`; the line it leaves. */
    const quitInTheWait = async (end: AgentEvent, meanwhile: AgentEvent[] = []) => {
      let departing = false
      const h = harness({ departing: () => departing })
      await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      for (const event of [state('busy'), tasks('t1'), end, state('idle'), tasks()]) h.session.emit(event)
      await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS / 2)
      expect(h.runs.running(SCHEDULE_ID)).toBe(true)
      departing = true
      for (const event of [...meanwhile, state('closed')]) h.session.emit(event)
      await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS)
      expect(h.runs.running(SCHEDULE_ID)).toBe(false)
      expect(h.lines).toHaveLength(1)
      expect(h.notes).toEqual([])
      // Only a run that was over leaves no temporary files: a run cut off goes on with them (worfy-polish 446).
      expect(h.approval).toMatchObject({ closed: true, tempGone: h.lines[0]?.closing !== undefined })
      return structuredClone(h.lines[0]!)
    }

    it.each([
      ['Done', result(), { kind: 'done' }],
      ['an Error', result({ isError: true, error: 'API Error: 500' }), { kind: 'error', reason: 'API Error: 500' }],
    ] as const)('the run is over, %s: the start after does not continue it', async (_name, end, outcome) => {
      const left = await quitInTheWait(end)
      expect(left).toMatchObject({ outcome: null, closing: { at: PLANNED, outcome }, worktree: WORKTREE })
      const h = harness()
      const resume = vi.fn(() => Promise.resolve<RunSession>(h.session))
      const { line } = await h.runs.afterRestart(SCHEDULE_ID, left, resume)
      expect(resume).not.toHaveBeenCalled()
      expect(line).toMatchObject({ outcome, worktree: null })
      expect(h.removed).toEqual([WORKTREE])
    })

    it('a message a person wrote as worfy went, which waits in the queue, makes it Needs you', async () => {
      expect(await quitInTheWait(result(), [queue('one more thing')])).toMatchObject({ outcome: null, closing: { outcome: { kind: 'needs-you', reason: 'you wrote in its Session' } } })
    })

    it('a turn that started after the task is work under way: cut off, whatever the quit makes of it', async () => {
      const left = await quitInTheWait(result(), [state('busy'), result({ interrupted: true }), state('idle')])
      expect(left).toMatchObject({ outcome: null, endedAt: null })
      expect(left).not.toHaveProperty('closing')
    })

    it('a task the quit itself ended is work under way: cut off, whatever comes between it and the close', async () => {
      let departing = false
      const { h } = await waiting({ departing: () => departing })
      departing = true
      for (const event of [tasks(), queue(), state('closed')]) h.session.emit(event)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.lines.at(-1)).toMatchObject({ outcome: null, endedAt: null })
      expect(h.lines.at(-1)).not.toHaveProperty('closing')
    })

    it('a quit called off after a task ended in it: the run ends by its last turn, as ever', async () => {
      let departing = false
      const { h, ended } = await waiting({ departing: () => departing })
      departing = true
      h.session.emit(tasks())
      departing = false
      await vi.advanceTimersByTimeAsync(TASKS_GRACE_MS)
      expect((await ended).outcome).toEqual({ kind: 'done' })
    })

    it('a run past its 2 hours in that wait is Timed out, whatever its last turn ended with', async () => {
      let departing = false
      const { h } = await waiting({ departing: () => departing })
      h.session.emit(tasks())
      void h.runs.timeOut(SCHEDULE_ID, MINUTE)
      departing = true
      h.session.emit(state('closed'))
      expect(h.lines.at(-1)).toMatchObject({ outcome: null, closing: { outcome: { kind: 'timed-out' } } })
      await vi.advanceTimersByTimeAsync(MINUTE)
    })

    it('a task ended in a quit that was called off says nothing of the next quit', async () => {
      let departing = false
      const { h } = await waiting({ departing: () => departing })
      departing = true
      h.session.emit(tasks())
      departing = false
      for (const event of [state('busy'), tasks('t2'), result(), state('idle'), tasks()]) h.session.emit(event)
      departing = true
      h.session.emit(state('closed'))
      await vi.advanceTimersByTimeAsync(0)
      expect(h.lines.at(-1)).toMatchObject({ outcome: null, closing: { outcome: { kind: 'done' } } })
    })
  })

  it("the quit's own Interrupt is no person's: the run is cut off, not given to anybody", async () => {
    const h = harness({ departing: () => true })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    for (const event of [state('busy'), result({ interrupted: true }), state('idle'), state('closed')]) h.session.emit(event)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.lines.at(-1)).toMatchObject({ outcome: null, endedAt: null })
    expect(h.session.givenBack).toBe(false)
    expect(h.items).toEqual([])
  })

  it('a run a person interrupted keeps its worktree, tells of it by the table, and frees the next date', async () => {
    const h = harness()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result({ interrupted: true }))
    expect(await ended).toMatchObject({ outcome: { kind: 'needs-you', reason: 'its turn was interrupted' }, worktree: WORKTREE, branch: BRANCH })
    expect(h.session).toMatchObject({ givenBack: true, closed: false })
    expect(h.approval.closed).toBe(true)
    expect(h.removed).toEqual([])
    expect(isRunSession('session-1')).toBe(false)
    expect(h.items).toEqual([expect.objectContaining({ kind: 'needs-you', text: 'Nightly audit needs you: its turn was interrupted' })])
    expect((await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED + 24 * HOUR)).line.outcome).toBeNull()
  })

  /** A Session whose process does not start: what is sent to it waits in its queue. */
  const sessionWithoutProcess = (): Session => {
    const session = new Session(WORKTREE, {} as never, () => undefined, () => undefined, undefined)
    session.start(new Promise(() => undefined))
    return session
  }
  /** The run's Session over `session`; `giveBack`: what the agent answers to the change of hands. */
  const runSession = (session: Session, giveBack: () => Promise<void>): Promise<RunSession> =>
    canvasRunSessions({ startScheduled: () => ({ nodeId: 'node-1', session, giveBack }) })({ projectId: 'demo-0001', cwd: WORKTREE, vendor: 'claude', model: 'm', launch: scheduleLaunch(approvalStub()), text: PROMPT })

  it('the queue is held in the Session until it is attended, and stays held when it cannot be, or when an Interrupt held it', async () => {
    for (const { refused, held } of [{ refused: false, held: false }, { refused: true, held: false }, { refused: false, held: true }]) {
      const session = sessionWithoutProcess()
      session.adoptQueue({ items: [{ id: 'q1', text: 'Go on.', attachments: [] }], paused: held })
      const atCall: unknown[] = []
      const run = await runSession(session, () => (atCall.push(session.queued()), refused ? Promise.reject(new Error('refused')) : Promise.resolve()))
      const given = run.giveBack()
      expect(atCall).toEqual([{ items: [{ id: 'q1', text: 'Go on.' }], paused: true }])
      if (refused) await expect(given).rejects.toThrow('refused')
      else await given
      // Held for the change of hands alone, it goes after it.
      expect(session.queued()).toEqual({ items: [{ id: 'q1', text: 'Go on.' }], paused: refused || held })
    }
  })

  describe('an agent that does not answer the give-back in time (worfy-polish ticket 465)', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    /** A run's Session with one message in its queue; the test answers the give-back. */
    async function waiting() {
      const live = sessionWithoutProcess()
      live.send('Also check the changelog.')
      let answer: { yes: () => void; no: (error: Error) => void } | undefined
      const session = await runSession(live, () => new Promise((yes, no) => (answer = { yes, no })))
      const given = session.giveBack().then(
        () => 'given back',
        (error: unknown) => (error as Error).message,
      )
      return { live, given, answer: answer! }
    }
    const held = { items: [{ id: expect.any(String) as string, text: 'Also check the changelog.' }], paused: true }

    it('none at all: the message stands in the queue, held, before the limit and after it', async () => {
      const { live } = await waiting()
      await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS - 1)
      expect(live.queued()).toEqual(held)
      await vi.advanceTimersByTimeAsync(1)
      expect(live.queued()).toEqual(held)
      expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['yes', 'no'] as const)('a late "%s" brings no second copy, and does not let the message go', async (late) => {
      const { live, given, answer } = await waiting()
      await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS)
      answer[late](new Error('refused'))
      expect(await given).toBe(late === 'yes' ? 'given back' : 'refused')
      expect(live.queued()).toEqual(held)
    })

    it('an answer in time lets the message go; one the person removed meanwhile is not back', async () => {
      const { live, given, answer } = await waiting()
      answer.yes()
      expect(await given).toBe('given back')
      expect(live.queued()).toEqual({ ...held, paused: false })

      const other = await waiting()
      other.live.removeQueued(other.live.queued().items[0]!.id)
      other.answer.yes()
      await other.given
      expect(other.live.queued()).toEqual({ items: [], paused: false })
    })

    it('a late answer brings nothing back that the person has removed meanwhile', async () => {
      const { live, given, answer } = await waiting()
      await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS)
      live.removeQueued(live.queued().items[0]!.id)
      answer.yes()
      await given
      expect(live.queued().items).toEqual([])
    })

    it('an answer or a refusal in time: the message is there once, and the limit changes nothing', async () => {
      for (const early of ['yes', 'no'] as const) {
        const { live, given, answer } = await waiting()
        answer[early](new Error('refused'))
        await given
        const now = live.queued()
        expect(now).toEqual({ ...held, paused: early === 'no' })
        await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS)
        expect(live.queued()).toEqual(now)
      }
    })

    it('a Session closed meanwhile takes nothing back', async () => {
      const { live, given, answer } = await waiting()
      live.close()
      answer.yes()
      expect(await given).toBe('given back')
    })
  })
})

describe('what git leaves of itself when it said nothing until its limit (worfy-polish ticket 465)', () => {
  const GUARD = ['-c', 'core.hooksPath=/data/no-hooks', '-c', 'core.fsmonitor=false']
  it('names the step and the wait, and nothing of the arguments', () => {
    const why = 'and was stopped (it may have waited for a credential helper or a key)'
    expect(silentGit([...GUARD, '-c', 'core.sshCommand=ssh -i /keys/SECRET', 'fetch', '--quiet', 'https://user:SECRET@example.com/shop.git'], 120_000)).toBe(`git fetch did not answer in 2 minutes ${why}`)
    expect(silentGit([...GUARD, 'ls-remote', '--symref', 'origin', 'HEAD'], 30_000)).toBe(`git ls-remote did not answer in 30 seconds ${why}`)
    expect(silentGit([...GUARD, 'worktree', 'add', '--quiet', '/projects/demo/wt'], 119_000)).toBe(`git worktree add did not answer in 119 seconds ${why}`)
    expect(silentGit(['status', '--porcelain'], 1_000)).toBe(`git status did not answer in 1 second ${why}`)
  })
})

describe('a Session that refused the message of its run (worfy-polish ticket 427)', () => {
  it.each(['a start', 'a continuation after a restart'])('%s fails only once the process of the Session is gone, so the worktree is removed after it', async (which) => {
    let gone = (): void => undefined
    const exited = new Promise<void>((done) => {
      gone = done
    })
    const refused = new ScheduledTurnRefused(new Error('Not sent'), exited)
    const refuse = (): never => {
      throw refused
    }
    const launch = scheduleLaunch(approvalStub())
    const started =
      which === 'a start'
        ? canvasRunSessions({ startScheduled: refuse })({ projectId: 'demo-0001', cwd: WORKTREE, vendor: 'claude', model: 'm', launch, text: PROMPT })
        : canvasRunResume({ resumeScheduled: refuse }, { projectId: 'demo-0001', nodeId: 'node-1', sessionId: 's1', cwd: WORKTREE, vendor: 'claude', text: PROMPT })(launch)
    let settled = false
    const ended = started.catch((error: unknown) => ((settled = true), error))
    await new Promise((done) => setImmediate(done))
    expect(settled).toBe(false)
    gone()
    expect(await ended).toBe(refused)
  })
})

describe('ScheduledRuns: a run that does not start', () => {
  it('Skipped for the Limits: a line with the window and the share, no notification, no item, no Session', async () => {
    const h = harness({ mayStart: () => ({ ok: false, window: '5-hour', share: 84, threshold: 80 }) })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).toMatchObject({ startedAt: null, endedAt: PLANNED, outcome: { kind: 'skipped', reason: 'Limits', detail: '5-hour window 84 % ≥ 80 %' } })
    expect(h.lines).toEqual([line])
    expect(h.starts).toEqual([])
    expect(h.notes).toEqual([])
    expect(h.items).toEqual([])
  })

  it('Skipped while the previous run goes on: no notification', async () => {
    const h = harness()
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED + 3_600_000)
    expect(line.outcome).toEqual({ kind: 'skipped', reason: 'previous run still in progress' })
    expect(h.starts).toHaveLength(1)
    expect(h.notes).toEqual([])
  })

  it('Project not found: the Schedule pauses, the item is the Machine\'s, and a notification goes out', async () => {
    const h = harness({ project: () => null })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line.outcome).toEqual({ kind: 'skipped', reason: 'Project not found' })
    expect(h.paused).toEqual([SCHEDULE_ID])
    expect(h.items).toEqual([expect.objectContaining({ kind: 'project-not-found', projectId: null })])
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Skipped: Project not found. The schedule is paused.', sessionId: null }])
  })

  it('a Project folder that is no git repository is Project not found too', async () => {
    const h = harness({ worktrees: { isRepository: () => Promise.resolve(false), make: () => Promise.reject(new Error('no')), removeIfClean: () => Promise.resolve(false) } })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line.outcome).toEqual({ kind: 'skipped', reason: 'Project not found', detail: `${ROOT} is not a git repository` })
  })

  it('model not available: an item of the Project and a notification', async () => {
    const h = harness({ model: () => Promise.resolve(null) })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line.outcome).toEqual({ kind: 'skipped', reason: 'model not available' })
    expect(h.items).toEqual([expect.objectContaining({ kind: 'model-not-available', projectId: 'demo-0001' })])
    expect(h.notes).toHaveLength(1)
  })

  it('consent lost: Needs Accept, an item and a notification; an alias that leads elsewhere drops the consent', async () => {
    const h = harness({ consentHolds: () => false, model: () => Promise.resolve('claude-opus-5'), schedule: { modelAlias: 'opus' } })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line.outcome).toEqual({ kind: 'skipped', reason: 'consent lost' })
    expect(h.dropped).toEqual([SCHEDULE_ID])
    expect(h.items).toEqual([expect.objectContaining({ kind: 'needs-accept' })])
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Skipped in demo: consent lost. The schedule needs a new Accept.', sessionId: null }])
  })

  it('a run cut off by a restart worfy did not continue is Interrupted, with a notification', async () => {
    const h = harness()
    const cut: ScheduledRun = { id: 'c0ffee00-0000-4000-8000-000000000001', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId: 'session-1', nodeId: 'node-1', worktree: WORKTREE, branch: BRANCH, pr: null }
    const { line, ended } = await h.runs.afterRestart(SCHEDULE_ID, cut, null)
    expect(line).toMatchObject({ outcome: { kind: 'interrupted' }, endedAt: PLANNED, worktree: WORKTREE })
    expect(await ended).toBe(line)
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: INTERRUPTED_BODY, sessionId: 'session-1', root: ROOT }])
  })

  const cutOff = (more: Partial<ScheduledRun> = {}): ScheduledRun => ({ id: 'c0ffee00-0000-4000-8000-000000000002', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId: 'session-1', nodeId: 'node-1', worktree: WORKTREE, branch: BRANCH, base: 'abc123', pr: null, ...more })

  it("a run worfy continues after a restart gets a freshly opened policy, unattended with judgePush, and is watched to its end", async () => {
    const opened: unknown[] = []
    const h = harness({ approval: (open) => (opened.push(open), Promise.resolve(approvalStub())) })
    const launches: SessionLaunch[] = []
    const { line, ended } = await h.runs.afterRestart(SCHEDULE_ID, cutOff(), (launch) => {
      launches.push(launch)
      return Promise.resolve(h.session)
    })
    expect(line.outcome).toBeNull()
    expect(h.session.listener).not.toBeNull()
    expect(opened).toEqual([{ projectId: 'demo-0001', root: ROOT, worktree: WORKTREE, run: cutOff().id }])
    expect(launches).toHaveLength(1)
    expect(launches[0]?.unattended).toBe(true)
    expect(launches[0]?.approval?.judgePush).toBeTypeOf('function')
    expect(launches[0]?.approval?.environment()).toMatchObject({ [SCHEDULED_RUN_VARIABLE]: '1' })
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    expect(isRunSession('session-1')).toBe(true)
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' } })
    expect(h.removed).toEqual([WORKTREE])
  })

  it('the line of a run names its Project; after a restart it goes on there, whatever Project its Schedule has by now (worfy-polish ticket 465)', async () => {
    expect((await harness().runs.start(SCHEDULE_ID, 'scheduled', PLANNED)).line.projectId).toBe('demo-0001')
    const opened: string[] = []
    const roots: string[] = []
    const h = harness({
      schedule: { projectId: 'other-0002' },
      project: (id) => ({ name: id, root: `/projects/${id}` }),
      approval: ({ projectId, root }) => (opened.push(`${projectId} ${root}`), Promise.resolve(approvalStub())),
      worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.reject(new Error('no')), removeIfClean: (root) => (roots.push(root), Promise.resolve(true)) },
    })
    const { ended } = await h.runs.afterRestart(SCHEDULE_ID, cutOff({ projectId: 'demo-0001' }), () => Promise.resolve(h.session))
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, projectId: 'demo-0001' })
    expect(opened).toEqual(['demo-0001 /projects/demo-0001'])
    expect(roots).toEqual(['/projects/demo-0001'])
  })

  describe.each([
    ['claude', 'codex'],
    ['codex', 'claude'],
  ] as const)('a run on %s whose Schedule is on %s by now (worfy-polish ticket 480)', (ran, now) => {
    const label = { claude: 'Claude Code', codex: 'Codex' }[ran]
    /** What a run on Claude Code alone gets: the Project's skills and the review drafts. */
    const parts = () => {
      const asked: string[] = []
      const over: Parameters<typeof harness>[0] = {
        schedule: { vendor: now },
        skills: () => (asked.push('skills'), Promise.resolve({ folder: null, names: [], failed: null })),
        reviews: () => (asked.push('reviews'), { list: () => [], seal: () => undefined, takeUp: () => Promise.resolve(), end: () => Promise.resolve([]) }) as unknown as ReturnType<NonNullable<ScheduledRunDeps['reviews']>>,
      }
      return { asked, over }
    }

    it('its line names the Vendor it started on', async () => {
      const { line } = await harness({ schedule: { vendor: ran } }).runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      expect(scheduledRunSchema.parse(line).vendor).toBe(ran)
    })

    it('goes on after a restart as a run of that Vendor', async () => {
      const { asked, over } = parts()
      const h = harness(over)
      const { ended } = await h.runs.afterRestart(SCHEDULE_ID, cutOff({ vendor: ran }), () => Promise.resolve(h.session))
      expect(asked).toEqual(ran === 'claude' ? ['skills', 'reviews'] : [])
      h.session.emit(at({ type: 'account', loggedIn: false, subscriptionType: null, apiProvider: null, tokenSource: null }))
      h.session.emit(at({ type: 'state', state: 'error', error: 'not logged in' }))
      expect(await ended).toMatchObject({ vendor: ran, outcome: { kind: 'needs-you', reason: `${label} is signed out` } })
    })

    it.each([true, false])('over as worfy went, its process is looked for as one of that Vendor (recorded on its line: %s)', async (recorded) => {
      const looked: string[] = []
      const h = harness({ schedule: { vendor: now }, worktreeInUse: (schedule) => (looked.push(schedule.vendor), Promise.resolve(null)) })
      await h.runs.afterRestart(SCHEDULE_ID, cutOff({ ...(recorded ? { vendor: ran } : {}), closing: { at: PLANNED, outcome: { kind: 'done' } } }), null)
      expect(looked).toEqual([recorded ? ran : now])
    })
  })

  it('a continuation is counted on the line at once, against the cap of ADR-0108; those older than the hour drop off', async () => {
    const h = harness()
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOff({ continuedAt: [PLANNED - 2 * HOUR, PLANNED - 30 * MINUTE] }), () => Promise.resolve(h.session))
    expect(line).toMatchObject({ continuedAt: [PLANNED - 30 * MINUTE, PLANNED], lastEventAt: PLANNED, startedAt: PLANNED })
    expect(h.lines.at(-1)).toMatchObject({ continuedAt: [PLANNED - 30 * MINUTE, PLANNED] })
  })

  it('a policy that cannot be opened again: the Session is not continued, and the run is Interrupted', async () => {
    const h = harness({ approval: () => Promise.reject(new Error('the worktree is gone')) })
    const resume = vi.fn(() => Promise.resolve<RunSession>(h.session))
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOff(), resume)
    expect(resume).not.toHaveBeenCalled()
    expect(line.outcome).toEqual({ kind: 'interrupted' })
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: INTERRUPTED_BODY, sessionId: 'session-1', root: ROOT }])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('a continuation that fails is Interrupted, and the policy opened for it closes', async () => {
    const h = harness()
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOff(), () => Promise.reject(new Error('not resumable')))
    expect(line.outcome).toEqual({ kind: 'interrupted' })
    expect(h.approval.closed).toBe(true)
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('a line without its worktree is Interrupted without a continuation', async () => {
    const h = harness()
    const resume = vi.fn(() => Promise.resolve<RunSession>(h.session))
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOff({ worktree: null, branch: null }), resume)
    expect(resume).not.toHaveBeenCalled()
    expect(line.outcome).toEqual({ kind: 'interrupted' })
  })
})

describe('ScheduledRuns: the record a restart reads (worfy-schedules ticket 16)', () => {
  it('the time of the last event goes on the line at most once in TOUCH_MS, and the id the Vendor gave at once', async () => {
    let now = PLANNED
    const h = harness({ now: () => now })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(h.lines.at(-1)).toMatchObject({ lastEventAt: PLANNED })
    now = PLANNED + TOUCH_MS - 1
    h.session.emit(at({ type: 'state', state: 'busy', error: null }))
    expect(h.lines.at(-1)?.lastEventAt).toBe(PLANNED)
    now = PLANNED + TOUCH_MS
    h.session.emit(at({ type: 'state', state: 'busy', error: null }))
    expect(h.lines.at(-1)?.lastEventAt).toBe(PLANNED + TOUCH_MS)
    now = PLANNED + TOUCH_MS + 1
    h.session.emitAs('thread-9', at({ type: 'renamed', from: 'session-1' }))
    expect(h.lines.at(-1)).toMatchObject({ sessionId: 'thread-9', lastEventAt: PLANNED + TOUCH_MS + 1 })
  })

  it('worfy quits under the run: the close leaves the line without an outcome, with its last event, and tells no one', async () => {
    let now = PLANNED
    let departing = false
    const h = harness({ now: () => now, departing: () => departing })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    now = PLANNED + 10_000
    h.session.emit(at({ type: 'state', state: 'busy', error: null }))
    departing = true
    now = PLANNED + 20_000
    h.session.emit(at({ type: 'state', state: 'closed', error: null }))
    await vi.waitFor(() => expect(h.runs.running(SCHEDULE_ID)).toBe(false))
    expect(h.lines.at(-1)).toMatchObject({ outcome: null, endedAt: null, lastEventAt: PLANNED + 10_000, worktree: WORKTREE })
    // Not over: the start after may continue it.
    expect(h.lines.at(-1)).not.toHaveProperty('closing')
    expect(h.approval.closed).toBe(true)
    expect(h.session.closed).toBe(false)
    expect(h.removed).toEqual([])
    expect(h.notes).toEqual([])
    expect(h.items).toEqual([])
    const settled = await Promise.race([ended.then(() => 'ended'), Promise.resolve('cut off')])
    expect(settled).toBe('cut off')
  })

  it('worfy quits under the run and its Session fails first (Session.fail sends `error`): the line stays cut off too', async () => {
    let departing = false
    const h = harness({ departing: () => departing })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    departing = true
    h.session.emit(at({ type: 'state', state: 'error', error: 'the process was killed' }))
    await vi.waitFor(() => expect(h.runs.running(SCHEDULE_ID)).toBe(false))
    expect(h.lines.at(-1)).toMatchObject({ outcome: null, endedAt: null })
    expect(h.notes).toEqual([])
    // The close that follows the failure changes nothing.
    h.session.emit(at({ type: 'state', state: 'closed', error: null }))
    expect(h.lines.at(-1)).toMatchObject({ outcome: null })
  })

  it('a turn that ends while worfy quits ends the run as ever', async () => {
    const h = harness({ departing: () => true })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' } })
  })

  it('outside a quit a closed Session is still an Error', async () => {
    const h = harness({ departing: () => false })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(at({ type: 'state', state: 'closed', error: null }))
    expect(await ended).toMatchObject({ outcome: { kind: 'error', reason: 'The Session closed before its turn ended' } })
  })

  it("the record of the run's Session for continuity.ts's checks: from the line, a Session Node in a turn", () => {
    const line = cutOffLine({ lastEventAt: PLANNED + 5 * MINUTE, continuedAt: [PLANNED + MINUTE] })
    expect(runRecord(line, 'codex')).toEqual({
      nodeId: 'node-1',
      kind: 'session-node',
      vendor: 'codex',
      vendorSessionId: 'session-1',
      state: 'busy',
      queue: { items: [], held: false },
      runId: null,
      lastEventAt: PLANNED + 5 * MINUTE,
      continuedAt: [PLANNED + MINUTE],
    })
    // A line of a build before this one has no time of the last event: the start of the run stands for it.
    expect(runRecord(cutOffLine({}), 'claude')?.lastEventAt).toBe(PLANNED)
    for (const more of [{ nodeId: null }, { sessionId: null }, { sessionId: 'pending-1' }, { worktree: null }, { startedAt: null }]) expect(runRecord(cutOffLine(more), 'claude')).toBeNull()
  })
})

function cutOffLine(more: Partial<ScheduledRun>): ScheduledRun {
  return { id: 'c0ffee00-0000-4000-8000-000000000003', plannedAt: PLANNED, kind: 'scheduled', startedAt: PLANNED, endedAt: null, outcome: null, sessionId: 'session-1', nodeId: 'node-1', worktree: WORKTREE, branch: BRANCH, base: 'abc123', pr: null, ...more }
}

// worfy-accounts ticket 06 (ADR-0125): the line of a scheduled run records the Vendor account its Session runs under,
// beside the Vendor; its continuation after a restart goes on under the account of the Session's record, never another
// (NodeSessions.resumeScheduled refuses that, and the run ends Interrupted).
describe('ScheduledRuns: how a run ended is on its line before it has closed (worfy-polish ticket 396)', () => {
  const never = new Promise<never>(() => undefined)
  const done = { at: PLANNED, outcome: { kind: 'done' } } as const
  /** What a worfy that went leaves of a run: its one line, a copy. */
  const left = (h: Harness): ScheduledRun => {
    expect(h.lines).toHaveLength(1)
    return structuredClone(h.lines[0]!)
  }

  it('on the line in the moment the turn ends, while the policy, the Session and git still take their time; the outcome comes last', async () => {
    let clean: (removed: boolean) => void = () => undefined
    const h = harness({ worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.resolve({ path: WORKTREE, branch: BRANCH, base: 'abc123', offline: false }), removeIfClean: () => new Promise((answer) => (clean = answer)) } })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result())
    // No await in between: a crash right now finds it.
    expect(left(h)).toMatchObject({ outcome: null, endedAt: null, closing: done, worktree: WORKTREE })
    await vi.waitFor(() => expect(h.session.closed).toBe(true))
    expect(left(h)).toMatchObject({ outcome: null, closing: done })
    expect(h.runs.running(SCHEDULE_ID)).toBe(true)
    await new Promise((soon) => setImmediate(soon))
    clean(true)
    const last = await ended
    expect(last).toMatchObject({ outcome: { kind: 'done' }, endedAt: PLANNED, worktree: null, branch: null })
    expect(last).not.toHaveProperty('closing')
    expect(left(h)).toEqual(last)
  })

  it('a clean-up that fails after that keeps the worktree on the line, and the run ends as it did', async () => {
    const h = harness({ worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.resolve({ path: WORKTREE, branch: BRANCH, base: 'abc123', offline: false }), removeIfClean: () => Promise.reject(new Error('git was killed')) } })
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result())
    expect(await ended).toMatchObject({ outcome: { kind: 'done' }, worktree: WORKTREE, branch: BRANCH })
    expect(left(h)).not.toHaveProperty('closing')
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('so does a clean-up over several repositories that fails', async () => {
    const repositories = [{ repository: 'api', worktree: `${WORKTREE}/api`, branch: BRANCH, base: 'b', pr: null }]
    const h = harness({
      several: { repositories: () => Promise.reject(new Error('no')), make: () => Promise.reject(new Error('no')), removeIfClean: () => Promise.reject(new Error('git was killed')) },
    })
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOffLine({ closing: done, repositories }), null)
    expect(line).toMatchObject({ outcome: { kind: 'done' }, worktree: WORKTREE, branch: BRANCH, repositories })
  })

  it('a worktree that went is off the line before the drafts end: a crash meanwhile names none that is gone', async () => {
    const h = harness({ reviews: () => ({ list: () => [], seal: () => undefined, end: () => never }) as unknown as ReturnType<NonNullable<ScheduledRunDeps['reviews']>> })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(result())
    await vi.waitFor(() => expect(h.removed).toEqual([WORKTREE]))
    await vi.waitFor(() => expect(left(h)).toMatchObject({ outcome: null, closing: done, worktree: null, branch: null }))
  })

  it('the start after puts away what is left and writes what it found: a worktree with changes stays on the same line', async () => {
    const gone = harness()
    gone.session.close = () => never
    await gone.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    gone.session.emit(result({ isError: true, error: 'API Error: 500' }))
    const resume = vi.fn(() => Promise.resolve<RunSession>(gone.session))
    const h = harness({ clean: false, now: () => PLANNED + HOUR })
    // Even a caller that would continue it does not.
    const { line, ended } = await h.runs.afterRestart(SCHEDULE_ID, left(gone), resume)
    expect(resume).not.toHaveBeenCalled()
    expect(await ended).toBe(line)
    expect(line).toMatchObject({ id: gone.lines[0]?.id, endedAt: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' }, worktree: WORKTREE, branch: BRANCH })
    expect(left(h)).toEqual(line)
    expect(line).not.toHaveProperty('closing')
    expect(h.notes).toEqual([{ title: 'Nightly audit', body: 'Failed in demo: API Error: 500', sessionId: 'session-1', root: ROOT }])
    expect(h.resolvedItems).toEqual([`${SCHEDULE_ID} ${line.id}`])
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
  })

  it('it does so in the Project the run went in, whatever Project its Schedule has by now (worfy-polish ticket 465)', async () => {
    const cleaned: string[] = []
    const looked: string[] = []
    const h = harness({
      schedule: { projectId: 'other-0002' },
      project: (id) => ({ name: id, root: `/projects/${id}` }),
      worktreeInUse: (schedule) => (looked.push(schedule.projectId), Promise.resolve(null)),
      worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.reject(new Error('no')), removeIfClean: (root) => (cleaned.push(root), Promise.resolve(true)) },
    })
    const failed = { at: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' } } as const
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOffLine({ projectId: 'demo-0001', closing: failed }), null)
    expect(looked).toEqual(['demo-0001'])
    expect(cleaned).toEqual(['/projects/demo-0001'])
    expect(line).toMatchObject({ projectId: 'demo-0001', outcome: failed.outcome, worktree: null, branch: null })
    expect(h.notes).toEqual([expect.objectContaining({ body: 'Failed in demo-0001: API Error: 500', root: '/projects/demo-0001' })])
  })

  it.each([
    ['is still used', () => Promise.resolve('it runs in another program (pid 77)')],
    ['could not be looked at', () => Promise.reject(new Error('ps failed'))],
  ])('a clean worktree that %s at the start after stays on the line; the run ends as it did', async (_name, worktreeInUse) => {
    const h = harness({ worktreeInUse })
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cutOffLine({ closing: done }), null)
    expect(h.removed).toEqual([])
    expect(line).toMatchObject({ outcome: { kind: 'done' }, endedAt: PLANNED, worktree: WORKTREE, branch: BRANCH })
    expect(left(h)).toEqual(line)
  })

  it('the start after looks who is in the worktree before it cleans, and only then', async () => {
    const order: string[] = []
    const h = harness({
      worktreeInUse: (_schedule, line) => (order.push(`look ${line.id}`), Promise.resolve(null)),
      worktrees: { isRepository: () => Promise.resolve(true), make: () => Promise.reject(new Error('no')), removeIfClean: () => (order.push('clean'), Promise.resolve('branch kept')) },
    })
    const cut = cutOffLine({ closing: done })
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cut, null)
    expect(order).toEqual([`look ${cut.id}`, 'clean'])
    // The worktree went and its branch did not: the line names the branch.
    expect(line).toMatchObject({ outcome: { kind: 'done' }, worktree: null, branch: BRANCH })
    // Nothing to remove: nobody is looked for.
    for (const closing of [{ ...done, outcome: { kind: 'needs-you', reason: 'x' } as const }, done]) await h.runs.afterRestart(SCHEDULE_ID, cutOffLine({ closing, ...(closing === done ? { worktree: null, branch: null } : {}) }), null)
    expect(order).toHaveLength(2)
  })

  it('who is in a worktree: the previous process first, then a Session of worfy in any folder of the run', async () => {
    const asked: unknown[] = []
    const use = (gone: string | null, live: string[] = []) => ({ previousGone: (record: unknown) => (asked.push(record), Promise.resolve(gone)), sessionLiveIn: (path: string) => (asked.push(path), live.includes(path)) })
    const line = cutOffLine({ closing: done })
    expect(await worktreeInUse(use(null), 'claude', line)).toBeNull()
    expect(asked).toEqual([runRecord(line, 'claude'), WORKTREE])
    expect(await worktreeInUse(use('its previous Claude Code process (pid 7) did not exit'), 'claude', line)).toBe('its previous Claude Code process (pid 7) did not exit')
    expect(await worktreeInUse(use(null, [WORKTREE]), 'claude', line)).toBe('a Session works in it')
    const api = `${WORKTREE}/api`
    const repositories = [{ repository: 'api', worktree: api, branch: BRANCH, base: 'b', pr: null }, { repository: 'web', worktree: null, branch: null, base: 'b', pr: null }]
    expect(await worktreeInUse(use(null, [api]), 'claude', { ...line, repositories })).toBe('a Session works in it')
    // Its Session never had an id: its process cannot be found. No Session at all: nobody was in it.
    expect(await worktreeInUse(use(null), 'claude', { ...line, sessionId: 'pending-1' })).toBe('its Session had no id yet, so its process is not known')
    asked.length = 0
    expect(await worktreeInUse(use('never asked'), 'claude', { ...line, sessionId: null })).toBeNull()
    expect(asked).toEqual([WORKTREE])
  })

  it('worfy quits while a run past its 2 hours is interrupted: Timed out is on its line, and the end of the wait changes nothing', async () => {
    let departing = false
    let now = PLANNED + 2 * HOUR
    const h = harness({ departing: () => departing, now: () => now })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    vi.useFakeTimers()
    try {
      const timedOut = h.runs.timeOut(SCHEDULE_ID, MINUTE)
      departing = true
      h.session.emit(state('closed'))
      const closing = { at: now, outcome: { kind: 'timed-out' } }
      expect(left(h)).toMatchObject({ outcome: null, endedAt: null, closing })
      await vi.advanceTimersByTimeAsync(0)
      expect(h.runs.running(SCHEDULE_ID)).toBe(false)
      const at = left(h)
      now += MINUTE
      await vi.advanceTimersByTimeAsync(MINUTE)
      await timedOut
      expect(left(h)).toEqual(at)
      expect(h.session.closed).toBe(false)
      expect(h.removed).toEqual([])
      expect(h.notes).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('Needs you as worfy went: the start after raises the item and keeps the worktree, a clean one too', async () => {
    const gone = harness()
    gone.session.giveBack = () => never
    await gone.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    gone.session.emit(result({ interrupted: true }))
    const h = harness()
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, left(gone), null)
    expect(line).toMatchObject({ outcome: { kind: 'needs-you', reason: 'its turn was interrupted' }, worktree: WORKTREE, branch: BRANCH })
    expect(h.removed).toEqual([])
    expect(h.items).toEqual([expect.objectContaining({ kind: 'needs-you', run: line.id, revision: line.id })])
    expect(h.resolvedItems).toEqual([])
  })

  it('the Project is gone at the start after: the run ends as it did, its worktree stays on the line', async () => {
    const gone = harness()
    gone.session.close = () => never
    await gone.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    gone.session.emit(result())
    const h = harness({ project: () => null })
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, left(gone), null)
    expect(line).toMatchObject({ outcome: { kind: 'done' }, worktree: WORKTREE })
    expect(h.removed).toEqual([])
    expect(h.notes).toEqual([])
  })

  it.each([
    ['its policy could not be opened', { approval: () => Promise.reject(new Error('no list')) }, 'The approval policy could not be opened: no list'],
    ['its Session could not start', { startSession: () => Promise.reject(new Error('no agent')) }, 'The Session could not start: no agent'],
  ] as const)('a run that did not start as %s: the Error is on its line before the worktree goes', async (_name, over, reason) => {
    const seen: ScheduledRun[] = []
    let now = PLANNED
    const h = harness({
      ...over,
      now: () => now,
      worktrees: {
        isRepository: () => Promise.resolve(true),
        make: () => Promise.resolve({ path: WORKTREE, branch: BRANCH, base: 'abc123', offline: false }),
        removeIfClean: () => (seen.push(left(h)), (now += MINUTE), Promise.resolve(true)),
      },
    })
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(seen).toEqual([expect.objectContaining({ outcome: null, closing: { at: PLANNED, outcome: { kind: 'error', reason } } })])
    // The end is when it failed, not when its worktree was gone.
    expect(line).toMatchObject({ outcome: { kind: 'error', reason }, endedAt: PLANNED, worktree: null })
    expect(line).not.toHaveProperty('closing')
    expect(left(h)).toEqual(line)
  })

  it('a hung agent that never answers the give-back holds the end of a Needs you for GIVE_BACK_WAIT_MS, no longer', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      h.session.giveBack = () => never
      await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(result({ interrupted: true }))
      await vi.advanceTimersByTimeAsync(GIVE_BACK_WAIT_MS - 1)
      expect(h.runs.running(SCHEDULE_ID)).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
      expect(h.runs.running(SCHEDULE_ID)).toBe(false)
      expect(left(h)).toMatchObject({ outcome: { kind: 'needs-you', reason: 'its turn was interrupted' }, worktree: WORKTREE })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ScheduledRuns: the end of a run that could not be written (worfy-polish ticket 403)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const FAILED = [{ title: 'Nightly audit', body: 'Failed in demo: API Error: 500', sessionId: 'session-1', root: ROOT }]
  const failure = result({ isError: true, error: 'API Error: 500' })

  /** A harness whose disk is full while `disk.full`; from the last write of a run on with `from: 'outcome'`, at any write else. */
  function onDisk(over: Parameters<typeof harness>[0] = {}, from: 'outcome' | 'any' = 'outcome') {
    const disk = { full: true, tries: [] as number[], gone: false, unreadable: false, noHistory: false, code: 'ENOSPC', log: [] as string[] }
    const lines: ScheduledRun[] = []
    const current = schedule()
    const h = harness({
      store: {
        get: () => {
          if (disk.gone) throw new Error(`No schedule with id ${SCHEDULE_ID}`)
          if (disk.unreadable) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' })
          return current
        },
        history: () => {
          if (disk.noHistory) throw new Error('EIO: i/o error, read')
          return [...lines].reverse()
        },
        putRun: (_id, line) => {
          if (disk.gone) throw new Error(`No schedule with id ${SCHEDULE_ID}`)
          if (line.outcome !== null) disk.tries.push(Date.now())
          if (disk.full && (from === 'any' || line.outcome !== null)) throw Object.assign(new Error(`${disk.code}: open '/data/.runs.json.${disk.tries.length}.tmp'`), { code: disk.code })
          const index = lines.findIndex((each) => each.id === line.id)
          if (index === -1) lines.push(line)
          else lines[index] = line
        },
        pause: () => current,
        dropConsent: () => current,
      },
      log: (message) => disk.log.push(message),
      ...over,
    })
    return { h, disk, lines }
  }

  it('is tried again after a growing pause until it is written, and told once, then', async () => {
    const { h, disk, lines } = onDisk()
    const { ended } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(failure)
    // The run is over for worfy: the next date does not wait for the disk.
    expect((await ended).outcome).toEqual({ kind: 'error', reason: 'API Error: 500' })
    expect(h.runs.running(SCHEDULE_ID)).toBe(false)
    expect(lines).toEqual([expect.objectContaining({ outcome: null, closing: { at: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' } } })])
    expect(h.notes).toEqual([])
    await vi.advanceTimersByTimeAsync(5 * HOUR)
    const pauses = disk.tries.slice(1).map((at, n) => at - disk.tries[n]!)
    expect(pauses.slice(0, 3)).toEqual([WRITE_RETRY_MS, 2 * WRITE_RETRY_MS, 4 * WRITE_RETRY_MS])
    expect(Math.max(...pauses)).toBe(WRITE_RETRY_MAX_MS)
    expect(h.notes).toEqual([])
    // Hours of it leave one timer and one line of the log.
    expect(vi.getTimerCount()).toBe(1)
    expect(disk.log.filter((line) => line.includes('not written'))).toHaveLength(1)
    disk.full = false
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MAX_MS)
    expect(lines).toEqual([expect.objectContaining({ endedAt: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' }, worktree: null })])
    expect(lines[0]).not.toHaveProperty('closing')
    expect(h.notes).toEqual(FAILED)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(h.notes).toEqual(FAILED)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('worfy goes before it is written: the start after writes it and tells of it, the first and only time', async () => {
    const gone = onDisk()
    await gone.h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    gone.h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(gone.h.notes).toEqual([])
    const h = harness()
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, structuredClone(gone.lines[0]!), null)
    expect(line).toMatchObject({ endedAt: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' } })
    expect(h.notes).toEqual(FAILED)
  })

  it('no line of the run is on the disk: the start after has nothing to tell of, so it is told at once, and its line comes later', async () => {
    const { h, disk, lines } = onDisk({}, 'any')
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notes).toEqual(FAILED)
    disk.full = false
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
    expect(lines).toEqual([expect.objectContaining({ outcome: { kind: 'error', reason: 'API Error: 500' } })])
    expect(h.notes).toEqual(FAILED)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['another run is unfinished there', '00000000-0000-4000-8000-000000000009', null],
    ['the line of its date there is a «Missed» of the quit', '00000000-0000-4000-8000-000000000001', { kind: 'missed', reason: 'worfy closed', count: 1 }],
  ] as const)('so it is when %s', async (_name, id, outcome) => {
    const { h, lines } = onDisk({}, 'any')
    lines.push({ ...cutOffLine({}), id, outcome })
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED, '00000000-0000-4000-8000-000000000001')
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notes).toEqual(FAILED)
  })

  it('so it is when the history cannot be read: no start is known to tell of it', async () => {
    const { h, disk } = onDisk()
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    disk.noHistory = true
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.notes).toEqual(FAILED)
  })

  it('the log says each new cause once', async () => {
    const { h, disk } = onDisk()
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(HOUR)
    const failures = (): number => disk.log.filter((line) => line.includes('not written')).length
    expect(failures()).toBe(1)
    disk.code = 'EACCES'
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(failures()).toBe(2)
  })

  it('worfy goes in the pause, the disk free again: how it ended is on the line, and the start after ends it so and tells of it once', async () => {
    const gone = onDisk({}, 'any')
    gone.disk.full = false
    await gone.h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    gone.disk.full = true
    gone.h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    // Nothing on the disk says that the run is over: a start would take it for cut off.
    expect(gone.lines[0]).not.toHaveProperty('closing')
    gone.disk.full = false
    gone.h.runs.recordUnwritten()
    expect(gone.lines).toEqual([expect.objectContaining({ outcome: null, endedAt: null, closing: { at: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' } } })])
    // Notifications have stopped by then, and no later try writes an end nobody hears of.
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(gone.h.notes).toEqual([])
    expect(gone.lines[0]?.outcome).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    const h = harness()
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, structuredClone(gone.lines[0]!), null)
    expect(line).toMatchObject({ endedAt: PLANNED, outcome: { kind: 'error', reason: 'API Error: 500' } })
    expect(h.notes).toEqual(FAILED)
  })

  it('at that last try a run already told of gets its outcome, and one cut off by a restart stays as it was', async () => {
    const told = onDisk({}, 'any')
    await told.h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    told.h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    const cut = onDisk()
    cut.lines.push(cutOffLine({}))
    await cut.h.runs.afterRestart(SCHEDULE_ID, cut.lines[0]!, null)
    for (const { h, disk } of [told, cut]) {
      disk.full = false
      h.runs.recordUnwritten()
    }
    expect(told.lines).toEqual([expect.objectContaining({ outcome: { kind: 'error', reason: 'API Error: 500' } })])
    expect(told.h.notes).toEqual(FAILED)
    expect(cut.lines).toEqual([cutOffLine({})])
  })

  it('the disk full again later: the end of the next run is tried again too', async () => {
    const { h, disk, lines } = onDisk()
    for (const n of [1, 2]) {
      disk.full = true
      await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
      h.session.emit(failure)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.notes).toHaveLength(n - 1)
      disk.full = false
      await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
      expect(lines.map(({ outcome }) => outcome?.kind)).toEqual(Array(n).fill('error'))
      expect(h.notes).toHaveLength(n)
    }
  })

  it('a list of Schedules that cannot be read does not make it deleted', async () => {
    const { h, disk } = onDisk()
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    disk.unreadable = true
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
    expect(h.notes).toEqual([])
    expect(vi.getTimerCount()).toBe(1)
  })

  it('its Schedule is deleted meanwhile: it is told, and nothing is tried any more', async () => {
    const { h, disk } = onDisk()
    await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    h.session.emit(failure)
    await vi.advanceTimersByTimeAsync(0)
    disk.gone = true
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
    expect(h.notes).toEqual(FAILED)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('so is the end of a run that did not start, and of one not continued after a restart', async () => {
    const start = onDisk({ startSession: () => Promise.reject(new Error('no agent')) })
    const { line } = await start.h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line.outcome).toEqual({ kind: 'error', reason: 'The Session could not start: no agent' })
    const cut = onDisk()
    cut.lines.push(cutOffLine({}))
    await cut.h.runs.afterRestart(SCHEDULE_ID, cut.lines[0]!, null)
    for (const { h, disk, lines } of [start, cut]) {
      expect(h.notes).toEqual([])
      expect(lines[0]?.outcome).toBeNull()
      disk.full = false
    }
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
    expect(start.h.notes.map(({ body }) => body)).toEqual(['Failed in demo: The Session could not start: no agent'])
    expect(cut.h.notes.map(({ body }) => body)).toEqual([INTERRUPTED_BODY])
    for (const { lines } of [start, cut]) expect(lines[0]?.outcome).not.toBeNull()
  })

  it('no more ends of one Schedule wait than its history holds: the oldest go, one timer for all', async () => {
    const { h, disk, lines } = onDisk({ startSession: () => Promise.reject(new Error('no agent')) })
    for (let n = 0; n < SCHEDULE_HISTORY_MAX + 5; n++) await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(vi.getTimerCount()).toBe(1)
    disk.full = false
    await vi.advanceTimersByTimeAsync(WRITE_RETRY_MS)
    expect(lines.map(({ outcome }) => outcome === null)).toEqual([...Array<boolean>(5).fill(true), ...Array<boolean>(SCHEDULE_HISTORY_MAX).fill(false)])
    expect(h.notes).toHaveLength(SCHEDULE_HISTORY_MAX)
  })
})

describe('the Vendor account of a scheduled run', () => {
  const WORK: SessionAccount = { account: 'work-0123456789', signInFingerprint: `sha256:${'a'.repeat(64)}` }

  it('the line records the account and the fingerprint of the Session it started, and reads back as written', async () => {
    const h = harness()
    h.session.account = WORK
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).toMatchObject({ account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    expect(h.lines.at(-1)).toMatchObject({ account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    expect(scheduledRunSchema.parse(JSON.parse(JSON.stringify(line)))).toEqual(line)
  })

  it('a Session that records no account leaves the line without one', async () => {
    const h = harness()
    const { line } = await h.runs.start(SCHEDULE_ID, 'scheduled', PLANNED)
    expect(line).not.toHaveProperty('account')
  })

  it('a continuation after a restart records the account it goes on under; one refused for another account ends Interrupted', async () => {
    const h = harness()
    h.session.account = WORK
    const cut = cutOffLine({ id: 'c0ffee00-0000-4000-8000-000000000004' })
    const { line } = await h.runs.afterRestart(SCHEDULE_ID, cut, () => Promise.resolve(h.session))
    expect(line).toMatchObject({ account: WORK.account, signInFingerprint: WORK.signInFingerprint })
    const other = harness()
    const refused = await other.runs.afterRestart(SCHEDULE_ID, cut, () => Promise.reject(new Error('Started under another account')))
    expect(refused.line.outcome).toEqual({ kind: 'interrupted' })
  })
})
