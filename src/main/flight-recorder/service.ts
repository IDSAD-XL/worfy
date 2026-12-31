// The Flight Recorder service (worfy-flight-recorder ticket 17): the Runs of a Project, and the
// timeline of one Run built from all four readers — the Journal (src/shared/flight-recorder/from-journal.ts),
// the transcripts (transcripts.ts), GitHub (github.ts, from-github.ts) and the gate logs with the
// verdicts of Tickets without a PR (gate-logs.ts, local-verdicts.ts) — through the span model
// (spans.ts) and its summary (summary.ts). The `runs` IPC domain (src/main/ipc/runs.ts) serves it.
//
// - Nothing is stored (decision 01, Q4): a timeline is computed each time it is opened. The readers
//   only read; the service writes nowhere (ADR-0005).
// - A Run is `<data dir>/autopilot/<run>.jsonl` (src/main/autopilot/journal.ts): the list is the
//   Project's Journals, newest first. A Run of another Project is not found by its id either.
// - What no reader holds the service adds (the table in facts.ts): `run.live` — Autopilot runs this
//   Epic of the Project now, the Journal has no run-stopped and the Run is the Project's newest; `now`;
//   the Pipeline of the Profile.
// - GitHub: only for a Project whose Tickets end with a PR (not Silent mode, not `local-green`). The
//   account is the Profile's `github.account`; without one no comment counts as a verdict or a report
//   (from-github.ts), and the view says so — no account is guessed. gh failing gives «GitHub did not
//   answer» on the PR and CI spans; «Retry» (`retry`) reads gh at once, outside the minute's step.
// - Tickets without a PR (all of them in Silent mode and `local-green`; in full mode those whose
//   branch has no PR in gh's answer) get their marks, pushes and local merge from the marks file and
//   git (local-verdicts.ts). With no answer from gh no Ticket is known to have no PR: none is read so.
// - The live timeline (decision 07): while a Run goes on and a window holds it open, a timer every
//   RECOMPUTE_INTERVAL_MS looks whether its Journal or a transcript it read has grown, and recomputes
//   if so — at most once per interval, however many lines came. gh is read at most once per
//   GITHUB_READ_INTERVAL_MS (the GithubReader keeps its answer that long), and when that interval has
//   passed the timeline is recomputed for it too. A step with nothing new reads no file and sends nothing.
// - A recompute of an open Run takes the new lines only (worfy-perf ticket 10): its Journal is parsed on from
//   the last read (journal-tail.ts), a gate log read once is not read again, and the transcripts are
//   tailed where the transcript index runs — in the app in its worker thread, which also makes the
//   timeline and the summary (run-timelines.ts) and answers what changed of the timeline. A subscriber
//   that takes patches gets what changed of the view (diffRunView of src/shared/ipc/runs.ts); one that
//   does not, the whole view. A worker that stopped is asked once more, and a step that finds it stopped
//   again leaves the Run to the next step. A Run that is over is read whole, once per computation, and
//   kept nowhere.
// - The Auto-approval decisions of the Run (worfy-auto-approve ticket 08) come with its view when it has any;
//   with one in Shadow the view also counts the Shadow decisions of every Run of the Project so far (Q2): the
//   Run's own from its Journal, each other Journal's through the same reader, kept by its size and mtime.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isShadowDecision } from '../../shared/autopilot/auto-approval-summary'
import { isRunId, journalFileName, parseJournal } from '../../shared/autopilot/journal'
import type { CrossMachineGate } from '../../shared/flight-recorder/from-github'
import { githubFacts, githubNoAnswer, type GithubFacts } from '../../shared/flight-recorder/from-github'
import { journalFacts, runGoesOn, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { LostFact, RunFacts, StageEventFact, Timeline } from '../../shared/flight-recorder/spans'
import { applyTimeline, type TimelinePatch } from '../../shared/flight-recorder/patch'
import { diffRunView, type RunAutoApproval, type RunGithub, type RunListItem, type RunPatch, type RunView } from '../../shared/ipc/runs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import type { PipelineStage } from '../../shared/workflow/pipeline'
import { journalDir, listRuns } from '../autopilot/journal'
import { appNow } from '../clock'
import type { GithubHealth } from '../github/github-health'
import { remotePageUrl, type SshHost } from '../github/ssh-host'
import type { ClientId } from '../clients'
import type { readNewLines } from '../claude-home/tail'
import { tookTooLong, workerStopped } from '../usage/transcript-index/client'
import { marksInFile, gitRunner, type GitRunner } from '../workflow/stages'
import { readGateLogs } from './gate-logs'
import { GITHUB_READ_INTERVAL_MS, GithubReader, type NamingTicket } from './github'
import { JournalTail, projectOfLines } from './journal-tail'
import { readLocalVerdicts, type LocalTicket } from './local-verdicts'
import { localRunTimelines, type RunTimelinesPort, type TimelineQuestion } from './run-timelines'
import { readRunTranscripts, type TranscriptReadOptions, type TranscriptRun } from './transcripts'
import { vendorDriver } from '../vendors/registry'
import { labelled } from '../perf/watchdog'

type Env = Readonly<Record<string, string | undefined>>

/** How often an open live Run looks for new lines: the timeline changes at most this often (decision 07). */
export const RECOMPUTE_INTERVAL_MS = 5_000

/** What the timeline needs of the Project's Profile. */
export interface RunProfile {
  /** `_resolved.name`: the folder of its marks file in Silent mode; null when unknown. */
  name: string | null
  mode: 'full' | 'silent'
  /** `workflow.finish`; null when the Profile names none. */
  finish: 'pr-green-ci' | 'local-green' | null
  /** `worktree.base`, the main branch the Tickets merge into, as it is written (mainBranch of main-ref.ts reads it); absent when the Profile names none or was not read. */
  mainBranch?: string
  /** `_resolved.pipeline`, else the default Pipeline. */
  pipeline: readonly PipelineStage[]
  /** `github.account`; null when the Profile names none (`accountReason` says why). */
  account: string | null
  accountReason: string | null
  /** Why `account` could not be read; gh is then not asked, and GitHub counts as not answered for this reason. Absent when it was read. */
  accountUnread?: string
  /** `cross_machine_gate`: the label and report heading of the Wait `other-machine`; null without one. */
  crossMachineGate: CrossMachineGate | null
  /** Why the values above are defaults: the Profile could not be read. Null when it was. */
  reason: string | null
}

/** Whoever gets the timeline of an open Run again after a recompute: a window, a Linked machine's client. */
export interface RunSubscriber {
  id: ClientId
  send(view: RunView): void
  /** Takes what changed since the last view it got instead of the whole view; none — every change comes as `send`. */
  patch?(patch: RunPatch): void
}

export interface FlightRecorderOptions {
  /** WORFY_DATA_DIR (the Journals) and WORFY_CLAUDE_HOME (the transcripts); process.env by default. */
  env?: Env
  /** The Harness home: its gate logs and marks files. */
  harnessHome: string
  /** The root of a Project of this Machine; throws for one that is not in the list. */
  projectRoot: (projectId: string) => string
  profile: (root: string) => Promise<RunProfile>
  /** A read-only gh command in the Project's root as its account (PrTracker.gh of src/main/github/prs.ts). */
  gh: (root: string, args: readonly string[]) => Promise<string>
  /** What gh's reads tell Health check (worfy-auth-check ticket 07, GithubReader); nothing by default. */
  githubHealth?: GithubHealth
  /** Whether Autopilot works on this Epic of the Project now (running or waiting, not stopped); asked for each Epic of a Run's queue. */
  running: (projectId: string, epic: string) => boolean
  /** The branch of each Ticket of the Epic by number (the Ticket's `Branch:` line, else `<epic>/<NN>`). */
  branches?: (root: string, epic: string) => Promise<ReadonlyMap<number, string>>
  /** The Tickets of the Project: a PR that a `PR:` line names is its Ticket's from any fork (github.ts); none by default. */
  tickets?: (root: string) => Promise<readonly NamingTicket[]>
  git?: GitRunner
  /** The host behind the ssh name of remote `origin` (ssh-host.ts); `ssh -G` by default. */
  sshHost?: SshHost
  /** The clock, in ms; main's (appNow, src/main/clock.ts) by default. */
  now?: () => number
  /** Starts the live timer: `tick` every `ms`; answers the stop. setInterval by default. */
  schedule?: (tick: () => Promise<void>, ms: number) => () => void
  /** Where the transcripts are read and the timeline is made (the app's transcript index); in this thread by default. */
  index?: RunTimelinesPort
  /** The incremental read of a file in this thread (src/main/claude-home/tail.ts); replaced in tests to see where a read starts. */
  tail?: typeof readNewLines
  /** The history part of a Vendor's driver, for a Run of another Vendor than Claude (transcripts.ts); the driver's by default. */
  history?: TranscriptReadOptions['history']
}

const iso = (ms: number): string => new Date(ms).toISOString()
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')

/** The Epic and the number of a Ticket `<epic>/<NN>`, as the Journal writes it; null for anything else. */
function ticketParts(ticket: string): { epic: string; num: number } | null {
  const match = /^(.+)\/(\d+)$/u.exec(ticket)
  return match === null ? null : { epic: match[1]!, num: Number(match[2]) }
}

/** Remote `origin` of a Project root: `url` — what git answered, null — git has none (not a repository, no such remote). */
interface OriginRead {
  url: string | null
}

/** One Run a window holds open. */
interface OpenRun {
  projectId: string
  run: string
  subscribers: Map<ClientId, RunSubscriber>
  profile: RunProfile | null
  /** Remote `origin` of the Project root as the last compute read it; undefined — not read yet (OriginRead). */
  origin: OriginRead | undefined
  journal: JournalTail
  /** The timings.json files of the gate read so far (readGateLogs). */
  gateRuns: NonNullable<Parameters<typeof readGateLogs>[0]['known']>
  journalSize: number
  live: boolean
  /**
   * The facts of a Run that does not go on, with no run-stopped in its Journal: cut off by a restart, Autopilot may
   * continue it in the same Journal. Null: it goes on, it stopped, or its timeline could not be computed.
   */
  cutOff: Pick<JournalFacts, 'run' | 'epics'> | null
  githubAt: number | null
  /** The last timeline: its version there, which facts of the transcripts it was made of, and the Run it was asked for. */
  timeline: { version: string; gen: string | null; run: TranscriptRun | null } | null
  /** The last view the subscribers got. */
  last: (RunView & { rev: number }) | null
  /** A recompute in flight; the next one waits for it, so two never interleave their reads. */
  busy: Promise<unknown> | null
}

/** A view made, and what its timeline changed from the entry's last one; null — it was made anew. */
interface Computed {
  view: RunView
  journal: JournalFacts
  timeline: OpenRun['timeline'] & object
  timelinePatch: TimelinePatch | null
  profile: RunProfile
  origin: OriginRead
}

/** A new view of an open Run, and what changed of the one before; null — nothing is told over it. */
interface Recomputed {
  view: RunView & { rev: number }
  patch: RunPatch | null
}

export class FlightRecorder {
  private readonly env: Env
  private readonly now: () => number
  private readonly git: GitRunner
  private readonly github: GithubReader
  private readonly timelines: RunTimelinesPort
  private readonly open_ = new Map<string, OpenRun>()
  /** The number of the last view made of an open Run (RunView.rev); from the clock, so it grows over a restart too. */
  private revs: number
  /** The Project of each Journal, by file: as its run-started line names it, which stays; before there is one, as of the file's stamp. */
  private readonly projects = new Map<string, { project: string | null; stamp: { size: number; mtimeMs: number } | null }>()
  /**
   * The Shadow decisions of each Journal read so far, by file (worfy-auto-approve ticket 08).
   * shortcut: an entry per Journal file, never dropped; redo when the Journals of a data folder run into the thousands.
   */
  private readonly shadowCounts = new Map<string, { size: number; mtimeMs: number; count: number }>()
  private stopTimer: (() => void) | null = null
  private ticking: Promise<void> | null = null

  constructor(private readonly options: FlightRecorderOptions) {
    this.env = options.env ?? process.env
    this.now = options.now ?? appNow
    this.git = options.git ?? gitRunner
    this.revs = this.now()
    this.timelines = options.index ?? localRunTimelines({ env: this.env, ...(options.tail === undefined ? {} : { tail: options.tail }) })
    this.github = new GithubReader({ gh: options.gh, now: this.now, ...(options.githubHealth === undefined ? {} : { health: options.githubHealth }) })
  }

  /** The Runs of the Project, newest first; with `epic`, those whose queue holds that Epic. */
  async list(projectId: string, epic?: string): Promise<RunListItem[]> {
    // A Project that is not in the list has no Runs to show, whatever Journals name it.
    this.options.projectRoot(projectId)
    const items: RunListItem[] = []
    const runs = await listRuns(projectId, { env: this.env })
    const newest = runs[0]?.run
    for (const summary of runs) {
      if (epic !== undefined && !summary.epics.includes(epic)) continue
      const facts = await this.journal(summary.run, projectId).catch(() => null)
      if (facts === null) continue
      const live = this.isLive(projectId, facts, summary.run === newest)
      const { run, forecast } = facts
      items.push({
        run: summary.run,
        epic: facts.epic,
        ...(facts.epics.length > 1 ? { epics: facts.epics } : {}),
        startedAt: run.startedAt,
        stoppedAt: run.stoppedAt,
        reason: run.reason ?? null,
        live,
        tickets: facts.tickets,
        by: (facts.by as RunListItem['by'] | undefined) ?? null,
        mode: facts.mode ?? null,
        forecast: forecast === undefined ? null : { low: forecast.low, high: forecast.high },
        actual: facts.actual ?? null,
      })
    }
    return items
  }

  /** The timeline of a Run of the Project, computed now. */
  async view(projectId: string, run: string): Promise<RunView> {
    return (await this.compute(projectId, run, null, false)).view
  }

  /**
   * The timeline of a Run, and from now on the recomputed one to `subscriber` while the Run goes on, or once a Run
   * cut off by a restart is continued, until `close` or `drop`.
   */
  async open(projectId: string, run: string, subscriber: RunSubscriber): Promise<RunView> {
    // The entry and the subscriber are in place before the first await: a `drop` or `close` while the
    // timeline is computed finds them, and a second open of the same Run joins this entry.
    const key = `${projectId}\n${run}`
    let entry = this.open_.get(key)
    if (entry === undefined) {
      const journal = new JournalTail(this.journalFile(run), run)
      entry = { projectId, run, subscribers: new Map(), profile: null, origin: undefined, journal, gateRuns: new Map(), journalSize: -1, live: false, cutOff: null, githubAt: null, timeline: null, last: null, busy: null }
      this.open_.set(key, entry)
    }
    // The same client opening the Run again comes with a new subscriber; a failed open gives the old one back.
    const before = entry.subscribers.get(subscriber.id)
    entry.subscribers.set(subscriber.id, subscriber)
    try {
      const made = await this.recompute(entry, false)
      // The recompute has read what the next step would have: the others get it too, or a change
      // (a run-stopped line, new transcript lines) would never reach them.
      this.tell(key, entry, made, subscriber)
      this.sync()
      return made.view
    } catch (error) {
      // No timeline to follow: the subscriber goes, and the entry with it when no one else holds it.
      if (entry.subscribers.get(subscriber.id) === subscriber) {
        if (before === undefined) entry.subscribers.delete(subscriber.id)
        else entry.subscribers.set(subscriber.id, before)
      }
      if (entry.subscribers.size === 0 && this.open_.get(key) === entry) this.forget(key, entry)
      this.sync()
      throw error
    }
  }

  /** Stops the timeline of the Run for one subscriber; false if it did not hold it. */
  close(projectId: string, run: string, id: ClientId): boolean {
    const key = `${projectId}\n${run}`
    const entry = this.open_.get(key)
    const closed = entry?.subscribers.delete(id) ?? false
    if (entry !== undefined && entry.subscribers.size === 0) this.forget(key, entry)
    this.sync()
    return closed
  }

  /** A subscriber is gone (its window closed, a Linked machine lost access): every Run it held. */
  drop(id: ClientId): void {
    for (const [key, entry] of this.open_) {
      entry.subscribers.delete(id)
      if (entry.subscribers.size === 0) this.forget(key, entry)
    }
    this.sync()
  }

  /** «Retry»: gh is read for the Run at once, and the new timeline goes to its subscribers too. */
  async retry(projectId: string, run: string): Promise<RunView> {
    const key = `${projectId}\n${run}`
    const entry = this.open_.get(key)
    if (entry === undefined) return (await this.compute(projectId, run, null, true)).view
    const made = await this.recompute(entry, true)
    this.tell(key, entry, made)
    this.sync()
    return made.view
  }

  /**
   * One step of the live timer: each open live Run whose Journal or read transcripts grew, or whose
   * gh answer is older than its interval, is recomputed and sent to its subscribers; so is an open Run cut off by a
   * restart, once Autopilot continues it.
   */
  tick(): Promise<void> {
    // A step that outlasts the interval is not run twice at once: the next one joins it.
    if (this.ticking === null) {
      const step = this.step().finally(() => {
        this.ticking = null
      })
      this.ticking = step
    }
    return this.ticking
  }

  private async step(): Promise<void> {
    for (const [key, entry] of [...this.open_.entries()]) {
      // A Run whose recompute is in flight (an open, a «Retry») is looked at on the next step.
      if ((!entry.live && entry.cutOff === null) || entry.busy !== null || entry.subscribers.size === 0) continue
      const journal = await this.journalSize(entry.run)
      if (journal === entry.journalSize) {
        if (entry.live) {
          const github = entry.githubAt !== null && this.now() - entry.githubAt >= GITHUB_READ_INTERVAL_MS
          if (!github && !(await this.transcriptsGrew(entry))) continue
        } else if (!(await this.continued(entry))) continue
      }
      let made: Recomputed
      try {
        made = await this.recompute(entry, false)
      } catch (error) {
        // The worker that reads the transcripts stopped, and stopped again, or works on longer than a question waits: the
        // next step asks it.
        if (workerStopped(error) || tookTooLong(error)) continue
        // The live timeline ends here: the subscribers get the last one, not live, with the reason; the
        // timer stops looking at this Run (the window may open it again).
        const reason = messageOf(error)
        console.warn(`[flight-recorder] the timeline of Run ${entry.run} could not be recomputed: ${reason}`)
        entry.live = false
        entry.cutOff = null
        this.letGo(entry.run)
        if (entry.last === null) continue
        made = this.next(entry, { ...entry.last, timeline: { ...entry.last.timeline, live: false }, error: `the timeline could not be recomputed: ${reason}` }, null)
      }
      this.tell(key, entry, made)
    }
    this.sync()
  }

  /** Whether a Run the last timeline had as cut off goes on again, though its Journal has nothing new yet. */
  private async continued({ projectId, run, cutOff }: OpenRun): Promise<boolean> {
    // The other Journals are looked at only while Autopilot works on an Epic of this Run.
    return cutOff !== null && this.isLive(projectId, cutOff, true) && this.isLive(projectId, cutOff, await this.isNewest(projectId, run))
  }

  /** Whether the transcripts of an open live Run hold something its last timeline was not made of. */
  private async transcriptsGrew({ run, timeline }: OpenRun): Promise<boolean> {
    if (timeline === null || timeline.run === null) return false
    try {
      return (await this.timelines.runGrew({ file: this.journalFile(run), run: timeline.run }, process.platform)) !== timeline.gen
    } catch {
      // The recompute asks again, and tells what is wrong.
      return true
    }
  }

  /** A new view of an open Run: its number, and what changed of the view before when its timeline came as a patch. */
  private next(entry: OpenRun, made: RunView, timelinePatch: TimelinePatch | null): Recomputed {
    const before = entry.last
    const view = { ...made, rev: ++this.revs }
    entry.last = view
    return { view, patch: before === null || timelinePatch === null ? null : diffRunView(before, view, timelinePatch) }
  }

  /** Gives the subscribers of an open Run its new view, or what changed of it; nothing when it was let go meanwhile. */
  private tell(key: string, entry: OpenRun, { view, patch }: Recomputed, except?: RunSubscriber): void {
    if (this.open_.get(key) !== entry) return
    for (const subscriber of entry.subscribers.values()) {
      if (subscriber === except) continue
      if (patch !== null && subscriber.patch !== undefined) subscriber.patch(patch)
      else subscriber.send(view)
    }
  }

  /** Stops the timer and lets every open Run go. */
  dispose(): void {
    this.open_.clear()
    this.sync()
  }

  /** Whether the Run goes on (runGoesOn of from-journal.ts). */
  private isLive(projectId: string, facts: Pick<JournalFacts, 'run' | 'epics'>, newest: boolean): boolean {
    return runGoesOn(facts, newest, (epic) => this.options.running(projectId, epic))
  }

  private forget(key: string, entry: OpenRun): void {
    this.open_.delete(key)
    // Also when no timeline was made: a computation that failed may have left a tail there.
    this.letGo(entry.run)
  }

  /** What was kept of a Run where its timeline is made goes. */
  private letGo(run: string): void {
    this.timelines.runClose(this.journalFile(run)).catch((error: unknown) => {
      // A worker that stopped keeps nothing.
      if (!workerStopped(error)) console.warn(`[flight-recorder] Run ${run} could not be let go: ${messageOf(error)}`)
    })
  }

  /** The timer runs while an open Run goes on, or was cut off and may be continued. */
  private sync(): void {
    const needed = [...this.open_.values()].some((entry) => (entry.live || entry.cutOff !== null) && entry.subscribers.size > 0)
    if (needed && this.stopTimer === null) {
      const schedule =
        this.options.schedule ??
        ((tick, ms) => {
          const timer = setInterval(() => void tick(), ms)
          return () => clearInterval(timer)
        })
      this.stopTimer = schedule(labelled('timer:flightRecorder.recompute', () => this.tick()), RECOMPUTE_INTERVAL_MS)
    } else if (!needed && this.stopTimer !== null) {
      this.stopTimer()
      this.stopTimer = null
    }
  }

  private recompute(entry: OpenRun, retry: boolean): Promise<Recomputed> {
    const run = async (): Promise<Recomputed> => {
      // Before the read: a line appended meanwhile is another size, and the next step takes it. Kept only with the view made
      // of it: after a compute that failed the next step computes again, whatever else says there is nothing new.
      const journalSize = await this.journalSize(entry.run)
      if (retry) {
        entry.profile = null
        entry.origin = undefined
      }
      let made: Computed
      try {
        made = await this.compute(entry.projectId, entry.run, entry, retry)
      } finally {
        // Let go meanwhile: what this computation left there goes too.
        if (!this.open_.has(`${entry.projectId}\n${entry.run}`)) this.letGo(entry.run)
      }
      entry.journalSize = journalSize
      entry.profile = made.profile
      entry.origin = made.origin
      entry.live = made.view.timeline.live
      entry.cutOff = entry.live || made.journal.run.stoppedAt !== null ? null : { run: made.journal.run, epics: made.journal.epics }
      entry.githubAt = made.view.github.state === 'unused' ? null : made.view.github.at
      entry.timeline = made.timeline
      return this.next(entry, made.view, made.timelinePatch)
    }
    const next = (entry.busy ?? Promise.resolve()).then(run, run)
    const settled = next.catch(() => undefined)
    entry.busy = settled
    void settled.then(() => {
      if (entry.busy === settled) entry.busy = null
    })
    return next
  }

  private journalFile(run: string): string {
    return join(journalDir(this.env), journalFileName(run))
  }

  private async journalSize(run: string): Promise<number> {
    return stat(this.journalFile(run)).then(
      (info) => info.size,
      () => -1,
    )
  }

  /** The facts of the Journal of a Run of the Project, read whole, or with `tail` from its new lines; throws when there is none. */
  private async journal(run: string, projectId: string, tail?: JournalTail): Promise<JournalFacts> {
    const notFound = new Error(`there is no Run ${run} of this Project`)
    if (!isRunId(run)) throw notFound
    let facts: JournalFacts | null
    let project: unknown
    try {
      if (tail !== undefined) ({ facts, project } = await tail.read())
      else {
        const lines = (await readFile(this.journalFile(run), 'utf8')).split('\n').filter((line) => line.trim() !== '')
        facts = journalFacts({ run, lines })
        project = projectOfLines(run, lines)
      }
    } catch (error) {
      if (missing(error)) throw notFound
      throw error
    }
    if (project !== projectId || facts === null) throw notFound
    return facts
  }

  /** The ids of the Journals of the data folder, newest first. */
  private async runIds(): Promise<string[]> {
    const names = await readdir(journalDir(this.env)).catch((error: unknown): string[] => {
      if (missing(error)) return []
      throw error
    })
    return names
      .flatMap((name) => (name.endsWith('.jsonl') && isRunId(name.slice(0, -'.jsonl'.length)) ? [name.slice(0, -'.jsonl'.length)] : []))
      .sort()
      .reverse()
  }

  /** The Project of a Journal, as listRuns reads it; the file is not read again once its run-started line named one. */
  private async projectOf(run: string): Promise<string | null> {
    const file = this.journalFile(run)
    const known = this.projects.get(file)
    if (known !== undefined && known.stamp === null) return known.project
    // The stamp before the read: a line appended meanwhile is another one, and the next question reads it.
    const info = await stat(file).catch(() => null)
    if (info === null) return null
    if (known !== undefined && known.stamp?.size === info.size && known.stamp.mtimeMs === info.mtimeMs) return known.project
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text === null) return null
    const { events } = parseJournal(text)
    const start = events.find((event) => event.kind === 'run-started')
    const project = (start ?? events[0])?.project ?? null
    this.projects.set(file, { project, stamp: start === undefined ? { size: info.size, mtimeMs: info.mtimeMs } : null })
    return project
  }

  /** Whether the Project has no Run after this one. */
  private async isNewest(projectId: string, run: string): Promise<boolean> {
    for (const id of await this.runIds()) {
      if (id <= run) break
      if ((await this.projectOf(id)) === projectId) return false
    }
    return true
  }

  /** Remote `origin` of the Project root (the repository gh reads): its URL, or null when git has none. */
  private async readOrigin(root: string): Promise<OriginRead> {
    const origin = await this.git(root, ['remote', 'get-url', 'origin']).catch(() => null)
    return origin?.code === 0 ? { url: origin.stdout.trim() } : { url: null }
  }

  /** A question to whoever reads the transcripts; a worker that stopped is asked once more: the question starts another. */
  private async ask<T>(question: () => Promise<T>): Promise<T> {
    try {
      return await question()
    } catch (error) {
      if (!workerStopped(error)) throw error
      return question()
    }
  }

  /** The view of a Run, computed now; `entry` — the open Run it is for, with what it has read so far. */
  private async compute(projectId: string, run: string, entry: OpenRun | null, retry: boolean): Promise<Computed> {
    const journal = await this.journal(run, projectId, entry?.journal)
    const root = this.options.projectRoot(projectId)
    const now = this.now()
    const live = this.isLive(projectId, journal, await this.isNewest(projectId, run))
    const end = journal.run.stoppedAt ?? (live ? null : (journal.run.lastSeenAt ?? null))
    // An open Run keeps its Profile, but one whose account could not be read only as long as an answer of GitHub.
    const kept = entry?.profile ?? null
    const keptAt = kept?.accountUnread === undefined ? null : (entry?.githubAt ?? null)
    const again = keptAt !== null && now - keptAt >= GITHUB_READ_INTERVAL_MS
    const profile = kept === null || again ? await this.options.profile(root) : kept
    // Remote `origin`, read at most once here and kept by an open Run: the marks file and the repository page ask it.
    let origin = entry?.origin
    const originOf = async (): Promise<OriginRead> => (origin ??= await this.readOrigin(root))

    // The transcripts of a Claude Run are read where its timeline is made (below); another Vendor's history here.
    const asked: TranscriptRun = { epic: journal.epic, root, startedAt: journal.run.startedAt, stoppedAt: end, waves: journal.waves, vendor: journal.vendor }
    const claude = (journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    const transcripts = claude ? null : await readRunTranscripts(asked, { env: this.env, history: this.options.history ?? ((vendor) => vendorDriver(vendor).history) })

    // The branches of the Tickets: the gh read and the Tickets without a PR need them. Each Epic of a
    // queue Run has its own Tickets: a Ticket's branch is read from its own Epic.
    const ticketEpics = [...new Set([...journal.epics, ...journal.tickets.flatMap((ticket) => ticketParts(ticket)?.epic ?? [])])]
    const known = new Map(await Promise.all(ticketEpics.map(async (epic) => [epic, (await this.options.branches?.(root, epic).catch(() => null)) ?? null] as const)))
    const branchOf = (ticket: string): string => {
      const parts = ticketParts(ticket)
      return (parts === null ? undefined : known.get(parts.epic)?.get(parts.num)) ?? ticket
    }
    const tickets = journal.tickets.map((ticket) => ({ ticket, branch: branchOf(ticket) }))

    // GitHub.
    let github: GithubFacts = { ticketEvents: [], work: [], waits: [], lost: [] }
    let githubState: RunGithub
    let withPr: Set<string> | null = new Set()
    if (profile.mode === 'silent' || profile.finish === 'local-green') {
      githubState = { state: 'unused', reason: profile.mode === 'silent' ? 'Silent mode: the Tickets end without a PR' : 'workflow.finish is local-green: the Tickets end without a PR' }
    } else {
      const read =
        profile.accountUnread === undefined
          ? await this.github.read(root, tickets.map(({ branch }) => branch), { retry, tickets: (await this.options.tickets?.(root).catch(() => [])) ?? [] })
          : { answer: null, error: profile.accountUnread, at: again ? now : (keptAt ?? now) }
      if (read.answer === null) {
        github = githubNoAnswer()
        githubState = { state: 'no-answer', at: read.at, reason: read.error }
        withPr = null
      } else {
        github = githubFacts(read.answer, { tickets, window: { start: journal.run.startedAt, end }, account: profile.account, crossMachineGate: profile.crossMachineGate })
        githubState = { state: 'answered', at: read.at, account: profile.account, accountReason: profile.account === null ? (profile.accountReason ?? 'the Profile names no github.account') : null }
        // An undecided PR may be the Ticket's: such a Ticket is not one without a PR.
        withPr = new Set([...read.answer.prs, ...(read.answer.undecided?.prs ?? [])].flatMap((pr) => (typeof pr.headRefName === 'string' ? [pr.headRefName] : [])))
      }
    }

    // The gate logs of the Run's window.
    const gate = await readGateLogs({ harnessHome: this.options.harnessHome, since: journal.run.startedAt, until: end, now, ...(entry === null ? {} : { known: entry.gateRuns }) })

    // The Tickets without a PR that were worked on (a status other than open): marks file and git.
    let local: { ticketEvents: StageEventFact[]; lost: LostFact[] } = { ticketEvents: [], lost: [] }
    const worked = new Set(journal.ticketEvents.filter((event) => event.event === 'status' && event.state !== 'open').map((event) => event.ticket))
    const localTickets: LocalTicket[] =
      withPr === null
        ? []
        : tickets.flatMap(({ ticket, branch }) => {
            const parts = ticketParts(ticket)
            return worked.has(ticket) && !withPr.has(branch) && parts !== null ? [{ ticket, epic: parts.epic, num: parts.num, branch }] : []
          })
    if (localTickets.length > 0) {
      const inFile = profile.name !== null && (await marksInFile(profile, async () => (await originOf()).url !== null))
      local = await readLocalVerdicts({ repo: root, tickets: localTickets, marksFile: inFile && profile.name !== null ? { harnessHome: this.options.harnessHome, project: profile.name } : null, mainBranch: profile.mainBranch, git: this.git })
    }

    const facts: RunFacts = {
      run: { ...journal.run, live },
      now: iso(now),
      pipeline: profile.pipeline,
      waves: journal.waves,
      ticketEvents: [...journal.ticketEvents, ...github.ticketEvents, ...local.ticketEvents],
      work: [...(transcripts?.work ?? []), ...github.work, ...gate.work],
      retryCauses: journal.retryCauses,
      waits: [...journal.waits, ...github.waits],
      turns: transcripts?.turns ?? [],
      lost: [...(transcripts?.lost ?? []), ...github.lost, ...gate.lost, ...local.lost],
      orchestratorMarks: journal.orchestratorMarks,
    }
    const question: TimelineQuestion = { file: this.journalFile(run), run: claude ? asked : null, facts, known: entry?.timeline?.version ?? null, keep: entry !== null }
    const answer = await this.ask(() => this.timelines.runTimeline(question, process.platform))
    const before = entry?.last ?? null
    let timeline: Timeline
    let timelinePatch: TimelinePatch | null = null
    if ('whole' in answer.timeline) timeline = answer.timeline.whole
    else {
      if (before === null) throw new Error('a patch of a timeline that was not made')
      timelinePatch = answer.timeline.patch
      timeline = applyTimeline(before.timeline, timelinePatch)
    }
    const read = await originOf()
    const repoUrl = read.url === null ? null : await remotePageUrl(read.url, this.options.sshHost)
    const view: RunView = { projectId, run, epic: journal.epic, ...(journal.epics.length > 1 ? { epics: journal.epics } : {}), timeline, summary: answer.summary, github: githubState, repoUrl, profileReason: profile.reason, skippedLines: journal.skipped, error: null }
    const autoApproval = await this.autoApproval(projectId, run, journal)
    if (autoApproval !== null) view.autoApproval = autoApproval
    if (journal.guard.length > 0) view.guard = journal.guard
    return { view, journal, timeline: { version: answer.version, gen: answer.gen, run: question.run }, timelinePatch, profile, origin: read }
  }

  /** The Run's Auto-approval decisions and, with one in Shadow, the Project's Shadow decisions so far; null without a decision. */
  private async autoApproval(projectId: string, run: string, journal: JournalFacts): Promise<RunAutoApproval | null> {
    if (journal.autoApproval.length === 0) return null
    const decisions = journal.autoApproval.flatMap((each) => (each.mode === 'all' ? [] : [{ ...each, mode: each.mode }]))
    const allowed = journal.autoApproval.flatMap((each) => (each.mode === 'all' ? [{ ...each, mode: each.mode }] : []))
    const all = allowed.length === 0 ? {} : { all: allowed }
    let shadowSoFar = decisions.filter(isShadowDecision).length
    if (shadowSoFar === 0) return { decisions, shadowSoFar: null, ...all }
    for (const id of await this.runIds()) if (id !== run && (await this.projectOf(id)) === projectId) shadowSoFar += await this.shadowDecisions(id)
    return { decisions, shadowSoFar, ...all }
  }

  /**
   * The Shadow decisions of one Run's Journal, read by the reader of the view (journalFacts) so a line of another
   * shape counts in neither; kept by the file's size and mtime, so a recompute reads again only a Journal that
   * changed. A file gone meanwhile counts none.
   */
  private async shadowDecisions(run: string): Promise<number> {
    const file = this.journalFile(run)
    // The size before the read: a line appended meanwhile changes it, and the next recompute counts again.
    const info = await stat(file).catch(() => null)
    if (info === null) return 0
    const kept = this.shadowCounts.get(file)
    if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept.count
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text === null) return 0
    const facts = journalFacts({ run, lines: text.split('\n').filter((line) => line.trim() !== '') })
    const count = facts?.autoApproval.filter(isShadowDecision).length ?? 0
    this.shadowCounts.set(file, { size: info.size, mtimeMs: info.mtimeMs, count })
    return count
  }
}
