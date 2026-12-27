// The Work track service (worfy-work-track ticket 08): the work of a Project on this Machine over a Day, a
// Week or a Month, from every source the spec names, through the model of src/shared/work-track/. The
// `workTrack` IPC domain (src/main/ipc/work-track.ts) serves it.
//
// - Run journals (src/main/autopilot/journal.ts, listRuns; parsed by src/shared/flight-recorder/from-journal.ts):
//   the Runs and their Waves. A Run goes on while its Journal has no run-stopped, it is the Project's newest
//   and Autopilot works on one of its Epics, as Run history decides it (runGoesOn). Over a queue of Epics the Run is
//   named by its first Epic and each Wave by its own (worfy-polish ticket 449). A Run continued after a restart is one
//   Run, and its Waits `restart` are facts of it, on its lane (worfy-continuity ticket 09), named as Run history names
//   them: `restart (update)`.
// - Wave markers and gate runs: harness-state.ts. A Wave of a Run and its marker are one Wave (sameWave): the
//   Journal's stays, with its Run.
// - Transcripts of every Session (transcripts.ts, ticket 05), GitHub (github.ts, ticket 06), the Ticket
//   status changes from git (ticket-status.ts, ticket 07).
// - A turn or a Subagent of the Session a Run's Wave went to, begun within that Wave or by its prompt, and named
//   no Epic by its reader, takes the Wave as its parent: the Epic of the Wave (the spec's heuristic «by the Wave»).
//
// Nothing is stored and nothing is written (ADR-0005, ADR-0092): every read computes the facts again, and only
// the readers' own memory caches (the parses of the transcripts, the gh answer of an interval) outlive it.
// The transcripts and GitHub are slow (a month: ~12 s and ~50 s on a first read), so they are read in the
// background: `read` answers with what the other sources gave and names the slow ones still being read in
// `loading`; `read` with `wait` answers once they are in. Their read is kept for the Project's last period
// until an answer has had them all (or, unclaimed, for GITHUB_READ_INTERVAL_MS); a read of another period
// starts its own.
//
// A source that fails is a gap of the period with the reason, never an empty answer: the others still come.
//
// Live (worfy-agent-turn ticket 09; the spec's «Live Work track»): a window that watches a Day or a Week that holds now
// has the service follow it, as Run history follows a live Run (src/main/flight-recorder/service.ts). One following
// serves every window of the same period. Its first answer is `read`'s without `wait`, and the slow sources are sent as
// soon as they are in. Then the period is recomputed on a signal (WorkTrackSignals): a change the transcript index heard
// of, a line of a Run journal, GitHub's minute — at most once in LIVE_RECOMPUTE_MS, however many came — and sent only
// when what the screen draws changed (workOf: a gap that runs up to now is not a change for its end moving). A Ticket
// file that changed has the Ticket status read from git again, at most once in LIVE_TICKET_STATUS_MS; a recompute before
// that keeps the status as last read. Without a signal nothing is recomputed. A Month (cells by day) and a past period
// are answered and not followed; a followed period that has ended is let go at its next signal. A window follows one period of a
// Project: watching another, unwatching (the view closed) or its going ends its share; the last one leaving stops the
// signals and the timers. Still nothing is stored: the following keeps only the last view and the status it was made of.
//
// The waits and errors of the Sessions (worfy-agent-turn ticket 10): worfy's journal of each Session's states
// (src/main/agent/session-states.ts, ticket 02; read through readSessionStates alone) gives a Wait of the Session for a
// person's answer and its errors, as facts of the source `session-state` with worfy's own fixed titles: no text of the
// request, the tool or the error. The journals read are those of the Sessions the period's work names and of the
// Sessions with a Node on the Canvas; a Session of the Canvas the transcripts do not know, with a wait or an error in the
// period, is named by its Node. A write to a journal that changes what the lanes draw is a signal of a followed period
// (WorkTrackSignals.states).
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { journalFacts as parseJournal, runGoesOn, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { WorkTrackSlowSource, WorkTrackView } from '../../shared/ipc/work-track'
import type { Period, SessionInfo, SourceGap, WorkFact, WorkSource, WorkTrackInput } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { summarize } from '../../shared/work-track/summary'
import { readSessionStates, sessionStatesFolder, type SessionStateLine } from '../agent/session-states'
import { listRuns } from '../autopilot/journal'
import type { ClientId } from '../clients'
import { parseRemote } from '../github/remote'
import { ownSessionFolders } from '../storage/own-sessions'
import { dataRoot } from '../storage/paths'
import type { HistoryPart } from '../vendors/history'
import type { SourceLayout } from '../workflow/main-ref'
import { gitRunner, type GitRunner } from '../workflow/stages'
import { GITHUB_READ_INTERVAL_MS, WorkGithubReader } from './github'
import { readGateRuns, readWaveMarkers, sameWave, type MarkerWave } from './harness-state'
import { readTicketStatusFacts } from './ticket-status'
import { withWaveParents, type JournalWave } from './wave-parents'
import type { TranscriptIndexPort } from '../usage/transcript-index/client'
import { readProjectTranscripts, type CanvasSession, type ProjectTranscripts, type TranscriptCache } from './transcripts'

// The Waves of the Journals as parents: in a module of no Electron and no git, as the transcript index's worker builds the ledger with them too.
export { withWaveParents, type JournalWave }

type Env = Readonly<Record<string, string | undefined>>
type Iso = string

export interface WorkTrackOptions {
  /** WORFY_DATA_DIR (the Journals) and WORFY_CLAUDE_HOME (the transcripts); process.env by default. */
  env?: Env
  /** The Harness home: its gate logs and Wave markers. */
  harnessHome: string
  /** The root of a Project of this Machine; throws for one that is not in the list. */
  projectRoot: (projectId: string) => string
  /** The Profile's name (`bin/profile --name`): the folder of the Project's Wave markers; null — none is read. */
  harnessProject: (root: string) => Promise<string | null>
  /** `worktree.base` and `workflow.finish` of the Profile, which say the main branch the Ticket status is read from; no reader — they say none. */
  mainBranch?: (root: string) => Promise<Pick<SourceLayout, 'mainBranch' | 'finish'>>
  /** The Sessions of the Project with a Node on the Canvas. */
  canvas: (projectId: string) => Promise<readonly CanvasSession[]>
  /** A read-only gh command in the Project's root as its account (PrTracker.gh of src/main/github/prs.ts). */
  gh: (root: string, args: readonly string[]) => Promise<string>
  /** Whether Autopilot works on this Epic of the Project now (running or waiting, not stopped). */
  running: (projectId: string, epic: string) => boolean
  /**
   * Whether the app runs the Session now (its registry holds it). A wait in the journal of a Session it does not run
   * ends at the journal's last line: worfy or the Machine went down during it.
   */
  sessionLive: (sessionId: string) => boolean
  /** The history part of the Codex driver; null or absent — no Codex threads are read. */
  codex?: () => HistoryPart | null | Promise<HistoryPart | null>
  /** Runs git in a folder (`remote get-url origin`); gitRunner by default. */
  git?: GitRunner
  /** The git program of the Ticket status reader; `git` on the PATH by default. */
  gitProgram?: string
  /** The parses of the transcripts kept between reads; the app's own by default. */
  transcriptCache?: TranscriptCache
  /**
   * The transcript index (src/main/usage/transcript-index/; the app's, in its worker thread): the Claude Code
   * transcripts are read through it, and `transcriptCache` keeps only the Codex threads. None — they are read here.
   */
  index?: TranscriptIndexPort
  platform?: NodeJS.Platform
  /** The clock, in ms; Date.now by default. */
  now?: () => number
  /** What tells a followed period that its sources changed (`watch`); none — no period is followed. */
  signals?: WorkTrackSignals
}

export interface WorkTrackReadOptions {
  /** Answer once the slow sources are in, not without them. */
  wait?: boolean
}

/**
 * What tells a followed period (`watch`) that a source of it may have changed. Each starts telling and answers the
 * stop; the service starts them when it begins following a period and stops them when its last window leaves.
 */
export interface WorkTrackSignals {
  /** A change of the transcripts, as the transcript index hears of it (onTranscriptChange). */
  transcripts(changed: () => void): () => void
  /** A line written to a Run journal of the Project (onJournalLine). */
  journals(projectId: string, changed: () => void): () => void
  /** A change of a Ticket file of the Project at `root`. */
  tickets(projectId: string, root: string, changed: () => void): () => void
  /** A write to a journal of Session states that changes what the lanes draw: a wait begun or ended, an error, a result. */
  states(changed: () => void): () => void
}

/** A window that follows a period: it is sent each recomputed view that changed. */
export interface WorkTrackSubscriber {
  readonly id: ClientId
  send(view: WorkTrackView): void
}

/** A followed period is recomputed at most this often, however many signals come (the spec's «Live Work track»). */
export const LIVE_RECOMPUTE_MS = 5_000
/** A followed period reads GitHub this often with no signal; GitHub's reader keeps its answer as long (github.ts). */
export const LIVE_GITHUB_MS = GITHUB_READ_INTERVAL_MS
/** A followed period reads the Ticket status from git again on a change of a Ticket file, at most this often. */
export const LIVE_TICKET_STATUS_MS = 60_000

/** A part of the facts, with the gaps of what it could not read. */
interface Part {
  facts: WorkFact[]
  gaps: SourceGap[]
  sessions?: SessionInfo[]
  /** The Sessions of the Canvas the transcripts were read with: their journals of states are read too. */
  canvas?: readonly CanvasSession[]
}

/** A slow source being read: its answer once it is in. Its promise never rejects. */
interface Pending {
  promise: Promise<Part>
  part: Part | null
}

/** The slow reads of a Project's period. */
interface SlowRead {
  key: string
  /** When it started, in ms. */
  at: number
  /** The `now` it read with: the end of its gaps that run up to now. */
  now: Iso
  sources: Record<WorkTrackSlowSource, Pending>
}

/** A period a window follows (`watch`), with what its next recompute needs. */
interface Followed {
  readonly key: string
  readonly projectId: string
  readonly period: Period
  readonly subscribers: Map<ClientId, WorkTrackSubscriber>
  /** The first answer, without the slow sources; null once it is in. */
  first: Promise<WorkTrackView> | null
  /** The last view made: the first answer, then each recompute's. */
  last: WorkTrackView | null
  /** What of it tells a change (workOf); null before the first answer. */
  work: unknown
  /** The Ticket status changes as last read, and when: a recompute keeps them until a Ticket file changed and their minute passed. */
  statuses: Stamped | null
  statusesAt: number
  /** A Ticket file changed since the status was read. */
  ticketsChanged: boolean
  /** A signal came since the last recompute began. */
  dirty: boolean
  /** When the last computation began. */
  computedAt: number
  /** The computation under way; it never rejects. */
  busy: Promise<void> | null
  /** The next recompute, LIVE_RECOMPUTE_MS after the last one began. */
  timer: ReturnType<typeof setTimeout> | null
  /** The next read of the Ticket status, LIVE_TICKET_STATUS_MS after the last one. */
  ticketTimer: ReturnType<typeof setTimeout> | null
  /** Stops the signals and the GitHub timer. */
  stop: (() => void)[]
}

/** A part as read, with the `now` it read with: the end of its gaps that run up to now. */
interface Stamped {
  part: Part
  now: Iso
}

/** A view, with what of it tells whether the Project's work changed (workOf), and the Ticket status it was made of. */
interface Composed {
  view: WorkTrackView
  work: unknown
  statuses: Stamped
}

/**
 * What of a view tells whether the Project's work changed: its facts, Sessions, gaps and the sources still being read;
 * not `now`, nor the summary made with it. A gap that runs up to now (a source that failed, the Codex archived threads)
 * ends at the `now` of the read that made it, one of `clips`, which moves with every read: that end counts as «now».
 */
function workOf(view: WorkTrackView, clips: readonly Iso[]): unknown {
  const gaps = view.gaps.map((gap) => (clips.includes(gap.end) ? { ...gap, end: 'now' } : gap))
  return [view.facts, view.sessions, gaps, view.loading]
}

/** The source a gap names for a slow source that never came. */
const SLOW_GAP_SOURCES: Readonly<Record<WorkTrackSlowSource, WorkSource>> = { transcripts: 'transcript', github: 'github' }

const iso = (time: number): Iso => new Date(time).toISOString()
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const ticketNumber = (ticket: string): string => ticket.slice(ticket.lastIndexOf('/') + 1)

function track(promise: Promise<Part>): Pending {
  const pending: Pending = { promise: promise.then((part) => (pending.part = part)), part: null }
  return pending
}

export class WorkTrackService {
  private readonly env: Env
  private readonly now: () => number
  private readonly git: GitRunner
  private readonly github: WorkGithubReader
  /** The slow reads of each Project's last period. */
  private readonly slow = new Map<string, SlowRead>()
  /** The periods windows follow (`watch`), by Project and period. */
  private readonly followed = new Map<string, Followed>()

  constructor(private readonly options: WorkTrackOptions) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.git = options.git ?? gitRunner
    this.github = new WorkGithubReader({ gh: options.gh, now: this.now })
  }

  /** The Work track of the Project over the period, computed now. */
  async read(projectId: string, period: Period, options: WorkTrackReadOptions = {}): Promise<WorkTrackView> {
    return (await this.compose(projectId, period, options)).view
  }

  /**
   * The Work track of the Project over the period as `read` without `wait` gives it, and from now on each recomputed
   * view that changed to `subscriber`, while the period is a Day or a Week that holds now and signals are given. The
   * subscriber's following of another period of the Project ends here: a window shows one.
   */
  async watch(projectId: string, period: Period, subscriber: WorkTrackSubscriber): Promise<{ view: WorkTrackView; live: boolean }> {
    const key = `${projectId}\n${period.kind}\n${period.start}`
    this.leave(projectId, subscriber.id, key)
    const signals = this.options.signals
    if (signals === undefined || !this.holdsNow(period)) return { view: await this.read(projectId, period), live: false }
    // The entry and the subscriber are in place before the first await: an `unwatch` meanwhile finds them.
    const entry = this.followed.get(key) ?? this.follow(projectId, period, key, signals)
    entry.subscribers.set(subscriber.id, subscriber)
    const view = entry.first === null ? entry.last : await entry.first.catch((error: unknown) => {
      if (this.followed.get(key) === entry) this.forget(entry)
      throw error
    })
    return { view: view ?? (await this.read(projectId, period)), live: this.followed.get(key) === entry && entry.subscribers.get(subscriber.id) === subscriber }
  }

  /** Ends the following of the Project's period for one window; false when it followed none. */
  unwatch(projectId: string, id: ClientId): boolean {
    return this.leave(projectId, id, null)
  }

  /** A window is gone (closed, a Linked machine lost access): every period it followed. */
  drop(id: ClientId): void {
    for (const entry of [...this.followed.values()]) {
      entry.subscribers.delete(id)
      if (entry.subscribers.size === 0) this.forget(entry)
    }
  }

  /** Resolves once no computation of a followed period is under way. */
  async idle(): Promise<void> {
    for (;;) {
      const busy = [...this.followed.values()].flatMap((entry) => [entry.first, entry.busy].filter((work) => work !== null))
      if (busy.length === 0) return
      await Promise.all(busy.map((work) => work.catch(() => undefined)))
    }
  }

  /** Stops following every period. */
  dispose(): void {
    for (const entry of [...this.followed.values()]) this.forget(entry)
  }

  /** A Day or a Week that holds now: a Month has cells by day, and a past period does not grow. */
  private holdsNow(period: Period): boolean {
    if (period.kind === 'month') return false
    const bounds = periodBounds(period)
    const now = this.now()
    return bounds.start <= now && now < bounds.end
  }

  /** The window leaves its following of the Project's periods but `keep`; whether it followed one. */
  private leave(projectId: string, id: ClientId, keep: string | null): boolean {
    let left = false
    for (const entry of [...this.followed.values()]) {
      if (entry.projectId !== projectId || entry.key === keep || !entry.subscribers.delete(id)) continue
      left = true
      if (entry.subscribers.size === 0) this.forget(entry)
    }
    return left
  }

  /** Begins following a period: its first answer, its signals and its GitHub timer. */
  private follow(projectId: string, period: Period, key: string, signals: WorkTrackSignals): Followed {
    const root = this.options.projectRoot(projectId)
    const at = this.now()
    const entry: Followed = { key, projectId, period, subscribers: new Map(), first: null, last: null, work: null, statuses: null, statusesAt: at, ticketsChanged: false, dirty: false, computedAt: at, busy: null, timer: null, ticketTimer: null, stop: [] }
    this.followed.set(key, entry)
    const first = this.compose(projectId, period, {})
    entry.first = first.then(({ view, work, statuses }) => {
      entry.first = null
      entry.last = view
      entry.work = work
      entry.statuses = statuses
      // The slow sources are sent as soon as they are in: the rest of the first answer, not a recompute. A signal
      // meanwhile waits for its turn.
      if (view.loading.length > 0 && this.followed.get(key) === entry) this.recompute(entry)
      else if (entry.dirty) this.schedule(entry)
      return view
    })
    const changed = (): void => {
      entry.dirty = true
      this.schedule(entry)
    }
    const github = setInterval(changed, LIVE_GITHUB_MS)
    github.unref?.()
    entry.stop = [signals.transcripts(changed), signals.journals(projectId, changed), signals.tickets(projectId, root, () => this.ticketsChanged(entry)), signals.states(changed), () => clearInterval(github)]
    return entry
  }

  private forget(entry: Followed): void {
    if (this.followed.get(entry.key) === entry) this.followed.delete(entry.key)
    entry.subscribers.clear()
    for (const stop of entry.stop.splice(0)) stop()
    if (entry.timer !== null) clearTimeout(entry.timer)
    if (entry.ticketTimer !== null) clearTimeout(entry.ticketTimer)
    entry.timer = null
    entry.ticketTimer = null
  }

  /** A Ticket file changed: its status is read again with the next recompute once its minute has passed. */
  private ticketsChanged(entry: Followed): void {
    entry.ticketsChanged = true
    if (entry.ticketTimer !== null || this.followed.get(entry.key) !== entry) return
    entry.ticketTimer = setTimeout(
      () => {
        entry.ticketTimer = null
        entry.dirty = true
        this.schedule(entry)
      },
      Math.max(0, entry.statusesAt + LIVE_TICKET_STATUS_MS - this.now()),
    )
    entry.ticketTimer.unref?.()
  }

  /**
   * The next recompute: now when the last one began LIVE_RECOMPUTE_MS ago or more, else then. One waits for the
   * computation under way.
   */
  private schedule(entry: Followed): void {
    if (entry.timer !== null || entry.busy !== null || entry.first !== null || this.followed.get(entry.key) !== entry) return
    const wait = entry.computedAt + LIVE_RECOMPUTE_MS - this.now()
    if (wait <= 0) {
      this.recompute(entry)
      return
    }
    entry.timer = setTimeout(() => {
      entry.timer = null
      this.recompute(entry)
    }, wait)
    entry.timer.unref?.()
  }

  /** Computes the followed period again, with every slow source, and sends it when it changed. */
  private recompute(entry: Followed): void {
    // A Day or a Week left open past its end does not grow any more: its following ends at the first signal after it.
    if (!this.holdsNow(entry.period)) {
      this.forget(entry)
      return
    }
    const at = this.now()
    entry.dirty = false
    entry.computedAt = at
    const readStatuses = entry.statuses === null || (entry.ticketsChanged && at - entry.statusesAt >= LIVE_TICKET_STATUS_MS)
    if (readStatuses) entry.ticketsChanged = false
    const kept = readStatuses ? null : entry.statuses
    entry.busy = this.compose(entry.projectId, entry.period, { wait: true, ...(kept === null ? {} : { statuses: kept }) })
      .then(({ view, work, statuses }) => {
        if (readStatuses) {
          entry.statuses = statuses
          entry.statusesAt = at
        }
        const before = entry.work
        entry.last = view
        entry.work = work
        if (this.followed.get(entry.key) !== entry || (before !== null && isDeepStrictEqual(before, work))) return
        for (const subscriber of [...entry.subscribers.values()]) subscriber.send(view)
      })
      .catch((error: unknown) => {
        console.warn(`[work-track] the followed ${entry.period.kind} could not be recomputed: ${messageOf(error)}`)
        // The screen shows the first answer and waits for its slow sources: they come as gaps instead, and the next
        // recompute that works is sent whatever it holds.
        const last = entry.last
        if (last === null || last.loading.length === 0 || this.followed.get(entry.key) !== entry) return
        const bounds = periodBounds(entry.period)
        const end = iso(Math.max(bounds.start, Math.min(bounds.end, at)))
        const gaps = last.loading.map((slow) => ({ source: SLOW_GAP_SOURCES[slow], start: iso(bounds.start), end, why: `Work track could not read again: ${messageOf(error)}` }))
        const failed: WorkTrackView = { ...last, gaps: [...last.gaps, ...gaps], loading: [] }
        entry.last = failed
        entry.work = null
        for (const subscriber of [...entry.subscribers.values()]) subscriber.send(failed)
      })
      .finally(() => {
        entry.busy = null
        if (entry.dirty) this.schedule(entry)
      })
  }

  /** The view of the period, with the Ticket status changes it was made of; `statuses` — those, not read again. */
  private async compose(projectId: string, period: Period, options: WorkTrackReadOptions & { statuses?: Stamped }): Promise<Composed> {
    const root = this.options.projectRoot(projectId)
    const now = iso(this.now())
    const bounds = periodBounds(period)
    const whole = { start: iso(bounds.start), end: iso(Math.max(bounds.start, Math.min(bounds.end, Date.parse(now)))) }
    /** A source that failed: a gap of the period up to now, with the reason. */
    const failed = (source: WorkSource, what: string) => (error: unknown): Part => ({ facts: [], gaps: [{ source, ...whole, why: `${what}: ${messageOf(error)}` }] })

    const key = `${period.kind}\n${period.start}`
    let slow = this.slow.get(projectId)
    // A read whose answers came in long ago and no answer took (its window went away) is not given again.
    const stale = slow !== undefined && Object.values(slow.sources).every((pending) => pending.part !== null) && this.now() - slow.at >= GITHUB_READ_INTERVAL_MS
    if (slow === undefined || slow.key !== key || stale) {
      slow = {
        key,
        at: this.now(),
        now,
        sources: {
          transcripts: track(this.transcripts(projectId, root, period, now).catch(failed('transcript', 'The transcripts could not be read'))),
          github: track(this.githubPart(root, period).catch(failed('github', 'GitHub did not answer'))),
        },
      }
      this.slow.set(projectId, slow)
    }

    const [journal, markers, gate, statuses] = await Promise.all([
      this.journals(projectId, period, now).catch((error: unknown) => ({ waves: [] as JournalWave[], ...failed('journal', 'The Run journals could not be read')(error) })),
      this.markers(root, period, now).catch((error: unknown) => ({ waves: [] as MarkerWave[], ...failed('wave-marker', 'The Wave markers could not be read')(error) })),
      readGateRuns({ harnessHome: this.options.harnessHome, root, period, now, ...(this.options.platform ? { platform: this.options.platform } : {}) }).catch(failed('gate-log', 'The gate logs could not be read')),
      options.statuses ??
        Promise.resolve(this.options.mainBranch?.(root))
          .then((profile) => readTicketStatusFacts({ repo: root, base: profile?.mainBranch, finish: profile?.finish, since: iso(bounds.start), until: iso(bounds.end), ...(this.options.gitProgram ? { git: this.options.gitProgram } : {}) }))
          .then((facts): Part => ({ facts, gaps: [] }))
          .catch(failed('git', 'git did not answer'))
          .then((part): Stamped => ({ part, now })),
    ])
    if (options.wait) await Promise.all(Object.values(slow.sources).map((pending) => pending.promise))
    const loading = (Object.keys(slow.sources) as WorkTrackSlowSource[]).filter((source) => slow.sources[source].part === null)
    // Every slow source has reached an answer: the next read starts them again (their caches keep it quick).
    if (loading.length === 0 && this.slow.get(projectId) === slow) this.slow.delete(projectId)
    const transcripts = slow.sources.transcripts.part ?? { facts: [], gaps: [], sessions: [] }
    const github = slow.sources.github.part ?? { facts: [], gaps: [] }

    // A marker of a Run's Wave is that Wave: the Journal's stays.
    const handWaves = markers.waves.filter((marker) => !journal.waves.some((wave) => sameWave(marker, { epic: wave.epic, start: wave.fact.start, end: wave.fact.end, tickets: wave.tickets }, now)))
    const work = withWaveParents(transcripts.facts, journal.waves, now)
    const states = await this.sessionStates(period, now, work, transcripts)

    const input: WorkTrackInput = {
      period,
      now,
      facts: [...journal.facts, ...handWaves.map((wave) => wave.fact), ...work, ...github.facts, ...gate.facts, ...statuses.part.facts, ...states.facts],
      sessions: [...(transcripts.sessions ?? []), ...(states.sessions ?? [])],
      gaps: [...journal.gaps, ...markers.gaps, ...transcripts.gaps, ...github.gaps, ...gate.gaps, ...statuses.part.gaps, ...states.gaps],
    }
    const view = { projectId, period, now, facts: [...input.facts], sessions: [...input.sessions], gaps: [...input.gaps], summary: summarize(input), loading }
    // The gaps that run up to now end at the `now` of the read that made them: this one, the slow sources', the status's.
    return { view, work: workOf(view, [now, slow.now, statuses.now]), statuses }
  }

  /** The Runs of the Project's Journals that overlap the period, and their Waves. */
  private async journals(projectId: string, period: Period, now: Iso): Promise<Part & { waves: JournalWave[] }> {
    const bounds = periodBounds(period)
    const runs = await listRuns(projectId, { env: this.env })
    const newest = runs[0]?.run
    const facts: WorkFact[] = []
    const waves: JournalWave[] = []
    for (const summary of runs) {
      if (Date.parse(summary.startedAt) >= bounds.end) continue
      const text = await readFile(summary.file, 'utf8').catch(() => null)
      if (text === null) continue
      const journal = parseJournal({ run: summary.run, lines: text.split('\n').filter((line) => line.trim() !== '') })
      if (journal === null) continue
      const { run } = journal
      const live = runGoesOn(journal, newest === summary.run, (epic) => this.options.running(projectId, epic))
      const runEnd = run.stoppedAt ?? (live ? null : (run.lastSeenAt ?? run.startedAt))
      if (Date.parse(runEnd ?? now) < bounds.start) continue
      const of = journalRunFacts(summary.run, journal, live)
      facts.push(...of.facts)
      waves.push(...of.waves)
    }
    return { facts, gaps: [], waves }
  }

  private async markers(root: string, period: Period, now: Iso): Promise<Part & { waves: MarkerWave[] }> {
    const project = await this.options.harnessProject(root)
    if (project === null) return { facts: [], gaps: [], waves: [] }
    return { facts: [], gaps: [], waves: await readWaveMarkers({ harnessHome: this.options.harnessHome, project, period, now }) }
  }

  private async transcripts(projectId: string, root: string, period: Period, now: Iso): Promise<Part> {
    const canvas = await this.options.canvas(projectId)
    const { index } = this.options
    const read: ProjectTranscripts = await readProjectTranscripts(
      { root, period, now, canvas, exclude: ownSessionFolders(dataRoot(this.env)) },
      {
        env: this.env,
        codex: (await this.options.codex?.()) ?? null,
        ...(this.options.platform ? { platform: this.options.platform } : {}),
        ...(this.options.transcriptCache ? { cache: this.options.transcriptCache } : {}),
        // Work track shows no responses: the worker sends the facts without them.
        ...(index ? { claude: (input, platform) => index.workTrackTranscripts(input, platform) } : {}),
      },
    )
    return { ...read, canvas }
  }

  /**
   * The waits for a person and the errors of the period's Sessions, from their journals of states: of each Session
   * the work names, the transcripts know or the Canvas holds. A Session of the Canvas the transcripts do not know,
   * with any of them in the period, comes with the name of its Node. A journal that cannot be read is a gap of the
   * period; a Session with no journal has nothing.
   */
  private async sessionStates(period: Period, now: Iso, work: readonly WorkFact[], transcripts: Part): Promise<Part> {
    const known = new Set((transcripts.sessions ?? []).map((session) => session.id))
    const canvas = new Map((transcripts.canvas ?? []).map((node) => [node.id, node]))
    const ids = new Set<string>()
    for (const fact of work) if (fact.session !== null) ids.add(fact.session)
    for (const id of [...known, ...canvas.keys()]) ids.add(id)
    const bounds = periodBounds(period)
    const until = Date.parse(now)
    const folder = sessionStatesFolder(this.env)
    // In the order of the ids, whatever order the files are read in: a recompute compares the facts as they come.
    const read = await Promise.all(
      [...ids]
        .filter((id) => JOURNAL_ID.test(id))
        .map(async (id): Promise<{ id: string; facts: WorkFact[] } | { id: string; error: unknown }> => {
          try {
            const lines = await readSessionStates(id, folder)
            return { id, facts: sessionStateFacts(id, lines, this.options.sessionLive(id)).filter((fact) => inPeriod(fact, bounds, until)) }
          } catch (error) {
            return { id, error }
          }
        }),
    )
    const part: Part & { sessions: SessionInfo[] } = { facts: [], gaps: [], sessions: [] }
    for (const each of read) {
      if ('error' in each) continue
      part.facts.push(...each.facts)
      const node = canvas.get(each.id)
      // The Vendor of a Session no transcript names is not known here: Claude Code, as lanes.ts takes it too.
      if (each.facts.length > 0 && !known.has(each.id) && node !== undefined) part.sessions.push({ id: each.id, name: node.title, vendor: 'claude', hidden: node.hidden, archived: false })
    }
    const failed = read.find((each) => 'error' in each)
    if (failed !== undefined && 'error' in failed) {
      part.gaps.push({ source: 'session-state', start: iso(bounds.start), end: iso(Math.max(bounds.start, Math.min(bounds.end, until))), why: `The journals of Session states could not be read: ${messageOf(failed.error)}` })
    }
    return part
  }

  /** The PRs and CI runs of the repository of the Project's `origin`; none for a Project without a remote repository. */
  private async githubPart(root: string, period: Period): Promise<Part> {
    const origin = await this.git(root, ['remote', 'get-url', 'origin']).catch(() => null)
    const remote = origin?.code === 0 ? parseRemote(origin.stdout) : null
    if (remote === null) return { facts: [], gaps: [] }
    const read = await this.github.read(root, { owner: remote.owner, name: remote.repo }, period)
    return { facts: read.facts, gaps: read.gaps }
  }
}

