// The checkpoint of an Autopilot Run: the state its journal (journal.ts, the format) holds, read back
// (worfy-continuity ticket 02). The journal is the Run's only record that outlives the app, so what a
// restart of the app must know of it is read here, from the lines. One time comes from elsewhere: when worfy
// last marked the Run alive (`aliveAt`, a file beside the journal; worfy-polish ticket 444), since a Run that
// waits writes no line for hours. Pure: the caller reads the files (src/main/autopilot/journal.ts) and gives
// the events and that time.
//
// - The queue: the Epics in order (run-started, queue-changed, epic-started, as runEpics of
//   journal-walk.mjs reads them), those that ended (epic-finished), and the Epic the Run is on: the
//   last epic-started's, else the run-started's. The changes that waited for the end of a Wave: the last
//   queue-edited without a queue-changed after it (worfy-polish ticket 315).
// - The start: the named Tickets, the Run mode, the Vendor (`claude` without one) and Auto-approval
//   (`off` without one), each as run-started says it.
// - The Wave: its number in the Epic the Run is on (0 before the first; an epic-started counts from 0
//   again), and its Tickets still in work — those of a wave-started without its wave-finished, minus
//   the ones a later ticket-status of the Run says `done` or `blocked`.
// - The wait the Run is in: a limits-hit (but a `quota` one, which a stop follows), start-window,
//   budget-stop or turn-retry opens one, with its until; a waiting-until gives the until (a bare
//   one, as before the Start window and the budget, is the Limits'); resumed, a Wave's start or end,
//   a retry-refused and run-stopped close it. A suspension does not: the wait goes on after a
//   restart until its until. `far`: a Limits wait past MAX_WAIT_MS, which only Auto-continue keeps
//   (LimitsWait.far), as its waiting-until says; from its times in a journal before worfy-polish ticket 315.
//   `window`: the window that line names. `rateLimited`: a wait for a passing 429 of the API, not for the Limits, as
//   its `cause` says (worfy-polish ticket 419); its kind is `limits` too, since the Run waits it out the same way.
// - The retry: the last turn-retry's attempt and ceiling since the Wave's start.
// - The ladder of stuck Tickets (worfy-stuck-agents tickets 01, 05): per Ticket of the Run, its
//   ticket-continued lines and whether it was set aside (ticket-set-aside).
// - The Stop a person asked: a run-stopping without a run-continued after it. A Run cut off with one is not to go
//   on: the start of the app ends it (run.ts, readCutOff; worfy-polish ticket 315). `stoppingLeft`: the Tickets that
//   line says nobody works on and nobody took since, for the run-stopped the start writes (worfy-polish tickets 499, 509, 511).
// - The end: run-stopped's reason and Tickets. The Run is cut off when it has no run-stopped: suspended
//   (run-suspended), or the app was killed (the Flight Recorder
//   gives such a Run the outcome `cut-off`, src/shared/flight-recorder/facts.ts). A run-suspended after its
//   run-stopped (a quit during the end of a Force stop, before worfy-polish ticket 315) does not make it one. `cutOff` says so,
//   with what a continuation goes on after: the suspension's cause, or `crash`, and since when: the suspension's
//   line, or after a crash the later of the last line and `aliveAt`. A run-continued after
//   the run-suspended means the Run went on, unless a continue-refused follows it: the Run is cut off since the time
//   and by the cause that line names, not since the refusal (worfy-polish ticket 287).
// - `resumable`: the Tickets the next Run of the Epic takes into its first Wave if still in work
//   (AutopilotState.resumable; ADR-0050, ADR-0091). After a Force stop, a Session in error during a
//   Wave, or a Discard of a cut-off Run (`discarded`), the Tickets its run-stopped names; in a Run over
//   named Tickets, those it was given and does not name (carried); in a Run that sent no Wave in the
//   Epic it stopped on, all it was given. A Run that went on after a restart and stopped before it sent a Wave
//   (`noWaveSince`) leaves the Tickets of its cut-off Wave, whatever ended it, a graceful Stop included: their
//   implementers died with the restart. Its run-stopped names them (worfy-polish ticket 323); a line of a build
//   before that ticket has none and leaves none. So does a Run that stopped while the continuation of a Ticket left
//   claimed had not gone yet (a ticket-continued of `wave-unfinished`), waiting for the Start window or the budget say:
//   the turn of that Ticket is over and nobody works on it (worfy-polish ticket 444). A Run that stopped because main was
//   red leaves the claimed Tickets it was to continue, which its run-stopped names too (worfy-polish ticket 484), also when
//   a Stop clicked while main was read ended it with `user-stop` (worfy-polish ticket 493), and so does a Stop while the Wave
//   with such Tickets waits in the Session's queue (worfy-polish ticket 503). A Stop once the turn of a Wave has begun names no
//   Ticket and leaves none: those still in work are a person's (ADR-0051). What a Run was given is what the Run before it left, when
//   that one was on the same Epic: leftOvers() reads a Project's journals in order for it. A
//   cut-off Run leaves none until it is continued or discarded.
// - `others`: what is left on the Epics the Run is not on (worfy-polish ticket 535): a Run of Epic B takes nothing of what the Runs
//   before left on Epic A, and leaves it as it was for the next Run of A. It is told whose those Tickets are meanwhile: a
//   ticket-status of an Epic the Run is not on, which its start writes (run.ts, readLeft), goes to what is left there. Such an `open`
//   line drops the Ticket, unlike one of the Run's own Epic: it is written only of a branch that was read, and any Run takes the
//   Ticket then. An Epic of the queue the Run has begun takes along what was left on it; once the Run goes on to the next Epic
//   it leaves there its open marks and what a person gave back.
// - `given`: what of it no Wave of this Run could carry yet — all of it before its first Wave on the Epic it is on —
//   so the continuation of a Run a restart cut off before that Wave still takes it along (worfy-polish ticket 333).
//   `carried`: the part a Run over named Tickets does not name; it stays for a later Run of the whole Epic.
//   `held`: the claimed Tickets the last Wave left out because a background task was alive in the Session (its wave-started
//   says so, and the run-stopping and the run-stopped, for one held after that Wave); resumable until a later Wave takes it or it is
//   not the Run's any more (worfy-polish tickets 503, 508, 511).
// - Whose a Ticket is (worfy-polish ticket 511): the ticket-status lines go through the rule of claims.ts, as the statuses the live
//   Run reads do. A Ticket somebody closed, blocked or claimed anew since nobody of the Run worked on it is in none of the lists of
//   Tickets to take or to leave. An `open` line drops none: the branch with its claim may have been unread. `claims`: the claims the
//   Run has its Tickets by, for the next Run and for a continuation, which then tell a claim made while no worfy watched. None of a
//   Ticket whose Wave was cut off with no read after it (a crash, a Force stop): the Wave may have claimed it anew.
// - Unknown side effects (worfy-continuity ticket 07): the marks still open — an unknown-side-effects line, or one the
//   Run before on the same Epic left open (`before.marks`), without a later side-effects-checked of that Ticket or a
//   ticket-status that says it is done, not only in a branch (`inBranch`, worfy-polish ticket 567) — and
//   the Tickets included by Checked, include that no later wave-started carried yet. A marked Ticket is never
//   resumable, whatever run-stopped names; an included one is, once the Run is no longer cut off. `unheld`: the
//   included ones, those of the Run before too while this one still has them to take or to carry, that no background task
//   holds: a person gave them back, and their status is the same since. After a new claim an included Ticket is somebody's
//   (worfy-polish ticket 511).
import { Claims } from './claims'
import type { EpicFinish } from './epic-queue'
import { type ContinuedAfter, type JournalEvent, parseJournal, type RunWaitKind } from './journal'
import type { RunMode } from './run-mode'
import { runEpics } from '../flight-recorder/journal-walk.mjs'
import { MAX_WAIT_MS } from './resume-at'
import type { VendorId } from '../vendors/vendor'

