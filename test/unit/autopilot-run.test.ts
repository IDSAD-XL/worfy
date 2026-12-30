// The Autopilot run over a scripted Orchestrator Session (worfy-daily ticket 04): which `result`
// ends a Wave when "Run wave" waits in the Session's queue behind a person's message, what happens
// to such a Wave when the run stops, and a Session that fails while the run opens its workflow
// watch. The Session, the waves and the workflow are stand-ins, so every event comes in the order
// the test gives it.
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { AutopilotWaveResult } from '../../src/main/actions/launch'
import type { LaunchApproval, RunApproval } from '../../src/main/agent/auto-approve/run-approval'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'
import { harnessDriftWatch } from '../../src/main/autopilot/harness-drift'
import { Autopilot, QUITTING_MESSAGE, RunningElsewhere, runningElsewhere, STOP_TEXT, type AutopilotDeps, type LinkedRuns, type RunKey, type RunSession } from '../../src/main/autopilot/run'
import { ASK_RUNS_TIMEOUT_MS, AutopilotRunsLink, type RunsLinkService } from '../../src/main/link/autopilot-runs'
import { MessageRegistry, type LinkMessage, type MessageHandler } from '../../src/main/link/messages'
import type { BackgroundTask } from '../../src/shared/agent/background-tasks'
import type { AgentEvent, QueueSnapshot, SessionState } from '../../src/shared/agent/events'
import type { LimitsState } from '../../src/shared/agent/limits'
import { leftOvers } from '../../src/shared/autopilot/checkpoint'
import { journalEventSchema, type JournalEvent, type JournalEventFields } from '../../src/shared/autopilot/journal'
import { autopilotStateSchema, type AutopilotState, type HarnessBehind } from '../../src/shared/ipc/autopilot'
import type { PullRequest } from '../../src/shared/ipc/checks'
import type { OrchestratorView } from '../../src/shared/ipc/orchestrator'
import { VENDOR_IDS } from '../../src/shared/vendors/vendor'
import type { Ticket, WorkflowModel } from '../../src/shared/workflow/types'
import { readyWave } from '../../src/shared/workflow/waves'

const PROJECT = 'demo-000000a4'
const EPIC = 'demo'
const SESSION = 'orch-session'

const t = (num: number, state: Ticket['state'], blockedNums: number[] = []): Ticket => ({
  epic: EPIC,
  num,
  slug: `slug-${num}`,
  title: `T${num}`,
  statusRaw: state,
  state,
  blockedRaw: blockedNums.length ? blockedNums.join(', ') : '—',
  blockedNums,
  blockedParsed: true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: null,
})

const result = (interrupted = false): AgentEvent =>
  ({
    type: 'result',
    isError: interrupted,
    interrupted,
    subtype: interrupted ? 'error_during_execution' : 'success',
    text: interrupted ? null : 'done',
    error: interrupted ? 'interrupted' : null,
    costUsd: 0.01,
    durationMs: 1,
    numTurns: 1,
  }) as unknown as AgentEvent

const runs: Autopilot[] = []

afterEach(async () => {
  for (const autopilot of runs.splice(0)) await autopilot.stopAll()
})

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setTimeout(done, 0))
}

interface StandIn {
  autopilot: Autopilot
  /** Wave 1: 01, 02; Wave 2: 03 (after 01 and 02). */
  tickets: Ticket[]
  emit(event: AgentEvent): void
  /** What the Session's queue holds, as the queue snapshot shows it. */
  queue: { id: string; text: string; run?: string }[]
  /** Whether the Session's queue is held, and by what: an Interrupt, or Masking settings that do not read. */
  paused: false | 'interrupt' | 'masking'
  /** How the next "Run wave" goes: at once, or into the queue (a person's turn runs). */
  deliveries: ('sent' | 'queued')[]
  journal: JournalEventFields[]
  removed: string[]
  deps: AutopilotDeps
  /** The Session's state as the run reads it. */
  state: SessionState
  /** The Session's live background tasks. */
  tasks: BackgroundTask[]
  /** What happens on halt() (default: at once); each call is counted in `halts`. */
  onHalt: () => Promise<void>
  halts: number
  /** The limit each halt() was given. */
  haltLimits: (number | undefined)[]
  /** giveBackNow and setUnattended calls, in order: `give-back`, `unattended true`, `unattended false`. */
  orchestrator: string[]
  /** keep-awake starts and stops. */
  power: string[]
  /** The `resume` list of each "Run wave" the run sent. */
  resumes: (readonly number[] | undefined)[]
  /** What the run sent the Session itself (Session.send): an idle Session starts a turn, a busy one queues it. */
  sent: string[]
  /** Whether each of them was marked as worfy's own (SendOptions.own). */
  own: boolean[]
  /** Tells the run its workflow changed (`workflow.changed`). */
  workflowChanged: () => void
  /** The notices of worfy's own the run showed in the Session (Session.notice). */
  notices: string[]
  /** The Session's file of the guard's refusals (RunSession.guardLog); null: none. */
  guardLog: string | null
}

const queueOf = (s: Pick<StandIn, 'queue' | 'paused'>): QueueSnapshot => ({
  items: s.queue.map((item) => ({ ...item })),
  paused: s.paused !== false,
  ...(s.paused === 'interrupt' ? { interrupted: true as const } : {}),
})

function standIn(overrides: Partial<AutopilotDeps> = {}): StandIn {
  const sinks = new Set<(sessionId: string, event: AgentEvent) => void>()
  const out: StandIn = {
    autopilot: null as unknown as Autopilot,
    tickets: [t(1, 'open'), t(2, 'open'), t(3, 'open', [1, 2])],
    emit: (event) => {
      for (const sink of [...sinks]) sink(SESSION, event)
    },
    queue: [],
    paused: false,
    deliveries: [],
    journal: [],
    removed: [],
    deps: null as unknown as AutopilotDeps,
    state: 'idle',
    tasks: [],
    onHalt: () => Promise.resolve(),
    halts: 0,
    haltLimits: [],
    orchestrator: [],
    power: [],
    resumes: [],
    sent: [],
    own: [],
    workflowChanged: () => undefined,
    notices: [],
    guardLog: null,
  }
  const session: RunSession = {
    id: SESSION,
    get guardLog() {
      return out.guardLog
    },
    get state() {
      return out.state
    },
    queued: (): QueueSnapshot => queueOf(out),
    backgroundTasks: () => out.tasks.map((task) => ({ ...task })),
    halt: (timeoutMs) => {
      out.halts += 1
      out.haltLimits.push(timeoutMs)
      return out.onHalt()
    },
    removeQueued: (id) => {
      const before = out.queue.length
      out.queue = out.queue.filter((item) => item.id !== id)
      if (out.queue.length !== before) out.removed.push(id)
      return out.queue.length !== before
    },
    notice: (text) => {
      out.notices.push(text)
    },
    send: (text, _attached, options) => {
      out.sent.push(text)
      out.own.push(options?.own === true)
      if (out.state !== 'idle') {
        out.queue.push({ id: `sent-${out.sent.length}`, text, ...(options?.run === undefined ? {} : { run: options.run }) })
        return 'queued'
      }
      out.state = 'busy'
      out.emit({ type: 'prompt', text })
      return 'sent'
    },
  }
  const model = (): WorkflowModel => ({ root: '/repo', epics: [...new Set([EPIC, ...out.tickets.map((each) => each.epic)])].map((epic) => ({ epic, hasSpec: true, hasMap: false })), tickets: out.tickets.map((each) => ({ ...each })), error: null, branchErrors: [] }) as unknown as WorkflowModel
  let sent = 0
  const deps: AutopilotDeps = {
    projectRoot: () => '/repo',
    selfRefusal: () => Promise.resolve(null),
    workflow: () => Promise.resolve(model()),
    watchWorkflow: (_root, onChange) => {
      out.workflowChanged = onChange
      return Promise.resolve(() => undefined)
    },
    orchestrators: {
      setUnattended: (_projectId, unattended) => {
        out.orchestrator.push(`unattended ${unattended}`)
        return Promise.resolve({ sessionId: SESSION } as OrchestratorView)
      },
      giveBackNow: () => {
        out.orchestrator.push('give-back')
        return Promise.resolve({ sessionId: 'attended-session' } as OrchestratorView)
      },
      // The Orchestrator is never free for a new SDK session here: every Wave goes to the one Session.
      newUnattendedSession: () => Promise.resolve(null),
    },
    registry: {
      get: () => session,
      observe: (sink) => {
        sinks.add(sink)
        return () => sinks.delete(sink)
      },
      observeInput: () => () => undefined,
    },
    waves: {
      autopilotWave: (_projectId, epic, resume, _brief, _named, _continuation, run): Promise<AutopilotWaveResult> => {
        out.resumes.push(resume)
        const resumed = (resume ?? []).filter((num) => out.tickets.some((each) => each.num === num && each.state === 'work'))
        const tickets = [...resumed, ...readyWave(out.tickets, epic).ready.map((entry) => entry.num)]
        const text = `/epic-wave ${tickets.join(' ')}`
        const delivery = out.deliveries.shift() ?? 'sent'
        sent += 1
        if (delivery === 'sent') out.emit({ type: 'prompt', text })
        else out.queue.push({ id: `queued-${sent}`, text, ...(run === undefined ? {} : { run }) })
        return Promise.resolve({ sessionId: SESSION, text, delivery, tickets, skipped: [] })
      },
      autopilotRefusal: () => null,
    },
    journal: () =>
      Promise.resolve({
        run: 'run-1',
        append: (fields) => {
          out.journal.push(fields)
          return Promise.resolve()
        },
      }),
    harness: () => 'plugin',
    keepAwake: () => ({ start: () => void out.power.push('start'), stop: () => void out.power.push('stop') }),
    settleMs: 60_000,
    ...overrides,
  }
  out.deps = deps
  out.autopilot = new Autopilot(deps)
  runs.push(out.autopilot)
  return out
}

const kinds = (s: StandIn) => s.journal.map((line) => [line.kind, 'wave' in line ? line.wave : 'reason' in line ? line.reason : null])
const done = (s: StandIn, ...nums: number[]) => {
  for (const num of nums) s.tickets = s.tickets.map((each) => (each.num === num ? { ...each, state: 'done' as const } : each))
}

describe('the Wave a result ends', () => {
  it('a person\'s turn ahead of a queued Wave does not end it; the Wave\'s own result does', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Wave 1 runs; a person's message waits behind it and goes right after its result.
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    // Wave 2 went into the queue behind the person's turn.
    expect(s.queue.map((item) => item.text)).toEqual(['/epic-wave 3'])
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['wave-finished', 1],
      ['wave-started', 2],
    ])
    // The person's turn ends: not the end of Wave 2, whose Ticket has not even started.
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    expect(kinds(s)).toHaveLength(3)
    // Wave 2 leaves the queue, runs, and its own result ends it.
    s.queue.shift()
    s.emit({ type: 'prompt', text: '/epic-wave 3' })
    done(s, 3)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', wave: 2 })
    expect(kinds(s).slice(3)).toEqual([
      ['wave-finished', 2],
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      ['ticket-status', null],
      ['ticket-status', null],
      ['ticket-status', null],
      ['run-stopped', 'no-ready-wave'],
    ])
  })

  it('a person\'s result that comes while "Run wave" is on its way is not the result of the Wave sent after it', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    // Wave 1 ends; the person's message goes right after it and its turn ends too, before the run
    // has read the workflow and sent Wave 2, which then goes at once.
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    done(s, 3)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
  })

  it('a person\'s result inside the sending of a Wave that goes at once is not the Wave\'s', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    // Wave 1 ends; the person's message goes right after it; while Wave 2 is being sent the
    // person's turn ends and Wave 2 starts at once.
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    const wave2 = s.deps.waves.autopilotWave
    s.deps.waves.autopilotWave = (projectId, epic, resume) => {
      s.emit(result())
      return wave2(projectId, epic, resume, false)
    }
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    expect(kinds(s).map(([kind]) => kind)).not.toContain('run-stopped')
    done(s, 3)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
  })

  it('an Interrupt of the person\'s turn ahead of the queued Wave stops the run, and the Wave leaves the queue', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    expect(s.queue.map((item) => item.text)).toEqual(['/epic-wave 3'])
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'interrupted' })
    expect(s.queue).toEqual([])
    expect(s.removed).toEqual(['queued-2'])
  })

  it('a person\'s turn that finishes normally after an Interrupt, leaving the Wave in the held queue, stops the run', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    expect(s.queue.map((item) => item.text)).toEqual(['/epic-wave 3'])
    // Interrupt holds the queue, but the person's turn still ends with success (not interrupted).
    s.paused = 'interrupt'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'interrupted', wave: 2 })
    expect(kinds(s).slice(3)).toEqual([['ticket-status', null], ['ticket-status', null], ['run-stopped', 'interrupted']])
    expect(s.removed).toEqual(['queued-2'])
  })

  it('a held queue resumed before the run handles the person\'s result does not stop the run', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    s.paused = 'interrupt'
    s.emit(result())
    // The person resumes the queue at once: the Wave starts before the run looks at the queue.
    s.paused = false
    s.queue.shift()
    s.emit({ type: 'prompt', text: '/epic-wave 3' })
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    done(s, 3)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
  })

  it('a new turn while the run settles ends the Wave with its own result (ADR-0024)', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Wave 1 ends with 02 still in work: the run settles.
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'work' as const } : each))
    s.emit(result())
    await settle()
    // The read at the end of the turn journals the claim of 02 (worfy-polish ticket 511).
    expect(kinds(s)).toEqual([['wave-started', 1], ['ticket-status', null]])
    // A person's message starts a new turn; 02 becomes done while it runs; its result comes.
    s.emit({ type: 'prompt', text: 'how is it going?' })
    s.emit({ type: 'state', state: 'busy', error: null })
    await settle()
    done(s, 2)
    s.emit(result())
    await settle()
    expect(kinds(s).slice(2, 4)).toEqual([
      ['wave-finished', 1],
      ['wave-started', 2],
    ])
  })

  it('Force stop takes the Wave out of the queue it still waits in; a person\'s own queued message stays', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    s.queue.push({ id: 'person', text: 'and then this' })
    await s.autopilot.forceStop(PROJECT)
    expect(s.queue).toEqual([{ id: 'person', text: 'and then this' }])
    expect(s.removed).toEqual(['queued-2'])
  })

  // The Wave went while the Session was still starting its process: its turn began (`prompt`), but the
  // message waited for the process, and the halt put it back in the queue, held (Session.halt).
  it('Force stop takes out the Wave the halt put back in the queue; a person\'s own queued message stays', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.queue.push({ id: 'person', text: 'and then this' })
    s.onHalt = () => {
      s.queue.unshift({ id: 'unsent', text: '/epic-wave 1 2', run: 'run-1' })
      return Promise.resolve()
    }
    await s.autopilot.forceStop(PROJECT)
    expect(s.removed).toEqual(['unsent'])
    expect(s.queue).toEqual([{ id: 'person', text: 'and then this' }])
  })

  it('Force stop leaves the queue alone when the Wave\'s turn has started', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.queue.push({ id: 'person', text: '/epic-wave 1 2' })
    await s.autopilot.forceStop(PROJECT)
    expect(s.removed).toEqual([])
    expect(s.queue).toHaveLength(1)
  })
})

// Whose a message of the queue is, the run knows by the id it gave it (SendOptions.run), not by its text (worfy-polish ticket 298).
describe('a run that stops takes its own messages out of the queue, and no other (worfy-polish ticket 298)', () => {
  /** A queue where the run's messages stand between a person's, one of another part of worfy and one of an older run. */
  const mixed = (): StandIn['queue'] => [
    { id: 'person-1', text: '/epic-wave 1 2' },
    { id: 'continuation', text: 'Continue from where you stopped', run: 'run-1' },
    { id: 'person-2', text: STOP_TEXT },
    { id: 'assistant', text: 'worfy: the Assistant passes on a message' },
    { id: 'gate-queue', text: '/worfy:gate-queue', run: 'run-1' },
    { id: 'older', text: 'Continue from where you stopped', run: 'run-0' },
    { id: 'person-3', text: 'and look at the logs' },
  ]
  const KEPT = ['person-1', 'person-2', 'assistant', 'older', 'person-3']

  /** A run in the turn of Wave 1, its queue as `mixed`, and what the queue holds at each journal line written after that. */
  async function inWaveOne() {
    const atLine: { kind: string; ids: string[] }[] = []
    const s: StandIn = standIn({
      journal: () =>
        Promise.resolve({
          run: 'run-1',
          append: (fields) => {
            atLine.push({ kind: fields.kind, ids: s.queue.map((item) => item.id) })
            s.journal.push(fields)
            return Promise.resolve()
          },
        }),
    })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    s.queue = mixed()
    atLine.length = 0
    return { s, atLine }
  }

  const ends = (s: StandIn, interrupted = false): void => {
    s.state = 'idle'
    s.emit(result(interrupted))
  }
  const STOPS: readonly { name: string; reason: string; stop: (s: StandIn) => Promise<unknown> | void }[] = [
    { name: 'the last Wave ends', reason: 'no-ready-wave', stop: (s) => (done(s, 1, 2, 3), ends(s)) },
    { name: 'a blocked Ticket is all that is left', reason: 'blocked-tickets', stop: (s) => (done(s, 1, 2), (s.tickets = s.tickets.map((each) => (each.num === 3 ? { ...each, state: 'blocked' as const } : each))), ends(s)) },
    {
      name: 'a Stop, and the turn ends',
      reason: 'user-stop',
      stop: async (s) => {
        await s.autopilot.stop(PROJECT)
        ends(s)
      },
    },
    { name: 'a Force stop', reason: 'user-force-stop', stop: (s) => s.autopilot.forceStop(PROJECT) },
    { name: 'an Interrupt', reason: 'interrupted', stop: (s) => ends(s, true) },
    { name: 'the Session fails', reason: 'session-error', stop: (s) => s.emit({ type: 'state', state: 'error', error: 'exited with code 1' } as unknown as AgentEvent) },
    { name: 'the Session is closed', reason: 'session-closed', stop: (s) => s.emit({ type: 'state', state: 'closed' } as unknown as AgentEvent) },
  ]
  for (const { name, reason, stop } of STOPS) {
    it(`${name}: the others' messages stay, in their order, though a person's has the text of a Wave`, async () => {
      const { s, atLine } = await inWaveOne()
      await stop(s)
      await settle()
      expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason })
      expect(s.queue.map((item) => item.id)).toEqual(KEPT)
      // Gone before the lines and the reads of the end, not after them: a turn that ends meanwhile sends the next of the queue.
      const last = atLine.filter((line) => ['wave-finished', 'session-error', 'run-stopped'].includes(line.kind))
      expect(last.length).toBeGreaterThan(0)
      for (const line of last) expect(line, line.kind).toEqual({ kind: line.kind, ids: KEPT })
    })
  }

  it('the gate queue ends while a Ticket became ready: the run stops without a step of its cycle, and takes its messages too', async () => {
    const s = standIn()
    s.deps.waves.autopilotGateQueue = () => Promise.resolve('/worfy:gate-queue')
    s.tickets = [t(1, 'done'), t(2, 'blocked'), t(3, 'open', [1, 2])]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.sent).toEqual(['/worfy:gate-queue'])
    s.queue = mixed()
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'done' as const } : each))
    ends(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
    expect(s.queue.map((item) => item.id)).toEqual(KEPT)
  })

  const PERSON = { id: 'person', text: 'and look at the logs' }

  it("the gate queue behind a person's turn waits with the id of the run, and leaves the queue as the run stops", async () => {
    const s = standIn()
    s.deps.waves.autopilotGateQueue = () => Promise.resolve('/worfy:gate-queue')
    done(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.queue).toEqual([{ id: 'sent-1', text: '/worfy:gate-queue', run: 'run-1' }])
    s.queue.push(PERSON)
    await s.autopilot.forceStop(PROJECT)
    expect(s.queue).toEqual([PERSON])
  })

  // A turn under way as the timer fires ends the wait with nothing sent; one a person starts while `resumed` is written does not.
  it("the continuation after a retry behind a person's turn waits with the id of the run, and leaves the queue as the run stops", async () => {
    const timers: (() => void)[] = []
    const s: StandIn = standIn({
      retry: {
        enabled: () => true,
        send: (sessionId, text, run) => void s.deps.registry.get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) }),
        now: () => 0,
        schedule: (_at, fire) => {
          timers.push(fire)
          return () => undefined
        },
        random: () => 0.5,
      },
      journal: () =>
        Promise.resolve({
          run: 'run-1',
          append: (fields) => {
            s.journal.push(fields)
            if (fields.kind === 'resumed') s.state = 'busy'
            return Promise.resolve()
          },
        }),
    })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit({ ...(result() as object), isError: true, text: null, error: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}' } as unknown as AgentEvent)
    await settle()
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'turn-retry'])
    timers.at(-1)!()
    await settle()
    expect(s.queue).toEqual([{ id: 'sent-1', text: expect.stringMatching(/^The previous turn ended with a temporary API error/u), run: 'run-1' }])
    s.queue.push(PERSON)
    await s.autopilot.forceStop(PROJECT)
    expect(s.queue).toEqual([PERSON])
  })

  // The cycle of the first Epic stops and the run goes on: what the run queues for the next Epic is not a stopped run's.
  it("the first Wave of the next Epic, behind a person's turn, stays in the queue", async () => {
    const s = standIn()
    s.tickets = [t(1, 'open'), { ...t(7, 'open'), epic: 'demo-b' }]
    await s.autopilot.start(PROJECT, EPIC, { epics: [EPIC, 'demo-b'] })
    await settle()
    done(s, 1)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    expect(s.journal.map((line) => line.kind)).toContain('epic-started')
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', epic: 'demo-b' })
    expect(s.queue).toEqual([{ id: 'queued-2', text: '/epic-wave 7', run: 'run-1' }])
    expect(s.removed).toEqual([])
  })
})

