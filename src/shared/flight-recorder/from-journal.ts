// The facts of the Autopilot Journal for the span model (worfy-flight-recorder ticket 13; the
// reader's part of the contract in facts.ts): the lines of one Run's Journal turned into the frame of
// the Run (decision 08, Q5) — the Run and its Waves, the Waits, the Tickets' statuses, the Journal's
// retry causes and the marks on the Orchestrator's lane. Pure: no Node, no DOM; the lines are parsed by
// journal-walk.mjs (ticket 10), the caller reads the file (`<data dir>/autopilot/<run>.jsonl`).
//
// - A Ticket is `<epic>/<NN>`, the number as the Journal writes it (`wave-started.tickets`): the key
//   the other readers are given for the Run's Tickets.
// - The Run ends at its run-stopped: the lines after it (background tasks while the Run waits to give
//   the Orchestrator back, orchestrator-returned, tasks-killed) are not the Run's, only its last
//   sighting (`lastSeenAt`). A line of another Run (an observer that wrote to the wrong file) is skipped.
// - Waits (decision 03, Q5): `limits` from limits-hit (or a waiting-until alone) to resumed,
//   `limits-budget` from budget-stop to resumed, `start-window` from start-window to resumed (the Run
//   mode Start window, worfy-resource-planner ticket 08; its waiting-until is that Wait's, not a
//   Wait `limits`), `background-tasks` from a background-tasks line with live tasks to the next one
//   with none, `gate-queue` from gate-queue to gate-queue-finished. A limits-hit of a quota
//   (`reason: 'quota'`, worfy-multi-vendor ticket 38) opens no Wait: the Run stops at once. A waiting-until
//   with `cause: 'rate-limited'` (a passing 429 of the API, worfy-polish ticket 419) is an `api-retry`. The
//   `limits` of the Wave lines is not read here, so both its shapes (journal.ts) read alike. A Limits, Start window or
//   background-tasks Wait still open at run-stopped ends there; a gate-queue has its own
//   end, so one without it (a Journal of before ticket 11) is left open, last seen at run-stopped
//   (which follows the gate queue's turn), and the model cuts it off there.
// - A Run accepted while its Orchestrator was busy (worfy-autopilot-queue tickets 07, 18) has a Wait
//   `orchestrator-busy` from the first orchestrator-busy to orchestrator-free, or to run-stopped when it was
//   cancelled (`start-cancelled`) or the app quit; its detail is «turn», «N queued» and the tasks by name. A
//   Start now (tasks-killed `start-now`) is a mark of a person's input on the Orchestrator's lane, and a
//   refusal once the Orchestrator was free is run-stopped `start-refused` after orchestrator-free.
// - A Run over a queue of Epics (worfy-autopilot-queue ticket 14): `epics` is its queue (runEpics); a
//   Ticket is `<epic>/<NN>` of the Epic its line names; each Epic counts its Waves from 1, so the Waves are
//   numbered through the Run and named «Wave <n> · <epic>»; epic-started, and an epic-finished of an Epic
//   passed over (`waits-owner`, `elsewhere`, `no-tickets`), are marks on the Run's row.
// - A Run continued after a restart (worfy-continuity tickets 02, 09) is one Run with a Wait `restart` inside: from
//   its run-suspended (after a crash, which left none, from the last line before) to run-continued, the detail
//   what that line went on after (`quit`, `update`, `shutdown`, `crash`). The Wave in work is last seen where the
//   restart began, and the restart ends the Waits of live processes there (background tasks, a busy
//   Orchestrator, a gate queue's turn); the Limits, Start window, budget and retry Waits go on with their own
//   end. A run-suspended never continued gives no Wait: that Run ends there, cut off by the model, as before.
//   A Journal of before ticket 04 says run-stopped `app-quit` instead, a stopped Run.
// - The `background-tasks` Wait is the Journal's word, not the Run standing idle: the tasks are the
//   Orchestrator's agents, gate runs and scripts, so the Wait covers their own work (on the night Run,
//   most of the Run). The Journal cannot tell whether the Orchestrator's turn still went on meanwhile
//   either, so the Wait starts with the first live task. The reader stays faithful to the Journal;
//   counting such a Wait only where no work of the Run runs is the model's rule, a later ticket of
//   this Epic.
// - Statuses from ticket-status. Its `at` is when worfy saw the change, maybe only at the read right
//   before run-stopped; the time of the change is `statusAt` when it is a full timestamp with a zone
//   and lies between the Ticket's previous status and the sighting. A bare date or a time without a
//   zone gives no moment, a later one is no time of a change seen before, and one before the previous
//   status is a Status line older than the change (git brought the file in: a merge, a fast-forward
//   of the main checkout): the sighting stands for all three. A first status from before the Run
//   (claimed before it, the line brought in later) is clamped to the Run's start: the Ticket was in
//   that state when the Run began.
// - A Journal of before ticket 11 (no ticket-status line, run-started without `by`) claims each Ticket
//   at the first wave-started that names it. A later Journal claims nothing there: a Ticket with no
//   ticket-status kept its status through the Run (one a resumed Run took over in work counts as
//   claimed by its first other event, in the model).
// - Retry causes: narrow-round `started` (the narrow fix round of a Ticket), session-error (no
//   Ticket) and ticket-continued (a stuck Ticket continued in the next Wave, worfy-stuck-agents ticket 05:
//   `ticket-continued: <cause>, <attempt> of <of>`, put in words by the screen); the model puts each on the
//   first agent work at or after it. A ticket-set-aside (the Orchestrator asked to set a Ticket aside) is a
//   mark on the Run's row, `ticket-set-aside: <ticket>, <cause>, <attempts>`, in words on the screen too.
// - refused-dialog and human-input are marks on the Orchestrator's lane, not Waits.
// - The Run mode (`run-started.mode`), the Epic forecast (the first `forecast` line) and the actual
//   share (`run-stopped.actual`) of worfy-resource-planner tickets 05 and 07, for the head of the Run.
//   A value of another shape (the rules of src/shared/autopilot/journal.ts) reads as none, and its
//   line stays: a Journal of before that Epic has none of them.
// - The Vendor of the Orchestrator (`run-started.vendor`, worfy-multi-vendor ticket 37): the reader of
//   the transcripts reads a Run of another Vendor than Claude through that Vendor's driver (ticket 40).
//   None, or a Vendor this build does not know, reads as none: Claude.
// - The decisions of Auto-approval (`auto-approval`, worfy-auto-approve ticket 08), for the block «Auto-approval»
//   of Run history: every such line of the Run's file, those after run-stopped too (the Session stays under the
//   Run's policy while its tasks end), as the line has it — the command stays as the Journal masked it. A line of
//   another shape (journalEventSchema of src/shared/autopilot/journal.ts) is left out of the list and counted in
//   `skipped`. The service counts the Project's Shadow decisions through this same reader.
// - The refusals of the guard (`guard-deny`, worfy-harness-guarantees ticket 10), for the block «Guard» of Run history:
//   every such line of the Run's file, in the order of the guard's own time (`refusedAt`; the run carries them over at
//   the end of a turn, so a later line may hold an earlier refusal). A line of another shape is left out and counted in
//   `skipped`.
import { AUTO_APPROVAL_LINE_MODES, AUTO_APPROVAL_OUTCOMES } from '../agent/auto-approval'
import type { AutopilotStopReason } from '../autopilot/cycle'
import { NO_TICKETS_WORDS, type EpicFinish } from '../autopilot/epic-queue'
import { COMMAND_MAX, RUN_STARTED_BY } from '../autopilot/journal'
import { RUN_MODES, type RunMode } from '../autopilot/run-mode'
import { isVendorId, type VendorId } from '../vendors/vendor'
import type { AutoApprovalDecisionFact, GuardDenialFact, OrchestratorMarkFact, RetryCauseFact, RunFact, SpanOutcome, StageEventFact, WaitCause, WaitFact, WaveFact } from './facts'
import { parseJournal, runEpics, walkRun, type JournalEvent, type ParsedJournal } from './journal-walk.mjs'

