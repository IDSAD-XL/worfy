// The Autopilot cycle (worfy-daily ticket 04, ADR-0024): from the state of one run and one event to
// the next state and what the run does next. Pure; src/main/autopilot/run.ts feeds it the events of
// the run's Orchestrator Session and fresh reads of the workflow model, and carries out its effects.
//
// A Wave is finished when the Orchestrator's turn ended with a `result` that is neither an error
// nor interrupted, the Session has no live background task and is idle (ADR-0029), and in a fresh
// read of the workflow model no Ticket of the Wave is in work (ADR-0024). A Ticket merged with its done mark in the
// docs queue of `land` (donePending) is not in work, and it is done for its dependants and for `tickets-done`: the flush
// of the queue changes only its status line, so the run never waits for it. Live background tasks
// keep the run in `tasks`: their task-notifications start turns of the Session, each of them a turn
// of the Wave whose result checks again. Without any task event for BACKGROUND_STALL_MS (nor a
// change of a live task's output file, which run.ts looks for) the run stops with `background-stalled`; with no task left and no turn within TASKS_GRACE_MS the Wave is
// checked without that turn. A Ticket still in work keeps the run settling: each workflow change
// checks again, a new turn of the Orchestrator waits for its own result, and after SETTLE_MS
// without either the run stops with `wave-unfinished`. After a finished Wave the next ready Wave
// is sent, unless there is none or it is the very Wave just finished (`no-progress`). With none
// ready, the run stops with `blocked-tickets` when blocked or status-less Tickets have all their
// blockers done (they would be the Wave if they were open; ADR-0033), else with `no-ready-wave`;
// the same holds at the start of the run. A Wave asked and held back at its boundary (the Start window, the budget) is
// asked again once the wait is over (`wait-over`), on a fresh read: hours may have passed, and with nothing left to send
// the run ends as after a finished Wave (worfy-polish ticket 444).
//
// Waves are counted per cycle from 1: `wave` is the cycle's count, not the Wave number of the Epic's
// plan. A run over a queue of Epics starts a cycle for each Epic, so its count starts again at 1 with
// each Epic (worfy-autopilot-queue ticket 14). The text the Orchestrator gets names the Wave's Tickets (ADR-0033).
//
// Stop by the user is graceful (worfy-week ticket 18, ADR-0051): no new Ticket, the ones in work
// finish. Before the Wave is sent, and once the Orchestrator's turn has ended with no task left
// (`settling`), the run stops at once with `user-stop`. While "Run wave" is on its way the run only
// notes it; during the turn and while tasks live it goes `stopping` (the phase stays, the
// `stopping` effect tells the run to say so to the Orchestrator). A stopping run sends no new Wave
// and waits for no Ticket file: the first turn end with the Session idle and no task alive stops it
// with `user-stop`, without `wave-finished`. `inWork` follows the Tickets of the Wave in work.
//
// Force stop (`user-force-stop`, worfy-week ticket 17, ADR-0050) names the Tickets of the Wave it
// interrupts in its `stopped` effect, and so does a Session in error (`session-error`, worfy-retry
// ticket 14) unless a graceful Stop came first: its implementers died with it. A run started after it is given those Tickets (`start`,
// `resume`): the ones still in work count as ready, so the first Wave goes even when nothing else is.
//
// A run over named Tickets (`named`, worfy-flight-recorder ticket 21, ADR-0091) counts only those as
// ready, skipped and taken along after a Force stop; the rest of the Epic still blocks them. Once
// every named Ticket is done in the checkout the run stops with `tickets-done`, its usual end, at
// the start as after a Wave. Without a list the run is over the whole Epic.
//
// The continuation ladder (worfy-stuck-agents ticket 01): two stops are about one Ticket, not the run —
// `wave-unfinished` (a Ticket still in work SETTLE_MS after the turn) and `no-progress` (the same Wave ready
// again). With a ceiling `maxContinuations` above 0, a Ticket there is first continued (`continue-tickets`: a
// new Wave, its start marked `continuation`) while it has continuations left in this run, and once it has
// none the Orchestrator is asked to set it aside (`set-aside`) for one turn; only a Ticket set aside that
// still holds the Wave after that turn stops the run, with the old reason. The count is per Ticket and
// per run. While a continuation or a set-aside is asked and not yet under way, the run reads whether main
// is red; `main-red` stops it (with `user-stop` after a graceful Stop). `background-stalled` names no Ticket and stays a stop. With the ceiling 0
// (the default) the run stops at both places as it always did.
//
// Checked, include (worfy-continuity ticket 07): a Ticket a continued Run left to a person — an external call of its
// implementer without a result — is given back to the run (`include`). Until a Wave carries it, it counts as ready
// while it is still in work, as the Tickets a start takes along do, so the next Wave takes it as resumed; the Wave
// that carries it ends that. A run over named Tickets takes only those of its list.
//
// A quiet turn (worfy-stuck-agents ticket 09): the Orchestrator's turn that goes QUIET_HUNG_MS without a sign of
// life gets `turn-quiet` from run.ts, and in phase `turn` the run stops with `turn-hung`; in every other phase the
// event changes nothing.
import { resumedTickets } from '../actions/render-template'
import type { Ticket } from '../workflow/types'
import { inWork, isDone, readyWave } from '../workflow/waves'