describe('Force stop interrupts the Orchestrator and its background tasks (worfy-week tickets 17, 18)', () => {
  const TASK: BackgroundTask = { taskId: 'task-1', taskType: 'local_agent', description: 'Implement 01' }
  const claim = (s: StandIn, ...nums: number[]) => {
    for (const num of nums) s.tickets = s.tickets.map((each) => (each.num === num ? { ...each, state: 'work' as const } : each))
  }
  /** The journal from run-stopped on, with each line's reason, tasks and tickets. */
  const fromStop = (s: StandIn) =>
    s.journal
      .slice(s.journal.findIndex((line) => line.kind === 'run-stopped'))
      .map((line) => ({
        kind: line.kind,
        ...('reason' in line ? { reason: line.reason } : {}),
        ...('tasks' in line && line.tasks !== undefined ? { tasks: line.tasks.map((task) => task.id) } : {}),
        ...('tickets' in line && line.tickets !== undefined ? { tickets: line.tickets } : {}),
      }))

  it('in phase tasks: halts the Session and gives the Orchestrator back at once, once each; the journal says so in order', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // The Wave's turn ends with an implementer alive and its Tickets claimed: the run waits for it.
    claim(s, 1, 2)
    s.tasks = [TASK]
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', backgroundTasks: 1 })
    // The implementer dies with the process the halt and the give-back end.
    s.onHalt = () => {
      s.tasks = []
      return Promise.resolve()
    }
    const stopped = await s.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [1, 2] })
    expect(s.halts).toBe(1)
    expect(s.orchestrator).toEqual(['unattended true', 'give-back'])
    // Nothing lingers: keep-awake is released, and the app's quit has nothing to wait for.
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.autopilot.anyRunning()).toBe(false)
    expect(fromStop(s)).toEqual([
      { kind: 'run-stopped', reason: 'user-force-stop', tasks: ['task-1'], tickets: ['01', '02'] },
      { kind: 'tasks-killed', reason: 'user-force-stop', tasks: ['task-1'] },
      { kind: 'orchestrator-returned' },
    ])
  })

  it('during the Wave\'s turn, before any task: the same, without tasks-killed', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    const stopped = await s.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(s.halts).toBe(1)
    expect(s.orchestrator).toEqual(['unattended true', 'give-back'])
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.autopilot.anyRunning()).toBe(false)
    expect(fromStop(s)).toEqual([{ kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01', '02'] }, { kind: 'orchestrator-returned' }])
  })

  // worfy-polish ticket 119: tests shorten the wait for the interrupted turn through haltTurnMs; the app passes none,
  // and Session.halt then waits its own HALT_TURN_MS (15 s, test/contract/agent-controls.test.ts).
  it('waits for the interrupted turn as long as haltTurnMs says, and passes no limit without it', async () => {
    for (const [overrides, limit] of [[{}, undefined], [{ haltTurnMs: 200 }, 200]] as const) {
      const s = standIn(overrides)
      await s.autopilot.start(PROJECT, EPIC)
      await settle()
      s.state = 'busy'
      await s.autopilot.forceStop(PROJECT)
      expect(s.haltLimits).toEqual([limit])
    }
  })

  it('journals as killed a task that started while the halt waited for the turn', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    s.onHalt = () => {
      // The turn started an implementer before the interrupt reached it.
      s.tasks = [TASK]
      s.emit({ type: 'background_tasks', tasks: [TASK] })
      s.state = 'idle'
      return Promise.resolve()
    }
    await s.autopilot.forceStop(PROJECT)
    expect(fromStop(s)).toEqual([
      { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01', '02'] },
      { kind: 'tasks-killed', reason: 'user-force-stop', tasks: ['task-1'] },
      { kind: 'orchestrator-returned' },
    ])
  })

  it('a second Force stop while the first one waits for the turn halts nothing more; both answer the stopped run', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    let endTurn: () => void = () => undefined
    s.onHalt = () => new Promise((done) => (endTurn = done))
    const first = s.autopilot.forceStop(PROJECT)
    await settle()
    expect(s.halts).toBe(1)
    // The run still ends: it is running until its Orchestrator is back.
    expect(s.autopilot.running(PROJECT)).toBe(true)
    const second = s.autopilot.forceStop(PROJECT)
    // The interrupted turn's result and its tasks' events come in meanwhile: no Wave is judged, nothing is sent.
    s.emit(result(true))
    s.emit({ type: 'background_tasks', tasks: [] })
    s.emit({ type: 'state', state: 'idle', error: null })
    await settle()
    expect(s.orchestrator).toEqual(['unattended true'])
    endTurn()
    const answers = await Promise.all([first, second])
    for (const answer of answers) expect(answer).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(s.halts).toBe(1)
    expect(s.orchestrator).toEqual(['unattended true', 'give-back'])
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'run-stopped', 'orchestrator-returned'])
  })

  it('a stop for another reason still waits for the tasks: no halt, no give-back at once (ADR-0029)', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tasks = [TASK]
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'interrupted', resumable: [] })
    expect(s.halts).toBe(0)
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
    expect(s.power).toEqual(['start'])
    expect(s.autopilot.anyRunning()).toBe(true)
  })

  it('the next run takes the interrupted Tickets still in work first; once, for its first Wave', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT).resumable).toEqual([1, 2])
    s.state = 'idle'
    // 01 was finished by hand meanwhile; 02 is still claimed: nothing is ready on its own.
    done(s, 1)
    const again = await s.autopilot.start(PROJECT, EPIC)
    expect(again).toMatchObject({ status: 'running', resumable: [] })
    await settle()
    // A closed Ticket is the run's no more (worfy-polish ticket 511).
    expect(s.resumes).toEqual([[], [2]])
    expect(s.journal.filter((line) => line.kind === 'wave-started').at(-1)).toMatchObject({ wave: 1, tickets: ['02'] })
    // Wave 2 of this run is the ready set alone.
    done(s, 2)
    s.emit(result())
    await settle()
    expect(s.resumes).toEqual([[], [2], []])
  })

  it('a Stop of another Epic\'s run, or no Stop at all, resumes nothing', async () => {
    const s = standIn()
    expect(s.autopilot.state(PROJECT).resumable).toEqual([])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2)
    await s.autopilot.forceStop(PROJECT)
    // Another Epic: its run does not take this Epic's Tickets.
    s.tickets = [...s.tickets, { ...s.tickets[0]!, epic: 'other', num: 9 }]
    await s.autopilot.start(PROJECT, 'other').catch(() => undefined)
    await settle()
    expect(s.resumes.at(-1)).toEqual([])
  })
})

describe('the graceful Stop: no new Ticket, the ones in work finish (worfy-week ticket 18)', () => {
  const TASK: BackgroundTask = { taskId: 'task-1', taskType: 'local_agent', description: 'Implement 01' }
  const claim = (s: StandIn, ...nums: number[]) => {
    for (const num of nums) s.tickets = s.tickets.map((each) => (each.num === num ? { ...each, state: 'work' as const } : each))
  }
  /** Every journal line with what the graceful Stop is judged by. */
  const lines = (s: StandIn) =>
    s.journal.map((line) => ({
      kind: line.kind,
      ...('reason' in line ? { reason: line.reason } : {}),
      ...('wave' in line && line.kind === 'run-stopping' ? { wave: line.wave } : {}),
      ...('tickets' in line && line.tickets !== undefined && line.kind !== 'wave-started' ? { tickets: line.tickets } : {}),
      ...('inWork' in line ? { inWork: line.inWork } : {}),
      ...('tasks' in line && line.tasks !== undefined && line.kind !== 'background-tasks' ? { tasks: line.tasks.map((task) => task.id) } : {}),
    }))

  it('during the Wave\'s turn: STOP_TEXT goes once, nothing is halted, stop() answers stopping before the turn ends, and the run ends with its turn', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // The Wave's turn runs and has claimed 01 so far.
    s.state = 'busy'
    claim(s, 1)
    const answer = await s.autopilot.stop(PROJECT)
    expect(answer).toMatchObject({ status: 'running', stopping: true, ticketsInWork: 1 })
    expect(s.sent).toEqual([STOP_TEXT])
    // English (ADR-0074, point 6), and it still says what to do: no new Tickets or Waves, finish those in work.
    expect(STOP_TEXT).not.toMatch(/[\u0400-\u04FF]/u)
    expect(STOP_TEXT).toBe(
      'A person stopped Autopilot. Do not take new Tickets and do not start new Waves. Do not start the Tickets of the current Wave that have not started yet. Finish the Tickets already in work as usual, to merge or blocked, then end the turn.',
    )
    // Behind the running turn: the text waits in the Session's queue.
    expect(s.queue.map((item) => item.text)).toEqual([STOP_TEXT])
    // A second Stop sends nothing more and answers the same.
    expect(await s.autopilot.stop(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    expect(s.sent).toHaveLength(1)
    expect(s.halts).toBe(0)
    // The Wave's turn ends; the queued STOP_TEXT starts the next turn at once.
    s.queue.shift()
    s.emit(result())
    s.emit({ type: 'prompt', text: STOP_TEXT })
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    // That turn ends: idle, no task. 01 is still in work: it is a person's now.
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', stopping: false, ticketsInWork: 0, resumable: [] })
    expect(s.halts).toBe(0)
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
    expect(s.power).toEqual(['start', 'stop'])
    expect(lines(s)).toEqual([
      { kind: 'wave-started' },
      { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01'] },
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      { kind: 'ticket-status' },
      { kind: 'run-stopped', reason: 'user-stop' },
    ])
    // After a graceful Stop the next run takes nothing along, though 01 is still in work.
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes).toEqual([[], []])
  })

  it('Stop and the end of the turn at the same moment: the turn STOP_TEXT started decides, no next Wave goes', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Wave 1 is done and its turn has just ended (the Session idle); the Stop arrives first.
    done(s, 1, 2)
    const answer = s.autopilot.stop(PROJECT)
    s.emit(result())
    await settle()
    expect(await answer).toMatchObject({ stopping: true })
    // STOP_TEXT went at once and runs: the Wave's turn end is not the end of the run.
    expect(s.sent).toEqual([STOP_TEXT])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true, wave: 1 })
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', wave: 1 })
    // Wave 2 (03) was ready, and still did not go.
    expect(s.resumes).toHaveLength(1)
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it('while background tasks live: STOP_TEXT starts a turn at once, and the run ends with the turn after the last task', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2)
    s.tasks = [TASK]
    s.emit({ type: 'background_tasks', tasks: [TASK] })
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', backgroundTasks: 1 })
    expect(await s.autopilot.stop(PROJECT)).toMatchObject({ stopping: true, ticketsInWork: 2 })
    // The Orchestrator is idle: the text starts its turn now, not from the queue.
    expect(s.sent).toEqual([STOP_TEXT])
    expect(s.queue).toEqual([])
    s.state = 'idle'
    s.emit(result())
    await settle()
    // The implementer still runs: the run waits for it.
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    // 01 merges: the count follows the workflow.
    done(s, 1)
    s.workflowChanged()
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true, ticketsInWork: 1 })
    s.tasks = []
    s.emit({ type: 'background_tasks', tasks: [] })
    await settle()
    // The task-notification turn of the last task ends.
    s.emit({ type: 'prompt', text: '<task-notification>' })
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.halts).toBe(0)
    expect(s.sent).toHaveLength(1)
    expect(lines(s)).toEqual([
      { kind: 'wave-started' },
      { kind: 'background-tasks' },
      // The claims of both, read at the end of the turn (worfy-polish ticket 511).
      { kind: 'ticket-status' },
      { kind: 'ticket-status' },
      { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01', '02'] },
      // The watch's read after 01 merged (worfy-flight-recorder ticket 11).
      { kind: 'ticket-status' },
      { kind: 'background-tasks' },
      { kind: 'run-stopped', reason: 'user-stop' },
    ])
  })

  it('Force stop during the graceful Stop halts and gives back once each; the next run takes the interrupted Tickets', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2)
    s.tasks = [TASK]
    s.emit({ type: 'background_tasks', tasks: [TASK] })
    s.state = 'busy'
    await s.autopilot.stop(PROJECT)
    s.onHalt = () => {
      s.tasks = []
      s.state = 'idle'
      return Promise.resolve()
    }
    const stopped = await s.autopilot.forceStop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-force-stop', stopping: false, resumable: [1, 2] })
    expect(s.halts).toBe(1)
    expect(s.orchestrator).toEqual(['unattended true', 'give-back'])
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.sent).toEqual([STOP_TEXT])
    expect(lines(s).slice(2)).toEqual([
      { kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: ['01', '02'], inWork: ['01', '02'] },
      { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01', '02'], tasks: ['task-1'] },
      { kind: 'tasks-killed', reason: 'user-force-stop', tasks: ['task-1'] },
      { kind: 'orchestrator-returned' },
    ])
    // 01 is finished by hand; the next run takes 02, still in work.
    done(s, 1)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes.at(-1)).toEqual([2])
    expect(s.journal.filter((line) => line.kind === 'wave-started').at(-1)).toMatchObject({ tickets: ['02'] })
  })

  it('while "Run wave" still waits in the Session\'s queue: the Wave leaves the queue, the run stops with user-stop, STOP_TEXT does not go', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Wave 2 goes into the queue behind a person's turn.
    done(s, 1, 2)
    s.deliveries.push('queued')
    s.emit(result())
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    expect(s.queue.map((item) => item.text)).toEqual(['/epic-wave 3'])
    const stopped = await s.autopilot.stop(PROJECT)
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    expect(s.removed).toEqual(['queued-2'])
    expect(s.sent).toEqual([])
    expect(s.halts).toBe(0)
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'wave-finished', 'wave-started', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
  })
})

describe('the click on Stop is noted at once: no Wave goes after it (worfy-week ticket 18)', () => {
  /** The stand-in whose workflow reads take READ_MS once `slow.on` is set, as epic-status and git do. */
  const READ_MS = 50
  function slowStandIn() {
    const s = standIn()
    const fast = s.deps.workflow
    const slow = { on: false }
    s.deps.workflow = async (root) => {
      if (slow.on) await new Promise((done) => setTimeout(done, READ_MS))
      return fast(root)
    }
    return { s, slow }
  }
  const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const kindsOnly = (s: StandIn) => s.journal.map((line) => line.kind)

  it('Stop during the read after the Wave\'s result: the next Wave does not go, the run stops with user-stop', async () => {
    const { s, slow } = slowStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    slow.on = true
    s.emit(result())
    // The click comes while the run reads the workflow after the result; Wave 2 (03) is ready.
    await pause(10)
    const answer = await s.autopilot.stop(PROJECT)
    expect(answer).toMatchObject({ status: 'stopped', reason: 'user-stop', stopping: false })
    expect(s.resumes).toHaveLength(1)
    expect(s.sent).toEqual([])
    expect(kindsOnly(s)).toEqual(['wave-started', 'wave-finished', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it('the state says stopping from the click on, while the step for it still waits', async () => {
    const { s, slow } = slowStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state: 'work' as const } : each))
    slow.on = true
    s.emit(result())
    await pause(10)
    const answer = s.autopilot.stop(PROJECT)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    expect(await answer).toMatchObject({ status: 'stopped', reason: 'user-stop' })
  })

  it('Stop during the read after a workflow change while settling: the next Wave does not go', async () => {
    const { s, slow } = slowStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // The Wave's turn ends with 02 still in work: the run settles.
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'work' as const } : each))
    s.emit(result())
    await settle()
    // The read at the end of the turn journals the claim of 02 (worfy-polish ticket 511).
    expect(kindsOnly(s)).toEqual(['wave-started', 'ticket-status'])
    // 02 is merged; the watcher's change is read slowly, and the click comes meanwhile.
    done(s, 2)
    slow.on = true
    s.workflowChanged()
    await pause(10)
    const answer = await s.autopilot.stop(PROJECT)
    expect(answer).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.resumes).toHaveLength(1)
    // The watch's read journals the merges of 01 and 02 (worfy-flight-recorder ticket 11).
    expect(kindsOnly(s)).toEqual(['wave-started', 'ticket-status', 'ticket-status', 'ticket-status', 'wave-finished', 'run-stopping', 'run-stopped'])
  })

  it('Stop before the workflow change while settling: stops at once, the change finds the run stopped', async () => {
    const { s } = slowStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'work' as const } : each))
    s.emit(result())
    await settle()
    done(s, 2)
    const answer = s.autopilot.stop(PROJECT)
    s.workflowChanged()
    expect(await answer).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    await settle()
    expect(s.resumes).toHaveLength(1)
    // The claim of 02 at the end of the turn, then the merges of both.
    expect(kindsOnly(s)).toEqual(['wave-started', 'ticket-status', 'run-stopping', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it('Stop while "Run wave" is on its way: the Wave goes out stopping, and STOP_TEXT follows it once', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    const wave = s.deps.waves.autopilotWave
    const answers: Promise<unknown>[] = []
    s.deps.waves.autopilotWave = (projectId, epic, resume) => {
      // The click lands while Wave 2 is being sent; its turn starts at once and runs.
      answers.push(s.autopilot.stop(PROJECT))
      s.state = 'busy'
      return wave(projectId, epic, resume, false)
    }
    s.emit(result())
    await settle()
    await Promise.all(answers)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true, wave: 2 })
    expect(s.sent).toEqual([STOP_TEXT])
    expect(s.queue.map((item) => item.text)).toEqual([STOP_TEXT])
    expect(lines(s).slice(2)).toEqual([{ kind: 'wave-started' }, { kind: 'run-stopping', reason: 'user-stop', wave: 2, tickets: ['03'], inWork: [] }])
  })

  it('Stop right after the start, before the first Wave goes: nothing is sent, the run stops with user-stop', async () => {
    // The click lands as the run publishes its first state, before its first step runs.
    let answer: Promise<AutopilotState> | null = null
    const holder: { s?: StandIn } = {}
    const s = standIn({
      onChange: (state) => {
        if (answer === null && state.status === 'running' && state.wave === 0) answer = holder.s!.autopilot.stop(PROJECT)
      },
    })
    holder.s = s
    await s.autopilot.start(PROJECT, EPIC)
    expect(answer).not.toBeNull()
    expect(await answer).toMatchObject({ status: 'stopped', reason: 'user-stop', wave: 0 })
    expect(s.resumes).toEqual([])
    expect(s.sent).toEqual([])
    expect(kindsOnly(s)).toEqual(['run-stopping', 'run-stopped'])
  })

  it('Force stop right after a Stop whose step still waits: the run ends once, no Wave, no STOP_TEXT', async () => {
    const { s, slow } = slowStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    slow.on = true
    s.emit(result())
    await pause(10)
    const answers = await Promise.all([s.autopilot.stop(PROJECT), s.autopilot.forceStop(PROJECT)])
    // The step ahead of both ended the run before the Wave: there was nothing left to interrupt.
    for (const answer of answers) expect(answer).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.resumes).toHaveLength(1)
    expect(s.sent).toEqual([])
    expect(s.halts).toBe(0)
    expect(kindsOnly(s).filter((kind) => kind === 'run-stopped')).toHaveLength(1)
  })

  /** Every journal line with what the graceful Stop is judged by. */
  const lines = (s: StandIn) =>
    s.journal.map((line) => ({
      kind: line.kind,
      ...('reason' in line ? { reason: line.reason } : {}),
      ...('wave' in line && line.kind === 'run-stopping' ? { wave: line.wave } : {}),
      ...('tickets' in line && line.tickets !== undefined && line.kind === 'run-stopping' ? { tickets: line.tickets } : {}),
      ...('inWork' in line ? { inWork: line.inWork } : {}),
    }))
})

describe('the Harness in main is newer than this build (worfy-harness ticket 21)', () => {
  const behind = (commits: number): HarnessBehind => ({ harness: '0.1.0+abcdef1', main: 'origin/main', commits })

  /** A stand-in whose harnessDrift answers `answer.value`, read on every call, and counts the calls. */
  function drifting(initial: HarnessBehind | null) {
    const answer = { value: initial, calls: 0 }
    const states: AutopilotState[] = []
    const s = standIn({
      harnessDrift: (projectId, root) => {
        answer.calls += 1
        expect([projectId, root]).toEqual([PROJECT, '/repo'])
        return Promise.resolve(answer.value)
      },
      onChange: (state) => void states.push(state),
    })
    return { s, answer, states }
  }

  it('journals harness-behind right after run-started, and the state carries it', async () => {
    const { s } = drifting(behind(2))
    expect((await s.autopilot.start(PROJECT, EPIC)).harnessBehind).toEqual(behind(2))
    await settle()
    // The stand-in's journal gets the lines after run-started, which openRun writes.
    expect(s.journal[0]).toEqual({ kind: 'harness-behind', harness: '0.1.0+abcdef1', main: 'origin/main', commits: 2 })
    expect(kinds(s)).toEqual([
      ['harness-behind', null],
      ['wave-started', 1],
    ])
    expect(s.autopilot.state(PROJECT).harnessBehind).toEqual(behind(2))
  })

  it('a lesson merged between Waves: a new line right before the next wave-started; the same count writes none', async () => {
    const { s, answer } = drifting(behind(1))
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    answer.value = behind(2)
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(kinds(s)).toEqual([
      ['harness-behind', null],
      ['wave-started', 1],
      ['wave-finished', 1],
      ['harness-behind', null],
      ['wave-started', 2],
    ])
    expect(s.journal[3]).toMatchObject({ kind: 'harness-behind', commits: 2 })
    expect(s.autopilot.state(PROJECT).harnessBehind).toEqual(behind(2))
    // Asked before each wave-started, not only at the start.
    expect(answer.calls).toBe(3)
  })

  it('behind only from the second Wave on: the first line comes before that wave-started', async () => {
    const { s, answer } = drifting(null)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    answer.value = behind(1)
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(kinds(s).map(([kind]) => kind)).toEqual(['wave-started', 'wave-finished', 'harness-behind', 'wave-started'])
  })

  it('not behind: no line, and the state says null', async () => {
    const { s } = drifting(null)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(kinds(s)).toEqual([['wave-started', 1]])
    expect(s.autopilot.state(PROJECT).harnessBehind).toBeNull()
  })

  it('a development build: no line and no mark, though git would say behind', async () => {
    const check = () => Promise.resolve({ kind: 'newer' as const, harness: '0.1.0+abcdef1', main: 'origin/main', commits: 2 })
    const s = standIn({ harnessDrift: harnessDriftWatch({ packaged: false, harnessVersion: () => '0.1.0+abcdef1', check }) })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(kinds(s)).toEqual([['wave-started', 1]])
    expect(s.autopilot.state(PROJECT).harnessBehind).toBeNull()
  })

  it('without a run: refreshHarness puts the mark into the state and sends it once; it stays after a run ends', async () => {
    const { s, answer, states } = drifting(behind(1))
    expect(s.autopilot.state(PROJECT).harnessBehind).toBeNull()
    await s.autopilot.refreshHarness(PROJECT)
    expect(states.map((state) => state.harnessBehind)).toEqual([behind(1)])
    expect(s.autopilot.state(PROJECT).harnessBehind).toEqual(behind(1))
    // The same answer again sends nothing.
    await s.autopilot.refreshHarness(PROJECT)
    expect(states).toHaveLength(1)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', harnessBehind: behind(1) })
    // Caught up after a rebuild: the stopped state drops the mark.
    answer.value = null
    await s.autopilot.refreshHarness(PROJECT)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', harnessBehind: null })
    expect(states.at(-1)?.harnessBehind).toBeNull()
  })

  it('a harnessDrift that throws is no mark, and the run goes on', async () => {
    const s = standIn({ harnessDrift: () => Promise.reject(new Error('git is gone')) })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(kinds(s)).toEqual([['wave-started', 1]])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', harnessBehind: null })
  })
})

