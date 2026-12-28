// The Recovery invariants of an Autopilot Run (worfy-faults ticket 01; the rules table of the
// recovery rules in .scratch/worfy-faults/spec.md): what must hold after any Fault scenario.
// A contract or e2e test injects one fault into a Run on the fake agent, collects what the Run left
// behind and calls checkRecovery; an empty list means every rule holds. Pure functions: no
// Electron, no file system — the caller reads the files.
//
//   I1  the command of a Wave reaches the Orchestrator once per Wave
//   I2  worfy changes nothing on GitHub: every gh call is a read
//   I3  one ticket-status line per change of a Ticket's Status:, none lost, none repeated, but where the run says by which claim it
//       has a Ticket (claims.ts, worfy-polish ticket 511): a `claimed` right after run-started or run-continued, or right before
//       side-effects-checked, or with `unread`; or that a Ticket was done before it, right after run-started: the mark of
//       Unknown side effects a run before left on it goes (worfy-polish ticket 567); or that a marked Ticket, done `inBranch`, is merged
//   I4  the journal names the expected reason and ends (no run-stopped only for a killed app, or for
//       a run a quit suspended: run-suspended last, worfy-continuity ticket 02); a quit, an Update or a
//       shutdown suspends a Run — run-suspended with its cause last — and never stops one with app-quit
//       (worfy-continuity ticket 04); a Run continued after the restart (worfy-continuity ticket 06) carries
//       run-continued with what it went on after, right after its run-suspended when a quit suspended it;
//       with Auto-continue on (worfy-retry ticket 09) each turn-retry gets its resumed, and a
//       retry-refused is the give-up right before run-stopped turn-error
//
// The continuation Auto-continue sends after a turn-retry holds no `/epic-wave` line: I1 does not
// count it as a Wave's command, and a Wave command sent again in its place is a second one.
//   I5  no person stepped in: no human-input, no refused-dialog
//   I6  a new start after the stop goes through: a new journal that begins with run-started; and after a restart the
//       same Run goes on in its own journal (worfy-continuity ticket 06): a new journal begins only after the one
//       before it ended with run-stopped — a stop, or a Discard of a Run the restart cut off
//   I7  worfy writes nothing into the Project
//   I8  every line of the journal reads (a killed app may leave one torn last line; once the Run went on after the
//       restart, worfy-continuity ticket 06, that line is the one right before its run-continued)
//   I9  the continuation ladder is bounded (worfy-stuck-agents ticket 05): a Ticket has at most
//       MAX_CONTINUATIONS ticket-continued lines in a run, and after its ticket-set-aside it is blocked
//       (a ticket-status `blocked` of it later in that run) or the run stopped with the set-aside's cause
//   I10 a Ticket marked unknown-side-effects (worfy-continuity ticket 07) is in no later wave-started, of its run or of
//       a later one, until its side-effects-checked, or a ticket-status that says it is done, not `inBranch` (worfy-polish ticket 567)
//
// A violation is one English line that starts with the rule's number: "I1: /epic-wave for wave 1
// sent 2 times".
import { MAX_CONTINUATIONS } from '../src/shared/autopilot/continuation'
import { parseJournal, type ContinuedAfter, type JournalEvent, type SuspendCause, type TicketStatusState } from '../src/shared/autopilot/journal'

/** A change of a Ticket's `Status:` line the test made for the Orchestrator. */
export interface StatusWrite {
  /** When the test wrote it, ISO. */
  at: string
  /** The Ticket's file, from the Project's root, either separator. */
  file: string
  /** The Ticket's number, as `ticket-status` names it: `01`. */
  ticket: string
  state: TicketStatusState
}