/**
 * The stops whose run-stopped names Tickets the next Run takes along: their implementers died, the Run was discarded, or
 * main was red when they were due for a continuation (worfy-polish ticket 484). The last may end with `user-stop` too, when
 * the Stop was clicked while main was read (worfy-polish ticket 493). A `user-stop` names only Tickets nobody works on
 * (run.ts, cutOffWave); that of a Stop once the turn of a Wave has begun names none. An `interrupted` and a `send-failed` name
 * those of a Wave that never left the Session's queue (leavesQueuedWave); a line of a build before worfy-polish ticket 535 has none.
 */
const RESUMABLE_STOPS: ReadonlySet<string> = new Set(['user-force-stop', 'session-error', 'discarded', 'main-red', 'user-stop', 'interrupted', 'send-failed'])

/** The stops whose run-stopped names the Tickets the Run stopped on: none of its given ones is in work then. */
const STOPPED_ON: ReadonlySet<string> = new Set(['blocked-tickets', 'waits-owner'])

/**
 * Whether a Run that went on after a restart and stops with `reason` before it sent a Wave leaves the Tickets of its
 * cut-off Wave to the next Run (worfy-polish ticket 323), and one that stops before the continuation it asked has gone
 * the Tickets to continue (worfy-polish ticket 444): its run-stopped names them, and `resumable` reads them there.
 */