describe('the narrow fix round from the PR comments (worfy-harness ticket 20)', () => {
  const pr = (number: number, branch: string, narrow?: PullRequest['narrow']): PullRequest => ({
    number,
    url: `https://github.com/o/r/pull/${number}`,
    state: 'OPEN',
    branch,
    ci: null,
    verdict: null,
    ...(narrow === undefined ? {} : { narrow }),
  })
  // Comments made during the run: an hour after now (the run starts in the test, after this line).
  const during = new Date(Date.now() + 3_600_000).toISOString()
  const STARTED = { outcome: 'started' as const, text: 'NARROW: [med] src/a.ts:1 — x', at: during }
  const REJECTED = { outcome: 'rejected' as const, text: 'NARROW: REJECTED: src/a.ts:1 still open', at: during }

  /**
   * A stand-in whose PR reader answers `reader.pulls` (or throws `reader.error`) and records the
   * branches of each read; its read timer fires only on `tick()`.
   */
  function reading(pulls: PullRequest[] = []) {
    const reader = { pulls, error: null as Error | null, reads: [] as string[][] }
    const timers = new Map<number, () => void>()
    let next = 0
    const s = standIn({
      prs: {
        read: (root, branches) => {
          expect(root).toBe('/repo')
          reader.reads.push([...branches])
          return reader.error === null ? Promise.resolve({ pulls: reader.pulls.map((each) => ({ ...each })) }) : Promise.reject(reader.error)
        },
      },
      prsClock: {
        setTimeout: (fn) => {
          next += 1
          timers.set(next, fn)
          return next
        },
        clearTimeout: (handle) => void timers.delete(handle as number),
      },
    })
    const tick = async (): Promise<void> => {
      const due = [...timers.values()]
      timers.clear()
      for (const fn of due) fn()
      await settle()
    }
    return { s, reader, tick, timers }
  }
  const narrowLines = (s: StandIn) => s.journal.filter((line) => line.kind === 'narrow-round')
  const outcomes = (s: StandIn) => narrowLines(s).map((line) => ('outcome' in line ? line.outcome : null))

  it('a new state on the PR of a Wave Ticket is one line; the same state at the next read writes none', async () => {
    const { s, reader, tick } = reading([pr(5, 'demo/02')])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Read at wave-started, for the branches of the Wave's Tickets: nothing on the PR yet.
    expect(reader.reads).toEqual([['demo/01', 'demo/02']])
    expect(narrowLines(s)).toEqual([])

    reader.pulls = [pr(5, 'demo/02', [STARTED])]
    await tick()
    expect(narrowLines(s)).toEqual([{ kind: 'narrow-round', ticket: '02', outcome: 'started', text: STARTED.text }])
    await tick()
    expect(narrowLines(s)).toHaveLength(1)

    reader.pulls = [pr(5, 'demo/02', [STARTED, REJECTED])]
    await tick()
    expect(narrowLines(s)).toEqual([
      { kind: 'narrow-round', ticket: '02', outcome: 'started', text: STARTED.text },
      { kind: 'narrow-round', ticket: '02', outcome: 'rejected', text: REJECTED.text },
    ])
    await tick()
    expect(narrowLines(s)).toHaveLength(2)
    expect(reader.reads).toHaveLength(5)
  })

  it('states seen for the first time together are journaled in comment order, one line each', async () => {
    const { s } = reading([pr(5, 'demo/02', [STARTED, REJECTED])])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['narrow-round', null],
      ['narrow-round', null],
    ])
    expect(outcomes(s)).toEqual(['started', 'rejected'])
  })

  it('a comment on the PR somebody opened from their own fork, by a branch of the same name: no line (worfy-polish ticket 593)', async () => {
    const { s, tick } = reading([{ ...pr(6, 'demo/02', [REJECTED]), foreignFork: true }, pr(5, 'demo/02', [STARTED])])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await tick()
    expect(outcomes(s)).toEqual(['started'])
  })

  it("a Ticket not of the run's Waves, or of another Epic, or a branch that names no Ticket: no line", async () => {
    const { s, tick } = reading([pr(6, 'demo/03', [STARTED]), pr(7, 'other/02', [STARTED]), pr(8, 'feature-narrow', [STARTED])])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await tick()
    expect(narrowLines(s)).toEqual([])
  })

  it('a Ticket of an earlier Wave of the run still counts once the next Wave goes', async () => {
    const { s, reader, tick } = reading([])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(kinds(s).map(([kind]) => kind)).toEqual(['wave-started', 'wave-finished', 'wave-started'])
    expect(reader.reads.at(-1)).toEqual(['demo/01', 'demo/02', 'demo/03'])
    reader.pulls = [pr(5, 'demo/02', [STARTED, { outcome: 'verified', text: 'NARROW: VERIFIED', at: during }])]
    await tick()
    expect(outcomes(s)).toEqual(['started', 'verified'])
  })

  it('a failing read writes no line, and the run goes on; the next read journals what it finds', async () => {
    const { s, reader, tick } = reading([pr(5, 'demo/02', [STARTED])])
    reader.error = new Error('gh unavailable')
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await tick()
    expect(narrowLines(s)).toEqual([])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 1 })
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['wave-finished', 1],
      ['wave-started', 2],
    ])
    reader.error = null
    await tick()
    expect(narrowLines(s)).toHaveLength(1)
  })

  it('the run reads once more before run-stopped: a Ticket blocked after NARROW: REJECTED has its line ahead of blocked-tickets', async () => {
    const { s, reader } = reading([pr(5, 'demo/02', [STARTED])])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    reader.pulls = [pr(5, 'demo/02', [STARTED, REJECTED])]
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'blocked' as const } : each))
    s.emit(result())
    await settle()
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['narrow-round', null],
      ['wave-finished', 1],
      ['narrow-round', null],
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      ['ticket-status', null],
      ['ticket-status', null],
      ['run-stopped', 'blocked-tickets'],
    ])
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['02'] })
    expect(s.journal[3]).toEqual({ kind: 'narrow-round', ticket: '02', outcome: 'rejected', text: REJECTED.text })
  })

  it('no read after the run: the timer is gone, a late answer writes nothing; a Force stop does not wait for gh', async () => {
    const { s, reader, tick, timers } = reading([])
    let answer: (() => void) | null = null
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // From now on a read does not answer until the test says so.
    s.deps.prs = {
      read: (_root, branches) => {
        reader.reads.push([...branches])
        return new Promise((resolve) => {
          answer = () => resolve({ pulls: [pr(5, 'demo/02', [STARTED])] })
        })
      },
    }
    await tick()
    expect(answer).not.toBeNull()
    const reads = reader.reads.length
    await s.autopilot.forceStop(PROJECT)
    expect(reader.reads).toHaveLength(reads)
    expect(timers.size).toBe(0)
    answer!()
    await settle()
    expect(narrowLines(s)).toEqual([])
    expect(kinds(s).at(-1)).toEqual(['orchestrator-returned', null])
  })

  it('a comment made before the run started (an earlier run, a closed PR) writes no line; one without a time is taken', async () => {
    const before = '2026-01-01T00:00:00Z'
    const { s } = reading([
      pr(4, 'demo/01', [{ ...STARTED, at: before }, { ...REJECTED, at: before }]),
      pr(5, 'demo/02', [{ ...STARTED, at: before }, { outcome: 'verified', text: 'NARROW: VERIFIED', at: null }]),
    ])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(narrowLines(s)).toEqual([{ kind: 'narrow-round', ticket: '02', outcome: 'verified', text: 'NARROW: VERIFIED' }])
  })

  /** Ticket 01 done and 02 blocked, as the Orchestrator leaves them: the Wave's end stops the run with blocked-tickets. */
  const blockTwo = (s: StandIn): void => {
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'blocked' as const } : each))
  }

  /** A reader whose first read (at wave-started) answers at once and whose later reads wait for `answer()`. */
  function slowAfterFirst() {
    const slow = { reads: 0, answer: null as (() => void) | null }
    const read = (): Promise<{ pulls: PullRequest[] }> => {
      slow.reads += 1
      if (slow.reads === 1) return Promise.resolve({ pulls: [] })
      return new Promise((resolve) => {
        slow.answer = () => resolve({ pulls: [pr(5, 'demo/02', [STARTED, REJECTED])] })
      })
    }
    return { slow, read }
  }

  /** Fails when `promise` has not settled within `ms` of real time. */
  const within = <T>(promise: Promise<T>, ms: number): Promise<T> =>
    Promise.race([promise, new Promise<never>((_done, fail) => setTimeout(() => fail(new Error(`not settled within ${ms} ms`)), ms))])

  it('the app\'s quit does not wait for gh: stopAll during the last read ends the run at once, and the late answer writes nothing', async () => {
    const { slow, read } = slowAfterFirst()
    // A limit far longer than the 3 s the quit waits: only the quit itself may cut the read short.
    const s = standIn({ prs: { read }, endReadMs: 60_000 })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    blockTwo(s)
    s.emit(result())
    await settle()
    // The end waits for its read: run-stopped is not written yet.
    expect(slow.reads).toBe(2)
    expect(kinds(s).map(([kind]) => kind)).toEqual(['wave-started', 'wave-finished'])
    await within(s.autopilot.stopAll(), 500)
    expect(kinds(s).at(-1)).toEqual(['run-stopped', 'blocked-tickets'])
    slow.answer!()
    await settle()
    expect(narrowLines(s)).toEqual([])
  })

  it('Force stop during the last read does not wait for gh: the run ends at once with its own reason', async () => {
    const { slow, read } = slowAfterFirst()
    const s = standIn({ prs: { read }, endReadMs: 60_000 })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    blockTwo(s)
    s.emit(result())
    await settle()
    expect(slow.reads).toBe(2)
    const state = await within(s.autopilot.forceStop(PROJECT), 500)
    expect(state).toMatchObject({ status: 'stopped', reason: 'blocked-tickets' })
    expect(kinds(s).at(-1)).toEqual(['run-stopped', 'blocked-tickets'])
    slow.answer!()
    await settle()
    expect(narrowLines(s)).toEqual([])
  })

  it('the last read waits endReadMs at most: then run-stopped goes without its answer', async () => {
    const { s, tick } = reading([])
    const { slow, read } = slowAfterFirst()
    s.deps.prs = { read }
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    blockTwo(s)
    s.emit(result())
    await settle()
    expect(slow.reads).toBe(2)
    expect(kinds(s).map(([kind]) => kind)).toEqual(['wave-started', 'wave-finished'])
    // The limit's timer (and the every-minute read's, cleared at the end) fire.
    await tick()
    expect(kinds(s).at(-1)).toEqual(['run-stopped', 'blocked-tickets'])
    slow.answer!()
    await settle()
    expect(narrowLines(s)).toEqual([])
  })

  it('without a PR reader: no read, no line, as before', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(kinds(s)).toEqual([['wave-started', 1]])
  })
})

describe('the gate queue before the run stops for want of a Wave (worfy-windows ticket 17)', () => {
  const GATE_TEXT = '/worfy:gate-queue'
  /** The fields the journal file adds to each line (src/main/autopilot/journal.ts), for the real schema. */
  const JOURNAL_COMMON = { at: '2026-10-18T10:00:00.000Z', run: '2026-10-18T10-00-00-000Z-abcdef', project: PROJECT, epic: EPIC }
  /** A stand-in whose "Process gate queue" answers `text` (null: not the machine with serve, or no template); each call counted. */
  function gated(text: string | null, overrides: Partial<AutopilotDeps> = {}) {
    const s = standIn(overrides)
    const calls: string[] = []
    s.deps.waves.autopilotGateQueue = (projectId) => {
      calls.push(projectId)
      return Promise.resolve(text)
    }
    return { s, calls }
  }
  const answer = (text: string): AgentEvent => ({ ...(result() as object), text }) as unknown as AgentEvent
  const lines = (s: StandIn) =>
    s.journal.map((line) => ({
      kind: line.kind,
      ...('reason' in line ? { reason: line.reason } : {}),
      ...('text' in line && line.kind === 'gate-queue' ? { text: line.text } : {}),
      ...('tickets' in line && line.kind === 'run-stopped' && line.tickets !== undefined ? { tickets: line.tickets } : {}),
      ...('lastText' in line && line.lastText !== undefined ? { lastText: line.lastText } : {}),
    }))

  it('serve, no ready Wave at the start: the template goes, gate-queue is journaled, and run-stopped with no-ready-wave follows its turn', async () => {
    const { s, calls } = gated(GATE_TEXT)
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.sent).toEqual([GATE_TEXT])
    // The run's own message: one whose process dies before the turn is not left to a person (worfy-polish ticket 279).
    expect(s.own).toEqual([true])
    expect(calls).toEqual([PROJECT])
    expect(lines(s)).toEqual([{ kind: 'gate-queue', text: GATE_TEXT }])
    // The turn goes on: the run waits for its end, as for a Wave.
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
    s.state = 'idle'
    s.emit(answer('queue empty'))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
    expect(lines(s)).toEqual([{ kind: 'gate-queue', text: GATE_TEXT }, { kind: 'gate-queue-finished' }, { kind: 'run-stopped', reason: 'no-ready-wave' }])
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
    // Once per run.
    expect(calls).toHaveLength(1)
  })

  it('serve, after the last Wave: blocked-tickets with its Tickets and the Wave\'s last answer, after the gate queue\'s turn; no second wave-finished', async () => {
    const { s, calls } = gated(GATE_TEXT)
    s.tickets = [t(1, 'open'), t(2, 'open'), t(3, 'blocked', [1, 2])]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(s.sent).toEqual([GATE_TEXT])
    expect(lines(s)).toEqual([{ kind: 'wave-started' }, { kind: 'wave-finished' }, { kind: 'gate-queue', text: GATE_TEXT }])
    s.state = 'idle'
    s.emit(answer('merged #470'))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'blocked-tickets', wave: 1 })
    expect(lines(s)).toEqual([
      { kind: 'wave-started' },
      { kind: 'wave-finished' },
      { kind: 'gate-queue', text: GATE_TEXT },
      { kind: 'gate-queue-finished' },
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      { kind: 'ticket-status' },
      { kind: 'ticket-status' },
      { kind: 'run-stopped', reason: 'blocked-tickets', tickets: ['03'], lastText: 'done' },
    ])
    expect(calls).toHaveLength(1)
  })

  it('the gate queue\'s turn makes a Ticket ready: the run still stops with the reason it had, no Wave goes', async () => {
    const { s } = gated(GATE_TEXT)
    s.tickets = [t(1, 'open'), t(2, 'blocked')]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1)
    s.emit(result())
    await settle()
    // The merge of the queue unblocked 02.
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'open' as const } : each))
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'blocked-tickets' })
    expect(s.resumes).toHaveLength(1)
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'wave-finished', 'gate-queue', 'gate-queue-finished', 'ticket-status', 'ticket-status', 'run-stopped'])
  })

  it('request, no field or no template (null): no gate-queue, the run stops at once', async () => {
    const { s, calls } = gated(null)
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(calls).toEqual([PROJECT])
    expect(s.sent).toEqual([])
    expect(lines(s)).toEqual([{ kind: 'run-stopped', reason: 'no-ready-wave' }])
  })

  it('a Stop by the owner: no gate-queue, though no Wave is left', async () => {
    const { s, calls } = gated(GATE_TEXT)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.stop(PROJECT)
    s.queue.shift()
    s.emit(result())
    s.emit({ type: 'prompt', text: STOP_TEXT })
    await settle()
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(calls).toEqual([])
    expect(s.sent).toEqual([STOP_TEXT])
    expect(s.journal.map((line) => line.kind)).not.toContain('gate-queue')
  })

  it('a Stop while the role and the template are read: no gate-queue, the run stops with its reason', async () => {
    const { s } = gated(GATE_TEXT)
    s.deps.waves.autopilotGateQueue = () => {
      void s.autopilot.stop(PROJECT)
      return Promise.resolve(GATE_TEXT)
    }
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.sent).toEqual([])
    expect(lines(s)).toEqual([{ kind: 'run-stopping', reason: 'no-ready-wave' }, { kind: 'run-stopped', reason: 'no-ready-wave' }])
  })

  it('a Force stop while the role and the template are read: no gate-queue, the template is not sent', async () => {
    const { s } = gated(GATE_TEXT)
    let forced: Promise<unknown> = Promise.resolve()
    s.deps.waves.autopilotGateQueue = () => {
      forced = s.autopilot.forceStop(PROJECT)
      return Promise.resolve(GATE_TEXT)
    }
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await forced
    await settle()
    expect(s.sent).toEqual([])
    expect(s.journal.map((line) => line.kind)).not.toContain('gate-queue')
    expect(lines(s)).toEqual([{ kind: 'run-stopped', reason: 'no-ready-wave' }])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
  })

  it('a Stop during the gate queue\'s turn is graceful, as in a Wave: STOP_TEXT behind the turn, user-stop after it', async () => {
    const { s } = gated(GATE_TEXT)
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(await s.autopilot.stop(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    expect(s.sent).toEqual([GATE_TEXT, STOP_TEXT])
    expect(s.halts).toBe(0)
    s.queue.shift()
    s.emit(result())
    s.emit({ type: 'prompt', text: STOP_TEXT })
    await settle()
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    // The Stop is in the journal here too, with no Wave: a crash during the turn does not start it again (worfy-polish ticket 315).
    expect(s.journal.map((line) => line.kind)).toEqual(['gate-queue', 'run-stopping', 'gate-queue-finished', 'run-stopped'])
    expect(s.journal[1]).toMatchObject({ reason: 'user-stop', wave: 0, tickets: [], inWork: [] })
    for (const line of s.journal) expect(journalEventSchema.safeParse({ ...line, ...JOURNAL_COMMON }).error?.issues ?? []).toEqual([])
  })

  it('a Force stop during the gate queue\'s turn: the Session is halted, run-stopped says user-force-stop', async () => {
    const { s } = gated(GATE_TEXT)
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(await s.autopilot.forceStop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', resumable: [] })
    expect(s.halts).toBe(1)
    expect(lines(s)).toEqual([{ kind: 'gate-queue', text: GATE_TEXT }, { kind: 'gate-queue-finished' }, { kind: 'run-stopped', reason: 'user-force-stop' }, { kind: 'orchestrator-returned' }])
  })

  it('limits-timeout: no gate-queue', async () => {
    const far = Date.now() + 30 * 24 * 3_600_000
    const limits = {
      state: () => ({ windows: { seven_day: { utilization: 1, resetsAt: far / 1000, status: 'rejected', receivedAt: Date.now(), source: 'sdk' as const } } }),
      observeSession: () => () => undefined,
      send: () => undefined,
    }
    const { s, calls } = gated(GATE_TEXT, { limits })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2, 3)
    s.state = 'idle'
    s.emit({ ...(result() as object), isError: true, subtype: 'error_during_execution', text: null, error: "You've hit your limit" } as unknown as AgentEvent)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'limits-timeout' })
    expect(calls).toEqual([])
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'limits-hit', 'ticket-status', 'ticket-status', 'ticket-status', 'run-stopped'])
  })
})