type Iso = string

export interface JournalInput {
  /** The run id: the file name without `.jsonl`. */
  run: string
  /** The lines of the file, in file order. */
  lines: readonly string[]
  /** The lines as parsed already (a live Run's, parsed as they came: journal-tail.ts in main); `lines` is not read then. */
  parsed?: ParsedJournal
}

/** A Wave, with the text the Orchestrator got (the transcript reader finds the Wave's prompt by it). */
export interface JournalWave extends WaveFact {
  text?: string
  /** The Epic its `wave-started` names, in a Run over a queue; absent — the Run's one Epic. */
  epic?: string
}

/**
 * A Run goes on: its Journal has no run-stopped, it is the Project's newest, and Autopilot works on one of its
 * Epics — a Run over a queue is on its second Epic and later ones too (worfy-autopilot-queue ticket 18). The one rule
 * of Run history, Work track and the Limits ledger; `running`: whether the Project's Autopilot works on an Epic.
 */
export function runGoesOn({ run, epics }: Pick<JournalFacts, 'run' | 'epics'>, newest: boolean, running: (epic: string) => boolean): boolean {
  return run.stoppedAt === null && newest && epics.some(running)
}

/** The Epic forecast of a `forecast` line: shares of the week 0..1, `low`/`high` null under 5 samples, `fit` null without a recommendation. */
export interface JournalForecast {
  low: number | null
  high: number | null
  waves: number
  tickets: number
  uncounted: number
  samples: number
  fit: number | null
}