export const leavesCutOffWave = (reason: string): boolean => !STOPPED_ON.has(reason)

/** Whether a stop with `reason` leaves the Tickets of a Wave that still waited in the Session's queue: nobody works on them (worfy-polish tickets 503, 535). */
export const leavesQueuedWave = (reason: string): boolean => reason === 'user-stop' || reason === 'interrupted' || reason === 'send-failed'

/** A Ticket a person gave back by Checked, include, and its status then as the journal last had it; null: not known, and it is held as any other (run.ts, checkIn). */
export interface UnheldTicket {
  ticket: string
  status: Pick<Extract<JournalEvent, { kind: 'ticket-status' }>, 'state' | 'statusAt' | 'reason' | 'waits'> | null
}

/** What the Runs before left on one Epic: its resumable Tickets, and what the journals know of them. */
export interface LeftOver {
  epic: string
  resumable: readonly string[]
  /** The marks of Unknown side effects still open on that Epic (worfy-continuity ticket 07); absent: none. */
  marks?: readonly { ticket: string; actions: readonly string[] }[]
  /** Of `resumable`, those no background task holds (RunCheckpoint.unheld); absent: none. */
  unheld?: readonly UnheldTicket[]
  /** The claims its journals know (RunCheckpoint.claims), of a Ticket still marked too; absent: none. */
  claims?: readonly KnownClaim[]
}

/** The claim a Ticket is the Run's by, as the journals last had it (claims.ts): another one is somebody's. */
export interface KnownClaim {
  ticket: string
  claim: string
}

export interface RunCheckpoint {
  run: string
  project: string
  /** The Epic the Run began with (run-started). */
  first: string
  /** The Epic the Run is on: the last epic-started's, else the first. */
  epic: string
  /** The Epics of the Run in queue order: `[first]` for a Run of one Epic. */
  epics: string[]
  /** The Epics of the queue that ended, in order, with how. */
  finished: { epic: string; outcome: EpicFinish }[]
  /** The changes of the queue that waited for the end of a Wave and were not made; none: both empty. */
  edits: { add: string[]; remove: string[] }
  /** The named Tickets of a Run over named Tickets; null for a Run over the whole Epic. */
  tickets: string[] | null
  mode: RunMode | null
  vendor: VendorId
  autoApproval: 'off' | 'shadow' | 'on' | 'all'
  /** The number of the last Wave in the Epic the Run is on; 0 before its first. */
  wave: number
  /** The Tickets of that Wave still in work and nobody else's (claims.ts); none once it finished. */
  inWork: string[]
  /**
   * The Run went on after a restart, or asked to continue Tickets left claimed, and has sent no Wave since: `inWork` are
   * the Tickets of the last Wave nobody works on.
   */
  noWaveSince: boolean
  /** The wait the Run is in; null when none. */
  waiting: { kind: RunWaitKind; until: string | null; window?: string; far?: true; rateLimited?: true } | null
  /** The last turn-retry of the Wave: the attempt and the ceiling; null without one. */
  retry: { attempt: number; of: number } | null
  /** Per Ticket of the ladder, in order of its first line: its ticket-continued lines and whether it was set aside. */
  ladder: { epic: string; ticket: string; continued: number; setAside: boolean }[]
  /** The Stop a person asked, by the reason its run-stopped is to say; null when none, or when the Run went on since. */
  stopping: string | null
  /** The Tickets the line of that Stop leaves to the next Run and nobody closed or claimed anew since: none may be left. Null when the line names no list, as in a journal from before worfy-polish ticket 499. */
  stoppingLeft: string[] | null
  /** The Run's run-stopped; null without one. */
  stopped: { reason: string; tickets: string[]; at: string } | null
  /**
   * The Run is cut off by a restart: what a continuation goes on after, and the last time the Run is known to have been
   * alive — that of its last line, or after a crash of a later mark (`aliveAt`); a refused continuation changes neither.
   */
  cutOff: { after: ContinuedAfter; at: string } | null
  /**
   * The marks of Unknown side effects still open (worfy-continuity ticket 07): the Tickets left to a person, each with
   * worfy's summary of its calls without a result, in order of their lines (the Run before's first).
   */
  unknownSideEffects: { epic: string; ticket: string; actions: string[] }[]
  /** The Tickets given back by Checked, include that no later Wave carried yet, in order of their lines. */
  included: { epic: string; ticket: string }[]
  /** Of `included`, `given` and `carried`, on the Epic the Run is on, those a person gave back with no other status since (worfy-polish ticket 508). */
  unheld: UnheldTicket[]
  /** The Tickets the Runs before left on the Epic the Run is on (`before`) while it has sent no Wave there; none after that. */
  given: string[]
  /** Of the Tickets the Run before left, those a Run over named Tickets does not name: it leaves them to the next Run. */
  carried: string[]
  /** The Tickets the last Wave did not take along for a live background task (`held` of its wave-started, or of the run-stopping or run-stopped), the Run's still (claims.ts). */
  held: string[]
  /** The Tickets the next Run of the Epic takes along, in number order. */
  resumable: string[]
  /** What is left on every other Epic, by the Runs before or by this one, for the next Run of that Epic (worfy-polish ticket 535). */
  others: LeftOver[]
  /** By which claim the Run has the Tickets of its Epic, where the journals say it (worfy-polish ticket 511). */
  claims: KnownClaim[]
  /** The lines of the file that did not read (journal.ts, Reading): a torn last line, a kind of a later build. */
  skipped: number
}