describe('a new SDK session for every Wave after the first (worfy-throughput ticket 52)', () => {
  const SESSION_2 = 'orch-session-2'
  const TASK: BackgroundTask = { taskId: 'task-1', taskType: 'local_agent', description: 'Implement 01' }

  /** A stand-in whose Orchestrator starts SESSION_2 for Wave 2: `during` runs while it starts. */
  function withNewSession(during: (s: StandIn) => void = () => undefined) {
    const sinks = new Set<(sessionId: string, event: AgentEvent) => void>()
    const briefs: boolean[] = []
    const second = { state: 'idle' as SessionState, sent: [] as string[] }
    const session2: RunSession = {
      id: SESSION_2,
      get state() {
        return second.state
      },
      queued: (): QueueSnapshot => ({ items: [], paused: false }),
      backgroundTasks: () => [],
      halt: () => Promise.resolve(),
      removeQueued: () => false,
      send: (text) => {
        second.sent.push(text)
        return 'sent'
      },
    }
    const s = standIn()
    const first = s.deps.registry
    s.deps.registry = {
      get: (id) => (id === SESSION_2 ? session2 : first.get(id)),
      observe: (sink) => {
        sinks.add(sink)
        const off = first.observe(sink)
        return () => {
          sinks.delete(sink)
          off()
        }
      },
      observeInput: first.observeInput,
    }
    const emit2 = (event: AgentEvent): void => {
      for (const sink of [...sinks]) sink(SESSION_2, event)
    }
    s.deps.orchestrators.newUnattendedSession = async () => {
      // The old Session closes as the new one starts.
      s.emit({ type: 'state', state: 'closed', error: null } as AgentEvent)
      during(s)
      await new Promise((resolve) => setTimeout(resolve, 0))
      return { sessionId: SESSION_2 } as OrchestratorView
    }
    const wave = s.deps.waves.autopilotWave
    s.deps.waves.autopilotWave = async (projectId, epic, resume, brief) => {
      briefs.push(brief === true)
      if (brief !== true) return wave(projectId, epic, resume, false)
      const text = `brief + /epic-wave 3`
      emit2({ type: 'prompt', text })
      return { sessionId: SESSION_2, text, delivery: 'sent', tickets: [3], skipped: [] }
    }
    return { s, briefs, emit2, second }
  }

  it('Wave 2 goes with the brief to the new Session, whose events drive the run; the old Session\'s close does not stop it', async () => {
    const { s, briefs, emit2 } = withNewSession()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(briefs).toEqual([false, true])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    // The old Session's events are not the run's any more; the new Session's result ends Wave 2.
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    done(s, 3)
    emit2(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', wave: 2 })
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['wave-finished', 1],
      ['wave-started', 2],
      ['wave-finished', 2],
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      ['ticket-status', null],
      ['ticket-status', null],
      ['ticket-status', null],
      ['run-stopped', 'no-ready-wave'],
    ])
  })

  it('wave-started of Wave 2 names the new Session it went to (worfy-flight-recorder ticket 11)', async () => {
    const { s } = withNewSession()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(s.journal.filter((line) => line.kind === 'wave-started').map((line) => ('session' in line ? line.session : null))).toEqual([SESSION, SESSION_2])
  })

  it('a Stop clicked while the new Session starts: Wave 2 does not go, the run stops with user-stop', async () => {
    const { s, briefs } = withNewSession((each) => void each.autopilot.stop(PROJECT))
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(briefs).toEqual([false])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', wave: 1 })
  })

  /** A stand-in that counts the asks for a new session and the brief of each "Run wave"; `ask` answers them. */
  function counted(ask: () => Promise<OrchestratorView | null>, overrides: Partial<AutopilotDeps> = {}) {
    const s = standIn(overrides)
    const briefs: boolean[] = []
    let asks = 0
    s.deps.orchestrators.newUnattendedSession = () => {
      asks += 1
      return ask()
    }
    const wave = s.deps.waves.autopilotWave
    s.deps.waves.autopilotWave = (projectId, epic, resume, brief) => {
      briefs.push(brief)
      return wave(projectId, epic, resume, false)
    }
    return { s, briefs, asks: () => asks }
  }

  /** Starts the run and ends Wave 1 with its Tickets done. */
  async function afterWave1(s: StandIn): Promise<void> {
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
  }

  it('the old Harness (legacy): no new session is asked for; Wave 2 goes to the same Session without the brief', async () => {
    const { s, briefs, asks } = counted(() => Promise.resolve(null), { harness: () => 'legacy' })
    await afterWave1(s)
    expect(asks()).toBe(0)
    expect(briefs).toEqual([false, false])
  })

  it('Force stop while the new Session starts: the run does not wait for it, ends with user-force-stop, and Wave 2 does not go', async () => {
    const { s, briefs, asks } = counted(() => new Promise<never>(() => undefined))
    await afterWave1(s)
    expect(asks()).toBe(1)
    expect(await s.autopilot.forceStop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(briefs).toEqual([false])
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'user-force-stop' })
  })

  it('the app quits while the new Session starts: run-stopped app-quit is journaled at once, and Wave 2 does not go', async () => {
    const { s, briefs } = counted(() => new Promise<never>(() => undefined))
    await afterWave1(s)
    await s.autopilot.stopAll()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'app-quit' })
    expect(briefs).toEqual([false])
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'app-quit' })
  })

  it('no new Session, and the old one closed meanwhile: the run stops with session-closed, Wave 2 does not go', async () => {
    const { s, briefs } = counted(() => {
      s.state = 'closed'
      return Promise.resolve(null)
    })
    await afterWave1(s)
    expect(briefs).toEqual([false])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'session-closed' })
  })

  it('the new Session failed as it started: the run stops with session-error, Wave 2 does not go', async () => {
    const { s, briefs, second } = withNewSession()
    second.state = 'error'
    await afterWave1(s)
    expect(briefs).toEqual([false])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'session-error' })
  })

  it('a Wave judged when the wait for its tasks\' last turn ran out: the next Wave stays in the Session, where that turn may still come', async () => {
    const { s, briefs, asks } = counted(() => Promise.resolve(null), { tasksGraceMs: 5 })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.tasks = [TASK]
    s.emit({ type: 'background_tasks', tasks: [TASK] })
    s.emit(result())
    await settle()
    // The last task ends; its task-notification turn does not come within the grace time.
    s.tasks = []
    s.emit({ type: 'background_tasks', tasks: [] })
    for (let i = 0; i < 50 && briefs.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(asks()).toBe(0)
    expect(briefs).toEqual([false, false])
  })

  it('an Orchestrator not free for a new session (newUnattendedSession null): Wave 2 goes to the same Session without the brief', async () => {
    const s = standIn()
    const briefs: boolean[] = []
    const wave = s.deps.waves.autopilotWave
    s.deps.waves.autopilotWave = (projectId, epic, resume, brief) => {
      briefs.push(brief === true)
      return wave(projectId, epic, resume, false)
    }
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(briefs).toEqual([false, false])
    done(s, 3)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', wave: 2 })
  })
})

describe('a Session that fails while the run opens its workflow watch', () => {
  it('ends the run, closes the watch, and keeps no run behind', async () => {
    let unwatched = 0
    let open: (() => void) | null = null
    const s = standIn({
      watchWorkflow: () =>
        new Promise((resolve) => {
          open = () => resolve(() => void (unwatched += 1))
        }),
    })
    const started = s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(open).not.toBeNull()
    s.emit({ type: 'state', state: 'error', error: 'Claude Code exited' })
    await settle()
    open!()
    const state = await started
    expect(state).toMatchObject({ status: 'stopped', reason: 'session-error' })
    expect(unwatched).toBe(1)
    expect(s.autopilot.running(PROJECT)).toBe(false)
    expect(s.autopilot.anyRunning()).toBe(false)
    expect(kinds(s)).toEqual([
      ['session-error', null],
      ['run-stopped', 'session-error'],
    ])
  })
})

describe('one Autopilot per Epic and origin across the Linked machines (worfy-link ticket 15)', () => {
  const KEY = 'github.com/idsad-xl/worfy'
  const HERE = { id: '00000000-0000-4000-8000-0000000000aa', name: 'Laptop' }

  /** A stand-in whose Project has origin KEY (or `origin`), and whose Linked machines answer `answers`. */
  function linked(answers: () => Promise<LinkedRuns[]> | LinkedRuns[], origin: string | null = KEY, overrides: Partial<AutopilotDeps> = {}) {
    let asked = 0
    const opened: Parameters<AutopilotDeps['journal']>[0][] = []
    const s = standIn({
      origin: () => Promise.resolve(origin),
      linkedRuns: async () => {
        asked += 1
        return answers()
      },
      machine: () => HERE,
      ...overrides,
    })
    const journal = s.deps.journal
    s.deps.journal = (start) => {
      opened.push(start)
      return journal(start)
    }
    return { s, opened, asked: () => asked }
  }

  it('a Linked machine runs the same Epic of the same origin: start is refused with its name, nothing is taken', async () => {
    const { s, opened } = linked(() => [{ machine: 'Studio', runs: [{ epic: EPIC, origin: KEY }] }])
    const refusal = await s.autopilot.start(PROJECT, EPIC).then(
      () => null,
      (error: unknown) => error,
    )
    expect(refusal).toBeInstanceOf(RunningElsewhere)
    expect((refusal as RunningElsewhere).message).toBe(runningElsewhere(EPIC, 'Studio'))
    expect(refusal).toMatchObject({ epic: EPIC, machine: 'Studio' })
    expect(runningElsewhere(EPIC, 'Studio')).toBe(`Autopilot is already running Epic ${EPIC} of this repository on Studio`)
    expect(s.orchestrator).toEqual([])
    expect(s.power).toEqual([])
    expect(opened).toEqual([])
    expect(s.autopilot.running(PROJECT)).toBe(false)
    expect(s.autopilot.anyRunning()).toBe(false)
    expect(s.autopilot.runKeys()).toEqual([])
  })

  it('another Epic or another origin on the Linked machine: the start goes, and the run is answered by its key', async () => {
    const { s, opened } = linked(() => [
      { machine: 'Studio', runs: [{ epic: 'other', origin: KEY }] },
      { machine: 'Desk', runs: [{ epic: EPIC, origin: 'github.com/idsad-xl/other' }] },
    ])
    await s.autopilot.start(PROJECT, EPIC)
    expect(s.orchestrator).toEqual(['unattended true'])
    expect(opened).toEqual([{ project: PROJECT, epic: EPIC, origin: KEY, by: 'button', mode: 'fastest' }])
    expect(s.autopilot.runKeys()).toEqual([{ epic: EPIC, origin: KEY }])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', machine: HERE, unasked: [] })
  })

  it('Start anyway (override) while the other run goes on: the run goes, and run-started says override', async () => {
    const { s, opened, asked } = linked(() => [{ machine: 'Studio', runs: [{ epic: EPIC, origin: KEY }] }])
    await s.autopilot.start(PROJECT, EPIC, { override: true })
    expect(asked()).toBe(1)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
    expect(opened).toEqual([{ project: PROJECT, epic: EPIC, origin: KEY, override: true, by: 'button', mode: 'fastest' }])
  })

  it('Start anyway once the other run has ended: asked again, a plain start, no override in run-started', async () => {
    const { s, opened, asked } = linked(() => [
      { machine: 'Studio', runs: [] },
      { machine: 'Desk', runs: null },
    ])
    await s.autopilot.start(PROJECT, EPIC, { override: true })
    expect(asked()).toBe(1)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', unasked: ['Desk'] })
    expect(opened).toEqual([{ project: PROJECT, epic: EPIC, origin: KEY, unasked: ['Desk'], by: 'button', mode: 'fastest' }])
  })

  it('Start anyway past another Project of this Machine: the run goes with override', async () => {
    const { s, opened } = linked(() => [])
    s.deps.projectRoot = (projectId) => `/repo/${projectId}`
    await s.autopilot.start(PROJECT, EPIC)
    await s.autopilot.start('clone-00000001', EPIC, { override: true })
    expect(opened.at(-1)).toEqual({ project: 'clone-00000001', epic: EPIC, origin: KEY, override: true, by: 'button', mode: 'fastest' })
  })

  it('another Project of this Machine over the same repository runs the Epic: refused, naming this Machine', async () => {
    const { s } = linked(() => [])
    s.deps.projectRoot = (projectId) => `/repo/${projectId}`
    await s.autopilot.start(PROJECT, EPIC)
    await expect(s.autopilot.start('clone-00000001', EPIC)).rejects.toThrow(runningElsewhere(EPIC, `${HERE.name} (this Machine, Project ${PROJECT})`))
    // A Project of this Machine over another repository runs the same Epic.
    s.deps.origin = (root) => Promise.resolve(root.endsWith('fork-00000002') ? 'github.com/someone/worfy' : KEY)
    await expect(s.autopilot.start('fork-00000002', EPIC)).resolves.toMatchObject({ status: 'running', epic: EPIC })
  })

  it('two Machines start one key at once, each answering while the other starts: at most one run goes', async () => {
    let both: () => void = () => undefined
    let inside = 0
    const met = new Promise<void>((done) => (both = done))
    const meet = async (): Promise<void> => {
      inside += 1
      if (inside === 2) both()
      await met
    }
    const pair: { s: StandIn }[] = []
    const answerOf = (other: number) => async (): Promise<LinkedRuns[]> => {
      await meet()
      return [{ machine: `machine ${other}`, runs: pair[other]!.s.autopilot.runKeys() }]
    }
    pair.push(linked(answerOf(1)), linked(answerOf(0)))
    const results = await Promise.allSettled(pair.map(({ s }) => s.autopilot.start(PROJECT, EPIC)))
    const going = pair.filter(({ s }) => s.autopilot.running(PROJECT)).length
    expect(going).toBeLessThanOrEqual(1)
    expect(results.filter((each) => each.status === 'fulfilled')).toHaveLength(going)
    for (const each of results) if (each.status === 'rejected') expect(each.reason).toBeInstanceOf(RunningElsewhere)
  })

  it('the second of two starts asks while the first runs: only the first goes', async () => {
    const pair: { s: StandIn }[] = []
    pair.push(
      linked(() => [{ machine: 'B', runs: pair[1]!.s.autopilot.runKeys() }]),
      linked(() => [{ machine: 'A', runs: pair[0]!.s.autopilot.runKeys() }]),
    )
    await pair[0]!.s.autopilot.start(PROJECT, EPIC)
    await expect(pair[1]!.s.autopilot.start(PROJECT, EPIC)).rejects.toThrow(runningElsewhere(EPIC, 'A'))
  })

  it('a run that waits for the Limits is still answered', async () => {
    const { s } = linked(() => [])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.autopilot.runKeys()).toEqual([{ epic: EPIC, origin: KEY }])
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.runKeys()).toEqual([])
  })

  it('question 1: a Linked machine that did not answer within 3 s does not block; the state and run-started name it', async () => {
    const { s, opened } = linked(() => [
      { machine: 'Studio', runs: null },
      { machine: 'Desk', runs: [] },
    ])
    await s.autopilot.start(PROJECT, EPIC)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', unasked: ['Studio'] })
    expect(opened).toEqual([{ project: PROJECT, epic: EPIC, origin: KEY, unasked: ['Studio'], by: 'button', mode: 'fastest' }])
  })

  it('question 3: a Project without origin asks no one, and starts as before', async () => {
    const { s, opened, asked } = linked(() => [{ machine: 'Studio', runs: [{ epic: EPIC, origin: KEY }] }], null)
    await s.autopilot.start(PROJECT, EPIC)
    expect(asked()).toBe(0)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
    expect(opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'fastest' }])
    expect(s.autopilot.runKeys()).toEqual([])
  })

  it('an origin read or a question that throws counts as no origin and no answer: the start goes', async () => {
    const { s } = linked(() => Promise.reject(new Error('link down')), KEY, { origin: () => Promise.reject(new Error('git gone')) })
    await expect(s.autopilot.start(PROJECT, EPIC)).resolves.toMatchObject({ status: 'running' })
    const other = linked(() => Promise.reject(new Error('link down')))
    await expect(other.s.autopilot.start(PROJECT, EPIC)).resolves.toMatchObject({ status: 'running', unasked: [] })
  })

  it('the app quits while the start asks: the start is refused, and nothing is taken', async () => {
    let answer: (runs: LinkedRuns[]) => void = () => undefined
    const { s } = linked(() => new Promise((done) => (answer = done)))
    const started = s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.autopilot.anyRunning()).toBe(true)
    await s.autopilot.stopAll()
    answer([])
    await expect(started).rejects.toThrow(QUITTING_MESSAGE)
    expect(s.orchestrator).toEqual([])
    expect(s.power).toEqual([])
    expect(s.autopilot.anyRunning()).toBe(false)
  })

  it('without the link, the state names no Machine', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    expect(s.autopilot.state(PROJECT).machine ?? null).toBeNull()
  })
})

describe('two screens stop one run at once (worfy-link ticket 15)', () => {
  it('two Stops at once during the Wave\'s turn: STOP_TEXT goes once, both answer stopping; then one run-stopped, the Orchestrator given back once', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    // The graceful Stop (worfy-week ticket 18) answers as soon as the run is stopping.
    const answers = await Promise.all([s.autopilot.stop(PROJECT), s.autopilot.stop(PROJECT)])
    for (const answer of answers) expect(answer).toMatchObject({ status: 'running', stopping: true })
    expect(s.sent).toEqual([STOP_TEXT])
    expect(s.journal.filter((line) => line.kind === 'run-stopping')).toHaveLength(1)
    // The Wave's turn ends, STOP_TEXT's turn runs and ends: the run is over.
    s.queue.shift()
    s.emit(result())
    s.emit({ type: 'prompt', text: STOP_TEXT })
    await settle()
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.journal.filter((line) => line.kind === 'run-stopped')).toHaveLength(1)
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.halts).toBe(0)
    // A Stop or Force stop after the end answers the state and writes nothing.
    const lines = s.journal.length
    expect(await s.autopilot.stop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(await s.autopilot.forceStop(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.journal).toHaveLength(lines)
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
  })

  it('two Force stops at once: one run-stopped, giveBackNow once, both answer stopped with user-force-stop', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    const answers = await Promise.all([s.autopilot.forceStop(PROJECT), s.autopilot.forceStop(PROJECT)])
    for (const answer of answers) expect(answer).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(s.journal.filter((line) => line.kind === 'run-stopped')).toHaveLength(1)
    expect(s.orchestrator.filter((call) => call === 'give-back')).toHaveLength(1)
    expect(s.halts).toBe(1)
  })

  it('Stop on one screen and Force stop on the other at once: one run-stopped, giveBackNow once, both answer the stopped run', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.state = 'busy'
    const [stopped, forced] = await Promise.all([s.autopilot.stop(PROJECT), s.autopilot.forceStop(PROJECT)])
    expect(forced).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    // The graceful Stop answers as soon as the run is stopping; the Force stop behind it ends the run.
    expect(stopped).toMatchObject({ status: 'running', stopping: true })
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(s.journal.filter((line) => line.kind === 'run-stopped')).toHaveLength(1)
    expect(s.orchestrator.filter((call) => call === 'give-back')).toHaveLength(1)
  })
})

describe('the question about Autopilot runs over the link (worfy-link ticket 15, src/main/link/autopilot-runs.ts)', () => {
  /** A link service of one Machine over the real message registry; `send` hands each message to the peer on a later tick. */
  class FakeLink implements RunsLinkService {
    readonly registry = new MessageRegistry()
    readonly peers = new Map<string, FakeLink>()
    readonly connected = new Set<string>()
    readonly sent: { to: string; name: string; payload: unknown }[] = []
    constructor(
      readonly id: string,
      readonly name: string,
    ) {}
    registerMessage<S extends z.ZodType>(message: LinkMessage<S>, handle: MessageHandler<S>): void {
      this.registry.register(message, handle)
    }
    sendMessage<S extends z.ZodType>(machineId: string, message: LinkMessage<S>, payload: z.input<S>): void {
      if (!this.connected.has(machineId)) throw new Error(`Machine ${machineId} is not connected`)
      const parsed = this.registry.outgoing(message, payload)
      this.sent.push({ to: machineId, name: message.name, payload: parsed })
      const peer = this.peers.get(machineId)!
      setTimeout(() => void peer.deliver(message.name, parsed, this.id), 0)
    }
    deliver(name: string, payload: unknown, from: string): Promise<void> {
      return this.registry.dispatch(name, payload, { machineId: from }, () => undefined)
    }
    linkedComputers() {
      return [...this.peers.values()].map((peer) => ({ id: peer.id, name: peer.name, connected: this.connected.has(peer.id) }))
    }
  }
  const link = (a: FakeLink, b: FakeLink, connected = true) => {
    a.peers.set(b.id, b)
    b.peers.set(a.id, a)
    if (connected) {
      a.connected.add(b.id)
      b.connected.add(a.id)
    }
  }
  const KEY = 'github.com/idsad-xl/worfy'

  it('asks every connected Linked machine; each answers the Epic and origin key of its runs, nothing more', async () => {
    const [a, b, c] = [new FakeLink('a', 'Laptop'), new FakeLink('b', 'Studio'), new FakeLink('c', 'Desk')]
    link(a, b)
    link(a, c)
    const asking = new AutopilotRunsLink(a, () => [])
    new AutopilotRunsLink(b, () => [{ epic: EPIC, origin: KEY, project: 'secret' } as RunKey])
    new AutopilotRunsLink(c, () => [])
    expect(await asking.ask()).toEqual([
      { machine: 'Studio', runs: [{ epic: EPIC, origin: KEY }] },
      { machine: 'Desk', runs: [] },
    ])
    expect(b.sent).toEqual([{ to: 'a', name: 'autopilot-runs', payload: { id: expect.any(String) as unknown, runs: [{ epic: EPIC, origin: KEY }] } }])
  })

  it('a Linked machine that is not connected is not asked, and counts as unasked at once', async () => {
    const [a, b] = [new FakeLink('a', 'Laptop'), new FakeLink('b', 'Studio')]
    link(a, b, false)
    const asking = new AutopilotRunsLink(a, () => [], { timeoutMs: 60_000 })
    expect(await asking.ask()).toEqual([{ machine: 'Studio', runs: null }])
    expect(a.sent).toEqual([])
  })

  it('no answer within the limit counts as unasked; a late answer changes nothing', async () => {
    const [a, b] = [new FakeLink('a', 'Laptop'), new FakeLink('b', 'Studio')]
    link(a, b)
    // B is an older build: it knows no such message and drops it.
    const asking = new AutopilotRunsLink(a, () => [], { timeoutMs: 20 })
    expect(await asking.ask()).toEqual([{ machine: 'Studio', runs: null }])
    const question = (a.sent[0]!.payload as { id: string }).id
    await expect(a.deliver('autopilot-runs', { id: question, runs: [{ epic: EPIC, origin: KEY }] }, 'b')).resolves.toBeUndefined()
    expect(ASK_RUNS_TIMEOUT_MS).toBe(3000)
  })

  it('only the Machine asked answers its question', async () => {
    const [a, b, c] = [new FakeLink('a', 'Laptop'), new FakeLink('b', 'Studio'), new FakeLink('c', 'Desk')]
    link(a, b)
    link(a, c, false)
    const asking = new AutopilotRunsLink(a, () => [], { timeoutMs: 60_000 })
    // B answers late, by hand; C, linked but not asked, answers B's question first.
    const answers = asking.ask()
    await new Promise((done) => setTimeout(done, 0))
    const question = (a.sent[0]!.payload as { id: string }).id
    await a.deliver('autopilot-runs', { id: question, runs: [{ epic: EPIC, origin: KEY }] }, 'c')
    await a.deliver('autopilot-runs', { id: question, runs: [] }, 'b')
    expect(await answers).toEqual([
      { machine: 'Studio', runs: [] },
      { machine: 'Desk', runs: null },
    ])
  })

  it('a send that fails (the connection went between the list and the send) counts as unasked', async () => {
    const [a, b] = [new FakeLink('a', 'Laptop'), new FakeLink('b', 'Studio')]
    link(a, b)
    a.sendMessage = () => {
      throw new Error('gone')
    }
    const asking = new AutopilotRunsLink(a, () => [], { timeoutMs: 60_000 })
    expect(await asking.ask()).toEqual([{ machine: 'Studio', runs: null }])
  })

  it('end to end with Autopilot: B is refused while A runs the Epic; A answers through runKeys', async () => {
    const [a, b] = [new FakeLink('a', 'Studio'), new FakeLink('b', 'Laptop')]
    link(a, b)
    const sa = standIn({ origin: () => Promise.resolve(KEY) })
    const sb = standIn({ origin: () => Promise.resolve(KEY) })
    const linkA = new AutopilotRunsLink(a, () => sa.autopilot.runKeys())
    const linkB = new AutopilotRunsLink(b, () => sb.autopilot.runKeys())
    sa.deps.linkedRuns = () => linkA.ask()
    sb.deps.linkedRuns = () => linkB.ask()
    await sa.autopilot.start(PROJECT, EPIC)
    await expect(sb.autopilot.start(PROJECT, EPIC)).rejects.toThrow(runningElsewhere(EPIC, 'Studio'))
    await expect(sb.autopilot.start(PROJECT, EPIC, { override: true })).resolves.toMatchObject({ status: 'running' })
  })
})