/**
 * Why a run ended; the `reason` of its `run-stopped` journal line. `start-cancelled` and
 * `start-refused` end a run that waited for its Orchestrator and never took it
 * (worfy-autopilot-queue ticket 07): Cancel, or a refusal of the checks made again when it was free.
 * `waits-owner` is never a cycle's own: a Run over a queue of Epics stops with it when the rule of the
 * queue (epic-queue.ts, epicOutcome) finds the last Epic waiting only for the owner (ticket 21); a Run
 * of one Epic stops with `blocked-tickets` then, as before. `main-red`: main was red when the cycle asked a
 * continuation or a set-aside and no graceful Stop had come (worfy-stuck-agents ticket 01). `turn-hung`: the
 * Orchestrator's turn went QUIET_HUNG_MS without a sign of life (worfy-stuck-agents ticket 09). `discarded` is
 * never a cycle's own either: a person discarded a run a restart of the app cut off, and its `run-stopped` goes to
 * that run's journal with the Tickets of its Wave in work, which stay resumable as after a Force stop
 * (worfy-continuity ticket 02, src/shared/autopilot/checkpoint.ts). `app-quit` stays for the journals before it.
 */
export const AUTOPILOT_STOP_REASONS = [
  'no-ready-wave',
  'tickets-done',
  'blocked-tickets',
  'no-progress',
  'wave-unfinished',
  'session-error',
  'turn-error',
  'interrupted',
  'session-closed',
  'send-failed',
  'workflow-error',
  'limits-timeout',
  'vendor-quota',
  'background-stalled',
  'window-too-short',
  'user-stop',
  'user-force-stop',
  'app-quit',
  'start-cancelled',
  'start-refused',
  'waits-owner',
  'main-red',
  'turn-hung',
  'discarded',
] as const
export type AutopilotStopReason = (typeof AUTOPILOT_STOP_REASONS)[number]

/** Why a Ticket is continued or set aside: the two stops that are about one Ticket (worfy-stuck-agents ticket 01). */
export const CONTINUATION_CAUSES = ['wave-unfinished', 'no-progress'] as const
export type ContinuationCause = (typeof CONTINUATION_CAUSES)[number]

/** A continuation a Wave carries: the attempt of its Ticket nearest the ceiling, of `of`, and why. */
export interface Continuation {
  attempt: number
  of: number
  cause: ContinuationCause
}

/** How long a run waits after the Orchestrator's turn for the Tickets of the Wave to leave work. */
export const SETTLE_MS = 10 * 60_000

/**
 * How long the Orchestrator's turn may go without a sign of life (quietSince of the Session,
 * src/shared/agent/quiet.ts) before the run stops with `turn-hung` (worfy-stuck-agents ticket 09; decided
 * without the owner, item 7 of the Epic's spec). The stop interrupts nothing: the Session goes back to a
 * person as it runs (ADR-0050, "After any other stop").
 */
export const QUIET_HUNG_MS = 30 * 60_000

/**
 * How long a run waits for its background tasks without any event of theirs before it stops with
 * `background-stalled` (ADR-0029): an implementer may wait for CI in one 10-minute Bash, and more
 * than once; a hung Subagent holds the run an hour at most. A live task whose output file changed
 * within this time starts it over (worfy-polish ticket 61): a gate full in one silent Bash runs
 * longer than an hour, and a task that stopped writing holds the run less than twice this time.
 */