/** What the lines say of one Epic: what the Runs before left on it, and whose its Tickets are, by the same rule as in the live Run (claims.ts, worfy-polish ticket 511). */
class EpicPart {
  readonly claims = new Claims()
  /** By Ticket: its last status, and those given back with no other since, whether or not the Run still has them. */
  private readonly statuses = new Map<string, UnheldTicket['status']>()
  private readonly unheld: Map<string, UnheldTicket>
  private readonly seen = new Set<string>()
  /** Those a line shows open again while the Run is on another Epic: any Run takes them. */
  private readonly free = new Set<string>()

  constructor(private readonly before: LeftOver | undefined) {
    this.unheld = new Map((before?.unheld ?? []).map((each) => [each.ticket, each]))
    for (const { ticket, claim } of before?.claims ?? []) this.claims.know(this.numOf(ticket), claim)
  }

  private numOf(ticket: string): number {
    this.seen.add(ticket)
    return Number(ticket)
  }

  /** A `ticket-status` line; `on`: the Run is on this Epic, so an `open` one says nothing of the claim. */
  read(line: Extract<JournalEvent, { kind: 'ticket-status' }>, on: boolean): void {
    const { ticket, state, statusAt, reason, waits } = line
    this.claims.read(this.numOf(ticket), line, line.unread === true || (state === 'open' && on))
    this.unheld.delete(ticket)
    this.statuses.set(ticket, { state, statusAt, reason, waits })
    if (state !== 'open') this.free.delete(ticket)
    else if (!on) this.free.add(ticket)
  }

  work(tickets: readonly string[]): void {
    this.claims.work(tickets.map((ticket) => this.numOf(ticket)))
  }

  /** A person gave `ticket` back by Checked, include. */
  give(ticket: string): void {
    this.claims.give(this.numOf(ticket))
    this.unheld.set(ticket, { ticket, status: this.statuses.get(ticket) ?? null })
  }

  /** What the Runs before left on the Epic and is still left: nobody closed it, claimed it anew or opened it again. */
  left(): string[] {
    return (this.before?.resumable ?? []).filter((ticket) => this.claims.ours(Number(ticket)) && !this.free.has(ticket))
  }

  unheldOf(tickets: readonly string[]): UnheldTicket[] {
    return [...this.unheld.values()].filter(({ ticket }) => tickets.includes(ticket))
  }

  knownClaims(): KnownClaim[] {
    return [...this.seen].flatMap((ticket) => {
      const claim = this.claims.claimOf(Number(ticket))
      return claim === undefined ? [] : [{ ticket, claim }]
    })
  }
}