// A run over named Tickets (worfy-flight-recorder ticket 21, ADR-0091).
describe('a run over named Tickets', () => {
  /** A stand-in whose "Run wave" takes the named Tickets as launch.ts does, and records each list it got. */
  function namedStandIn() {
    const s = standIn()
    s.tickets = [t(1, 'open'), t(2, 'open'), t(3, 'open')]
    const named: (readonly number[] | undefined)[] = []
    s.deps.waves.autopilotWave = (_projectId, _epic, _resume, _brief, list) => {
      named.push(list)
      const tickets = readyWave(s.tickets, EPIC, list).ready.map((entry) => entry.num)
      const text = `/epic-wave ${tickets.join(' ')}`
      s.emit({ type: 'prompt', text })
      return Promise.resolve({ sessionId: SESSION, text, delivery: 'sent', tickets, skipped: [] })
    }
    return { s, named }
  }

  it('passes the list to every "Run wave" and stops with tickets-done once they are done, though 03 is ready', async () => {
    const { s, named } = namedStandIn()
    await s.autopilot.start(PROJECT, EPIC, { tickets: [2, 1], by: 'command' })
    await settle()
    expect(named).toEqual([[1, 2]])
    expect(s.journal[0]).toMatchObject({ kind: 'wave-started', wave: 1, tickets: ['01', '02'] })
    done(s, 1, 2)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'tickets-done', wave: 1 })
    expect(kinds(s)).toEqual([
      ['wave-started', 1],
      ['wave-finished', 1],
      // The last read before run-stopped journals the Tickets' changes the watch had not reported (worfy-flight-recorder ticket 11).
      ['ticket-status', null],
      ['ticket-status', null],
      ['run-stopped', 'tickets-done'],
    ])
    // A usual end, as no-ready-wave: the Orchestrator's last answer in the Wave goes along.
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'tickets-done', lastText: 'done' })
  })

  it('without a list the run is over the whole Epic: "Run wave" gets no list and 03 goes in the Wave', async () => {
    const { s, named } = namedStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(named).toEqual([undefined])
    expect(s.journal[0]).toMatchObject({ kind: 'wave-started', tickets: ['01', '02', '03'] })
  })

  it('a named Ticket that is not one of the Epic\'s refuses the start before the journal opens', async () => {
    const { s } = namedStandIn()
    await expect(s.autopilot.start(PROJECT, EPIC, { tickets: [1, 9, 7] })).rejects.toThrow('Epic demo has no Tickets 07, 09')
    await expect(s.autopilot.start(PROJECT, EPIC, { tickets: [9] })).rejects.toThrow('Epic demo has no Ticket 09')
    await expect(s.autopilot.start(PROJECT, EPIC, { tickets: [] })).rejects.toThrow('Name at least one Ticket of Epic demo')
    expect(s.journal).toEqual([])
    expect(s.orchestrator).toEqual([])
    expect(s.autopilot.runningEpic(PROJECT)).toBeNull()
  })

  it('runningEpic names the Epic of the run while it goes on, and none once it has stopped', async () => {
    const { s } = namedStandIn()
    const starting = s.autopilot.start(PROJECT, EPIC, { tickets: [1] })
    expect(s.autopilot.runningEpic(PROJECT)).toBe(EPIC)
    await starting
    await settle()
    expect(s.autopilot.runningEpic(PROJECT)).toBe(EPIC)
    done(s, 1)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'tickets-done' })
    expect(s.autopilot.runningEpic(PROJECT)).toBeNull()
  })
})

// A run over named Tickets after a Force stop (worfy-flight-recorder ticket 21, review round 1).
describe('a run over named Tickets after a Force stop', () => {
  const claim = (s: StandIn, ...nums: number[]) => {
    for (const num of nums) s.tickets = s.tickets.map((each) => (each.num === num ? { ...each, state: 'work' as const } : each))
  }
  /** A stand-in whose "Run wave" takes the list as launch.ts does: the ready Tickets and the interrupted ones in work, of the list only. */
  function listStandIn(overrides: Partial<AutopilotDeps> = {}) {
    const s = standIn(overrides)
    s.tickets = [t(1, 'open'), t(2, 'open'), t(3, 'open')]
    s.deps.waves.autopilotWave = (_projectId, _epic, resume, _brief, named) => {
      s.resumes.push(resume)
      const resumed = resume.filter((num) => (named === undefined || named.includes(num)) && s.tickets.some((each) => each.num === num && each.state === 'work'))
      const tickets = [...new Set([...resumed, ...readyWave(s.tickets, EPIC, named).ready.map((entry) => entry.num)])].sort((a, b) => a - b)
      const text = `/epic-wave ${tickets.join(' ')}`
      s.emit({ type: 'prompt', text })
      return Promise.resolve({ sessionId: SESSION, text, delivery: 'sent', tickets, skipped: [] })
    }
    return s
  }

  it('takes only the interrupted Tickets of its list, and leaves the others resumable for a run of the whole Epic', async () => {
    const s = listStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT).resumable).toEqual([1, 2, 3])
    s.state = 'idle'
    // A run over 01 only: 02 and 03 stay claimed, and stay resumable after it.
    await s.autopilot.start(PROJECT, EPIC, { tickets: [1] })
    await settle()
    expect(s.journal.filter((line) => line.kind === 'wave-started').at(-1)).toMatchObject({ wave: 1, tickets: ['01'] })
    done(s, 1)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'tickets-done', resumable: [2, 3] })
    // The run of the whole Epic takes them along.
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes.at(-1)).toEqual([2, 3])
    expect(s.journal.filter((line) => line.kind === 'wave-started').at(-1)).toMatchObject({ wave: 1, tickets: ['02', '03'] })
  })

  it('a Force stop of the run over named Tickets leaves both its own Wave and the carried Tickets resumable', async () => {
    const s = listStandIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    s.state = 'idle'
    await s.autopilot.start(PROJECT, EPIC, { tickets: [1] })
    await settle()
    s.state = 'busy'
    expect(await s.autopilot.forceStop(PROJECT)).toMatchObject({ reason: 'user-force-stop', resumable: [1, 2, 3] })
  })

  /**
   * The journals as the app keeps them (worfy-continuity ticket 02): one per run, its run-started first, every line with
   * the common fields; deps.pastRuns gives them newest first, as readRecentRuns does.
   */
  function kept(): { runs: JournalEvent[][]; deps: Partial<AutopilotDeps> } {
    const runs: JournalEvent[][] = []
    const at = (): string => new Date(Date.UTC(2026, 10, 18, 0, 0, runs.flat().length)).toISOString()
    return {
      runs,
      deps: {
        journal: (start) => {
          const n = String(runs.length + 1).padStart(2, '0')
          const run = `2026-11-18T00-00-${n}-000Z-0000${n}`
          const events: JournalEvent[] = [{ at: at(), run, project: start.project, epic: start.epic, kind: 'run-started', ...(start.tickets === undefined ? {} : { tickets: [...start.tickets] }) }]
          runs.push(events)
          return Promise.resolve({
            run,
            append: (fields, epic = start.epic) => {
              events.push(journalEventSchema.parse({ ...fields, at: at(), run, project: start.project, epic }))
              return Promise.resolve()
            },
          })
        },
        pastRuns: () => Promise.resolve([...runs].reverse()),
      },
    }
  }

  it('reads what the last run left resumable from the journals, the same as memory after each stop (worfy-continuity ticket 02)', async () => {
    const journals = kept()
    const s = listStandIn(journals.deps)
    /** The checkpoint's resumable over the journals so far, as the memory's numbers. */
    const fromJournals = (): number[] => (leftOvers(journals.runs)[0]?.resumable ?? []).map(Number)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT).resumable).toEqual([1, 2, 3])
    expect(fromJournals()).toEqual([1, 2, 3])
    s.state = 'idle'
    // A run over 01 only, after an Autopilot with no memory of the stop: it takes 01 from the journals and carries 02, 03.
    s.autopilot = new Autopilot(s.deps)
    runs.push(s.autopilot)
    await s.autopilot.start(PROJECT, EPIC, { tickets: [1] })
    await settle()
    expect(s.resumes.at(-1)).toEqual([1, 2, 3])
    done(s, 1)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'tickets-done', resumable: [2, 3] })
    expect(fromJournals()).toEqual([2, 3])
    // The run of the whole Epic takes them along, from the journals again.
    s.autopilot = new Autopilot(s.deps)
    runs.push(s.autopilot)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes.at(-1)).toEqual([2, 3])
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT).resumable).toEqual(fromJournals())
  })

  it('takes the resumable Tickets from memory when the journals cannot be read', async () => {
    const s = listStandIn({ pastRuns: () => Promise.reject(new Error('EACCES')) })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    claim(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    s.state = 'idle'
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes.at(-1)).toEqual([1, 2, 3])
    expect(warn).toHaveBeenCalledWith(`[autopilot] ${PROJECT}: could not read the journals for the resumable Tickets`, expect.any(Error))
    warn.mockRestore()
  })
})

describe('Autopilot.startCheck (worfy-flight-recorder ticket 21)', () => {
  it('answers the refusal start() would give, without starting anything; null when it would go', async () => {
    const s = standIn()
    expect(await s.autopilot.startCheck(PROJECT, EPIC, { tickets: [1] })).toBeNull()
    expect(await s.autopilot.startCheck(PROJECT, EPIC, { tickets: [9] })).toBe('Epic demo has no Ticket 09')
    expect(await s.autopilot.startCheck(PROJECT, 'other')).toBe('The Project has no Epic other')
    s.deps.waves.autopilotRefusal = () => 'Set the Run wave template in Project settings'
    expect(await s.autopilot.startCheck(PROJECT, EPIC)).toBe('Set the Run wave template in Project settings')
    s.deps.waves.autopilotRefusal = () => null
    s.deps.selfRefusal = () => Promise.resolve('worfy does not run Autopilot over its own repository')
    expect(await s.autopilot.startCheck(PROJECT, EPIC)).toBe('worfy does not run Autopilot over its own repository')
    expect(s.journal).toEqual([])
    expect(s.orchestrator).toEqual([])
    expect(s.power).toEqual([])
  })

  it('names a run under way in the Project, and a run of the same Epic and origin on a Linked machine unless override', async () => {
    const s = standIn({ origin: () => Promise.resolve('github.com/o/r'), linkedRuns: () => Promise.resolve([{ machine: 'Studio', runs: [{ epic: EPIC, origin: 'github.com/o/r' }] }]) })
    expect(await s.autopilot.startCheck(PROJECT, EPIC)).toBe(runningElsewhere(EPIC, 'Studio'))
    expect(await s.autopilot.startCheck(PROJECT, EPIC, { override: true })).toBeNull()
    const own = standIn()
    await own.autopilot.start(PROJECT, EPIC)
    expect(await own.autopilot.startCheck(PROJECT, EPIC)).toBe('Autopilot is already running in this Project (Epic demo): stop it first')
  })
})

// The history of a Run in the journal (worfy-flight-recorder ticket 11, ADR-0092).
describe('the Status changes of the Epic\'s Tickets during a run (ticket-status)', () => {
  const statusLines = (s: StandIn) => s.journal.filter((line) => line.kind === 'ticket-status')
  const set = (s: StandIn, num: number, fields: Partial<Ticket>) => {
    s.tickets = s.tickets.map((each) => (each.num === num ? { ...each, ...fields } : each))
  }

  it('a claim, a block with its reason and who it waits for, and done each give one line with the header facts', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    set(s, 1, { state: 'work', statusAt: '2026-11-01T01:35Z' })
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([{ kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-11-01T01:35Z' }])
    set(s, 2, { state: 'blocked', statusAt: '2026-11-01T01:40Z', blockedReason: 'needs the owner', waits: 'owner' })
    s.workflowChanged()
    await settle()
    set(s, 1, { state: 'done', statusAt: '2026-11-01T01:50Z' })
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([
      { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-11-01T01:35Z' },
      { kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-11-01T01:40Z', reason: 'needs the owner', waits: 'owner' },
      { kind: 'ticket-status', ticket: '01', state: 'done', statusAt: '2026-11-01T01:50Z' },
    ])
    // Each line passes the journal's schema once the file adds its common fields.
    const common = { at: '2026-11-01T01:50:00.000Z', run: '2026-11-01T01-00-00-000Z-abcdef', project: PROJECT, epic: EPIC }
    for (const line of statusLines(s)) expect(journalEventSchema.safeParse({ ...line, ...common }).error?.issues ?? []).toEqual([])
  })

  it('a read with no change of Status writes nothing; a reopened Ticket writes open, a re-claim with a new time writes again', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([])
    set(s, 1, { state: 'work', statusAt: '2026-11-01T01:35Z' })
    s.workflowChanged()
    s.workflowChanged()
    await settle()
    set(s, 1, { state: 'open', statusAt: null })
    s.workflowChanged()
    await settle()
    set(s, 1, { state: 'work', statusAt: '2026-11-01T02:00Z' })
    s.workflowChanged()
    await settle()
    // Claimed again straight away, by another session: the same state, a new time.
    set(s, 1, { state: 'work', statusAt: '2026-11-01T02:30Z' })
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([
      { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-11-01T01:35Z' },
      { kind: 'ticket-status', ticket: '01', state: 'open' },
      { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-11-01T02:00Z' },
      { kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: '2026-11-01T02:30Z' },
    ])
  })

  it('a Ticket of another Epic, a Ticket without a readable Status and a change after the run writes no line', async () => {
    const s = standIn()
    s.tickets = [...s.tickets, { ...t(7, 'open'), epic: 'other' }]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tickets = s.tickets.map((each) => (each.epic === 'other' ? { ...each, state: 'work' as const, statusAt: '2026-11-01T01:35Z' } : each))
    set(s, 3, { state: 'none', statusError: 'old header' })
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([])
    const changed = s.workflowChanged
    // A Force stop does not wait for a last read: a change the watch has not reported writes nothing.
    set(s, 2, { state: 'done', statusAt: '2026-11-01T02:59Z' })
    await s.autopilot.forceStop(PROJECT)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
    set(s, 1, { state: 'done', statusAt: '2026-11-01T03:00Z' })
    changed()
    await settle()
    expect(statusLines(s)).toEqual([])
  })

  // Review round 1 of #1187: `ticket block … --waits W` on a blocked Ticket changes only Waits:, and a second
  // block in the same minute changes only Blocked reason: (the Status time has minutes only).
  it('a blocked Ticket whose Waits changes alone, then whose reason changes alone, gives one line each', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    set(s, 2, { state: 'blocked', statusAt: '2026-11-01T01:40Z', blockedReason: 'needs the owner', waits: 'owner' })
    s.workflowChanged()
    await settle()
    set(s, 2, { waits: 'team' })
    s.workflowChanged()
    await settle()
    set(s, 2, { blockedReason: 'needs the owner and the PC' })
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([
      { kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-11-01T01:40Z', reason: 'needs the owner', waits: 'owner' },
      { kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-11-01T01:40Z', reason: 'needs the owner', waits: 'team' },
      { kind: 'ticket-status', ticket: '02', state: 'blocked', statusAt: '2026-11-01T01:40Z', reason: 'needs the owner and the PC', waits: 'team' },
    ])
  })

  it('a Ticket whose file appears during the run writes the status it is first seen with', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // Created and claimed between two reports of the watch.
    s.tickets = [...s.tickets, { ...t(4, 'work'), statusAt: '2026-11-01T01:45Z' }]
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toEqual([{ kind: 'ticket-status', ticket: '04', state: 'claimed', statusAt: '2026-11-01T01:45Z' }])
  })

  // Review round 1 of #1187: the read after the turn may see the last `done` first and stop the run; the watch's
  // read queued behind it then finds the run stopped.
  it('the last done that only the read after the turn saw is journaled before run-stopped', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    set(s, 1, { state: 'done', statusAt: '2026-11-01T02:00Z' })
    set(s, 2, { state: 'done', statusAt: '2026-11-01T02:01Z' })
    set(s, 3, { state: 'done', statusAt: '2026-11-01T02:02Z' })
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
    expect(s.journal.map((line) => line.kind).slice(-4)).toEqual(['ticket-status', 'ticket-status', 'ticket-status', 'run-stopped'])
    expect(statusLines(s)).toEqual([
      { kind: 'ticket-status', ticket: '01', state: 'done', statusAt: '2026-11-01T02:00Z' },
      { kind: 'ticket-status', ticket: '02', state: 'done', statusAt: '2026-11-01T02:01Z' },
      { kind: 'ticket-status', ticket: '03', state: 'done', statusAt: '2026-11-01T02:02Z' },
    ])
    // The watch's report that comes after the stop writes nothing again.
    s.workflowChanged()
    await settle()
    expect(statusLines(s)).toHaveLength(3)
  })

  it('a last read that does not answer within endReadMs does not hold run-stopped back', async () => {
    let reads = 0
    let hangAfter = Infinity
    const s = standIn({ endReadMs: 5 })
    const read = s.deps.workflow
    s.deps.workflow = (root) => {
      reads += 1
      return reads > hangAfter ? new Promise<WorkflowModel>(() => undefined) : read(root)
    }
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    // The read after the turn answers; the last read before run-stopped never does.
    hangAfter = reads + 1
    done(s, 1, 2, 3)
    s.emit(result())
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 20))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
    expect(s.journal.map((line) => line.kind)).toEqual(['wave-started', 'wave-finished', 'run-stopped'])
  })
})

describe('the end of the gate queue\'s turn (gate-queue-finished)', () => {
  it('gate-queue, then gate-queue-finished, then run-stopped', async () => {
    const s = standIn()
    s.deps.waves.autopilotGateQueue = () => Promise.resolve('/worfy:gate-queue')
    done(s, 1, 2, 3)
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.journal.map((line) => line.kind)).toEqual(['gate-queue'])
    s.state = 'idle'
    s.emit(result())
    await settle()
    expect(s.journal.map((line) => line.kind)).toEqual(['gate-queue', 'gate-queue-finished', 'run-stopped'])
  })
})

describe('who started the run, its named Tickets and the Session each Wave went to', () => {
  function opening(overrides: Partial<AutopilotDeps> = {}) {
    const s = standIn(overrides)
    const opened: unknown[] = []
    const journal = s.deps.journal
    s.deps.journal = (start) => {
      opened.push(start)
      return journal(start)
    }
    return { s, opened }
  }

  it('run-started says button for the button, the start\'s value otherwise, and names the Tickets only of a run over named Tickets', async () => {
    const button = opening()
    await button.s.autopilot.start(PROJECT, EPIC)
    expect(button.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'fastest' }])
    const command = opening()
    await command.s.autopilot.start(PROJECT, EPIC, { tickets: [2, 1, 2], by: 'command' })
    expect(command.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'command', tickets: ['01', '02'], mode: 'fastest' }])
    const tool = opening()
    await tool.s.autopilot.start(PROJECT, EPIC, { by: 'tool' })
    expect(tool.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'tool', mode: 'fastest' }])
  })

  it("run-started names the Vendor of the Orchestrator's view, of either Vendor, and none for a view that names none (worfy-multi-vendor ticket 37)", async () => {
    for (const vendor of VENDOR_IDS) {
      const named = opening()
      named.s.deps.orchestrators.setUnattended = () => Promise.resolve({ sessionId: SESSION, vendor } as OrchestratorView)
      await named.s.autopilot.start(PROJECT, EPIC)
      expect(named.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'fastest', vendor }])
    }
    const unnamed = opening()
    await unnamed.s.autopilot.start(PROJECT, EPIC)
    expect(unnamed.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'fastest' }])
  })

  it("run-started carries the Run mode: the start's, else the default of Settings at the start, else Budget-aware only with the budget on (worfy-resource-planner ticket 05)", async () => {
    const named = opening({ runSettings: () => ({ mode: 'budget-aware', window: { from: 23, to: 7 } }) })
    await named.s.autopilot.start(PROJECT, EPIC, { mode: 'start-window' })
    expect(named.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'start-window' }])
    const settings = opening({ runSettings: () => ({ mode: 'budget-aware', window: { from: 23, to: 7 } }) })
    await settings.s.autopilot.start(PROJECT, EPIC)
    expect(settings.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'budget-aware' }])
    const budgetOn = opening({ budget: { settings: () => ({ enabled: true, reserve: 0.15 }), runs: () => Promise.resolve([]) } })
    await budgetOn.s.autopilot.start(PROJECT, EPIC)
    expect(budgetOn.opened).toEqual([{ project: PROJECT, epic: EPIC, by: 'button', mode: 'budget-aware' }])
  })

  it('wave-started names the Session the Wave went to: the transcript id of a resumed Session, the Session id otherwise', async () => {
    const s = standIn()
    const session = s.deps.registry.get(SESSION)
    // A Session resumed from a transcript has a pending id of worfy's own until Claude Code's init.
    const resumed = Object.defineProperties(Object.create(session) as RunSession, { id: { value: 'pending-1' }, sdkId: { value: 'resumed-sdk-id' } })
    s.deps.registry = { ...s.deps.registry, get: () => resumed }
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.journal[0]).toMatchObject({ kind: 'wave-started', wave: 1, session: 'resumed-sdk-id' })
    const plain = standIn()
    await plain.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(plain.journal[0]).toMatchObject({ kind: 'wave-started', wave: 1, session: SESSION })
  })
})