export const BACKGROUND_STALL_MS = 60 * 60_000

/** How long a run waits, after the last background task ended, for the turn its task-notification starts. */
export const TASKS_GRACE_MS = 2 * 60_000

type CycleTicket = Parameters<typeof readyWave>[0][number] & Pick<Ticket, 'state'>

export interface CycleState {
  epic: string
  /**
   * starting: nothing sent yet; sending: "Run wave" is being sent; turn: the Wave is sent and the
   * Orchestrator's turn runs; tasks: the turn ended with background tasks of the Session alive;
   * settling: the turn ended with Tickets of the Wave still in work; stopped: the run is over.
   */
  phase: 'starting' | 'sending' | 'turn' | 'tasks' | 'settling' | 'stopped'
  /** The run's count of Waves sent, from 1; 0 before the first. */
  wave: number
  /** Ticket numbers of the current Wave, as it was sent. */
  tickets: number[]
  /** A run over named Tickets: their numbers, in order. Absent for a run over the whole Epic. */
  named?: number[]
  reason: AutopilotStopReason | null
  /** A graceful Stop came: no new Wave; the run ends with the first turn end that leaves nothing alive. */
  stopping: boolean
  /**
   * While stopping: the Tickets of the current Wave in work by the last read of the workflow (while
   * "Run wave" is on its way, of the whole Epic: the Wave is not known yet). Empty otherwise.
   */
  inWork: number[]
  /** How many continuations a Ticket may get in this run; absent: 0, no continuation at all. */
  maxContinuations?: number
  /** Continuations each Ticket has had in this run, by its number; absent: none. */
  continued?: Readonly<Record<number, number>>
  /** The Tickets the Orchestrator was asked to set aside in this run; absent: none. */
  setAside?: number[]
  /** While settling: the Tickets of the Wave in work by the last read. */
  holding?: number[]
  /**
   * The app quits, updates or the system shuts down (`suspend`, worfy-continuity ticket 04): the run is
   * suspended, not stopped. The phase and the Wave stay as they were for its `run-suspended`, and every
   * later event is ignored, so no Wave and no continuation goes. Absent: not suspended.
   */
  suspended?: true
  /**
   * The Tickets given back by Checked, include (worfy-continuity ticket 07) that no Wave has carried yet; absent: none.
   * Those still in work count as ready for the next Wave.
   */
  included?: number[]
  /**
   * A continuation (sent as the next Wave, which carries it) or a set-aside the cycle asked and the run has
   * not yet put under way: `main-red` stops the run meanwhile.
   */
  asked?: { kind: 'continue'; continuation: Continuation } | { kind: 'set-aside' }
}