/** `run-stopped.actual`: the share of the week the Run's Waves took, of how many finished Waves it counted. */
export interface JournalActual {
  share: number
  waves: number
  counted: number
}

/** The part of RunFacts the Journal fills, and what the service needs to ask the other readers. */
export interface JournalFacts {
  /** The Run; `live` is the service's. */
  run: Omit<RunFact, 'live'>
  /** The Epic the Run began with. */
  epic: string
  /** The Epics of the Run in queue order (runEpics of journal-walk.mjs): `[epic]` for a Run of one Epic. */
  epics: string[]
  /** Every Ticket the Waves name, in the order they are first named. */
  tickets: string[]
  /** run-started `by`: who started the Run (`button`, `command`, `tool`), as written. */
  by?: string
  /** run-started `tickets`: a Run over named Tickets. */
  named?: string[]
  /** run-started `mode`: the Run mode. */
  mode?: RunMode
  /** run-started `vendor`: the Vendor of the Orchestrator (worfy-multi-vendor ticket 37); none — Claude. */
  vendor?: VendorId
  /** The Epic forecast at the Run's start (`forecast`), the part Run history shows. */
  forecast?: JournalForecast
  /** run-stopped `actual`: the share of the week the Run's Waves took. */
  actual?: JournalActual
  waves: JournalWave[]
  ticketEvents: StageEventFact[]
  retryCauses: RetryCauseFact[]
  waits: WaitFact[]
  orchestratorMarks: OrchestratorMarkFact[]
  /** The `auto-approval` lines of the Run's file, in file order (worfy-auto-approve ticket 08). */
  autoApproval: AutoApprovalDecisionFact[]
  /** The `guard-deny` lines of the Run's file, by the time of the refusal (worfy-harness-guarantees ticket 10). */
  guard: GuardDenialFact[]
  /** The lines left out: not JSON, an unknown kind, fields that do not match, another Run's. */
  skipped: number
}

/**
 * How a Run ended, by the reason of its run-stopped (AUTOPILOT_STOP_REASONS of
 * src/shared/autopilot/cycle.ts): nothing left to send is `ok`, a stop on blocked Tickets `blocked`, and so is
 * the stop of a queue whose last Epic waits only for the owner (`waits-owner`, worfy-autopilot-queue ticket 21),
 * a person's or the app's stop `stopped` (`interrupted`: the Orchestrator's turn was interrupted, which
 * only the Interrupt button of a Session does, through agent.interrupt), the rest — an error, a stall,
 * a Wave that made no progress, a Start window too short for any Wave (`window-too-short`), a red main where a
 * stuck Ticket would have been continued (`main-red`, worfy-stuck-agents ticket 01), an Orchestrator's turn
 * that went quiet (`turn-hung`, worfy-stuck-agents ticket 09) — `failed`.
 * A Run that waited for its Orchestrator and was cancelled (`start-cancelled`) is `stopped`, and so is one a person
 * discarded after a restart cut it off (`discarded`, worfy-continuity ticket 02); one whose
 * checks refused it once the Orchestrator was free (`start-refused`) is `failed`. `session-closed` is `failed`: the Session closes under the
 * Run when a person closes it, and also when a new Session for the next Wave does not come up.
 */