describe('the Epic forecast at the start of the run and the actual share at its end (worfy-resource-planner ticket 07)', () => {
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR
  const NOW = Date.parse('2026-10-20T01:00:00.000Z')
  const RESETS = NOW + 3 * DAY
  const iso = (ms: number): string => new Date(ms).toISOString()
  const COMMON = { run: '2026-10-19T00-00-00-000Z-abcdef', project: PROJECT, epic: EPIC }
  const week = (utilization: number, at: number, resets = RESETS) => ({ five_hour: null, seven_day: { utilization, receivedAt: iso(at), resetsAt: iso(resets) } })
  /** A past run: one Wave of one Ticket per growth, two hours apart, the n-th taking n × 10 minutes. */
  function pastRun(growths: readonly number[]): JournalEvent[] {
    return growths.flatMap((growth, index) => {
      const start = NOW - (growths.length - index) * 2 * HOUR
      const end = start + (index + 1) * 10 * MIN
      return [
        { ...COMMON, at: iso(start), kind: 'wave-started' as const, wave: index + 1, tickets: ['01'], limits: week(0.1, start) },
        { ...COMMON, at: iso(end), kind: 'wave-finished' as const, wave: index + 1, tickets: ['01'], limits: week(0.1 + growth, end) },
      ]
    })
  }
  const FIVE = [0.01, 0.02, 0.03, 0.04, 0.05]
  // The range the run journals for these samples (epicForecast with the fixed seed), in millionths.
  const LOW_FIVE = 0.06
  const HIGH_FIVE = 0.12
  const LOW_NAMED = 0.01
  const HIGH_NAMED = 0.05
  /** The Limits with only the 7-day number: `utilization` got at `receivedAt`, resetting at `resets`. */
  const weekState = (utilization: number, receivedAt = NOW, resets = RESETS): LimitsState => ({ windows: { seven_day: { utilization, receivedAt, resetsAt: resets / 1000, status: null, source: 'usage' } } })

  /** A stand-in with the Limits (`limits.value`, read at each call) and the journals of past runs (`past`, null: they cannot be read). */
  function forecasting(past: readonly (readonly JournalEvent[])[] | null, budget = { enabled: false, reserve: 0.15 }, overrides: Partial<AutopilotDeps> = {}) {
    const limits = { value: weekState(0.4) }
    const s = standIn({
      limits: { state: () => limits.value, observeSession: () => () => undefined, send: () => undefined, now: () => NOW, schedule: () => () => undefined },
      budget: { settings: () => budget, runs: () => (past === null ? Promise.reject(new Error('the journals are gone')) : Promise.resolve(past)) },
      ...overrides,
    })
    return { s, limits }
  }
  const forecastOf = (s: StandIn) => s.journal.find((line) => line.kind === 'forecast')
  const stoppedOf = (s: StandIn) => s.journal.find((line) => line.kind === 'run-stopped')
  const valid = (s: StandIn) => {
    for (const line of s.journal) expect(journalEventSchema.safeParse({ ...line, ...COMMON, at: iso(NOW) }).error?.issues ?? []).toEqual([])
  }

  it('the order: run-started, forecast, wave-started', async () => {
    const { s } = forecasting([pastRun(FIVE)])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    expect(kinds(s).map(([kind]) => kind)).toEqual(['forecast', 'wave-started'])
    valid(s)
  })

  it('with the Harness behind: run-started, harness-behind, forecast, wave-started', async () => {
    const { s } = forecasting([pastRun(FIVE)], undefined, { harnessDrift: () => Promise.resolve({ harness: '0.1.0+abcdef1', main: 'origin/main', commits: 1 }) })
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    expect(kinds(s).map(([kind]) => kind)).toEqual(['harness-behind', 'forecast', 'wave-started'])
  })

  it("five samples: the range, K and the duration from the test's journals, rounded to millionths; the week at the start; no window outside Start window", async () => {
    const { s } = forecasting([pastRun(FIVE)])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'budget-aware' })
    await settle()
    const line = forecastOf(s)
    expect(line).toEqual({ kind: 'forecast', mode: 'budget-aware', waves: 2, tickets: 3, uncounted: 0, samples: 5, low: LOW_FIVE, high: HIGH_FIVE, fit: 2, week: { utilization: 0.4, resetsAt: iso(RESETS) }, durationP90Ms: 50 * MIN, durationSamples: 5 })
    valid(s)
  })

  it('four samples: no range and no K, the duration not known either; the counts stay', async () => {
    const { s } = forecasting([pastRun(FIVE.slice(0, 4))])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'budget-aware' })
    await settle()
    expect(forecastOf(s)).toEqual({ kind: 'forecast', mode: 'budget-aware', waves: 2, tickets: 3, uncounted: 0, samples: 4, low: null, high: null, fit: null, week: { utilization: 0.4, resetsAt: iso(RESETS) }, durationP90Ms: null, durationSamples: 4 })
  })

  it('journals that cannot be read: samples 0, nothing drawn, and the run goes on', async () => {
    const { s } = forecasting(null)
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    expect(forecastOf(s)).toMatchObject({ samples: 0, low: null, high: null, fit: null, durationP90Ms: null, durationSamples: 0, waves: 2, tickets: 3 })
    expect(kinds(s).map(([kind]) => kind)).toEqual(['forecast', 'wave-started'])
    expect(s.autopilot.state(PROJECT).status).toBe('running')
  })

  it('two past journals and a run over named Tickets: samples from both, the forecast over the named only, a named Ticket without a Wave not counted', async () => {
    // Ticket 2 is not named, so the run never takes it, and Ticket 3, which waits on it, gets no Wave.
    const { s } = forecasting([pastRun(FIVE.slice(0, 3)), pastRun(FIVE.slice(3))])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'budget-aware', tickets: [1, 3] })
    await settle()
    expect(forecastOf(s)).toEqual({ kind: 'forecast', mode: 'budget-aware', waves: 1, tickets: 1, uncounted: 1, samples: 5, low: LOW_NAMED, high: HIGH_NAMED, fit: 1, week: { utilization: 0.4, resetsAt: iso(RESETS) }, durationP90Ms: 30 * MIN, durationSamples: 5 })
  })

  it('K only with a recommendation: Budget-aware and Start window with the budget on weigh the reserve; Fastest and Start window with the budget off write null', async () => {
    const started = async (mode: 'fastest' | 'budget-aware' | 'start-window', enabled: boolean) => {
      const { s, limits } = forecasting([pastRun(FIVE)], { enabled, reserve: 0.15 }, { runSettings: () => ({ mode, window: { from: 22, to: 6 } }) })
      // 0.8 used: 0.05 left above the reserve, too little for Wave 1; 0.2 left without it, enough for both.
      limits.value = weekState(0.8)
      await s.autopilot.start(PROJECT, EPIC)
      await settle()
      return forecastOf(s)
    }
    expect(await started('budget-aware', false)).toMatchObject({ mode: 'budget-aware', fit: 0 })
    expect(await started('start-window', true)).toMatchObject({ mode: 'start-window', fit: 0 })
    expect(await started('start-window', false)).toMatchObject({ mode: 'start-window', fit: null })
    expect(await started('fastest', true)).toMatchObject({ mode: 'fastest', fit: null })
  })

  it('the week and K by the age of the 7-day number: 30 minutes is still fresh, 31 is not', async () => {
    const aged = async (minutes: number) => {
      const { s, limits } = forecasting([pastRun(FIVE)])
      limits.value = weekState(0.4, NOW - minutes * MIN)
      await s.autopilot.start(PROJECT, EPIC, { mode: 'budget-aware' })
      await settle()
      return forecastOf(s)
    }
    expect(await aged(30)).toMatchObject({ fit: 2, week: { utilization: 0.4, resetsAt: iso(RESETS) } })
    expect(await aged(31)).toMatchObject({ fit: null, week: null })
  })

  it('Start window: the window of Settings goes into the line', async () => {
    const { s } = forecasting([pastRun(FIVE)], undefined, { runSettings: () => ({ mode: 'start-window', window: { from: 22, to: 6 } }) })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(forecastOf(s)).toMatchObject({ mode: 'start-window', window: { from: 22, to: 6 } })
    valid(s)
  })

  it('without the journals of past runs (no budget dep): no forecast line', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.journal.some((line) => line.kind === 'forecast')).toBe(false)
  })

  /** Starts a run whose Wave 1 starts at 0.40 of the week; answers how to end the current Wave at `utilization`. */
  async function twoWaves() {
    const { s, limits } = forecasting([pastRun(FIVE)])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    const endWave = async (utilization: number, nums: number[], resets = RESETS) => {
      limits.value = weekState(utilization, NOW, resets)
      done(s, ...nums)
      s.emit(result())
      await settle()
    }
    return { s, endWave }
  }

  const actualOf = (s: StandIn) => {
    const stopped = stoppedOf(s)
    return stopped !== undefined && 'actual' in stopped ? stopped.actual : undefined
  }

  it('two Waves growing the week by 0.04 and 0.06: actual 0.1 over 2 Waves, both counted, rounded to millionths', async () => {
    const { s, endWave } = await twoWaves()
    await endWave(0.44, [1, 2])
    await endWave(0.5, [3])
    expect(stoppedOf(s)).toMatchObject({ reason: 'no-ready-wave' })
    // 0.03999999999999998 + 0.06 in floating point; the journal keeps 0.1.
    expect(actualOf(s)).toEqual({ share: 0.1, waves: 2, counted: 2 })
    valid(s)
  })

  it('a week that resets inside Wave 2: 2 Waves, 1 counted, the share of Wave 1 only', async () => {
    const { s, endWave } = await twoWaves()
    await endWave(0.44, [1, 2])
    await endWave(0.02, [3], RESETS + 7 * DAY)
    expect(actualOf(s)).toEqual({ share: 0.04, waves: 2, counted: 1 })
  })

  it('one Wave across a week reset: actual stays, with 1 Wave, none counted and a share of 0', async () => {
    const { s, endWave } = await twoWaves()
    await endWave(0.02, [1, 2], RESETS + 7 * DAY)
    await s.autopilot.forceStop(PROJECT)
    expect(actualOf(s)).toEqual({ share: 0, waves: 1, counted: 0 })
    valid(s)
  })

  it('a 7-day number 40 minutes old at the end of the Wave: the Wave is not counted', async () => {
    const { s, limits } = forecasting([pastRun(FIVE)])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    limits.value = weekState(0.44, NOW - 40 * MIN)
    done(s, 1, 2)
    s.emit(result())
    await settle()
    await s.autopilot.forceStop(PROJECT)
    expect(actualOf(s)).toEqual({ share: 0, waves: 1, counted: 0 })
  })

  it('a run with no finished Wave: run-stopped has no actual', async () => {
    const { s } = forecasting([pastRun(FIVE)])
    await s.autopilot.start(PROJECT, EPIC, { mode: 'fastest' })
    await settle()
    await s.autopilot.forceStop(PROJECT)
    expect(stoppedOf(s)).toBeDefined()
    expect(stoppedOf(s)).not.toHaveProperty('actual')
  })

  it('a Force stop in Wave 2: actual of the Wave that finished', async () => {
    const { s, endWave } = await twoWaves()
    await endWave(0.44, [1, 2])
    await s.autopilot.forceStop(PROJECT)
    expect(stoppedOf(s)).toMatchObject({ reason: 'user-force-stop' })
    expect(actualOf(s)).toEqual({ share: 0.04, waves: 1, counted: 1 })
    valid(s)
  })

  it("the app's quit in Wave 2: run-stopped app-quit carries actual of the Wave that finished", async () => {
    const { s, endWave } = await twoWaves()
    await endWave(0.44, [1, 2])
    await s.autopilot.stopAll()
    expect(stoppedOf(s)).toMatchObject({ reason: 'app-quit' })
    expect(actualOf(s)).toEqual({ share: 0.04, waves: 1, counted: 1 })
  })
})

describe('the state names the run and, once stopped, counts its Tickets (worfy-flight-recorder ticket 20)', () => {
  const RUN = '2026-10-17T22-29-32-707Z-58e783'
  const START = Date.parse('2026-10-17T22:29:32.707Z')
  let clock = START
  const realNow = Date.now
  // Anew before each test, a repeat of one included.
  beforeEach(() => {
    clock = START
  })
  afterEach(() => {
    Date.now = realNow
  })

  it('carries the Journal\'s run id from the start, and at the stop when, how long, and the Wave Tickets done and blocked', async () => {
    Date.now = () => clock
    const s = standIn({ journal: () => Promise.resolve({ run: RUN, append: () => Promise.resolve() }) })
    // 04 is of no Wave of the run: its status does not count, whatever it is.
    s.tickets = [...s.tickets, t(4, 'blocked')]
    const first = await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(first.ended).toBeUndefined()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', run: RUN })
    expect(s.autopilot.state(PROJECT).ended).toBeUndefined()
    // Wave 1 (01, 02) ends with 01 done and 02 blocked: 03 waits for 02, the run stops with blocked-tickets.
    clock = START + (4 * 60 + 48) * 60_000
    done(s, 1)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'blocked' as const } : each))
    s.emit(result())
    await settle()
    const stopped = autopilotStateSchema.parse(s.autopilot.state(PROJECT))
    expect(stopped).toMatchObject({ status: 'stopped', reason: 'blocked-tickets', run: RUN, ended: { at: clock, duration: (4 * 60 + 48) * 60_000, done: 1, blocked: 1 } })
  })

  it('a Wave Ticket left open at the stop counts in neither: blocked counts only blocked', async () => {
    Date.now = () => clock
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state: 'blocked' as const } : each))
    s.workflowChanged()
    await settle()
    await s.autopilot.forceStop(PROJECT)
    await settle()
    // 01 blocked, 02 still open: one blocked, none done.
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', ended: { done: 0, blocked: 1 } })
  })

  it('a Force stop counts by the run\'s last read of the statuses: a Ticket blocked then counts as blocked, one in work in neither', async () => {
    Date.now = () => clock
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state: 'blocked' as const } : each.num === 2 ? { ...each, state: 'work' as const } : each))
    s.workflowChanged()
    await settle()
    // Done since, but no read has seen it: Force stop does not read the statuses again.
    done(s, 1)
    await s.autopilot.forceStop(PROJECT)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop', run: 'run-1', ended: { done: 0, blocked: 1 } })
  })
})

describe('the Auto-approval line in the Orchestrator\'s chat at the end of a run (worfy-auto-approve ticket 08)', () => {
  const TASK: BackgroundTask = { taskId: 'task-1', taskType: 'local_agent', description: 'Implement 01' }
  const decided = (outcome: 'allow' | 'deny' | 'would-allow', mode: 'on' | 'shadow' = 'on'): AgentEvent =>
    ({ type: 'auto_approval', mode, outcome, rule: 'files-inside-roots', tool: 'Bash', targets: ['/repo/build'], command: 'rm -rf /repo/build' }) as AgentEvent

  it('a run with no decision shows no line', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    await s.autopilot.forceStop(PROJECT)
    expect(s.notices).toEqual([])
  })

  it('a run that stops with nothing alive shows its line once, at the stop', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit(decided('allow'))
    s.emit(decided('deny'))
    await settle()
    await s.autopilot.forceStop(PROJECT)
    await settle()
    expect(s.notices).toEqual(['Auto-approval: allowed 1, denied 1, parked 0'])
  })

  it('a run that lingers for its background tasks shows the line once they end, with the decisions after run-stopped journaled and counted', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit(decided('allow'))
    s.tasks = [TASK]
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
    expect(s.journal.map((line) => line.kind)).toContain('run-stopped')
    // The run waits for its task: no line yet.
    expect(s.notices).toEqual([])
    // The task's request after run-stopped: the Session is still under the run's policy.
    s.emit(decided('deny'))
    await settle()
    const stop = s.journal.findIndex((line) => line.kind === 'run-stopped')
    expect(s.journal.slice(stop + 1).filter((line) => line.kind === 'auto-approval')).toEqual([expect.objectContaining({ kind: 'auto-approval', outcome: 'deny' })])
    expect(s.notices).toEqual([])
    // The task ends and the Orchestrator is given back: the line, once, with both decisions.
    s.tasks = []
    s.emit({ type: 'state', state: 'closed', error: null } as AgentEvent)
    await settle()
    expect(s.notices).toEqual(['Auto-approval: allowed 1, denied 1, parked 0'])
    s.emit({ type: 'state', state: 'closed', error: null } as AgentEvent)
    await settle()
    expect(s.notices).toHaveLength(1)
  })

  it('a lingering run whose Session the next run takes over shows its line at the take-over, without the next run\'s decisions', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit(decided('would-allow', 'shadow'))
    s.tasks = [TASK]
    s.emit(result(true))
    await settle()
    expect(s.notices).toEqual([])
    s.state = 'idle'
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.notices).toEqual(['Shadow: would allow 1, would deny 0, would park 0'])
  })
})

describe('a lingering run counts only the decisions of its own policy, once (worfy-auto-approve ticket 08, review 2)', () => {
  const TASK: BackgroundTask = { taskId: 'task-1', taskType: 'local_agent', description: 'Implement 01' }
  const decided = (outcome: 'allow' | 'deny'): AgentEvent =>
    ({ type: 'auto_approval', mode: 'on', outcome, rule: 'files-inside-roots', tool: 'Bash', targets: ['/repo/build'], command: 'rm -rf /repo/build' }) as AgentEvent
  const fakeApproval = (run: string): RunApproval => ({
    run,
    runTemp: `/tmp/run-temp/${run}`,
    environment: { TMPDIR: `/tmp/run-temp/${run}` },
    facts: { hooksPath: null, hooksActive: false, rebaseUpdateRefs: false, remotes: [], defaultBranch: 'main', configFiles: [], checkoutConfig: false, commonDir: null },
    setWave: () => undefined,
    judge: () => Promise.resolve({ outcome: 'deny', rule: 'not-judged', hint: null, targets: [] }),
    close: () => Promise.resolve(),
  })
  const denials = (lines: readonly JournalEventFields[]) => lines.filter((line) => line.kind === 'auto-approval' && 'outcome' in line && line.outcome === 'deny')

  it('a decision taken under the next run\'s policy, before that run takes the Session over, is not the stopped run\'s', async () => {
    const journals: JournalEventFields[][] = []
    let starts = 0
    let emitWhileJournalOpens: () => void = () => undefined
    let emitWhileWatchOpens: () => void = () => undefined
    const s = standIn({
      approval: { mode: () => 'on', open: () => Promise.resolve(fakeApproval(`run-${journals.length + 1}`)) },
      journal: () => {
        const lines: JournalEventFields[] = []
        journals.push(lines)
        emitWhileJournalOpens()
        return Promise.resolve({
          run: `run-${journals.length}`,
          append: (fields) => {
            lines.push(fields)
            return Promise.resolve()
          },
        })
      },
      watchWorkflow: () => {
        starts += 1
        emitWhileWatchOpens()
        return Promise.resolve(() => undefined)
      },
    })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit(decided('allow'))
    s.tasks = [TASK]
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
    expect(s.notices).toEqual([])
    // The next run opens its policy first: the requests of the stopped run's task are judged by it from then on.
    emitWhileJournalOpens = () => s.emit(decided('deny'))
    // After the next run subscribes, before it takes the Session over.
    emitWhileWatchOpens = () => s.emit(decided('deny'))
    s.state = 'idle'
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(starts).toBe(2)
    const [first, second] = journals
    expect(denials(first!)).toEqual([])
    expect(s.notices).toEqual(['Auto-approval: allowed 1, denied 0, parked 0'])
    // The decision after the next run subscribed is that run's, once.
    expect(denials(second!)).toHaveLength(1)
  })

  it('a decision while the stop drops the run\'s own subscriptions is journaled and counted once', async () => {
    let emitWhileReleasing: () => void = () => undefined
    const s = standIn({
      retry: {
        enabled: () => false,
        send: () => undefined,
        // The first of the run's cleanups: the run's own observer of the Session is still there, the linger one too.
        observe: () => () => emitWhileReleasing(),
      },
    })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit(decided('allow'))
    emitWhileReleasing = () => s.emit(decided('deny'))
    s.tasks = [TASK]
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped' })
    expect(denials(s.journal)).toHaveLength(1)
    s.tasks = []
    s.emit({ type: 'state', state: 'closed', error: null } as AgentEvent)
    await settle()
    expect(s.notices).toEqual(['Auto-approval: allowed 1, denied 1, parked 0'])
  })
})