/** A Session id the journal of states keeps a file for (a plain file name, session-states.ts): no other has one. */
const JOURNAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

/** What the lanes call a Wait for a person's answer: worfy's own words, never the request's. */
export const SESSION_WAIT_TITLES: Readonly<Record<'permission' | 'question', string>> = {
  permission: 'Waits for you · permission',
  question: 'Waits for you · question',
}
/** An error of a Session: its process stopped with one (state `error`), or a part of a turn ended with one. */
export const SESSION_ERROR_TITLES = { stopped: 'Agent stopped with an error', result: 'Turn ended with an error' } as const

/**
 * The states after which a Session waits for no answer: a wait the journal saw no end of ends there. `starting` — a new
 * process of the Session (resumed after worfy or the Machine went down): no wait outlives the process it was asked in,
 * whose last sign of life is the line before.
 * The end of a turn (`idle`, a `result`) is none: a Subagent in the background waits on (worfy-polish ticket 408).
 */
const ENDS_WAITS: ReadonlySet<string> = new Set(['starting', 'closed', 'error'])

/**
 * When a wait begun at line `from`, whose own end is not in the journal, was over at the latest: the Session worked
 * (`busy`) with no open request. It leaves `needs_permission` for `busy` only once none is open, and a turn that begins
 * with one open goes on to `needs_permission` at once. Null: no line says so. worfy writes the end of every request,
 * so one is missing only where the write failed or worfy went down.
 */