const byNumber = (a: string, b: string): number => Number(a) - Number(b) || a.localeCompare(b)

/**
 * The checkpoint of one Run from the events of its journal, in file order; null when it has none. `before`: what
 * the Runs before it left, one entry per Epic (leftOvers), for the Tickets this one was given; none — it was given none.
 * `aliveAt`: when worfy last marked the Run alive (journal.ts, readAlive); null or absent without a mark.
 */
export function runCheckpoint(events: readonly JournalEvent[], options: { skipped?: number; before?: readonly LeftOver[]; aliveAt?: string | null } = {}): RunCheckpoint | null {
  const head = events[0]
  if (head === undefined) return null
  const start = events.find((event): event is Extract<JournalEvent, { kind: 'run-started' }> => event.kind === 'run-started')
  const first = start?.epic ?? head.epic

  let epic = first
  const finished: RunCheckpoint['finished'] = []
  let wave = 0
  let open: { tickets: string[]; out: Set<string> } | null = null
  let noWaveSince = false
  let held: string[] = []
  const parts = new Map<string, EpicPart>()
  const partOf = (name: string): EpicPart => {
    let part = parts.get(name)
    if (part === undefined) parts.set(name, (part = new EpicPart((options.before ?? []).find((each) => each.epic === name))))
    return part
  }
  for (const each of options.before ?? []) partOf(each.epic)
  /** The Epics the Run has begun: what was left on them is its own to take or to leave. */
  const begun = new Set([first])
  // Declared with `as`: TypeScript would narrow a plain `= null` to null for the reads inside the loop.
  let waiting = null as RunCheckpoint['waiting']
  let retry: RunCheckpoint['retry'] = null
  const ladder = new Map<string, RunCheckpoint['ladder'][number]>()
  let edits: RunCheckpoint['edits'] = { add: [], remove: [] }
  let stopping: string | null = null
  let stoppingLeft = null as string[] | null
  let stopped: RunCheckpoint['stopped'] = null
  let suspended: { after: ContinuedAfter; at: string } | null = null
  const keyOf = (lineEpic: string, ticket: string): string => `${lineEpic}/${ticket}`
  // Insertion order is line order: the Run before's marks first.
  const marks = new Map<string, RunCheckpoint['unknownSideEffects'][number]>()
  for (const before of options.before ?? []) for (const mark of before.marks ?? []) marks.set(keyOf(before.epic, mark.ticket), { epic: before.epic, ticket: mark.ticket, actions: [...mark.actions] })
  const included = new Map<string, RunCheckpoint['included'][number]>()

  const rung = (lineEpic: string, ticket: string): RunCheckpoint['ladder'][number] => {
    const key = `${lineEpic}/${ticket}`
    const known = ladder.get(key)
    if (known !== undefined) return known
    const made = { epic: lineEpic, ticket, continued: 0, setAside: false }
    ladder.set(key, made)
    return made
  }

  for (const event of events) {
    switch (event.kind) {
      case 'epic-started':
        epic = event.epic
        wave = 0
        open = null
        noWaveSince = false
        held = []
        begun.add(epic)
        // The edits before it were made or are over: a build that did not know their line may have gone on (worfy-polish 315).
        edits = { add: [], remove: [] }
        retry = null
        break
      case 'epic-finished':
        finished.push({ epic: event.epic, outcome: event.outcome })
        break
      case 'queue-edited':
        edits = { add: [...event.add], remove: [...event.remove] }
        break
      case 'queue-changed':
        edits = { add: [], remove: [] }
        break
      case 'wave-started':
        wave = event.wave
        open = { tickets: [...event.tickets], out: new Set() }
        held = [...(event.held ?? [])]
        noWaveSince = false
        partOf(epic).work(event.tickets)
        for (const ticket of event.tickets) included.delete(keyOf(event.epic, ticket))
        waiting = null
        retry = null
        break
      case 'wave-finished':
        open = null
        waiting = null
        retry = null
        break
      case 'ticket-status':
        // An `open` line does not tell a Ticket opened again from one whose worktree branch could not be read: it says nothing of its
        // claim. Of an Epic the Run is not on, only a branch that was read has one.
        partOf(event.epic).read(event, event.epic === epic)
        if (event.state === 'done' && event.inBranch !== true) marks.delete(keyOf(event.epic, event.ticket))
        if (open === null || event.epic !== epic) break
        if (event.state === 'done' || event.state === 'blocked') open.out.add(event.ticket)
        else open.out.delete(event.ticket)
        break
      case 'ticket-continued':
        rung(event.epic, event.ticket).continued += 1
        partOf(epic).claims.leave([Number(event.ticket)])
        if (event.cause === 'wave-unfinished') noWaveSince = true
        break
      case 'ticket-set-aside':
        rung(event.epic, event.ticket).setAside = true
        break
      case 'limits-hit':
        if (event.reason !== 'quota') waiting = { kind: 'limits', until: event.resetsAt }
        break
      case 'start-window':
        waiting = { kind: 'start-window', until: event.until }
        break
      case 'budget-stop':
        waiting = { kind: 'budget', until: event.until }
        break
      case 'turn-retry':
        waiting = { kind: 'retry', until: event.until }
        retry = { attempt: event.attempt, of: event.of }
        break
      case 'waiting-until': {
        if (event.cause === 'rate-limited') {
          // Whatever waited before, a retry say: this wait took it over.
          waiting = { kind: 'limits', until: event.until, rateLimited: true }
          break
        }
        const kind = waiting?.kind ?? 'limits'
        const far = kind === 'limits' && (event.far === true || Date.parse(event.until) > Date.parse(event.at) + MAX_WAIT_MS)
        waiting = { kind, until: event.until, ...(event.window === undefined ? {} : { window: event.window }), ...(far ? { far: true as const } : {}) }
        break
      }
      case 'resumed':
        waiting = null
        break
      case 'retry-refused':
        waiting = null
        retry = null
        break
      case 'run-stopping':
        stopping = event.reason
        stoppingLeft = event.left === undefined ? null : [...event.left]
        partOf(epic).claims.leave(stoppingLeft?.map(Number) ?? [])
        if (event.held !== undefined) held = [...event.held]
        break
      case 'run-stopped':
        stopped = { reason: event.reason, tickets: [...(event.tickets ?? [])], at: event.at }
        // A line without it, of a build before worfy-polish ticket 508 say, leaves what the line before said.
        if (event.held !== undefined) held = [...event.held]
        waiting = null
        break
      case 'run-suspended':
        suspended = { after: event.cause, at: event.at }
        // The Session of the Wave had stopped, and the lines before this one say the statuses of then.
        if (event.read === true) partOf(epic).claims.leave()
        break
      case 'run-continued':
        noWaveSince = true
        // A Wave still in work was cut off with no such read: a claim it made may be in no line.
        partOf(epic).claims.cutOff()
        // It went on: by a build that did not know a Stop from before the restart, or because a person resumed it.
        suspended = null
        stopping = null
        stoppingLeft = null
        stopped = null
        break
      case 'continue-refused':
        suspended = { after: event.after, at: event.cutAt }
        break
      case 'unknown-side-effects':
        marks.set(keyOf(event.epic, event.ticket), { epic: event.epic, ticket: event.ticket, actions: [...event.actions] })
        included.delete(keyOf(event.epic, event.ticket))
        break
      case 'side-effects-checked':
        if (!marks.delete(keyOf(event.epic, event.ticket))) break
        included.set(keyOf(event.epic, event.ticket), { epic: event.epic, ticket: event.ticket })
        partOf(event.epic).give(event.ticket)
        break
      default:
        break
    }
  }

  const last = events[events.length - 1]!
  const aliveAt = options.aliveAt ?? null
  const seenAt = aliveAt !== null && Date.parse(aliveAt) > Date.parse(last.at) ? aliveAt : last.at
  const cutOff: RunCheckpoint['cutOff'] = stopped === null ? (suspended ?? { after: 'crash', at: seenAt }) : null

  const on = partOf(epic)
  const ours = (ticket: string): boolean => on.claims.ours(Number(ticket))
  held = held.filter(ours)
  const left = on.left()
  const given = wave === 0 ? left : []
  const named = start?.tickets ?? null
  const carried = named === null ? [] : left.filter((ticket) => !named.includes(ticket))
  const interrupted = stopped !== null && (RESUMABLE_STOPS.has(stopped.reason) || (noWaveSince && leavesCutOffWave(stopped.reason))) ? stopped.tickets.filter(ours) : []
  const marksOn = (name: string): RunCheckpoint['unknownSideEffects'] => [...marks.values()].filter((mark) => mark.epic === name)
  const marked = new Set(marksOn(epic).map((mark) => mark.ticket))
  const givenBack = [...included.values()].filter((each) => partOf(each.epic).claims.ours(Number(each.ticket)))
  const giveBackOn = (name: string): string[] => givenBack.filter((each) => each.epic === name).map((each) => each.ticket)
  const giveBack = giveBackOn(epic)
  const resumable =
    cutOff !== null ? [] : [...new Set([...given, ...held, ...interrupted, ...carried, ...giveBack])].filter((ticket) => !marked.has(ticket)).sort(byNumber)

  return {
    run: head.run,
    project: head.project,
    first,
    epic,
    epics: runEpics(events),
    finished,
    edits,
    tickets: named === null ? null : [...named],
    mode: start?.mode ?? null,
    vendor: start?.vendor ?? 'claude',
    autoApproval: start?.autoApproval ?? 'off',
    wave,
    inWork: open === null ? [] : open.tickets.filter((ticket) => !open!.out.has(ticket) && ours(ticket)),
    noWaveSince,
    waiting,
    retry,
    ladder: [...ladder.values()],
    stopping,
    stoppingLeft: stoppingLeft?.filter(ours) ?? null,
    stopped,
    cutOff,
    unknownSideEffects: [...marks.values()],
    included: givenBack,
    unheld: on.unheldOf([...giveBack, ...given, ...carried]),
    given,
    carried,
    held,
    resumable,
    others: [...new Set([...parts.keys(), ...[...marks.values()].map((mark) => mark.epic)])].flatMap((name) => {
      if (name === epic) return []
      const part = partOf(name)
      const leftThere = [...(begun.has(name) ? [] : part.left()), ...giveBackOn(name)]
      const other = leftOver(name, leftThere, marksOn(name), part)
      return other.resumable.length === 0 && other.marks === undefined ? [] : [other]
    }),
    claims: on.knownClaims(),
    skipped: options.skipped ?? 0,
  }
}