describe('the guard\'s refusals in the Journal (worfy-harness-guarantees ticket 10)', () => {
  const folders: string[] = []
  afterEach(() => {
    for (const folder of folders.splice(0)) removeTestTree(folder)
  })
  const refusal = (time: Date, rule: string, more: Record<string, unknown> = {}): string =>
    `${JSON.stringify({ time: time.toISOString(), rule, agent: 'worfy:implementer', agent_id: 'a1', ticket: 'demo/01', tool: 'Bash', command: 'git reset --hard', session: 'sdk-1', cwd: '/repo', ...more })}\n`
  const guardFile = (): string => {
    const folder = mkdtempSync(join(tmpdir(), 'worfy-guard-log-'))
    folders.push(folder)
    return join(folder, 'session.jsonl')
  }
  const denials = (s: StandIn) => s.journal.filter((line) => line.kind === 'guard-deny')
  /** Waits until the run has read `count` refusals from the real file, then goes on as settle(): one more would show. */
  const read = async (s: StandIn, count: number): Promise<void> => {
    await vi.waitFor(() => expect(denials(s).length).toBeGreaterThanOrEqual(count), { timeout: ms(5_000) })
    await settle()
  }

  it('carries the lines the guard appended into guard-deny at the end of a turn, each once; one written before the run is not its own', async () => {
    const s = standIn()
    s.guardLog = guardFile()
    writeFileSync(s.guardLog, refusal(new Date(Date.now() - 60_000), 'pipe-exit-code'))
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    appendFileSync(s.guardLog, refusal(new Date(), 'uncommitted-work'))
    appendFileSync(s.guardLog, refusal(new Date(), 'verification-path', { agent_id: null, agent: 'orchestrator', ticket: null, tool: 'Write', command: 'Write /repo/.github/workflows/ci.yml' }))
    // half of a line the guard is still writing waits for its end
    appendFileSync(s.guardLog, '{"time":"')
    s.emit({ type: 'background_tasks', tasks: [] } as unknown as AgentEvent)
    await read(s, 2)
    expect(denials(s)).toEqual([
      { kind: 'guard-deny', session: SESSION, rule: 'uncommitted-work', tool: 'Bash', command: 'git reset --hard', refusedAt: expect.any(String), agent: 'worfy:implementer', ticket: 'demo/01' },
      { kind: 'guard-deny', session: SESSION, rule: 'verification-path', tool: 'Write', command: 'Write /repo/.github/workflows/ci.yml', refusedAt: expect.any(String) },
    ])
    for (const line of denials(s)) expect(journalEventSchema.safeParse({ ...line, at: new Date().toISOString(), run: '2026-10-06T01-02-03-004Z-a1b2c3', project: PROJECT, epic: EPIC }).success).toBe(true)
    // the rest of the cut line, and nothing read twice
    appendFileSync(s.guardLog, `${refusal(new Date(), 'read-only-agent').slice('{"time":"'.length)}`)
    // the end of a turn reads too
    s.emit(result())
    await read(s, 3)
    expect(denials(s).map((line) => ('rule' in line ? line.rule : null))).toEqual(['uncommitted-work', 'verification-path', 'read-only-agent'])
  })

  it('reads once more when the run ends: a refusal of its last turn is in the Journal', async () => {
    const s = standIn()
    s.guardLog = guardFile()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    appendFileSync(s.guardLog, refusal(new Date(), 'uncommitted-work'))
    await s.autopilot.forceStop(PROJECT)
    await read(s, 1)
    expect(denials(s)).toHaveLength(1)
  })

  it('a Session without a guard file, or a file that is not there yet: no line, and the run goes on', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.emit({ type: 'background_tasks', tasks: [] } as unknown as AgentEvent)
    await settle()
    const t = standIn()
    t.guardLog = join(guardFile(), '..', 'not-there.jsonl')
    await t.autopilot.start(PROJECT, EPIC)
    await settle()
    t.emit({ type: 'background_tasks', tasks: [] } as unknown as AgentEvent)
    await settle()
    expect([...denials(s), ...denials(t)]).toEqual([])
    expect(t.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
  })
})

const inWork = (s: StandIn, ...nums: number[]) => {
  for (const num of nums) s.tickets = s.tickets.map((each) => (each.num === num && each.epic === EPIC ? { ...each, state: 'work' as const } : each))
}
/** The Session's `queue` event after each change of its queue (Session.next, Session.removeQueued). */
const queueChanged = (s: StandIn) => s.emit({ type: 'queue', ...queueOf(s) })
/** The end of a turn as the Session tells it: its result, then `idle`. */
const turnEnds = (s: StandIn, end: AgentEvent = result()) => {
  s.emit(end)
  s.state = 'idle'
  s.emit({ type: 'state', state: 'idle', error: null })
}
const turnBegins = (s: StandIn, text: string) => {
  s.emit({ type: 'prompt', text })
  s.state = 'busy'
  s.emit({ type: 'state', state: 'busy', error: null })
}

describe("a message of the run leaves the Orchestrator's queue before its turn (worfy-polish ticket 535)", () => {
  const REMOVED = "Autopilot's message was removed from the Orchestrator's queue, so the run stopped"

  /** Wave 1 is done, and Wave 2 (03) waits in the queue behind a person's turn. */
  async function waveQueued(s = standIn()): Promise<StandIn> {
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    done(s, 1, 2)
    s.deliveries.push('queued')
    turnEnds(s)
    // The person's message goes once the run has read that the Session is idle, before its "Run wave".
    s.emit({ type: 'prompt', text: 'how is it going?' })
    await settle()
    s.state = 'busy'
    s.emit({ type: 'state', state: 'busy', error: null })
    expect(s.queue.map((item) => item.text)).toEqual(['/epic-wave 3'])
    queueChanged(s)
    await settle()
    return s
  }

  /** Wave 1 left 01 in work, and the Wave that continues it waits in the queue behind a person's turn. */
  async function continuationQueued(): Promise<StandIn> {
    const s = standIn({ settleMs: 20 })
    s.tickets = [t(1, 'open')]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    inWork(s, 1)
    s.deliveries.push('queued')
    turnEnds(s)
    await vi.waitFor(() => expect(s.queue).toHaveLength(1), { timeout: ms(5_000) })
    turnBegins(s, 'how is it going?')
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    return s
  }

  it('a person takes the Wave that continues a Ticket out: the Ticket goes to the next run', async () => {
    const s = await continuationQueued()
    s.queue = []
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', message: REMOVED, resumable: [1] })
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'user-stop', tickets: ['01'] })
  })

  it('a person takes "Run wave" out: the run stops and says why, the computer may sleep, and a Ticket the person claimed meanwhile is the person\'s', async () => {
    const s = await waveQueued()
    inWork(s, 3)
    s.queue = []
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', message: REMOVED, wave: 2, resumable: [] })
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', reason: 'user-stop' })
    // The person's turn goes on, and ends for the person alone; the Orchestrators start the Session again once it is idle,
    // as after any Stop, and nothing keeps the computer awake then.
    expect(s.halts).toBe(0)
    expect(s.orchestrator).toEqual(['unattended true', 'unattended false'])
    turnEnds(s)
    s.emit({ type: 'state', state: 'closed', error: null })
    await settle()
    expect(s.power).toEqual(['start', 'stop'])
    expect(s.sent).toEqual([])
    expect(s.resumes).toHaveLength(2)
  })

  it('it goes to the agent: the run goes on, and the result of its turn ends the Wave', async () => {
    const s = await waveQueued()
    // Session.next: the queue without the message, then its prompt in the same call.
    turnEnds(s)
    s.queue = []
    queueChanged(s)
    turnBegins(s, '/epic-wave 3')
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    done(s, 3)
    turnEnds(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave' })
  })

  it("another message leaves the queue, or a person's one with the same text: the run goes on waiting for its turn", async () => {
    const s = await waveQueued()
    s.queue.push({ id: 'person-1', text: '/epic-wave 3' }, { id: 'person-2', text: 'and the logs' })
    queueChanged(s)
    s.queue = s.queue.filter((item) => item.id !== 'person-1')
    queueChanged(s)
    s.queue = s.queue.filter((item) => item.id !== 'person-2')
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    expect(s.power).toEqual(['start'])
  })

  it('the queue is held by an Interrupt and holds the Wave still: the end of the run is the one of the Interrupt', async () => {
    const s = await continuationQueued()
    s.paused = 'interrupt'
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', wave: 2 })
    turnEnds(s, result(true))
    await settle()
    // The Ticket of the Wave nobody worked on goes to the next run here too.
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'interrupted', resumable: [1] })
  })

  it('the Session holds its queue with no Interrupt, for Masking settings that do not read: the run ends with "Run wave" not sent', async () => {
    const s = await continuationQueued()
    s.paused = 'masking'
    turnEnds(s)
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'send-failed', message: 'The Orchestrator held its queue, so "Run wave" did not go. Its chat says why', resumable: [1] })
    expect(s.removed).toEqual(['queued-2'])
    expect(s.power).toEqual(['start', 'stop'])
  })

  it('the text of a graceful Stop is taken out: the run ends with the turn under way all the same', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    turnBegins(s, '/epic-wave 1 2')
    await s.autopilot.stop(PROJECT)
    queueChanged(s)
    expect(s.queue.map((item) => item.text)).toEqual([STOP_TEXT])
    s.queue = []
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    done(s, 1, 2)
    turnEnds(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop' })
    expect(s.autopilot.state(PROJECT).message ?? null).not.toBe(REMOVED)
  })

  it('Force stop takes the Wave out itself: the end stays the one of the Force stop', async () => {
    const s = await waveQueued()
    const stopped = s.autopilot.forceStop(PROJECT)
    s.queue = []
    queueChanged(s)
    await stopped
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-force-stop' })
    expect(s.autopilot.state(PROJECT).message ?? null).not.toBe(REMOVED)
    expect(s.journal.filter((line) => line.kind === 'run-stopped')).toHaveLength(1)
  })
})

describe("an API error of a person's turn while the run waits between two Waves (worfy-polish ticket 535)", () => {
  const API_ERROR = { ...(result() as object), isError: true, text: null, error: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}' } as unknown as AgentEvent

  /** Wave 1 is done outside the Start window: the run waits for it. */
  async function outOfWindow() {
    let clock = new Date(2026, 10, 3, 23, 30).getTime()
    const sent: string[] = []
    const common = { send: (_id: string, text: string) => void sent.push(text), now: () => clock, schedule: () => () => undefined }
    const s = standIn({
      runSettings: () => ({ mode: 'start-window', window: { from: 23, to: 7 } }),
      limits: { state: () => ({ windows: {}, updatedAt: null }) as unknown as LimitsState, observeSession: () => () => undefined, ...common },
      retry: { enabled: () => true, random: () => 0.5, ...common },
    })
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    clock = new Date(2026, 10, 4, 8, 0).getTime()
    done(s, 1, 2)
    turnEnds(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'waiting', waitingFor: 'start-window' })
    return { s, sent }
  }

  it('the run goes on waiting for its window: no retry, no line, and nothing for Cancel to end', async () => {
    const { s, sent } = await outOfWindow()
    const before = s.autopilot.state(PROJECT)
    const lines = s.journal.length
    turnBegins(s, 'how is it going?')
    turnEnds(s, API_ERROR)
    await settle()
    const now = s.autopilot.state(PROJECT)
    expect(now).toMatchObject({ status: 'waiting', waitingFor: 'start-window', resumesAt: before.resumesAt })
    expect(now.retry).toBeUndefined()
    expect(s.journal.slice(lines)).toEqual([])
    expect(sent).toEqual([])
  })

  it('worfy quits then: the run is suspended with its wait', async () => {
    const { s } = await outOfWindow()
    turnBegins(s, 'how is it going?')
    turnEnds(s, API_ERROR)
    await settle()
    s.autopilot.suspendAll()
    await s.autopilot.recordQuit('quit')
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit', wait: { kind: 'start-window' } })
  })
})

describe('Cancel while the checks of the start run (worfy-polish ticket 535)', () => {
  /** The run waits for the Orchestrator, whose turn is a person's; its next checks answer at `answer`, or are refused. */
  async function checking(how: 'free' | 'now', refused = false) {
    let busy: unknown = { turn: true, queued: 0, tasks: [] }
    let answer: (() => void) | null = null
    let slow = false
    const taken: string[] = []
    const s = standIn({
      origin: () => Promise.resolve('github.com/example/demo'),
      linkedRuns: () => (slow ? new Promise((resolve, reject) => (answer = () => (refused ? reject(new Error('no answer')) : resolve([])))) : Promise.resolve([])),
    } as unknown as Partial<AutopilotDeps>)
    Object.assign(s.deps.orchestrators, {
      busy: () => busy,
      takeNow: () => {
        taken.push('takeNow')
        return Promise.resolve({ view: { sessionId: SESSION }, killed: [] })
      },
    })
    expect(await s.autopilot.start(PROJECT, EPIC)).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
    slow = true
    let started: Promise<unknown> = Promise.resolve()
    if (how === 'now') started = s.autopilot.startNow(PROJECT).catch(() => undefined)
    else {
      busy = null
      s.emit({ type: 'state', state: 'idle', error: null })
    }
    await settle()
    expect(answer).not.toBeNull()
    return { s, taken, answer: () => answer!(), started }
  }

  for (const [how, refused] of [['free', false], ['now', false], ['free', true], ['now', true]] as const) {
    it(`${how === 'free' ? 'the Orchestrator is free' : 'Interrupt and start'}, Cancel before the checks answer${refused ? ', and they fail then' : ''}: start-cancelled, and the Orchestrator is left alone`, async () => {
      const { s, taken, answer, started } = await checking(how, refused)
      const stopped = s.autopilot.stop(PROJECT)
      await settle()
      answer()
      await started
      expect(await stopped).toMatchObject({ status: 'stopped', reason: 'start-cancelled' })
      await settle()
      expect([...taken, ...s.orchestrator, ...s.resumes]).toEqual([])
      expect(s.journal.filter((line) => line.kind === 'run-stopped')).toMatchObject([{ reason: 'start-cancelled' }])
    })
  }
})

describe('the status line while the Orchestrator sets a stuck Ticket aside (worfy-polish ticket 535)', () => {
  it('it says `continuing` for each continuation, and no more in the turn that sets the Ticket aside', async () => {
    const s = standIn({ settleMs: 20 })
    s.tickets = [t(1, 'open')]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    inWork(s, 1)
    const seen: unknown[] = []
    for (let turn = 0; turn < 3; turn += 1) {
      const sent = s.sent.length + s.resumes.length
      turnEnds(s)
      await vi.waitFor(() => expect(s.sent.length + s.resumes.length).toBe(sent + 1), { timeout: ms(5_000) })
      s.state = 'busy'
      s.emit({ type: 'state', state: 'busy', error: null })
      await settle()
      seen.push(s.autopilot.state(PROJECT).continuing ?? null)
    }
    expect(s.journal.filter((line) => line.kind === 'ticket-set-aside')).toHaveLength(1)
    expect(seen).toEqual([expect.objectContaining({ attempt: 1, of: 2 }), expect.objectContaining({ attempt: 2, of: 2 }), null])
  })
})

describe('what is left on every Epic, without the journals of the runs before (worfy-polish ticket 535)', () => {
  /** A Force stop interrupted Wave 1 of A with 01 and 02 in work; the Epic `other` has 09. */
  async function stoppedOnA(): Promise<StandIn> {
    const s = standIn()
    s.tickets = [...s.tickets, { ...t(9, 'open'), epic: 'other' }]
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    inWork(s, 1, 2)
    s.state = 'busy'
    await s.autopilot.forceStop(PROJECT)
    s.state = 'idle'
    return s
  }

  it('a run of another Epic keeps them in the state, and the next run of A takes them', async () => {
    const s = await stoppedOnA()
    expect(s.autopilot.state(PROJECT).left).toBeUndefined()
    await s.autopilot.start(PROJECT, 'other')
    await settle()
    expect(s.resumes.at(-1)).toEqual([])
    s.tickets = s.tickets.map((each) => (each.epic === 'other' ? { ...each, state: 'done' as const } : each))
    s.emit(result())
    await settle()
    const between = s.autopilot.state(PROJECT)
    expect(between).toMatchObject({ status: 'stopped', epic: 'other', resumable: [], left: [{ epic: EPIC, tickets: [1, 2] }] })
    // What the window and a Linked machine read.
    expect(autopilotStateSchema.shape.left.parse(between.left)).toEqual([{ epic: EPIC, tickets: [1, 2] }])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.resumes.at(-1)).toEqual([1, 2])
    expect(s.autopilot.state(PROJECT).left).toBeUndefined()
  })
})

/** The Session tells of each change of its queue, also of the run's own removal (Session.removeQueued). */
function tellRemovals(s: StandIn): void {
  const session = s.deps.registry.get(SESSION)
  const remove = session.removeQueued.bind(session)
  session.removeQueued = (id) => {
    const removed = remove(id)
    if (removed) queueChanged(s)
    return removed
  }
}

/** Wave 1 failed with a temporary API error, and the text that continues its turn waits in the queue behind a person's turn. */
async function retryQueued(s: StandIn, timers: (() => void)[], epics?: string[]): Promise<void> {
  tellRemovals(s)
  await s.autopilot.start(PROJECT, EPIC, epics === undefined ? {} : { epics })
  await settle()
  s.emit({ ...(result() as object), isError: true, text: null, error: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}' } as unknown as AgentEvent)
  await settle()
  timers.at(-1)!()
  await settle()
  expect(s.queue).toMatchObject([{ text: expect.stringMatching(/^The previous turn ended with a temporary API error/u), run: 'run-1' }])
  s.emit({ type: 'prompt', text: 'how is it going?' })
  queueChanged(s)
  await settle()
}

/** A stand-in whose run retries, and the timers of its waits; a person's message goes first once the wait is over. */
function retrying(overrides: Partial<AutopilotDeps> = {}): { s: StandIn; timers: (() => void)[] } {
  const timers: (() => void)[] = []
  const s: StandIn = standIn({
    retry: {
      enabled: () => true,
      send: (sessionId, text, run) => void s.deps.registry.get(sessionId).send(text, [], { own: true, ...(run === undefined ? {} : { run }) }),
      now: () => 0,
      schedule: (_at, fire) => {
        timers.push(fire)
        return () => undefined
      },
      random: () => 0.5,
    },
    journal: () =>
      Promise.resolve({
        run: 'run-1',
        append: (fields) => {
          s.journal.push(fields)
          if (fields.kind === 'resumed') s.state = 'busy'
          return Promise.resolve()
        },
      }),
    ...overrides,
  })
  return { s, timers }
}

describe("the run takes its own message out of the queue: no act of a person (worfy-polish ticket 567)", () => {
  const GATE_TEXT = '/worfy:gate-queue'

  it("the last Ticket is done in a person's turn: the gate queue's turn goes on, and the run ends after it", async () => {
    const { s, timers } = retrying()
    s.tickets = [t(1, 'open')]
    s.deps.waves.autopilotGateQueue = () => Promise.resolve(GATE_TEXT)
    await retryQueued(s, timers)
    done(s, 1)
    turnEnds(s)
    await settle()
    expect(s.queue).toEqual([])
    expect(s.sent.at(-1)).toBe(GATE_TEXT)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running' })
    expect(s.journal.map((line) => line.kind)).not.toContain('gate-queue-finished')
    turnEnds(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', message: null })
  })

  it('the first Epic of the queue is done then: the run goes on with the next one', async () => {
    const { s, timers } = retrying()
    s.tickets = [t(1, 'open'), { ...t(7, 'open'), epic: 'demo-b' }]
    await retryQueued(s, timers, [EPIC, 'demo-b'])
    done(s, 1)
    turnEnds(s)
    await settle()
    expect(s.queue).toEqual([])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', epic: 'demo-b', wave: 1 })
  })
})

describe('what a run leaves when a person takes its continuation out of the queue (worfy-polish ticket 567)', () => {
  /** 01 and 02 are claimed by Wave 1, and nothing has told the run of it yet. */
  async function claimed(overrides: Partial<AutopilotDeps> = {}): Promise<StandIn> {
    const { s, timers } = retrying(overrides)
    await retryQueued(s, timers)
    inWork(s, 1, 2)
    return s
  }
  const takenOut = async (s: StandIn): Promise<void> => {
    s.queue = s.queue.filter((item) => item.text === STOP_TEXT)
    queueChanged(s)
    await settle()
  }

  it('the claims of the Wave that no watch has seen are the run\'s: the next run gets the Tickets', async () => {
    const s = await claimed()
    await takenOut(s)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [1, 2] })
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-stopped', tickets: ['01', '02'] })
  })

  it('a background task is alive, and may work on them: they are not left to the next run', async () => {
    const s = await claimed()
    s.tasks = [{ taskId: 'task-1', type: 'local_agent', description: 'Ticket 01' } as unknown as BackgroundTask]
    await takenOut(s)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
    s.tasks = []
  })

  it('after a graceful Stop they are the person\'s (ADR-0051)', async () => {
    const s = await claimed()
    await s.autopilot.stop(PROJECT)
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', stopping: true })
    await takenOut(s)
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'user-stop', resumable: [] })
  })

  it('the journal says that a person stopped the run before the last reads of its end, which a crash may cut off', async () => {
    let hold = false
    let kindsAtRead: string[] | null = null
    const s = await claimed({ prs: { read: () => {
      if (hold) kindsAtRead ??= s.journal.map((line) => line.kind)
      return Promise.resolve(null)
    } } as unknown as NonNullable<AutopilotDeps['prs']> })
    hold = true
    await takenOut(s)
    expect(s.autopilot.state(PROJECT).status).toBe('stopped')
    expect(kindsAtRead).toContain('run-stopping')
    expect(kindsAtRead).not.toContain('run-stopped')
  })

  it("the gate queue's message is taken out: the run ends with the reason it had, not as by a Stop", async () => {
    const s = standIn()
    s.deps.waves.autopilotGateQueue = () => Promise.resolve('/worfy:gate-queue')
    done(s, 1, 2, 3)
    s.state = 'busy'
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(s.queue.map((item) => item.text)).toEqual(['/worfy:gate-queue'])
    queueChanged(s)
    await settle()
    s.queue = []
    queueChanged(s)
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'no-ready-wave', message: null })
    expect(s.journal.map((line) => line.kind)).toEqual(['gate-queue', 'gate-queue-finished', 'run-stopped'])
  })
})