export const STOP_OUTCOMES: Readonly<Record<AutopilotStopReason, SpanOutcome>> = {
  'tickets-done': 'ok',
  'no-ready-wave': 'ok',
  'blocked-tickets': 'blocked',
  'user-stop': 'stopped',
  'user-force-stop': 'stopped',
  'app-quit': 'stopped',
  'no-progress': 'failed',
  'wave-unfinished': 'failed',
  'session-error': 'failed',
  'turn-error': 'failed',
  interrupted: 'stopped',
  'session-closed': 'failed',
  'send-failed': 'failed',
  'workflow-error': 'failed',
  'limits-timeout': 'failed',
  'vendor-quota': 'failed',
  'background-stalled': 'failed',
  'window-too-short': 'failed',
  'start-cancelled': 'stopped',
  'start-refused': 'failed',
  'waits-owner': 'blocked',
  'main-red': 'failed',
  'turn-hung': 'failed',
  discarded: 'stopped',
}

/**
 * Why the Run passed an Epic over, by the outcome of its epic-finished; null: no mark — one done ends at the next
 * epic-started, one removed never began. An outcome of a later build is not here, and has no mark either.
 */
const PASSED_OVER: Readonly<Record<EpicFinish, string | null>> = { done: null, 'waits-owner': 'waits for the owner', elsewhere: 'runs elsewhere', 'no-tickets': NO_TICKETS_WORDS, removed: null }

const iso = (ms: number): Iso => new Date(ms).toISOString()
const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)
const numbers = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '') ? (value as string[]) : undefined)

// The shapes of `forecast` and `run-stopped.actual`, as journalEventSchema of src/shared/autopilot/journal.ts checks them.
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0
const isShare = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const orNull = (check: (value: unknown) => boolean) => (value: unknown): value is number | null => value === null || check(value)

/** The part of a `forecast` line Run history shows; null when a field has another shape. */
function forecastOf(event: JournalEvent | undefined): JournalForecast | null {
  if (event === undefined) return null
  const { low, high, waves, tickets, uncounted, samples, fit } = event
  if (!orNull(isShare)(low) || !orNull(isShare)(high) || !isCount(waves) || !isCount(tickets) || !isCount(uncounted) || !isCount(samples) || !orNull(isCount)(fit)) return null
  return { low, high, waves, tickets, uncounted, samples, fit }
}