export type CycleEvent =
  /**
   * The run begins; the Tickets of a fresh read of the workflow model, and the Tickets of the Wave
   * the last Stop of this Epic interrupted (`resume`): those still in work go into the first Wave.
   */
  | { type: 'start'; tickets: readonly CycleTicket[]; resume?: readonly number[] }
  /**
   * The wait before the asked Wave is over (the Start window, the budget; run.ts, boundaryResume): the Tickets of a
   * fresh read, and those the Wave takes along (`resume`, as in `start`; a continuation's Tickets are among them).
   */
  | { type: 'wait-over'; tickets: readonly CycleTicket[]; resume: readonly number[] }
  /** "Run wave" went to the Orchestrator for these Tickets. */
  | { type: 'wave-sent'; tickets: number[] }
  /** "Run wave" could not be sent (the template fails, the Orchestrator is gone). */
  | { type: 'send-failed'; message: string }
  /** The Orchestrator started a turn. */
  | { type: 'busy' }
  /**
   * The Orchestrator's turn ended (`result`); the Tickets of a fresh read made after it, and the
   * Session as it is then: its live background tasks (not ambient), and whether it is idle (no
   * turn has started since).
   */
  | { type: 'turn-ended'; isError: boolean; interrupted: boolean; message: string | null; tickets: readonly CycleTicket[]; tasks: number; idle: boolean }
  /**
   * In `tasks`, the time ran out: BACKGROUND_STALL_MS without a task event (or a change of a live
   * task's output file) while `tasks` live, or
   * TASKS_GRACE_MS after the last one ended without a turn. The Tickets of a fresh read.
   */
  | { type: 'tasks-timeout'; tasks: number; tickets: readonly CycleTicket[] }
  /** The workflow model changed (`workflow.changed`); the Tickets of a fresh read. */
  | { type: 'workflow'; tickets: readonly CycleTicket[] }
  /** SETTLE_MS passed since the run started settling. */
  | { type: 'settle-timeout' }
  /** The Orchestrator's turn has gone QUIET_HUNG_MS without a sign of life (worfy-stuck-agents ticket 09). */
  | { type: 'turn-quiet' }
  /** The workflow model could not be read after the Orchestrator's turn. */
  | { type: 'workflow-error'; message: string }
  /** Main is red (the `land` marker), read when the cycle asked a continuation or a set-aside. */
  | { type: 'main-red' }
  /** The Orchestrator Session went to `error`. */
  | { type: 'session-error'; message: string }
  /** The Orchestrator Session closed. */
  | { type: 'session-closed' }
  /** The user pressed Stop (graceful, worfy-week ticket 18); the Tickets of a fresh read. */
  | { type: 'graceful-stop'; tickets: readonly CycleTicket[] }
  /**
   * The user chose Force stop, the app quits, the wait for the Limits would pass its limit
   * (src/shared/autopilot/resume-at.ts, MAX_WAIT_MS), the next Wave never fits the Start window
   * (`window-too-short`, worfy-resource-planner ticket 05), the Vendor refused by a quota that does
   * not reset (`vendor-quota`, worfy-multi-vendor ticket 38), or the run ends a graceful Stop itself
   * (`user-stop`: its Wave still waited in the Session's queue). A run that waits for its
   * Orchestrator ends before its first Wave with `start-cancelled` or `start-refused`
   * (worfy-autopilot-queue ticket 07). `turn-error`: Cancel of the wait to retry, whose step the app's quit overtook
   * (worfy-polish ticket 315). `send-failed`: the Session held "Run wave" in its queue, with no Interrupt (worfy-polish ticket 535).
   */
  | {
      type: 'stop'
      reason: 'user-stop' | 'user-force-stop' | 'app-quit' | 'limits-timeout' | 'vendor-quota' | 'window-too-short' | 'start-cancelled' | 'start-refused' | 'turn-error' | 'send-failed'
    }
  /**
   * The app quits, updates or the system shuts down (src/main/quit-grace.ts, worfy-continuity ticket 04): the run
   * is suspended where it is, to be continued from its journal after the start (`run-suspended`). No effect.
   */
  | { type: 'suspend' }
  /** Checked, include (worfy-continuity ticket 07): the person gives a Ticket left to them back to the run. No effect. */
  | { type: 'include'; ticket: number }

export type CycleEffect =
  /**
   * Send "Run wave" to the Orchestrator; answer with `wave-sent` or `send-failed`. `continued`: after `wait-over`, those
   * of the Tickets to continue that this Wave still takes along, when it is a continuation.
   */
  | { kind: 'send-wave'; continued?: number[] }
  /** `continuation`: the Wave continues stuck Tickets (after `continue-tickets`). */
  | { kind: 'wave-started'; wave: number; tickets: number[]; continuation?: Continuation }
  /**
   * Continue stuck Tickets, each with its attempt (from 1) of `of`: read whether main is red (answer
   * `main-red`), else send the next Wave with them in it; answer with `wave-sent` or `send-failed`.
   */
  | { kind: 'continue-tickets'; tickets: Array<{ num: number; attempt: number }>; of: number; cause: ContinuationCause }
  /**
   * Ask the Orchestrator to set these Tickets aside, each after `attempts` continuations: read whether main
   * is red (answer `main-red`), else send the ask; the turn it starts ends as any turn of the Wave. A send
   * that fails is answered with `session-error` or `session-closed`: phase `turn` ignores `send-failed`.
   */
  | { kind: 'set-aside'; tickets: number[]; attempts: number; cause: ContinuationCause }
  | { kind: 'wave-finished'; wave: number; tickets: number[] }
  /** The Session failed or its turn ended with an error. */
  | { kind: 'session-error'; message: string }
  /**
   * A graceful Stop during the Wave's turn or its tasks: write `run-stopping` and tell the
   * Orchestrator to take no new Ticket (run.ts, STOP_TEXT). `inWork`: the Wave's Tickets in work.
   */
  | { kind: 'stopping'; wave: number; tickets: number[]; inWork: number[] }
  /**
   * The run is over: release keep-awake, give the Orchestrator back, write `run-stopped`. With
   * `blocked-tickets`, `tickets` are the Tickets it stopped on; with `user-force-stop` and
   * `session-error`, the Tickets of the Wave it interrupted (none before the first Wave is sent, and
   * for `session-error` none after a graceful Stop).
   */
  | { kind: 'stopped'; reason: AutopilotStopReason; tickets?: number[] }