describe("a run that lingers in the Session, and a Cancel after the next run's Start now (worfy-polish ticket 567)", () => {
  it('the first run goes on watching its background task, and keeps the computer awake for it', async () => {
    const s = standIn()
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    s.tasks = [{ taskId: 'task-1', type: 'local_agent', description: 'Ticket 01' } as unknown as BackgroundTask]
    s.emit(result(true))
    await settle()
    expect(s.autopilot.state(PROJECT).status).toBe('stopped')
    expect(s.power).toEqual(['start'])
    let answer: () => void = () => undefined
    const vendor = new Promise<void>((resolve) => (answer = resolve))
    Object.assign(s.deps.orchestrators, {
      busy: () => ({ turn: true, queued: 0, tasks: [] }),
      takeNow: async (_projectId: string, _approval: unknown, _haltMs: unknown, goOn: () => boolean) => {
        await vendor
        return goOn() ? { view: { sessionId: SESSION }, killed: [] } : null
      },
    })
    expect(await s.autopilot.start(PROJECT, EPIC)).toMatchObject({ status: 'waiting', waitingFor: 'orchestrator' })
    const started = s.autopilot.startNow(PROJECT)
    await settle()
    const stopped = s.autopilot.stop(PROJECT)
    answer()
    await started
    expect(await stopped).toMatchObject({ status: 'stopped', reason: 'start-cancelled' })
    expect(s.power).toEqual(['start'])
    const lines = s.journal.length
    s.tasks = []
    s.emit({ type: 'background_tasks', tasks: [] } as unknown as AgentEvent)
    await settle()
    expect(s.journal.slice(lines)).toContainEqual({ kind: 'background-tasks', tasks: [] })
  })
})

describe('Start now, asked once more right before it halts the Orchestrator (worfy-polish ticket 567)', () => {
  const REFUSAL = 'the new process did not start'

  /** A run that waits for the Orchestrator; its Start now asks `goOn` once `vendor` lets it, then the new process comes or fails. */
  async function rushedStart(overrides: Partial<AutopilotDeps> = {}, before: (s: StandIn) => Promise<void> = () => Promise.resolve()) {
    const s = standIn(overrides)
    await before(s)
    const answers: boolean[] = []
    let letAsk: () => void = () => undefined
    let end: (error?: Error) => void = () => undefined
    let approval: LaunchApproval | undefined
    const vendor = new Promise<void>((resolve) => (letAsk = resolve))
    const relaunch = new Promise<void>((resolve, reject) => (end = (error) => (error === undefined ? resolve() : reject(error))))
    Object.assign(s.deps.orchestrators, {
      busy: () => ({ turn: true, queued: 0, tasks: [] }),
      takeNow: async (_projectId: string, launch: LaunchApproval | undefined, _haltMs: unknown, goOn: () => boolean) => {
        approval = launch
        await vendor
        answers.push(goOn())
        if (answers.at(-1) !== true) return null
        await relaunch
        return { view: { sessionId: SESSION }, killed: [] }
      },
    })
    const refusals: string[] = []
    await s.autopilot.start(PROJECT, EPIC, { onLateRefusal: (message) => refusals.push(message) })
    const started = s.autopilot.startNow(PROJECT)
    await settle()
    return { s, answers, refusals, started, letAsk, end, approval: () => approval }
  }

  it('Cancel after the halt, and the new process does not start: start-refused with the reason, for the turn is cut off', async () => {
    const { s, answers, refusals, started, letAsk, end } = await rushedStart()
    letAsk()
    await settle()
    expect(answers).toEqual([true])
    const stopped = s.autopilot.stop(PROJECT)
    end(new Error(REFUSAL))
    await started
    expect(await stopped).toMatchObject({ status: 'stopped', reason: 'start-refused', message: REFUSAL })
    expect(refusals).toEqual([REFUSAL])
  })

  it('a quit of worfy while the Vendor is asked: the Orchestrator is left alone, and the quit ends the run', async () => {
    const { s, answers, started, letAsk } = await rushedStart()
    s.autopilot.suspendAll()
    letAsk()
    await started
    await s.autopilot.recordQuit('quit')
    expect(answers).toEqual([false])
    expect(s.journal.at(-1)).toMatchObject({ kind: 'run-suspended', cause: 'quit' })
    expect(s.journal.map((line) => line.kind)).not.toContain('run-stopped')
  })

  it('the end of all runs while the Vendor is asked: the run ends with its reason, not as cancelled', async () => {
    const { s, answers, letAsk } = await rushedStart()
    const ended = s.autopilot.stopAll()
    letAsk()
    await ended
    expect(answers).toEqual([false])
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'stopped', reason: 'app-quit' })
  })

  for (const cancel of [true, false])
    it(`the policy of the run before judges its turn ${cancel ? 'on after a Cancel' : 'until the halt, then that of the new run'}`, async () => {
      let opened = 0
      const judged: string[] = []
      const approvalOf = (run: string): RunApproval => ({
        run,
        runTemp: `/tmp/run-temp/${run}`,
        environment: {},
        facts: { hooksPath: null, hooksActive: false, rebaseUpdateRefs: false, remotes: [], defaultBranch: 'main', configFiles: [], checkoutConfig: false, commonDir: null },
        setWave: () => undefined,
        judge: () => {
          judged.push(run)
          return Promise.resolve({ outcome: 'allow', rule: 'files-inside-roots', hint: null, targets: [] })
        },
        close: () => Promise.resolve(),
      })
      const { s, answers, started, letAsk, end, approval } = await rushedStart({ approval: { mode: () => 'on', open: () => Promise.resolve(approvalOf(`policy-${(opened += 1)}`)) } }, async (stand) => {
        await stand.autopilot.start(PROJECT, EPIC)
        await settle()
        stand.tasks = [{ taskId: 'task-1', type: 'local_agent', description: 'Ticket 01' } as unknown as BackgroundTask]
        stand.emit(result(true))
        await settle()
        expect(stand.autopilot.state(PROJECT).status).toBe('stopped')
      })
      const judge = async (): Promise<string> => `${(await approval()!.judge({} as never, {} as never)).outcome} by ${judged.at(-1)}`
      expect(await judge()).toBe('allow by policy-1')
      const stopped = cancel ? s.autopilot.stop(PROJECT) : null
      letAsk()
      await settle()
      expect(answers).toEqual([!cancel])
      if (!cancel) {
        expect(await judge()).toBe('allow by policy-2')
        end()
      }
      await started
      await stopped
      expect(await judge()).toBe(cancel ? 'allow by policy-1' : 'allow by policy-2')
    })
})

describe('Force stop while the checks of the start run (worfy-polish ticket 567)', () => {
  it('start-cancelled, and the Orchestrator is left alone', async () => {
    let busy: unknown = { turn: true, queued: 0, tasks: [] }
    let answer: (() => void) | null = null
    let slow = false
    const s = standIn({
      origin: () => Promise.resolve('github.com/example/demo'),
      linkedRuns: () => (slow ? new Promise((resolve) => (answer = () => resolve([]))) : Promise.resolve([])),
    } as unknown as Partial<AutopilotDeps>)
    Object.assign(s.deps.orchestrators, { busy: () => busy })
    await s.autopilot.start(PROJECT, EPIC)
    slow = true
    busy = null
    s.emit({ type: 'state', state: 'idle', error: null })
    await settle()
    const stopped = s.autopilot.forceStop(PROJECT)
    answer!()
    expect(await stopped).toMatchObject({ status: 'stopped', reason: 'start-cancelled' })
    expect(s.orchestrator).toEqual([])
    expect(s.halts).toBe(0)
  })
})

describe('the marks of Unknown side effects and what is left on another Epic, over the journals (worfy-polish ticket 567)', () => {
  const OTHER = 'other'
  const ACTIONS = ['gh pr merge 41']
  const CLAIM = '2026-11-04T07:00Z'

  /** The journals of the Project in memory: `past` first, then each new run's; a run that ended can be written to again. */
  function world(past: readonly (readonly (JournalEventFields & { epic?: string })[])[], overrides: Partial<AutopilotDeps> = {}) {
    const journals: { run: string; epic: string; events: JournalEvent[] }[] = []
    let second = 0
    const add = (epic: string) => {
      const n = String(journals.length + 1).padStart(2, '0')
      const journal = { run: `2026-11-18T00-00-${n}-000Z-0000${n}`, epic, events: [] as JournalEvent[] }
      journals.push(journal)
      return journal
    }
    const writer = (journal: (typeof journals)[number]) => ({
      run: journal.run,
      append: (fields: JournalEventFields, epic = journal.epic) => {
        journal.events.push(journalEventSchema.parse({ ...fields, at: new Date(Date.UTC(2026, 10, 18, 0, 0, (second += 1))).toISOString(), run: journal.run, project: PROJECT, epic }))
        return Promise.resolve()
      },
    })
    for (const lines of past) {
      const to = writer(add(lines[0]!.epic ?? EPIC))
      for (const { epic, ...fields } of lines) void to.append(fields as JournalEventFields, epic)
    }
    const s = standIn({
      journal: (start) => {
        const to = writer(add(start.epic))
        return to.append({ kind: 'run-started' }, start.epic).then(() => to)
      },
      pastRuns: () => Promise.resolve(journals.map((each) => each.events).reverse()),
      reopenJournal: (run) => Promise.resolve(writer(journals.find((each) => each.run === run)!)),
      ...overrides,
    })
    s.tickets = [t(1, 'work'), t(2, 'open'), { ...t(7, 'open'), epic: OTHER }].map((ticket) => (ticket.state === 'work' ? { ...ticket, statusAt: CLAIM } : ticket))
    /** The status lines of the last journal, `epic/ticket state`. */
    const statusLines = () => journals.at(-1)!.events.flatMap((event) => (event.kind === 'ticket-status' ? [`${event.epic}/${event.ticket} ${event.state}`] : []))
    return { s, journals, statusLines, marksRead: () => leftOvers(journals.map((each) => each.events)).flatMap((left) => (left.marks ?? []).map((mark) => `${left.epic}/${mark.ticket}`)) }
  }
  /** A run of demo that left 01 to a person; `claim`: its journal knows by which claim it has the Ticket. */
  const markedRun = (claim = true): JournalEventFields[] => [
    { kind: 'run-started' },
    ...(claim ? [{ kind: 'ticket-status', ticket: '01', state: 'claimed', statusAt: CLAIM } as const] : []),
    { kind: 'unknown-side-effects', ticket: '01', actions: ACTIONS },
    { kind: 'run-stopped', reason: 'no-ready-wave' },
  ]
  const MARK = [{ epic: EPIC, ticket: 1, actions: ACTIONS }]
  const marksShown = (s: StandIn) => s.autopilot.state(PROJECT).unknownSideEffects ?? []

  for (const claim of [true, false])
    for (const epic of [EPIC, OTHER])
      it(`the Ticket is done before the next run, of ${epic}${claim ? '' : ', and no journal knows its claim'}: the mark goes, in memory and in the journals, by one line`, async () => {
        const { s, statusLines, marksRead } = world([markedRun(claim)])
        done(s, 1)
        await s.autopilot.start(PROJECT, epic)
        await settle()
        expect(marksShown(s)).toEqual([])
        expect(statusLines()).toEqual(['demo/01 done'])
        expect(marksRead()).toEqual([])
      })

  it('the Ticket is not done: the mark stays, over any other status', async () => {
    for (const state of ['work', 'open', 'blocked'] as const) {
      const { s, marksRead } = world([markedRun()])
      s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state } : each))
      await s.autopilot.start(PROJECT, OTHER)
      await settle()
      s.workflowChanged()
      await settle()
      expect(marksShown(s)).toEqual(MARK)
      expect(marksRead()).toEqual(['demo/01'])
    }
  })

  for (const epic of [EPIC, OTHER])
    it(`the Ticket is done while a run of ${epic} goes on: the mark goes with the change, by one line`, async () => {
      const { s, statusLines, marksRead } = world([markedRun()])
      await s.autopilot.start(PROJECT, epic)
      await settle()
      expect(marksShown(s)).toEqual(MARK)
      done(s, 1)
      s.workflowChanged()
      await settle()
      expect(s.autopilot.state(PROJECT).status).toBe('running')
      expect(marksShown(s)).toEqual([])
      expect(statusLines()).toEqual(['demo/01 done'])
      expect(marksRead()).toEqual([])
      s.workflowChanged()
      await settle()
      expect(statusLines()).toEqual(['demo/01 done'])
    })

  for (const epic of [EPIC, OTHER])
    for (const when of ['before', 'during'] as const)
      it(`the Ticket is done only in a branch ${when} a run of ${epic}: the mark stays until the branch is merged`, async () => {
        const { s, journals, marksRead } = world([markedRun()])
        const inBranch = () => (s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state: 'done' as const, fromBranch: 'demo/01' } : each)))
        if (when === 'before') inBranch()
        await s.autopilot.start(PROJECT, epic)
        await settle()
        inBranch()
        s.workflowChanged()
        await settle()
        expect(marksShown(s)).toEqual(MARK)
        expect(marksRead()).toEqual(['demo/01'])
        s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, fromBranch: null } : each))
        for (let read = 0; read < 2; read++) {
          s.workflowChanged()
          await settle()
        }
        expect(marksShown(s)).toEqual([])
        expect(marksRead()).toEqual([])
        const closing = journals.at(-1)!.events.filter((event) => event.kind === 'ticket-status' && event.ticket === '01' && event.state === 'done' && event.inBranch === undefined)
        expect(closing).toHaveLength(1)
      })

  it('the Ticket is done, untold, as a Wave of its Epic ends: the mark goes, by the one line of the watch', async () => {
    const { s, statusLines, marksRead } = world([markedRun()])
    await s.autopilot.start(PROJECT, EPIC)
    await settle()
    expect(marksShown(s)).toEqual(MARK)
    done(s, 1)
    s.emit(result())
    await settle()
    s.workflowChanged()
    await settle()
    expect(marksShown(s)).toEqual([])
    expect(statusLines().filter((line) => line.startsWith('demo/01'))).toEqual(['demo/01 done'])
    expect(marksRead()).toEqual([])
  })

  it('the Ticket is done while the run waits for the Orchestrator: the mark goes, by one line', async () => {
    const { s, statusLines, marksRead } = world([markedRun()])
    let busy: unknown = { turn: true, queued: 0, tasks: [] }
    Object.assign(s.deps.orchestrators, { busy: () => busy })
    await s.autopilot.start(PROJECT, EPIC)
    done(s, 1)
    busy = null
    s.emit({ type: 'state', state: 'idle', error: null })
    await settle()
    expect(s.autopilot.state(PROJECT).status).toBe('running')
    expect(marksShown(s)).toEqual([])
    expect(statusLines()).toEqual(['demo/01 done'])
    expect(marksRead()).toEqual([])
  })

  for (const claim of [true, false])
    for (const epic of [EPIC, OTHER])
      it(`the Ticket is done while worfy was off, and a cut-off run of ${epic} goes on${claim ? '' : ', whose journal has no status of it'}: the mark goes, by one line (worfy-polish ticket 585)`, async () => {
        const left = markedRun(claim).slice(0, -1).map((line) => ({ ...line, epic: EPIC }))
        const going: JournalEventFields & { epic: string } = { kind: 'run-suspended', cause: 'quit', wave: 0, tickets: [], wait: null, epic }
        const { s, statusLines, marksRead } = world(epic === EPIC ? [[...left, going]] : [[...left, { kind: 'run-stopped', reason: 'no-ready-wave', epic: EPIC }], [{ kind: 'run-started', epic }, going]], { heldTickets: () => Promise.resolve([]), paused: () => true })
        const before = statusLines().length
        done(s, 1)
        await s.autopilot.continueCutOff(PROJECT)
        await s.autopilot.resumeCutOff(PROJECT)
        await settle()
        expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', epic })
        s.workflowChanged()
        await settle()
        expect(marksShown(s)).toEqual([])
        expect(statusLines().slice(before)).toEqual(['demo/01 done'])
        expect(marksRead()).toEqual([])
      })

  it('a cut-off run that goes on and waits for the Orchestrator: the mark of the Ticket closed meanwhile is gone at once (worfy-polish ticket 585)', async () => {
    const { s, statusLines, marksRead } = world([[...markedRun(false).slice(0, -1), { kind: 'run-suspended', cause: 'quit', wave: 0, tickets: [], wait: null }]], { heldTickets: () => Promise.resolve([]), paused: () => true })
    Object.assign(s.deps.orchestrators, { busy: () => ({ turn: true, queued: 0, tasks: [] }) })
    done(s, 1)
    await s.autopilot.continueCutOff(PROJECT)
    await s.autopilot.resumeCutOff(PROJECT)
    await settle()
    expect(s.autopilot.state(PROJECT).status).not.toBe('stopped')
    expect(marksShown(s)).toEqual([])
    expect(statusLines()).toEqual(['demo/01 done'])
    expect(marksRead()).toEqual([])
  })

  for (const states of [['work', 'done'], ['done', 'work']] as const)
    it(`two files have the number of the Ticket, ${states.join(' and ')}: the mark goes, by the line of the closed one (worfy-polish ticket 585)`, async () => {
      const { s, statusLines, marksRead } = world([markedRun()])
      s.tickets = [...states.map((state) => ({ ...t(1, state), statusAt: CLAIM })), ...s.tickets.filter((each) => each.num !== 1)]
      await s.autopilot.start(PROJECT, OTHER)
      await settle()
      expect(marksShown(s)).toEqual([])
      expect(statusLines()).toEqual(['demo/01 done'])
      expect(marksRead()).toEqual([])
    })

  it('the Ticket is done, untold, as a queue reaches its Epic: the mark goes, by one line', async () => {
    const { s, statusLines, marksRead } = world([markedRun()])
    await s.autopilot.start(PROJECT, OTHER, { epics: [OTHER, EPIC] })
    await settle()
    s.tickets = s.tickets.map((each) => (each.epic === OTHER || each.num === 1 ? { ...each, state: 'done' as const } : each))
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', epic: EPIC })
    expect(marksShown(s)).toEqual([])
    expect(statusLines().filter((line) => line.startsWith(EPIC))).toEqual(['demo/01 done'])
    expect(marksRead()).toEqual([])
  })

  /** A run of demo that a restart cut off with 01 and 02 in work, each with an external call without a result. */
  const cutOff: JournalEventFields[] = [{ kind: 'run-started' }, { kind: 'wave-started', wave: 1, tickets: ['01', '02'] }, { kind: 'run-suspended', cause: 'quit', wave: 1, tickets: ['01', '02'], wait: null }]
  const heldTickets = () => Promise.resolve([1, 2].map((ticket) => ({ ticket, actions: ACTIONS })))
  it('Discard of a cut-off run: a Ticket of its Wave that is done only in a branch gets its mark', async () => {
    const { s } = world([cutOff], { heldTickets, paused: () => true })
    done(s, 1, 2)
    s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, fromBranch: 'demo/02' } : each))
    await s.autopilot.continueCutOff(PROJECT)
    await s.autopilot.discardCutOff(PROJECT)
    await settle()
    expect(marksShown(s)).toEqual([{ epic: EPIC, ticket: 2, actions: ACTIONS }])
  })

  for (const how of ['Resume', 'Discard'] as const)
    it(`${how} of a cut-off run: a Ticket of its Wave that is done by now gets no mark`, async () => {
      const { s, journals } = world([cutOff], { heldTickets, paused: () => true })
      done(s, 1)
      s.tickets = s.tickets.map((each) => (each.num === 2 ? { ...each, state: 'work' as const } : each))
      await s.autopilot.continueCutOff(PROJECT)
      if (how === 'Resume') await s.autopilot.resumeCutOff(PROJECT)
      else await s.autopilot.discardCutOff(PROJECT)
      await settle()
      expect(marksShown(s)).toEqual([{ epic: EPIC, ticket: 2, actions: ACTIONS }])
      expect(journals[0]!.events.flatMap((event) => (event.kind === 'unknown-side-effects' ? [event.ticket] : []))).toEqual(['02'])
    })

  it('Checked, include of a Ticket of demo while a run of another Epic reads the journals: it is left for the next run of demo', async () => {
    let answer: (() => void) | null = null
    let slow = false
    const { s, journals } = world([markedRun()], {
      pastRuns: () => {
        const read = journals.map((each) => [...each.events]).reverse()
        return slow ? new Promise((resolve) => (answer = () => resolve(read))) : Promise.resolve(read)
      },
    })
    await s.autopilot.continueCutOff(PROJECT)
    expect(marksShown(s)).toEqual(MARK)
    slow = true
    const started = s.autopilot.start(PROJECT, OTHER)
    await settle()
    await s.autopilot.includeChecked(PROJECT, EPIC, 1)
    answer!()
    slow = false
    await started
    await settle()
    expect(marksShown(s)).toEqual([])
    s.state = 'busy'
    expect((await s.autopilot.forceStop(PROJECT)).left).toEqual([{ epic: EPIC, tickets: [1] }])
  })

  it('Checked, include of a Ticket no Wave took before the queue went on to the next Epic: it is left for the next run of its Epic', async () => {
    const { s } = world([markedRun()])
    await s.autopilot.start(PROJECT, EPIC, { epics: [EPIC, OTHER] })
    await settle()
    await s.autopilot.includeChecked(PROJECT, EPIC, 1)
    // The person holds it for themselves before Wave 1 ends, and frees it later.
    s.tickets = s.tickets.map((each) => (each.num === 1 ? { ...each, state: 'blocked' as const, waits: 'owner' as const } : each))
    done(s, 2)
    s.emit(result())
    await settle()
    expect(s.autopilot.state(PROJECT)).toMatchObject({ status: 'running', epic: OTHER })
    s.state = 'busy'
    expect((await s.autopilot.forceStop(PROJECT)).left).toEqual([{ epic: EPIC, tickets: [1] }])
  })

  it('a run of another Epic tells the claims of demo that no journal knows, a marked Ticket\'s too, and each once', async () => {
    const forced: JournalEventFields[] = [
      { kind: 'run-started' },
      { kind: 'wave-started', wave: 1, tickets: ['01', '02'] },
      { kind: 'unknown-side-effects', ticket: '01', actions: ACTIONS },
      { kind: 'run-stopped', reason: 'user-force-stop', tickets: ['01', '02'] },
    ]
    const { s, statusLines } = world([forced])
    inWork(s, 2)
    for (const lines of [['demo/01 claimed', 'demo/02 claimed'], []]) {
      await s.autopilot.start(PROJECT, OTHER)
      await settle()
      expect(statusLines().sort()).toEqual(lines)
      s.state = 'busy'
      await s.autopilot.forceStop(PROJECT)
      s.state = 'idle'
    }
  })
})