function overBy(lines: readonly SessionStateLine[], from: number): number | null {
  const states = lines.flatMap((line, index) => (line.kind === 'state' ? [{ index, at: line.at, state: line.state }] : []))
  const free = states.find(({ index, state }, place) => {
    if (index <= from || state !== 'busy') return false
    const next = states[place + 1]
    return states[place - 1]?.state === 'needs_permission' || (next !== undefined && next.state !== 'needs_permission')
  })
  return free?.at ?? null
}

/** Whether a fact lies in the period, as buildSpans of lanes.ts places it: one with no end lasts until `until`. */
function inPeriod(fact: WorkFact, bounds: { start: number; end: number }, until: number): boolean {
  const start = Date.parse(fact.start)
  const end = fact.end === null ? Math.max(start, until) : Date.parse(fact.end)
  return end === start ? start >= bounds.start && start < bounds.end : end > bounds.start && start < bounds.end
}

/**
 * The waits and errors of one Session's journal of states, by their start:
 * - a Wait for a person's answer from the line that began it to the one that ended it (the same request), past the end
 *   of the turn too; one with no end of its own ends where the Session worked with no request open (overBy), closed or
 *   failed, or at the last line before it started again; with none of these it goes on (`end: null`) while the app runs the Session (`live`), and
 *   ends at the journal's last line when it does not;
 * - an error at the moment the Session's process stopped with one or a part of its turn ended with one (not one the
 *   person interrupted).
 * The title is worfy's fixed words; nothing of the request, its tool or the error is in the facts.
 */