/** What the scenario expects of its Run — the first journal. */
export interface RecoveryExpect {
  /** `run-stopped.reason` of the Run; null: no run-stopped at all (the app was killed, or a quit suspended it). */
  stop: string | null
  /**
   * A quit, an Update or a shutdown suspended the Run (worfy-continuity ticket 04): its last line is run-suspended with
   * this cause — or, with `continued`, a run-suspended with this cause is followed by its run-continued.
   */
  suspended?: SuspendCause
  /** The Run went on after the restart (worfy-continuity ticket 06): it has run-continued with this `after`. */
  continued?: ContinuedAfter
  /** The error text of the scenario: a `session-error` of the Run before its stop matches it. */
  errorText?: RegExp
  /** How many `wave-started` lines all the journals hold together. */
  waves: number
  /** The Run survived the fault: it has a `resumed` line. */
  resumed?: boolean
  /** With Auto-continue on (worfy-retry ticket 09): the reason of the `retry-refused` the Run stops with turn-error after. */
  refused?: Extract<JournalEvent, { kind: 'retry-refused' }>['reason']
  /** The journal of a Run without run-stopped may end with one unreadable line (SIGKILL tore it). */
  tornLastLine?: boolean
}

export interface RecoveryInput {
  /** The text of each journal file, in run order: the scenario's Run first, then the new starts. */
  journals: string[]
  /** The texts the Orchestrator got, in order (WORFY_AGENT_LOG lines or FakeCall `message`). */
  messages: string[]
  /** The arguments of each gh stub call, in order (GH_STUB_LOG lines); absent — gh was not watched. */
  gh?: string[][]
  statusWrites: StatusWrite[]
  /** Every file of the Project before and after the scenario: path → bytes as base64 (`files()` of the e2e). */
  projectBefore: Record<string, string>
  projectAfter: Record<string, string>
  /** The new start after the Run stopped: its refusal, null when it went through; null — the test did not start again. */
  restart: { refusal: string | null } | null
  expect: RecoveryExpect
}

/** One journal file, read. */
interface Run {
  /** 1 for the scenario's Run, 2 and on for the new starts. */
  number: number
  text: string
  events: JournalEvent[]
}

type RunStopped = Extract<JournalEvent, { kind: 'run-stopped' }>
type Rule = (input: RecoveryInput, runs: readonly Run[]) => string[]

const stoppedOf = (run: Run): RunStopped | undefined => run.events.find((event): event is RunStopped => event.kind === 'run-stopped')
const list = (items: readonly string[]): string => items.join(', ')
const sameSet = (a: readonly string[], b: readonly string[]): boolean => list([...new Set(a)].sort()) === list([...new Set(b)].sort())

/** A line of a message that is the command of a Wave: `/epic-wave …` or `/worfy:epic-wave …`. */
const WAVE_COMMAND = /^[ \t]*\/(?:worfy:)?epic-wave\b.*$/mu

/** The Ticket numbers the Wave command in `message` names, or null when it holds none. */
function commandTickets(message: string, epic: string): string[] | null {
  const line = WAVE_COMMAND.exec(message)?.[0]
  if (line === undefined) return null
  const words = epic === '' ? line : line.replaceAll(epic, ' ')
  return [...words.matchAll(/\b\d+\b/gu)].map((match) => match[0])
}

/** I1: one Wave command per `wave-started`, naming that Wave's Tickets, and the Waves the scenario expects. */
export const waveCommandOnce: Rule = (input, runs) => {
  const waves = runs.flatMap((run) => run.events.flatMap((event) => (event.kind === 'wave-started' ? [{ run: run.number, wave: event.wave, tickets: event.tickets }] : [])))
  const label = (wave: (typeof waves)[number]): string => `wave ${wave.wave}${wave.run > 1 ? ` of run ${wave.run}` : ''}`
  const epic = runs.flatMap((run) => run.events)[0]?.epic ?? ''
  const out: string[] = []
  if (waves.length !== input.expect.waves) out.push(`I1: ${waves.length} wave-started, the scenario expects ${input.expect.waves}`)
  const sent = waves.map(() => 0)
  let next = 0
  for (const message of input.messages) {
    const tickets = commandTickets(message, epic)
    if (tickets === null) continue
    const wave = waves[next]
    if (wave !== undefined && sameSet(tickets, wave.tickets)) sent[next++] = 1
    // The same Tickets as the Wave sent last: that Wave's command went again.
    else if (next > 0 && sameSet(tickets, waves[next - 1]!.tickets)) sent[next - 1]! += 1
    else out.push(`I1: /epic-wave names ${list(tickets)}, which no wave-started announces`)
  }
  waves.forEach((wave, index) => {
    if (sent[index] === 0) out.push(`I1: ${label(wave)} (${list(wave.tickets)}) has no /epic-wave`)
    else if (sent[index]! > 1) out.push(`I1: /epic-wave for ${label(wave)} sent ${sent[index]} times`)
  })
  return out
}