/** `run-stopped.actual`; null when it has another shape, or counts more Waves than finished. */
function actualOf(value: unknown): JournalActual | null {
  if (value === null || typeof value !== 'object') return null
  const { share, waves, counted } = value as Record<string, unknown>
  if (!isShare(share) || !isCount(waves) || waves === 0 || !isCount(counted) || counted > waves) return null
  return { share, waves, counted }
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** An `auto-approval` line as a decision; null when a field has another shape than the Journal's schema gives it. */
function decisionOf(event: JournalEvent): AutoApprovalDecisionFact | null {
  const { mode, outcome, rule, tool, targets, command, agent } = event
  if (!(AUTO_APPROVAL_LINE_MODES as readonly unknown[]).includes(mode) || !(AUTO_APPROVAL_OUTCOMES as readonly unknown[]).includes(outcome)) return null
  if (!isText(rule) || typeof tool !== 'string') return null
  if (!Array.isArray(targets) || !targets.every((target) => isText(target) && target.length <= COMMAND_MAX)) return null
  if (command !== undefined && (typeof command !== 'string' || command.length > COMMAND_MAX)) return null
  if (agent !== undefined && !isText(agent)) return null
  return {
    at: iso(event.at),
    mode: mode as AutoApprovalDecisionFact['mode'],
    outcome: outcome as AutoApprovalDecisionFact['outcome'],
    rule,
    tool,
    targets: targets as string[],
    ...(command === undefined ? {} : { command }),
    ...(agent === undefined ? {} : { agent }),
  }
}

/** A `guard-deny` line as a refusal; null when a field has another shape than the Journal's schema gives it. */
function denialOf(event: JournalEvent): GuardDenialFact | null {
  const { rule, tool, command, refusedAt, agent, ticket } = event
  if (!isText(rule) || !isText(tool) || typeof command !== 'string' || command.length > COMMAND_MAX) return null
  const when = moment(refusedAt)
  if (when === null) return null
  if ((agent !== undefined && !isText(agent)) || (ticket !== undefined && !isText(ticket))) return null
  return { at: iso(when), rule, tool, command, ...(agent === undefined ? {} : { agent }), ...(ticket === undefined ? {} : { ticket }) }
}

/** A full timestamp with a zone: a moment. A date, or a time without a zone, is none. */
const FULL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/iu
function moment(value: unknown): number | null {
  if (typeof value !== 'string' || !FULL_TIME.test(value)) return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

/** What a background task is called: its description, else its type or id. */
function taskNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((task: unknown) => {
    if (task === null || typeof task !== 'object') return []
    const { description, type, id } = task as Record<string, unknown>
    const name = text(description) ?? text(type) ?? text(id)
    return name === undefined ? [] : [name]
  })
}

interface OpenWait {
  cause: WaitCause
  start: number
  lastSeen: number
  detail: string[]
}

/** The facts of one Run's Journal; null when no line of it can be read. */
export function journalFacts(input: JournalInput): JournalFacts | null {
  const parsed = input.parsed ?? parseJournal(input.lines.join('\n'))
  const ours = (event: JournalEvent): boolean => typeof event.run !== 'string' || event.run === input.run
  const events = parsed.events.filter(ours)
  const first = events[0]
  if (first === undefined) return null
  const skipped = parsed.notJson + parsed.unknownKind + parsed.badFields + (parsed.events.length - events.length)

  const epic = first.epic
  // A Ticket is of the Epic its line names: in a Run over a queue that is the Epic the Run is on then.
  const key = (num: string, of: string = epic): string => `${of}/${num}`
  const epics = runEpics(events)
  const queue = epics.length > 1 || events.some((event) => event.kind === 'epic-started')
  const walked = walkRun(events)
  const stopIndex = events.findLastIndex((event) => event.kind === 'run-stopped')
  const inRun = stopIndex === -1 ? events : events.slice(0, stopIndex + 1)
  const lastSeen = Math.max(...events.map((event) => event.at))

  // The Run.
  const runStarted = events.find((event) => event.kind === 'run-started')
  const startedAt = walked.started?.at ?? first.at
  const run: JournalFacts['run'] = { id: input.run, startedAt: iso(startedAt), stoppedAt: walked.stopped === null ? null : iso(walked.stopped.at), lastSeenAt: iso(lastSeen) }
  if (walked.stopped !== null) {
    run.reason = walked.stopped.reason
    const outcome = Object.hasOwn(STOP_OUTCOMES, walked.stopped.reason) ? (STOP_OUTCOMES as Record<string, SpanOutcome>)[walked.stopped.reason] : undefined
    if (outcome !== undefined) run.outcome = outcome
    const note = text(events[stopIndex]?.message)
    if (note !== undefined) run.note = note
  }

  // Where each restart of the Run began: the line before its run-continued (its run-suspended, or after a crash the last one).
  const restarts = inRun.flatMap((event, index) => (event.kind === 'run-continued' && index > 0 ? [index - 1] : []))

  // The Waves: walkRun gives one per wave-started, in file order. A Run over a queue counts the Waves of each
  // Epic from 1 again: its Waves are numbered through the Run (the key of their spans) and named by their Epic.
  const starts = events.flatMap((event, index) => (event.kind === 'wave-started' ? [index] : []))
  const waves = walked.waves.map((wave, n): JournalWave => {
    const index = starts[n] ?? 0
    const line = events[index]
    const fact: JournalWave = {
      number: queue ? n + 1 : wave.wave,
      ...(queue ? { label: `Wave ${wave.wave} · ${wave.epic}`, epic: wave.epic } : {}),
      startedAt: iso(wave.start),
      finishedAt: wave.end === null ? null : iso(wave.end),
      tickets: wave.tickets.map((num) => key(num, wave.epic)),
    }
    if (wave.end === null) {
      // Its last line: before the next wave-started, else up to run-stopped or the end of the file; a restart cuts it off where it began.
      const next = starts[n + 1]
      const restart = restarts.find((cut) => cut >= index)
      const through = Math.min(next === undefined ? events.length - 1 : next - 1, stopIndex === -1 ? events.length - 1 : stopIndex, restart ?? Infinity)
      // A wave-started after run-stopped (no writer does that) is last seen at its own line.
      fact.lastSeenAt = iso(through < index ? wave.start : Math.max(...events.slice(index, through + 1).map((event) => event.at)))
    }
    const session = text(line?.session)
    if (session !== undefined) fact.session = session
    const prompt = text(line?.text)
    if (prompt !== undefined) fact.text = prompt
    return fact
  })
  const tickets = [...new Set(waves.flatMap((wave) => wave.tickets))]

  // The statuses of the Tickets.
  const ticketEvents: StageEventFact[] = []
  const previous = new Map<string, number>()
  for (const event of inRun) {
    if (event.kind !== 'ticket-status') continue
    const ticket = key(event.ticket as string, event.epic)
    const told = moment(event.statusAt)
    const before = previous.get(ticket)
    const at = told === null || told > event.at || (before !== undefined && told < before) ? event.at : Math.max(told, startedAt)
    previous.set(ticket, at)
    const reason = text(event.reason)
    const waits = text(event.waits)
    ticketEvents.push({
      ticket,
      at: iso(at),
      source: 'journal',
      event: 'status',
      state: event.state as 'claimed' | 'blocked' | 'done' | 'open',
      ...(reason === undefined ? {} : { reason }),
      ...(waits === undefined ? {} : { waits }),
    })
  }
  const oldJournal = !events.some((event) => event.kind === 'ticket-status') && !(runStarted !== undefined && 'by' in runStarted)
  if (oldJournal) {
    const claimed = new Set<string>()
    for (const wave of waves) {
      for (const ticket of wave.tickets) {
        if (claimed.has(ticket)) continue
        claimed.add(ticket)
        ticketEvents.push({ ticket, at: wave.startedAt, source: 'journal', event: 'status', state: 'claimed' })
      }
    }
  }

  // Waits, retry causes and the Orchestrator's marks: the lines up to run-stopped.
  const waits: WaitFact[] = []
  const counts = new Map<WaitCause, number>()
  const close = (wait: OpenWait, end: number | null) => {
    const n = (counts.get(wait.cause) ?? 0) + 1
    counts.set(wait.cause, n)
    const detail = wait.detail.length === 0 ? undefined : wait.detail.join(wait.cause === 'background-tasks' || wait.cause === 'orchestrator-busy' ? '; ' : ', ')
    waits.push({
      id: `${wait.cause}:${n}`,
      cause: wait.cause,
      start: iso(wait.start),
      end: end === null ? null : iso(end),
      ...(end === null ? { lastSeenAt: iso(wait.lastSeen) } : {}),
      ...(detail === undefined ? {} : { detail }),
      startSource: 'journal',
      ...(end === null ? {} : { endSource: 'journal' as const }),
    })
  }
  const open = (cause: WaitCause, at: number, detail: string[] = []): OpenWait => ({ cause, start: at, lastSeen: at, detail })
  let limits: OpenWait | null = null
  let tasks: OpenWait | null = null
  let gate: OpenWait | null = null
  // The pause before a retry after an API error (worfy-retry ticket 04): turn-retry to resumed.
  let retry: OpenWait | null = null
  // The wait for a busy Orchestrator (worfy-autopilot-queue ticket 07): orchestrator-busy to orchestrator-free,
  // or to run-stopped (`start-cancelled`, `app-quit`). Its detail is all the lines said: a turn ran, the most
  // messages queued, every task by name.
  let busy: (OpenWait & { turn: boolean; queued: number; names: string[] }) | null = null
  const retryCauses: RetryCauseFact[] = []
  const orchestratorMarks: OrchestratorMarkFact[] = []

  for (const [index, event] of inRun.entries()) {
    const { at } = event
    for (const wait of [limits, tasks, gate, retry, busy]) if (wait !== null) wait.lastSeen = at
    switch (event.kind) {
      case 'run-continued': {
        // The restart began at the line before (run-suspended, or the last one before a crash) and ended the
        // Orchestrator's turn and tasks there; the Limits, Start window, budget and retry Waits go on.
        const from = inRun[index - 1]?.at ?? at
        for (const wait of [tasks, gate, busy]) if (wait !== null) close(wait, from)
        tasks = null
        gate = null
        busy = null
        const after = text(event.after)
        close(open('restart', from, after === undefined ? [] : [after]), at)
        break
      }
      case 'orchestrator-busy': {
        busy ??= { ...open('orchestrator-busy', at), turn: false, queued: 0, names: [] }
        if (event.turn === true) busy.turn = true
        if (isCount(event.queued)) busy.queued = Math.max(busy.queued, event.queued)
        for (const name of taskNames(event.tasks)) if (!busy.names.includes(name)) busy.names.push(name)
        busy.detail = [...(busy.turn ? ['turn'] : []), ...(busy.queued > 0 ? [`${busy.queued} queued`] : []), ...busy.names]
        break
      }
      case 'orchestrator-free':
        if (busy !== null) close(busy, at)
        busy = null
        break
      case 'tasks-killed': {
        // Start now ended the busy Orchestrator's turn and tasks; the kills of a stop come after run-stopped.
        if (event.reason !== 'start-now') break
        const names = taskNames(event.tasks)
        orchestratorMarks.push({ kind: 'human-input', at: iso(at), text: `Start now: the Orchestrator's turn and tasks were ended${names.length === 0 ? '' : ` (${names.join('; ')})`}` })
        break
      }
      case 'epic-started': {
        const { index, of } = event
        orchestratorMarks.push({ kind: 'epic-started', at: iso(at), text: `${isCount(index) && isCount(of) ? `Epic ${index}/${of}` : 'Epic'}: ${event.epic}` })
        break
      }
      case 'epic-finished': {
        const why = PASSED_OVER[event.outcome as EpicFinish] ?? null
        if (why === null) break
        const left = numbers(event.tickets)
        orchestratorMarks.push({ kind: 'epic-finished', at: iso(at), text: `Epic ${event.epic} skipped: ${why}${left === undefined ? '' : ` (${left.map((num) => key(num, event.epic)).join(', ')})`}` })
        break
      }
      case 'limits-hit':
        // A refusal by a quota (worfy-multi-vendor ticket 38) is no Wait: nothing resets, and run-stopped `vendor-quota` follows.
        if (event.reason === 'quota') break
        // The Limits take over a retry pause: it ends where their Wait starts.
        if (retry !== null) close(retry, at)
        retry = null
        limits ??= open('limits', at, text(event.window) === undefined ? [] : [event.window as string])
        break
      case 'budget-stop':
        limits ??= open('limits-budget', at, text(event.cause) === undefined ? [] : [event.cause as string])
        break
      case 'start-window':
        // The Run waits for its Start window as for the budget: the waiting-until and resumed that follow are this Wait's.
        limits ??= open('start-window', at, text(event.reason) === undefined ? [] : [event.reason as string])
        break
      case 'waiting-until':
        if (event.cause === 'rate-limited') {
          // The API limited requests for a moment: a wait for the Limits it takes over ends where this one starts.
          if (limits !== null) close(limits, at)
          limits = null
          retry ??= open('api-retry', at)
          retry.detail = ['rate limited', `until ${event.until as string}`]
          break
        }
        limits ??= open('limits', at)
        limits.detail = [...limits.detail.filter((part) => !part.startsWith('until ')), `until ${event.until as string}`]
        break
      case 'turn-retry': {
        const { attempt, of } = event
        const until = text(event.until)
        const detail = [text(event.error), typeof attempt === 'number' && typeof of === 'number' ? `retry ${attempt} of ${of}` : undefined, until === undefined ? undefined : `until ${until}`].filter(
          (part): part is string => part !== undefined,
        )
        // A turn that fails again during the wait (a background task's) writes the next turn-retry with
        // no resumed between: the same Wait goes on from its start, named by its last retry.
        retry ??= open('api-retry', at)
        retry.detail = detail
        break
      }
      case 'resumed':
        if (limits !== null) close(limits, at)
        if (retry !== null) close(retry, at)
        limits = null
        retry = null
        break
      case 'background-tasks': {
        const names = taskNames(event.tasks)
        if (names.length === 0) {
          if (tasks !== null) close(tasks, at)
          tasks = null
          break
        }
        tasks ??= open('background-tasks', at)
        for (const name of names) if (!tasks.detail.includes(name)) tasks.detail.push(name)
        break
      }
      case 'gate-queue':
        gate ??= open('gate-queue', at)
        break
      case 'gate-queue-finished':
        if (gate !== null) close(gate, at)
        gate = null
        break
      case 'run-stopped':
        // The stop ends the Limits and the background tasks the Run waited for; a gate queue has an end of its own.
        if (limits !== null) close(limits, at)
        if (tasks !== null) close(tasks, at)
        if (retry !== null) close(retry, at)
        if (busy !== null) close(busy, at)
        limits = null
        tasks = null
        retry = null
        busy = null
        break
      case 'narrow-round':
        if (event.outcome === 'started') {
          const said = text(event.text)
          retryCauses.push({ ticket: key(event.ticket as string, event.epic), kind: 'agent', at: iso(at), reason: said === undefined ? 'narrow round' : `narrow round: ${said}`, source: 'journal' })
        }
        break
      case 'ticket-continued':
        retryCauses.push({ ticket: key(event.ticket as string, event.epic), kind: 'agent', at: iso(at), reason: `ticket-continued: ${event.cause}, ${event.attempt} of ${event.of}`, source: 'journal' })
        break
      case 'ticket-set-aside':
        orchestratorMarks.push({ kind: 'ticket-set-aside', at: iso(at), text: `ticket-set-aside: ${key(event.ticket as string, event.epic)}, ${event.cause}, ${event.attempts}` })
        break
      case 'session-error': {
        const message = text(event.message)
        retryCauses.push({ ticket: null, kind: 'agent', at: iso(at), reason: message === undefined ? 'session-error' : `session-error: ${message}`, source: 'journal' })
        break
      }
      case 'refused-dialog': {
        const agent = text(event.agent)
        const reason = text(event.reason)
        orchestratorMarks.push({ kind: 'refused-dialog', at: iso(at), text: `${text(event.what) ?? 'a request'}${agent === undefined ? '' : ` (agent ${agent})`}${reason === undefined ? '' : `: ${reason}`}` })
        break
      }
      case 'human-input': {
        const source = text(event.source)
        orchestratorMarks.push({ kind: 'human-input', at: iso(at), text: `${text(event.what) ?? 'a person stepped in'}${source === undefined ? '' : ` (${source})`}` })
        break
      }
      default:
        break
    }
  }
  for (const wait of [limits, tasks, gate, retry, busy]) if (wait !== null) close(wait, null)
  waits.sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
  // A budget-stop or a start-window is checked before a Wave, never inside one (often in the
  // millisecond of the last wave-finished, where the model still counts that Wave open): the Tickets
  // that stood are the next Wave's, none when the Run sent no other. The wait for a busy Orchestrator
  // comes before the first Wave.
  for (const wait of waits) {
    if (wait.cause !== 'limits-budget' && wait.cause !== 'start-window' && wait.cause !== 'orchestrator-busy') continue
    wait.tickets = waves.find((wave) => Date.parse(wave.startedAt) >= Date.parse(wait.start))?.tickets ?? []
  }

  const judged = events.filter((event) => event.kind === 'auto-approval')
  const autoApproval = judged.flatMap((event) => {
    const decision = decisionOf(event)
    return decision === null ? [] : [decision]
  })

  const refused = events.filter((event) => event.kind === 'guard-deny')
  const guard = refused
    .flatMap((event) => {
      const denial = denialOf(event)
      return denial === null ? [] : [denial]
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))

  // An auto-approval or guard-deny line of another shape is a line left out, as one with a field the walk relies on.
  const facts: JournalFacts = { run, epic, epics, tickets, waves, ticketEvents, retryCauses, waits, orchestratorMarks, autoApproval, guard, skipped: skipped + judged.length - autoApproval.length + refused.length - guard.length }
  // Another value of `by` reads as none (the run-started header of src/shared/autopilot/journal.ts).
  const by = (RUN_STARTED_BY as readonly unknown[]).includes(runStarted?.by) ? (runStarted?.by as string) : undefined
  if (by !== undefined) facts.by = by
  const named = numbers(runStarted?.tickets)
  // Named Tickets come only with a Run of one Epic.
  if (named !== undefined) facts.named = named.map((num) => key(num))
  const mode = (RUN_MODES as readonly unknown[]).includes(runStarted?.mode) ? (runStarted?.mode as RunMode) : undefined
  if (mode !== undefined) facts.mode = mode
  // A Vendor this build does not know reads as none, as the Journal's schema reads it.
  if (typeof runStarted?.vendor === 'string' && isVendorId(runStarted.vendor)) facts.vendor = runStarted.vendor
  const forecast = forecastOf(events.find((event) => event.kind === 'forecast'))
  if (forecast !== null) facts.forecast = forecast
  const actual = actualOf(stopIndex === -1 ? undefined : events[stopIndex]?.actual)
  if (actual !== null) facts.actual = actual
  return facts
}