export interface CycleStep {
  state: CycleState
  effects: CycleEffect[]
}

/**
 * Where a Run a restart of the app cut off goes on from (worfy-continuity ticket 06), read from its journal
 * (checkpoint.ts): the count of its Waves in the Epic it is on, the Tickets of its cut-off Wave still in work, and the
 * continuation ladder so far — the continuations each Ticket has had and the Tickets set aside.
 */
export interface CycleFrom {
  wave: number
  tickets: readonly number[]
  continued?: Readonly<Record<number, number>>
  setAside?: readonly number[]
}

/**
 * A run's first state; `named`: the Tickets a run over named Tickets takes, none for the whole Epic;
 * `maxContinuations`: how many continuations a Ticket may get in the run, 0 (none) by default. `from`: a continued
 * Run (worfy-continuity ticket 06) — it starts in `starting` as any run, its count of Waves goes on from the cut-off
 * Wave's (the next Wave gets the next number, so no number is used twice in one journal), and the cut-off Wave's
 * Tickets still in work are its `tickets` until a Wave is sent: a Force stop before then names them, so they stay
 * resumable.
 */
export function initialCycle(epic: string, named?: readonly number[], options: { maxContinuations?: number; from?: CycleFrom } = {}): CycleState {
  const plain: CycleState = { epic, phase: 'starting', wave: 0, tickets: [], reason: null, stopping: false, inWork: [] }
  const state = named === undefined ? plain : { ...plain, named: [...new Set(named)].sort((a, b) => a - b) }
  const max = options.maxContinuations ?? 0
  const limited = max > 0 ? { ...state, maxContinuations: max } : state
  const from = options.from
  if (from === undefined) return limited
  return {
    ...limited,
    wave: from.wave,
    tickets: [...from.tickets],
    ...(from.continued === undefined || Object.keys(from.continued).length === 0 ? {} : { continued: { ...from.continued } }),
    ...(from.setAside === undefined || from.setAside.length === 0 ? {} : { setAside: [...from.setAside] }),
  }
}

/**
 * How long after it was cut off a Run is continued by itself at the start of the app (worfy-continuity ticket 06,
 * Q3 (a) of the Epic's spec); an older one waits for Resume or Discard.
 */
export const RESTART_HOUR_MS = 60 * 60_000

/**
 * How many times within RESTART_HOUR_MS a Run is continued by itself (its `run-continued` lines): the next restart
 * leaves it to Resume or Discard, so a continuation that crashes the app does not loop (risk 2 of the Epic's spec).
 */
export const MAX_RESTART_CONTINUATIONS = 2

/**
 * Whether a Run a restart cut off at `cutAt` (ms) is continued by itself at `now`, or waits for a person (`cut-off`):
 * it was cut off more than RESTART_HOUR_MS ago, or it has MAX_RESTART_CONTINUATIONS `run-continued` lines (`continued`,
 * their times in ms) within the hour before `now`. Pure.
 */
export function restartDecision(input: { cutAt: number; continued: readonly number[]; now: number }): 'continue' | 'cut-off' {
  if (!Number.isFinite(input.cutAt) || input.now - input.cutAt > RESTART_HOUR_MS) return 'cut-off'
  const recent = input.continued.filter((at) => input.now - at <= RESTART_HOUR_MS)
  return recent.length >= MAX_RESTART_CONTINUATIONS ? 'cut-off' : 'continue'
}

/** Which of `nums` are Tickets of the run's Epic in work in `tickets`. */
function inWorkOf(state: CycleState, tickets: readonly CycleTicket[], nums: readonly number[]): number[] {
  return nums.filter((num) => tickets.some((ticket) => ticket.epic === state.epic && ticket.num === num && inWork(ticket)))
}

/** While stopping, `inWork` from a fresh read; otherwise the state as it is. */
function followWork(state: CycleState, tickets: readonly CycleTicket[]): CycleState {
  return state.stopping ? { ...state, inWork: inWorkOf(state, tickets, state.tickets) } : state
}