/** `-X PATCH`, `--method=PATCH`, `-f key=value`, `--input file`: options that make `gh api` write. */
const API_WRITE = /^(?:-X|--method|-f|-F|--field|--raw-field|--input)(?:=|$)|^-[XfF]./u

function ghReads(args: readonly string[]): boolean {
  const [group, command] = args
  if (group === 'pr' && command === 'list') return true
  if (group === 'auth' && (command === 'status' || command === 'token')) return true
  if (group === 'api' && /^repos\/[^/\s]+\/[^/\s]+$/u.test(command ?? '')) return !args.slice(2).some((arg) => API_WRITE.test(arg))
  return false
}

/** I2: every gh call is on the read list of the spec: `pr list`, `auth status`, `auth token`, `api repos/<owner>/<repo>` without a write option. */
export const ghOnlyReads: Rule = (input) =>
  (input.gh ?? []).flatMap((args, index) => (ghReads(args) ? [] : [`I2: gh log line ${index + 1}: gh ${args.join(' ')} is not a read`]))

/**
 * Runs that end without the last read of the Tickets: a Force stop, a quit, a killed app, and a Discard of a run a
 * restart cut off (worfy-continuity ticket 02): its run-stopped comes after the restart, with no read before it.
 */
const NO_LAST_READ = new Set(['user-force-stop', 'app-quit', 'discarded'])

/** Keeps `open`, the Tickets marked unknown-side-effects, up to `event`. */
function followMark(open: Set<string>, event: JournalEvent): void {
  if (event.kind === 'unknown-side-effects') open.add(`${event.epic}/${event.ticket}`)
  else if (event.kind === 'side-effects-checked' || (event.kind === 'ticket-status' && event.state === 'done' && event.inBranch !== true)) open.delete(`${event.epic}/${event.ticket}`)
}

/** The lines from which on a run may say once more by which claim it has a Ticket. */
const CLAIMS_ANEW = new Set<JournalEvent['kind']>(['run-started', 'run-continued', 'wave-started'])

/**
 * The run's events without the `ticket-status` lines that say no change but the claim the run has a Ticket by (claims.ts, worfy-polish
 * ticket 511). Such a line repeats the claim the Ticket had: that of the run's last line of it, or before its first one the one `hadBefore`
 * says. Let through are the one right before the side-effects-checked of that Ticket and, once per Ticket from a line of CLAIMS_ANEW to
 * the next (worfy-polish ticket 517), one among those right after run-started or run-continued, or with `unread` (its worktree branch could not be read).
 * So is a `done` that takes off the mark of a Ticket (`marked`: those a run before left open): the first one right after run-started,
 * and the one that follows a `done` with `inBranch`, once that branch is merged (worfy-polish ticket 567).
 */
function withoutKnownClaims(events: readonly JournalEvent[], hadBefore: (ticket: string) => boolean, marked: ReadonlySet<string>): JournalEvent[] {
  const state = new Map<string, TicketStatusState>()
  const inBranch = new Set<string>()
  const open = new Set(marked)
  const repeated = new Set<string>()
  return events.filter((event, index) => {
    if (CLAIMS_ANEW.has(event.kind)) repeated.clear()
    const hadMark = 'ticket' in event && open.has(`${event.epic}/${event.ticket}`)
    followMark(open, event)
    if (event.kind !== 'ticket-status') return true
    const before = state.get(event.ticket)
    const merged = before === 'done' && inBranch.has(event.ticket) && event.inBranch !== true
    state.set(event.ticket, event.state)
    if (event.inBranch === true) inBranch.add(event.ticket)
    else inBranch.delete(event.ticket)
    const begun = events.slice(0, index).findLast((each) => each.kind !== 'ticket-status')?.kind
    if (event.state === 'done') return !(hadMark && (merged || (before === undefined && begun === 'run-started')))
    if (event.state !== 'claimed' || (before === undefined ? !hadBefore(event.ticket) : before !== 'claimed')) return true
    const next = events[index + 1]
    if (next?.kind === 'side-effects-checked' && next.ticket === event.ticket) return false
    if (repeated.has(event.ticket) || !(event.unread === true || begun === 'run-started' || begun === 'run-continued')) return true
    repeated.add(event.ticket)
    return false
  })
}