export function sessionStateFacts(sessionId: string, lines: readonly SessionStateLine[], live: boolean): WorkFact[] {
  const facts: WorkFact[] = []
  const open = new Map<string, { start: number; ask: 'permission' | 'question'; index: number }>()
  const id = (index: number): string => `session-state:${sessionId}:${index}`
  const wait = (begun: { start: number; ask: 'permission' | 'question'; index: number }, end: number | null): void => {
    facts.push({ id: id(begun.index), kind: 'wait', start: iso(begun.start), end: end === null ? null : iso(Math.max(begun.start, end)), outcome: end === null ? null : 'ok', session: sessionId, source: 'session-state', title: SESSION_WAIT_TITLES[begun.ask] })
  }
  const error = (index: number, at: number, title: string): void => {
    facts.push({ id: id(index), kind: 'error', start: iso(at), end: iso(at), outcome: 'failed', session: sessionId, source: 'session-state', title })
  }
  const endAll = (at: number): void => {
    for (const begun of open.values()) wait(begun, Math.min(at, overBy(lines, begun.index) ?? at))
    open.clear()
  }
  for (const [index, line] of lines.entries()) {
    switch (line.kind) {
      case 'wait': {
        if (line.phase === 'start') {
          open.set(line.requestId, { start: line.at, ask: line.ask, index })
          break
        }
        const begun = open.get(line.requestId)
        open.delete(line.requestId)
        if (begun !== undefined) wait(begun, line.at)
        break
      }
      case 'state':
        if (line.state === 'error') error(index, line.at, SESSION_ERROR_TITLES.stopped)
        if (ENDS_WAITS.has(line.state)) endAll(line.state === 'starting' ? (lines[index - 1]?.at ?? line.at) : line.at)
        break
      case 'result':
        if (line.isError && !line.interrupted) error(index, line.at, SESSION_ERROR_TITLES.result)
        break
      case 'status':
        break
    }
  }
  const last = lines.at(-1)
  for (const begun of open.values()) wait(begun, overBy(lines, begun.index) ?? (live || last === undefined ? null : last.at))
  return facts.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id))
}