/**
 * The Tickets of the next Wave by a fresh read, in number order: the ready ones and, still in work, those of `resume`
 * and the ones given back by Checked, include.
 */
function nextWave(state: CycleState, tickets: readonly CycleTicket[], resume: readonly number[] = []): number[] {
  return [...new Set([...readyNums(state, tickets), ...resumedTickets(tickets, state.epic, resumeOf(state, [...resume, ...(state.included ?? [])]))])].sort((a, b) => a - b)
}

/** The graceful Stop: at once where nothing is under way, else `stopping` (worfy-week ticket 18). */
function gracefulStop(state: CycleState, tickets: readonly CycleTicket[]): CycleStep {
  if (state.stopping) return stay(state)
  switch (state.phase) {
    case 'sending': {
      // The Wave is not known until "Run wave" answers: every Ticket of the Epic in work, cut to the Wave then.
      const epicInWork = tickets.filter((ticket) => ticket.epic === state.epic && inWork(ticket)).map((ticket) => ticket.num)
      return stay({ ...state, stopping: true, inWork: epicInWork })
    }
    case 'turn':
    case 'tasks': {
      const inWork = inWorkOf(state, tickets, state.tickets)
      return { state: { ...state, stopping: true, inWork }, effects: [{ kind: 'stopping', wave: state.wave, tickets: [...state.tickets], inWork: [...inWork] }] }
    }
    default:
      // starting: the Wave has not gone; settling: the Orchestrator's turn is over and no task lives.
      return stop(state, 'user-stop')
  }
}

const stay = (state: CycleState): CycleStep => ({ state, effects: [] })

/** The state without an asked continuation or set-aside: it is under way now. */
function unask(state: CycleState): CycleState {
  if (state.asked === undefined) return state
  const next = { ...state }
  delete next.asked
  return next
}

/** The state once a Wave of `tickets` has gone: the included Tickets it carries are no longer waiting for one. */
function carried(state: CycleState, tickets: readonly number[]): CycleState {
  const left = state.included?.filter((num) => !tickets.includes(num))
  if (left === undefined || left.length === state.included?.length) return state
  const next = { ...state }
  if (left.length === 0) delete next.included
  else next.included = left
  return next
}

/** The Tickets of the run's last Wave, for a stop that interrupts it; undefined before the first Wave is sent. */
const waveOf = (state: CycleState): number[] | undefined => (state.tickets.length > 0 ? [...state.tickets] : undefined)

function stop(state: CycleState, reason: AutopilotStopReason, before: CycleEffect[] = [], tickets?: number[]): CycleStep {
  const stopped: CycleEffect = tickets === undefined ? { kind: 'stopped', reason } : { kind: 'stopped', reason, tickets }
  return { state: { ...state, phase: 'stopped', reason }, effects: [...before, stopped] }
}

function readyNums(state: CycleState, tickets: readonly CycleTicket[]): number[] {
  return readyWave(tickets, state.epic, state.named).ready.map((entry) => entry.num)
}

/** A run over named Tickets: every one of them is done (waves.ts, isDone). */
function namedDone(state: CycleState, tickets: readonly CycleTicket[]): boolean {
  const named = state.named
  if (named === undefined) return false
  return named.every((num) => tickets.some((ticket) => ticket.epic === state.epic && ticket.num === num && isDone(ticket)))
}

/**
 * Nothing open is ready: `tickets-done` when the named Tickets are all done, else `blocked-tickets`
 * with the Tickets that would be ready, or `no-ready-wave`.
 */
function nothingReady(state: CycleState, tickets: readonly CycleTicket[], before: CycleEffect[] = []): CycleStep {
  if (namedDone(state, tickets)) return stop(state, 'tickets-done', before)
  const skipped = readyWave(tickets, state.epic, state.named).skipped.map((entry) => entry.num)
  return skipped.length > 0 ? stop(state, 'blocked-tickets', before, skipped) : stop(state, 'no-ready-wave', before)
}

/** The interrupted Tickets a start takes along: only those of the list in a run over named Tickets. */
const resumeOf = (state: CycleState, resume: readonly number[]): readonly number[] => {
  const named = state.named
  return named === undefined ? resume : resume.filter((num) => named.includes(num))
}