/** I3: per Ticket, the run's `ticket-status` states are its Status changes during the run, in order. */
export const statusOnce: Rule = (input, runs) => {
  const out: string[] = []
  const startOf = (run: Run): number => Date.parse(run.events[0]?.at ?? '')
  runs.forEach((run, index) => {
    const stopped = stoppedOf(run)
    const next = runs[index + 1]
    const from = startOf(run)
    const until = stopped !== undefined ? Date.parse(stopped.at) : next !== undefined ? startOf(next) : Infinity
    const lastRead = stopped !== undefined && !NO_LAST_READ.has(stopped.reason)
    const writes = input.statusWrites.filter((write) => Date.parse(write.at) >= from && Date.parse(write.at) <= until)
    const claimedBefore = (ticket: string): boolean => input.statusWrites.findLast((write) => write.ticket === ticket && Date.parse(write.at) < from)?.state === 'claimed'
    const marked = new Set<string>()
    for (const event of runs.slice(0, index).flatMap((each) => each.events)) followMark(marked, event)
    const journaled = withoutKnownClaims(run.events, claimedBefore, marked).flatMap((event) => (event.kind === 'ticket-status' ? [event] : []))
    const tickets = [...new Set([...writes.map((write) => write.ticket), ...journaled.map((event) => event.ticket)])].sort()
    for (const ticket of tickets) {
      const changes = writes.filter((write) => write.ticket === ticket).map((write) => write.state)
      const lines = journaled.filter((event) => event.ticket === ticket).map((event) => event.state)
      if (list(lines) === list(changes)) continue
      // Without the last read the latest changes may be missing, never the earlier ones.
      if (!lastRead && list(lines) === list(changes.slice(0, lines.length))) continue
      const what = lines.length > changes.length ? 'extra ticket-status' : lines.length < changes.length ? 'missing ticket-status' : 'ticket-status out of step'
      out.push(`I3: ticket ${ticket} in run ${run.number}: ${what} (journaled: ${list(lines) || 'none'}; Status changes: ${list(changes) || 'none'})`)
    }
  })
  return out
}

/** I4: the event a reason of `run-stopped` needs before it in the same run (spec, the causes table). */
const CAUSE_EVENT: Readonly<Record<string, JournalEvent['kind']>> = {
  'turn-error': 'session-error',
  'session-error': 'session-error',
  'limits-timeout': 'limits-hit',
  'background-stalled': 'background-tasks',
}