/** The checkpoint of one Run from its journal file's text (parseJournal); null when no line reads. */
export function readCheckpoint(source: string, before: readonly LeftOver[] = []): RunCheckpoint | null {
  const { events, skipped } = parseJournal(source)
  return runCheckpoint(events, { skipped, before })
}

/** What one Epic is left with: `tickets` without a marked one, in number order, its open marks, and what `part` knows of them. */
function leftOver(epic: string, tickets: readonly string[], marks: RunCheckpoint['unknownSideEffects'], part: Pick<EpicPart, 'unheldOf' | 'knownClaims'>): LeftOver {
  const resumable = [...new Set(tickets)].filter((ticket) => !marks.some((mark) => mark.ticket === ticket)).sort(byNumber)
  const unheld = part.unheldOf(resumable)
  const claims = part.knownClaims()
  return {
    epic,
    resumable,
    ...(marks.length === 0 ? {} : { marks: marks.map((mark) => ({ ticket: mark.ticket, actions: mark.actions })) }),
    ...(unheld.length === 0 ? {} : { unheld }),
    ...(claims.length === 0 ? {} : { claims }),
  }
}

/** What a Run leaves on each Epic, the one it stopped on first (RunCheckpoint.others): one entry per Epic. */
export function leftBy(checkpoint: RunCheckpoint): LeftOver[] {
  const { epic, resumable, unknownSideEffects, unheld, claims } = checkpoint
  const own = leftOver(epic, resumable, unknownSideEffects.filter((mark) => mark.epic === epic), { unheldOf: (tickets) => unheld.filter((each) => tickets.includes(each.ticket)), knownClaims: () => claims })
  return [own, ...checkpoint.others]
}

/**
 * What the Runs of a Project left for the next Run of each Epic (AutopilotState.resumable, `left`): the journals of its Runs,
 * oldest first, each read with what those before left. One entry per Epic, that of the last Run's Epic first; empty without a
 * Run. The caller reads the journals of all of them (readPastRuns): nothing else keeps it.
 */
export function leftOvers(runs: readonly (readonly JournalEvent[])[]): LeftOver[] {
  let left: LeftOver[] = []
  for (const events of runs) {
    const checkpoint = runCheckpoint(events, { before: left })
    if (checkpoint !== null) left = leftBy(checkpoint)
  }
  return left
}