const sameSet = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((num) => b.includes(num))

/**
 * A stop about the Tickets `stuck` (worfy-stuck-agents ticket 01). With continuations left for every one of
 * them: continue them, as the next Wave, after `before`. A Ticket with none left: ask the Orchestrator to set
 * it aside, for one turn of the Wave (the Wave is not finished yet, so `before` waits for that turn). With no
 * ceiling, or once one of them was set aside: the stop itself.
 */
function ladder(state: CycleState, stuck: readonly number[], cause: ContinuationCause, before: CycleEffect[]): CycleStep {
  const max = state.maxContinuations ?? 0
  const setAside = state.setAside ?? []
  if (max === 0 || stuck.length === 0 || stuck.some((num) => setAside.includes(num))) return stop(state, cause, before)
  const spent = (num: number): number => state.continued?.[num] ?? 0
  const over = stuck.filter((num) => spent(num) >= max)
  if (over.length > 0) {
    const asked: CycleState = { ...state, phase: 'turn', setAside: [...setAside, ...over], asked: { kind: 'set-aside' } }
    return { state: asked, effects: [{ kind: 'set-aside', tickets: over, attempts: max, cause }] }
  }
  const continued = stuck.map((num) => ({ num, attempt: spent(num) + 1 }))
  const counts = { ...state.continued, ...Object.fromEntries(continued.map((each) => [each.num, each.attempt])) }
  const continuation: Continuation = { attempt: Math.max(...continued.map((each) => each.attempt)), of: max, cause }
  return {
    state: { ...state, phase: 'sending', continued: counts, asked: { kind: 'continue', continuation } },
    effects: [...before, { kind: 'continue-tickets', tickets: continued, of: max, cause }],
  }
}

/** After the Orchestrator's turn: is the Wave finished, and what comes next. */
function evaluate(state: CycleState, tickets: readonly CycleTicket[]): CycleStep {
  // A graceful Stop: nothing is left running, and Tickets still in work are a person's now.
  if (state.stopping) return stop(state, 'user-stop')
  // In work counts a Ticket whose worktree branch could not be read (waves.ts, inWork): that branch may still hold its claim.
  const holding = state.tickets.filter((num) => tickets.some((ticket) => ticket.epic === state.epic && ticket.num === num && inWork(ticket)))
  if (holding.length > 0) {
    // A Ticket the Orchestrator was asked to set aside still holds the Wave after that turn: the old stop.
    if (holding.some((num) => state.setAside?.includes(num))) return stop(state, 'wave-unfinished')
    return stay({ ...state, phase: 'settling', holding })
  }
  const finished: CycleEffect = { kind: 'wave-finished', wave: state.wave, tickets: state.tickets }
  const next = nextWave(state, tickets)
  if (next.length === 0) return nothingReady(state, tickets, [finished])
  if (sameSet(next, state.tickets)) return ladder(state, state.tickets, 'no-progress', [finished])
  return { state: { ...state, phase: 'sending' }, effects: [finished, { kind: 'send-wave' }] }
}