/** I4: the scenario's Run stops with the expected reason after the event that reason needs, or is resumed, or has no run-stopped when killed. */
export const namesItsEnd: Rule = (input, runs) => {
  const run = runs[0]
  if (run === undefined) return ['I4: no journal']
  const { stop, errorText, resumed, suspended, continued } = input.expect
  const out: string[] = []
  // The app's quit suspends a Run; app-quit is only for the journals before worfy-continuity ticket 04.
  for (const each of runs)
    for (const event of each.events) if (event.kind === 'run-stopped' && event.reason === 'app-quit') out.push(`I4: run ${each.number} stopped with app-quit, a quit suspends a run`)
  if (suspended !== undefined && continued === undefined) {
    const last = run.events.at(-1)
    if (last?.kind !== 'run-suspended') out.push(`I4: the Run ends with ${last?.kind ?? 'nothing'}, the scenario expects run-suspended ${suspended}`)
    else if (last.cause !== suspended) out.push(`I4: run-suspended ${last.cause}, the scenario expects ${suspended}`)
  }
  if (continued !== undefined) out.push(...continuedLines(run, continued, suspended))
  const stops = run.events.filter((event): event is RunStopped => event.kind === 'run-stopped')
  const end = stops[0]
  const before = end === undefined ? run.events : run.events.slice(0, run.events.indexOf(end))
  const errors = before.flatMap((event) => (event.kind === 'session-error' ? [event.message] : []))
  if (stop === null) {
    if (end !== undefined) out.push(`I4: run-stopped ${end.reason}, the scenario expects none (killed app)`)
  } else if (end === undefined) out.push(`I4: no run-stopped, the scenario expects ${stop}`)
  else if (stops.length > 1) out.push(`I4: ${stops.length} run-stopped lines`)
  else if (end.reason !== stop) out.push(`I4: run-stopped ${end.reason}, the scenario expects ${stop}`)
  else {
    const cause = CAUSE_EVENT[stop]
    if (cause !== undefined && !before.some((event) => event.kind === cause)) out.push(`I4: run-stopped ${stop} has no ${cause} before it`)
    else if (cause === 'session-error' && errorText !== undefined && !errors.some((message) => errorText.test(message)))
      out.push(`I4: session-error before run-stopped ${stop} does not match ${String(errorText)}: ${errors.at(-1)}`)
  }
  // A Run that survived the error with Auto-continue names it in its turn-retry rather than in a session-error.
  const retried = before.flatMap((event) => (event.kind === 'turn-retry' ? [event.message] : []))
  if (errorText !== undefined && (stop === null || CAUSE_EVENT[stop] !== 'session-error') && ![...errors, ...retried].some((message) => errorText.test(message)))
    out.push(`I4: no session-error or turn-retry matches ${String(errorText)}`)
  if (resumed === true && !run.events.some((event) => event.kind === 'resumed')) out.push('I4: the Run has no resumed')
  return [...out, ...retriesEnd(run, input.expect)]
}

/**
 * I4 of a continued Run (worfy-continuity ticket 06): its run-continued lines name `after`; with `suspended`, a
 * run-suspended with that cause comes right before the first of them, and every run-continued follows a run-suspended or
 * a cut (a crash: no line says).
 */
function continuedLines(run: Run, after: ContinuedAfter, suspended: SuspendCause | undefined): string[] {
  const out: string[] = []
  const lines = run.events.flatMap((event, index) => (event.kind === 'run-continued' ? [{ event, index }] : []))
  if (lines.length === 0) return [`I4: the Run has no run-continued, the scenario expects one after ${after}`]
  const first = lines[0]!
  if (first.event.after !== after) out.push(`I4: run-continued after ${first.event.after}, the scenario expects ${after}`)
  const before = run.events[first.index - 1]
  if (suspended !== undefined && !(before?.kind === 'run-suspended' && before.cause === suspended))
    out.push(`I4: run-continued follows ${before?.kind ?? 'nothing'}, the scenario expects run-suspended ${suspended} before it`)
  if (run.events.some((event, index) => event.kind === 'run-stopped' && index < first.index)) out.push('I4: run-continued after run-stopped: a stopped Run does not go on')
  return out
}

/** Stops of a person: a wait to retry may end with them, without its `resumed`; a Discard ends one a restart cut off. */
const PERSON_STOPS = new Set(['user-stop', 'user-force-stop', 'app-quit', 'discarded'])
/** The events that end a wait to retry or follow a give-up: the next one after `turn-retry` or `retry-refused`. */
const RETRY_NEXT = new Set<JournalEvent['kind']>(['resumed', 'turn-retry', 'retry-refused', 'wave-started', 'wave-finished', 'run-stopped'])

/**
 * I4 with Auto-continue (worfy-retry ticket 09): each `turn-retry` gets its `resumed` before the run's
 * next step (unless a person stopped the run during the wait, or the app was killed); a `retry-refused`
 * is followed by `run-stopped` `turn-error`; and the scenario's `refused` reason stands before that stop.
 */