/**
 * The facts of a Run's Journal as Work track shows them: the Run, its Waves (each with its Ticket when it sent one)
 * and its Waits `restart`. A Wave is of the Epic its journal line names — in a Run over a queue not always the first
 * one — and a Wait of the Epic of the last Wave begun by then. `live`: the Run goes on (runGoesOn). The Limits ledger
 * (src/main/usage/service.ts) places responses by the same Waves.
 */
export function journalRunFacts(run: string, journal: JournalFacts, live: boolean): { facts: WorkFact[]; waves: JournalWave[] } {
  const { epic } = journal
  const runEnd = journal.run.stoppedAt ?? (live ? null : (journal.run.lastSeenAt ?? journal.run.startedAt))
  const runId = `run:${run}`
  const facts: WorkFact[] = [{ id: runId, kind: 'run', start: journal.run.startedAt, end: runEnd, outcome: runEnd === null ? null : (journal.run.outcome ?? 'stopped'), session: null, epic, source: 'journal', title: `Run · ${epic}` }]
  const waves: JournalWave[] = []
  for (const [index, wave] of journal.waves.entries()) {
    const last = index === journal.waves.length - 1
    const end = wave.finishedAt ?? (live && last ? null : (wave.lastSeenAt ?? runEnd ?? wave.startedAt))
    const numbers = wave.tickets.map(ticketNumber)
    const waveEpic = wave.epic ?? epic
    const fact: WorkFact = {
      id: `wave:${run}:${wave.number}`,
      kind: 'wave',
      start: wave.startedAt,
      end,
      outcome: wave.finishedAt !== null ? 'ok' : end === null ? null : 'stopped',
      session: wave.session ?? null,
      parent: runId,
      epic: waveEpic,
      ...(numbers.length === 1 ? { ticket: numbers[0] } : {}),
      source: 'journal',
      title: numbers.length === 0 ? `Wave ${wave.number}` : `Wave ${wave.number} · tickets ${numbers.join(', ')}`,
    }
    facts.push(fact)
    waves.push({ fact, epic: waveEpic, tickets: wave.tickets })
  }
  for (const wait of journal.waits) {
    if (wait.cause !== 'restart' || wait.end === null) continue
    const title = wait.detail === undefined ? 'restart' : `restart (${wait.detail})`
    const at = Date.parse(wait.start)
    const waitEpic = waves.findLast(({ fact }) => Date.parse(fact.start) <= at)?.epic ?? epic
    facts.push({ id: `wait:${run}:${wait.id}`, kind: 'wait', start: wait.start, end: wait.end, outcome: 'ok', session: null, parent: runId, epic: waitEpic, source: 'journal', title })
  }
  return { facts, waves }
}