/** The next state of a run after one event, and what the run does about it. */
export function step(state: CycleState, event: CycleEvent): CycleStep {
  if (state.phase === 'stopped' || state.suspended === true) return stay(state)
  switch (event.type) {
    case 'suspend':
      return stay({ ...state, suspended: true })
    case 'include':
      return state.included?.includes(event.ticket) === true ? stay(state) : stay({ ...state, included: [...(state.included ?? []), event.ticket] })
    case 'stop':
      return event.reason === 'user-force-stop' ? stop(state, event.reason, [], waveOf(state)) : stop(state, event.reason)
    case 'graceful-stop':
      return gracefulStop(state, event.tickets)
    case 'session-error':
      // The Orchestrator's implementers died with its Session: the Wave stays resumable, as after a Force stop (worfy-retry ticket 14).
      // After a graceful Stop its Tickets are a person's: none.
      return stop(state, 'session-error', [{ kind: 'session-error', message: event.message }], state.stopping ? undefined : waveOf(state))
    case 'session-closed':
      return stop(state, 'session-closed')
    case 'start':
      if (state.phase !== 'starting') return stay(state)
      if (nextWave(state, event.tickets, event.resume).length === 0) return nothingReady(state, event.tickets)
      return { state: { ...state, phase: 'sending' }, effects: [{ kind: 'send-wave' }] }
    case 'wait-over': {
      if (state.phase !== 'sending') return stay(state)
      const next = nextWave(state, event.tickets, event.resume)
      if (state.asked?.kind !== 'continue') return next.length === 0 ? nothingReady(state, event.tickets) : { state, effects: [{ kind: 'send-wave' }] }
      const { continuation } = state.asked
      const left = event.resume.filter((num) => next.includes(num))
      // None of the Tickets to continue is left to send: what goes now is a Wave as any other, and no stop names them.
      if (left.length === 0) return next.length === 0 ? nothingReady(unask(state), event.tickets) : { state: unask(state), effects: [{ kind: 'send-wave' }] }
      // The others are continued, each with its own attempt: one closed meanwhile is not named (worfy-polish ticket 484).
      const attempt = Math.max(...left.map((num) => state.continued?.[num] ?? 1))
      return { state: { ...state, asked: { kind: 'continue', continuation: { ...continuation, attempt } } }, effects: [{ kind: 'send-wave', continued: left }] }
    }
    case 'wave-sent': {
      if (state.phase !== 'sending') return stay(state)
      const wave = state.wave + 1
      const tickets = [...event.tickets]
      // A continuation has gone as this Wave: its start says so, and main is no longer read for it.
      const continuation = state.asked?.kind === 'continue' ? state.asked.continuation : undefined
      const started: CycleEffect = continuation === undefined ? { kind: 'wave-started', wave, tickets } : { kind: 'wave-started', wave, tickets, continuation }
      const sent = carried(unask(state), tickets)
      if (!state.stopping) return { state: { ...sent, phase: 'turn', wave, tickets }, effects: [started] }
      // Stopped while "Run wave" was on its way: the Wave has gone, so the run says Stop now.
      const inWork = state.inWork.filter((num) => tickets.includes(num))
      return { state: { ...sent, phase: 'turn', wave, tickets, inWork }, effects: [started, { kind: 'stopping', wave, tickets: [...tickets], inWork: [...inWork] }] }
    }
    case 'send-failed':
      return state.phase === 'sending' ? stop(state, 'send-failed') : stay(state)
    case 'busy': {
      // The set-aside's turn has begun: main is no longer read for it.
      const next = state.asked?.kind === 'set-aside' ? unask(state) : state
      return next.phase === 'settling' || next.phase === 'tasks' ? stay({ ...next, phase: 'turn' }) : stay(next)
    }
    case 'turn-ended':
      if (state.phase !== 'turn' && state.phase !== 'settling' && state.phase !== 'tasks') return stay(state)
      if (event.interrupted) return stop(state, 'interrupted')
      if (event.isError) return stop(state, 'turn-error', [{ kind: 'session-error', message: event.message ?? 'The turn ended with an error' }])
      {
        const next = followWork(state.asked?.kind === 'set-aside' ? unask(state) : state, event.tickets)
        // A turn started since (a task-notification, a queued message): its own result decides.
        if (!event.idle) return stay({ ...next, phase: 'turn' })
        if (event.tasks > 0) return stay({ ...next, phase: 'tasks' })
        return evaluate(next, event.tickets)
      }
    case 'tasks-timeout':
      if (state.phase !== 'tasks') return stay(state)
      return event.tasks > 0 ? stop(state, 'background-stalled') : evaluate(followWork(state, event.tickets), event.tickets)
    case 'workflow':
      if (state.stopping) return state.phase === 'sending' ? stay(state) : stay(followWork(state, event.tickets))
      return state.phase === 'settling' ? evaluate(state, event.tickets) : stay(state)
    case 'settle-timeout':
      return state.phase === 'settling' ? ladder(state, state.holding ?? [], 'wave-unfinished', []) : stay(state)
    case 'turn-quiet':
      // Only the Orchestrator's own turn: the silence of its background tasks is `background-stalled` (phase `tasks`).
      return state.phase === 'turn' ? stop(state, 'turn-hung') : stay(state)
    case 'main-red':
      // Read only for an asked continuation or set-aside: then the stuck Ticket waits for a green main, and so does the run.
      // After a graceful Stop the run ends as the user asked, with nothing more sent.
      return state.asked === undefined ? stay(state) : stop(state, state.stopping ? 'user-stop' : 'main-red')
    case 'workflow-error':
      return stop(state, 'workflow-error')
  }
}