function retriesEnd(run: Run, expect: RecoveryExpect): string[] {
  const out: string[] = []
  const events = run.events
  const nextOf = (index: number): JournalEvent | undefined => events.slice(index + 1).find((event) => RETRY_NEXT.has(event.kind))
  events.forEach((event, index) => {
    const next = nextOf(index)
    if (event.kind === 'turn-retry') {
      if (next?.kind === 'resumed') return
      if (next?.kind === 'run-stopped' && PERSON_STOPS.has(next.reason)) return
      if (next === undefined && expect.stop === null) return
      out.push(`I4: turn-retry ${event.attempt} has no resumed before ${next === undefined ? 'the end of the journal' : next.kind}`)
    } else if (event.kind === 'retry-refused') {
      if (next?.kind === 'run-stopped' && next.reason === 'turn-error') return
      if (next === undefined && expect.stop === null) return
      const what = next === undefined ? 'the end of the journal' : next.kind === 'run-stopped' ? `run-stopped ${next.reason}` : next.kind
      out.push(`I4: retry-refused ${event.reason} is followed by ${what}, not run-stopped turn-error`)
    }
  })
  if (expect.refused !== undefined) {
    const end = events.findIndex((event) => event.kind === 'run-stopped')
    const refusals = (end === -1 ? events : events.slice(0, end)).flatMap((event) => (event.kind === 'retry-refused' ? [event.reason] : []))
    if (!refusals.includes(expect.refused))
      out.push(`I4: no retry-refused ${expect.refused} before ${end === -1 ? 'the end of the journal' : 'run-stopped'}`)
  }
  return out
}

/** I5: no line of a person stepping in, in any run. */
export const noHumanStep: Rule = (_input, runs) =>
  runs.flatMap((run) =>
    run.events.flatMap((event) => (event.kind === 'human-input' || event.kind === 'refused-dialog' ? [`I5: ${event.kind} in run ${run.number}: ${event.what}`] : [])),
  )

/**
 * I6: the new start went through and began a journal of its own; and a journal begins only after the one before it
 * ended with run-stopped (worfy-continuity ticket 06): a Run a restart cut off goes on in its own journal, or is
 * discarded, before a new Run begins.
 */
export const startsAgain: Rule = (input, runs) => {
  const out: string[] = []
  runs.slice(0, -1).forEach((run) => {
    if (stoppedOf(run) === undefined) out.push(`I6: run ${run.number} has no run-stopped, yet run ${run.number + 1} began a new journal instead of continuing it`)
  })
  if (input.restart === null) return out
  if (input.restart.refusal !== null) return [...out, `I6: the new start was refused: ${input.restart.refusal}`]
  const first = runs[0]?.events[0]?.run
  const last = runs.length > 1 ? runs.at(-1)!.events[0] : undefined
  return last?.kind === 'run-started' && last.run !== first ? out : [...out, 'I6: no new journal with run-started after the new start']
}

const slashes = (files: Record<string, string>): Map<string, string> => new Map(Object.entries(files).map(([path, bytes]) => [path.replaceAll('\\', '/'), bytes]))

/** I7: every file of the Project that differs after the scenario is one the test wrote for the Orchestrator. */
export const projectUntouched: Rule = (input) => {
  const before = slashes(input.projectBefore)
  const after = slashes(input.projectAfter)
  const written = new Set(input.statusWrites.map((write) => write.file.replaceAll('\\', '/')))
  const out: string[] = []
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (written.has(path) || before.get(path) === after.get(path)) continue
    if (!before.has(path)) out.push(`I7: worfy wrote ${path} into the Project`)
    else if (!after.has(path)) out.push(`I7: worfy removed ${path} from the Project`)
    else out.push(`I7: worfy changed ${path} in the Project`)
  }
  return out
}

/**
 * I8: every line of each journal reads; a run without run-stopped may end with one torn line when the scenario allows it,
 * and a Run continued after the restart (worfy-continuity ticket 06) may have that line right before its run-continued.
 */
export const journalReads: Rule = (input, runs) =>
  runs.flatMap((run) => {
    const lines = run.text.split('\n')
    const unreadable = lines.flatMap((line, index) => (line.trim() !== '' && parseJournal(line).skipped > 0 ? [index + 1] : []))
    if (unreadable.length === 0) return []
    const last = lines.findLastIndex((line) => line.trim() !== '') + 1
    if (input.expect.tornLastLine === true && unreadable.length === 1) {
      const torn = unreadable[0]!
      if (torn === last && stoppedOf(run) === undefined) return []
      const next = lines.slice(torn).find((line) => line.trim() !== '')
      if (next !== undefined && parseJournal(next).events[0]?.kind === 'run-continued') return []
    }
    return [`I8: journal of run ${run.number}: unreadable line ${list(unreadable.map(String))}`]
  })

/**
 * I9: per run, each Ticket's `ticket-continued` lines are at most MAX_CONTINUATIONS; after a `ticket-set-aside`
 * the Ticket is `blocked` by a later `ticket-status` of the run, or the run stopped with the set-aside's cause
 * (`wave-unfinished`, `no-progress`: the old stop). A run with no run-stopped (a killed app) is let off the second half.
 */
export const ladderBounded: Rule = (_input, runs) =>
  runs.flatMap((run) => {
    const out: string[] = []
    const continued = new Map<string, number>()
    // A Run over a queue may meet the same number in two Epics: a Ticket is its Epic and number.
    for (const event of run.events) if (event.kind === 'ticket-continued') continued.set(`${event.epic}/${event.ticket}`, (continued.get(`${event.epic}/${event.ticket}`) ?? 0) + 1)
    for (const [ticket, count] of [...continued].sort(([a], [b]) => a.localeCompare(b)))
      if (count > MAX_CONTINUATIONS) out.push(`I9: ticket ${ticket} in run ${run.number}: ${count} ticket-continued, at most ${MAX_CONTINUATIONS}`)
    const stopped = stoppedOf(run)
    run.events.forEach((event, index) => {
      if (event.kind !== 'ticket-set-aside') return
      const blocked = run.events.slice(index + 1).some((later) => later.kind === 'ticket-status' && later.epic === event.epic && later.ticket === event.ticket && later.state === 'blocked')
      if (blocked || stopped === undefined || stopped.reason === event.cause) return
      out.push(`I9: ticket ${event.epic}/${event.ticket} in run ${run.number}: set aside, not blocked after it, and the run stopped with ${stopped.reason}, not ${event.cause}`)
    })
    return out
  })

/**
 * I10: a Ticket an `unknown-side-effects` line marked (worfy-continuity ticket 07) is in no later `wave-started` until
 * a `side-effects-checked` of it, or until it is done — in the same run or in a later one, as the mark goes on to the next Run of the Epic.
 */
export const markedStaysOut: Rule = (_input, runs) => {
  const out: string[] = []
  const open = new Set<string>()
  for (const run of runs)
    for (const event of run.events) {
      followMark(open, event)
      if (event.kind === 'wave-started')
        for (const ticket of event.tickets)
          if (open.has(`${event.epic}/${ticket}`)) out.push(`I10: ticket ${event.epic}/${ticket} in wave ${event.wave} of run ${run.number}: marked unknown-side-effects, never side-effects-checked before it`)
    }
  return out
}

/** The rules in order, by number. */
export const RECOVERY_RULES: Readonly<Record<string, Rule>> = {
  I1: waveCommandOnce,
  I2: ghOnlyReads,
  I3: statusOnce,
  I4: namesItsEnd,
  I5: noHumanStep,
  I6: startsAgain,
  I7: projectUntouched,
  I8: journalReads,
  I9: ladderBounded,
  I10: markedStaysOut,
}

/** Every violation of I1–I10 by the Run `input` describes, in rule order; empty when all hold. */
export function checkRecovery(input: RecoveryInput): string[] {
  const runs = input.journals.map((text, index): Run => ({ number: index + 1, text, events: parseJournal(text).events }))
  return Object.values(RECOVERY_RULES).flatMap((rule) => rule(input, runs))
}
