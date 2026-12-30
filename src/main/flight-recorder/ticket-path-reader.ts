// The reader of a Ticket's life (worfy-ticket-path ticket 03): the events of one Ticket from the sources of Flight
// Recorder and the history of its `Status:` line, turned into its path by the model of ticket 01
// (src/shared/flight-recorder/ticket-path.ts). The app has one (src/main/ipc/ticket-path.ts): the card's `↺N`, the
// popover «path» and the summary of an Epic read paths through its channels, and a Linked machine calls them by the
// Project's id as a window of this Machine does, and gets the same answer.
//
// - The sources: GitHub by the Ticket's branch (github.ts: its PRs and the runs of the branch — at most 2 gh calls; the
//   runs of a merge commit change no Stage and are not read), the history of the Ticket file's `Status:` line in the git
//   repository its Tickets root is in (src/main/work-track/ticket-status.ts, only that file: 2 `git log`; in Silent mode
//   the Workflow folder, ADR-0042), and for a Ticket without a PR the marks file and the reflog of its branch
//   (local-verdicts.ts), as the Run service reads them. Only Projects whose Tickets end with a PR ask GitHub. A Tickets
//   root in no git repository, or a Status line git does not hold yet, gives the Status line of the workflow model.
// - Kept in memory while worfy is open; nothing is written anywhere (ADR-0005), and a path is computed from the events
//   each time it is read, never stored (ADR-0092).
// - The Tickets in work (`claimed`, `blocked`: neither Queued nor Done) of the watched Projects are read again every
//   POLL_INTERVAL_MS, at most POLL_GH_CALLS gh calls an interval for every Project together — the quota is one per
//   account, shared with PR inbox and CI (owner 2026-12-04, question 1 of the spec: about 360 calls an hour). An
//   interval begins POLL_INTERVAL_MS after the last at the earliest, never because the timer starts again or another
//   Project is watched. Those read longest ago go first, the rest wait for the next interval. Any other Ticket is read when asked and kept; one that
//   left work is forgotten, so the next request reads its end. A path is kept with the state and the `statusAt` its Ticket
//   had: once the workflow model has others, the next request reads it again (worfy-polish 456) — a Ticket read in Queued
//   may go through its whole work while no window shows the Project and nothing is polled. While a Ticket is read for the
//   first time, or again after such a move, it is «reading», not an empty or an old path.
// - A path a source did not answer for (gh, the Profile's account, git) is read again when asked once POLL_INTERVAL_MS
//   have passed, as a failed read is, and stays on screen meanwhile (worfy-polish 469). A reason that does not pass by
//   itself (SEVERAL_REPOS, NO_HISTORY, a source that is gone) is no cause to read again. A person's «Retry» waits for the
//   interval too when the read asked gh, so a failing GitHub is asked for a Ticket at most once an interval.
// - The summary of an Epic (ticket 06) reads the paths of all its Tickets when asked (`readEpic`): one gh search for the
//   PRs of every branch of the Epic, then the runs of each branch with a PR; never by the poll.
// - gh failing gives the path of the local sources and the reason; reads run one after another, so a poll does not
//   burst gh, and they are child processes: the main thread only parses their small answers.
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { LOST_SOURCE_LABELS, type StageEventFact } from '../../shared/flight-recorder/facts'
import { githubFacts } from '../../shared/flight-recorder/from-github'
import { ticketPath, type TicketPath } from '../../shared/flight-recorder/ticket-path'
import { parseStatusValue, statusInstant } from '../../shared/work-track/status-value'
import type { Ticket } from '../../shared/workflow/types'
import { appNow } from '../clock'
import type { GithubHealth } from '../github/github-health'
import { readTicketStatusChanges, type GitLines } from '../work-track/ticket-status'
import { branchOfTicket, gitRunner, marksInFile, type GitRunner } from '../workflow/stages'
import { GithubReader, type GithubRead, type NamingTicket } from './github'
import { readLocalVerdicts } from './local-verdicts'
import type { RunProfile } from './service'

/** How often the Tickets in work of the watched Projects are read again. */
export const POLL_INTERVAL_MS = 5 * 60_000
/** The gh calls of the polls in one interval at most, every Project together: about 360 an hour. */
export const POLL_GH_CALLS = 30
/** What one Ticket's read may cost in gh: the PRs of its branch and the runs of the branch. */
export const GH_CALLS_PER_TICKET = 2
/** How much sooner than the clock says a step of the poll timer may come; it waits for the interval's end. */
export const TIMER_EARLY_MS = 1000
/** The start of a Ticket's history: before any Ticket file was written. */
export const HISTORY_SINCE = '2001-01-01T00:00:00.000Z'
/** Why a path has only the current Status line. */
export const NO_HISTORY = 'the Tickets root is not in a git repository: only the current Status line is known'
/** Why the same, when git itself gave no answer (it did not start, or ran out of time): the next read may have the history. */
export const GIT_NO_ANSWER = 'the history of its Status line was not read: git did not answer'
/**
 * Why a path of a Project over several repositories has no GitHub facts: its root holds the repositories and is none
 * itself, so gh, the marks and the reflog are not read there (ADR-0045; the checks read each repository on its own).
 */
export const SEVERAL_REPOS = 'a Project over several repositories: GitHub, the marks and the reflog are not read'

/** What the reader needs of a Ticket: the workflow model's Ticket, with the lines that name its PRs. */
export type TicketRef = Pick<Ticket, 'epic' | 'num' | 'branch' | 'state' | 'statusAt'> & NamingTicket

export type TicketPathState =
  /** The first read of the Ticket goes on. */
  | { state: 'reading' }
  /**
   * `problems`: the sources that did not answer, in words («GitHub did not answer: …», «branch deleted»). `retry` is there
   * when one of them may answer another time: `now` — the read ran no gh, so a person's «Retry» reads at once; `later` —
   * it did, so the path is read again no sooner than POLL_INTERVAL_MS after this read.
   */
  | { state: 'read'; path: TicketPath; at: number; problems: string[]; retry?: 'now' | 'later' }
  /** The Project or its Profile could not be read; asked again after POLL_INTERVAL_MS. */
  | { state: 'failed'; reason: string; at: number }

type Settled = Exclude<TicketPathState, { state: 'reading' }>

export type TicketPathListener = (projectId: string, ticket: string, state: TicketPathState) => void

export interface TicketPathReaderOptions {
  /** The root of a Project of this Machine; throws for one that is not in the list. */
  projectRoot: (projectId: string) => string
  /** The Tickets root of the Project (`ticketsRoot` of src/main/workflow/folder.ts); `<root>/.scratch` by default. */
  ticketsRoot?: (root: string) => Promise<string>
  /** Whether the Project spans several repositories (the `repos` of its layout); false by default. */
  severalRepos?: (root: string) => Promise<boolean>
  profile: (root: string) => Promise<RunProfile>
  /** A read-only gh command in the Project's root as its account (PrTracker.gh of src/main/github/prs.ts). */
  gh: (root: string, args: readonly string[]) => Promise<string>
  /** The Tickets of the Project (the workflow model): the poll reads those in work. */
  tickets: (root: string) => Promise<readonly TicketRef[]>
  /** The Harness home: its marks files. */
  harnessHome: string
  githubHealth?: GithubHealth
  git?: GitRunner
  now?: () => number
  /** Starts the poll: `tick` every `ms`; answers the stop. setInterval by default. */
  schedule?: (tick: () => Promise<void>, ms: number) => () => void
  log?: (message: string) => void
}

interface Entry {
  state: Settled | null
  /** Where the Ticket stood (standingOf) when `state` was read. */
  standing: string | null
  running: Promise<Settled> | null
  /** Where the Ticket stands in the read that goes on. */
  runningStanding: string | null
  /** Whether the poll made the last read; its own reads are an interval apart by its timer. */
  polled: boolean
}

/** A Ticket of an Epic and its path, read or failed (`readEpic`). */
export interface EpicTicketPath {
  ticket: string
  state: Settled
}

/** The sources that did not answer for a path, in words, and whether one of them may answer another time. */
interface Unread {
  problems: string[]
  passing: boolean
}

/** What the Tickets of one read of an Epic share: the Profile, read once, and GitHub, one search for every branch. */
interface SharedRead {
  profile: RunProfile
  /** A Project over several repositories (SEVERAL_REPOS): GitHub, the marks and the reflog are not read. */
  several: boolean
  /** null: the Project's Tickets end with no PR, or it spans several repositories; GitHub is not asked. */
  github: Promise<GithubRead> | null
}

const READING: TicketPathState = { state: 'reading' }
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const pad = (num: number): string => String(num).padStart(2, '0')
/** A Ticket as the facts name it: `<epic>/<NN>`. */
export const ticketIdOf = (ref: Pick<Ticket, 'epic' | 'num'>): string => `${ref.epic}/${pad(ref.num)}`
/** Where a Ticket stands in the workflow model: a path read at another standing misses what came since. */
const standingOf = (ref: TicketRef): string => `${ref.state} ${ref.statusAt ?? ''}`
const inWork = (ref: TicketRef): boolean => ref.state === 'work' || ref.state === 'blocked'
/** What the reader keeps of a Ticket of the workflow model. */
const refOf = (found: TicketRef): TicketRef => ({ epic: found.epic, num: found.num, state: found.state, branch: found.branch ?? null, statusAt: found.statusAt ?? null, repo: found.repo, pr: found.pr, repos: found.repos, prs: found.prs })
/** Whether the Project's Tickets end with a PR, so GitHub holds their life. */
const asksGithub = (profile: RunProfile): boolean => profile.mode !== 'silent' && profile.finish !== 'local-green'
const STATE_OF: Partial<Record<Ticket['state'], 'claimed' | 'blocked' | 'done'>> = { work: 'claimed', blocked: 'blocked', done: 'done' }

/**
 * The Status line of the workflow model as an event, when git does not hold it: no history, or a later state than its
 * last change. A date alone is placed at the start of that day, but not before what the other sources know.
 */
function modelStatus(ticket: string, ref: TicketRef, last: StageEventFact | undefined): StageEventFact | null {
  const state = STATE_OF[ref.state]
  if (state === undefined || (last?.event === 'status' && last.state === state) || !ref.statusAt) return null
  const time = parseStatusValue(`${state} ${ref.statusAt}`)?.time ?? null
  let at = statusInstant(time, 'Z')
  if (at === null && time?.kind === 'date') at = new Date(Math.max(Date.parse(`${time.date}T00:00:00Z`), last === undefined ? 0 : Date.parse(last.at))).toISOString()
  if (at === null || Number.isNaN(Date.parse(at)) || (last !== undefined && Date.parse(at) < Date.parse(last.at))) return null
  return { ticket, at, source: 'git', event: 'status', state }
}

const defaultSchedule = (tick: () => Promise<void>, ms: number): (() => void) => {
  const timer = setInterval(() => void tick(), ms)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** Reads and keeps the paths of Tickets; polls the Tickets in work of the Projects watched. */
export class TicketPathReader {
  private readonly entries = new Map<string, Entry>()
  /** The watches of each Project. */
  private readonly watches = new Map<string, number>()
  private readonly lastPoll = new Map<string, number>()
  /** The Tickets in work at each Project's last poll. */
  private readonly working = new Map<string, Set<string>>()
  private readonly listeners = new Set<TicketPathListener>()
  private readonly github: GithubReader
  private readonly git: GitRunner
  private readonly lines: GitLines
  private readonly now: () => number
  private stopTimer: (() => void) | null = null
  /** The gh calls the polls may still spend in this interval, every Project together. */
  private left = POLL_GH_CALLS
  /** When this interval of the budget began; a new one begins POLL_INTERVAL_MS after it at the earliest. */
  private intervalAt: number | null = null
  private running: Promise<void> | null = null
  /** The Projects to poll once the running poll ends. */
  private readonly queued = new Set<string>()

  constructor(private readonly options: TicketPathReaderOptions) {
    this.now = options.now ?? appNow
    this.git = options.git ?? gitRunner
    this.lines = async (repo, args, onLine) => {
      const out = await this.git(repo, args)
      // Lines as readline gives them to the spawned git of ticket-status.ts: without a `\r` of Windows.
      for (const line of out.stdout.split('\n')) onLine(line.endsWith('\r') ? line.slice(0, -1) : line)
      return { code: out.code, stderr: '' }
    }
    this.github = new GithubReader({ gh: options.gh, now: this.now, mergeRuns: false, ...(options.githubHealth === undefined ? {} : { health: options.githubHealth }) })
  }

  /** The Ticket of the Project's workflow model with this Epic and number; null when the model holds none. */
  async lookup(projectId: string, epic: string, num: number): Promise<TicketRef | null> {
    const tickets = await this.options.tickets(this.options.projectRoot(projectId))
    const found = tickets.find((ref) => ref.epic === epic && ref.num === num)
    return found === undefined ? null : refOf(found)
  }

  /**
   * The Ticket as the workflow model has it now. A read that waited its turn asks for it again: with the Ticket of before
   * the wait it would put an older path in the place of one read meanwhile. `ref` itself when the model does not answer.
   */
  private async current(projectId: string, ref: TicketRef): Promise<TicketRef> {
    return (await this.lookup(projectId, ref.epic, ref.num).catch(() => null)) ?? ref
  }

  /**
   * The path of the Ticket as known now: kept, or «reading» while the read this call starts goes on. `retry` — a person
   * asks again for a path a source did not answer for: «reading» when it is read again, the kept path when it is too soon.
   */
  get(projectId: string, ref: TicketRef, { retry = false }: { retry?: boolean } = {}): TicketPathState {
    const entry = this.entries.get(this.key(projectId, ref))
    // A path stays while its Ticket is read again, by the poll or by this call.
    const kept = !retry && entry?.state?.state === 'read' && entry.standing === standingOf(ref) ? entry.state : READING
    if (entry?.running) {
      if (kept === READING) void this.read(projectId, ref)
      return kept
    }
    if (entry?.state && !this.stale(entry, ref, retry)) return entry.state
    void this.fetch(projectId, ref)
    return kept
  }

  /** The path of the Ticket: kept, else read now. */
  read(projectId: string, ref: TicketRef): Promise<TicketPathState> {
    return this.settled(projectId, ref)
  }

  /** The path of the Ticket where it stands now: kept, or being read, else read now with what a read of its Epic `shared`. */
  private async settled(projectId: string, ref: TicketRef, shared?: SharedRead): Promise<Settled> {
    const entry = this.entries.get(this.key(projectId, ref))
    if (entry?.running) {
      if (entry.runningStanding === standingOf(ref)) return entry.running
      // The Ticket moved on while it is read: that read ends first, so one Ticket is never read twice at once.
      await entry.running
      const now = await this.current(projectId, ref)
      return this.settled(projectId, now, standingOf(now) === standingOf(ref) ? shared : undefined)
    }
    if (entry?.state && !this.stale(entry, ref)) return entry.state
    return this.fetch(projectId, ref, shared)
  }

  /**
   * The paths of every Ticket of the Epic, for its summary (worfy-ticket-path ticket 06): read when asked, never by the
   * poll. A path kept, or being read, is taken as it is; the others are read now, one after another, and kept like any
   * path asked for. They read the Profile once, and GitHub with one search for the PRs of every branch of the Epic
   * (`head:<epic>/`) and then the runs of each branch with a PR: at most 1 + N gh calls for N Tickets, where a read of each
   * costs 2N (the spec allowed 3N).
   */
  async readEpic(projectId: string, epic: string): Promise<EpicTicketPath[]> {
    const root = this.options.projectRoot(projectId)
    const refs = (await this.options.tickets(root)).filter((ref) => ref.epic === epic).map(refOf)
    const unread = refs.filter((ref) => {
      const entry = this.entries.get(this.key(projectId, ref))
      if (entry?.running) return entry.runningStanding !== standingOf(ref)
      return !entry?.state || this.stale(entry, ref)
    })
    let shared: SharedRead | undefined
    if (unread.length > 0) {
      try {
        const profile = await this.options.profile(root)
        // No search in the root of a Project over several repositories either: it is none itself.
        const several = await this.several(root)
        shared = { profile, several, github: !several && asksGithub(profile) && profile.accountUnread === undefined ? this.github.read(root, unread.map(branchOfTicket), { prefix: `${epic}/`, retry: unread.some((ref) => this.moved(projectId, ref)), tickets: unread }) : null }
      } catch {
        // Each Ticket's read asks the Profile again and fails with the reason.
      }
    }
    const paths: EpicTicketPath[] = []
    for (const listed of refs) {
      const ref = await this.current(projectId, listed)
      // The search holds the branches unread at the start only, as they stood then: a path forgotten by the poll, failed
      // and gone stale, or of a Ticket that moved on while this loop ran is read by its own branch.
      const own = unread.includes(listed) && standingOf(ref) === standingOf(listed) ? shared : undefined
      // Kept at the start: the interval of a source that did not answer may end while this loop runs, and a read by its
      // own branch then would pass 1 + N calls.
      const kept = unread.includes(listed) ? undefined : this.entries.get(this.key(projectId, ref))
      if (kept?.running === null && kept.state?.state === 'read' && kept.standing === standingOf(ref)) {
        paths.push({ ticket: ticketIdOf(ref), state: kept.state })
        continue
      }
      paths.push({ ticket: ticketIdOf(ref), state: await this.settled(projectId, ref, own) })
    }
    return paths
  }

  /** Told of every path read. */
  subscribe(listener: TicketPathListener): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /**
   * Polls the Tickets in work of the Project while it is watched: now, unless it was polled within the interval, and
   * at every step of the reader's one timer. Answers the stop of this watch.
   */
  watch(projectId: string): () => void {
    this.watches.set(projectId, (this.watches.get(projectId) ?? 0) + 1)
    if (this.stopTimer === null) this.stopTimer = (this.options.schedule ?? defaultSchedule)(() => this.tick(), POLL_INTERVAL_MS)
    const last = this.lastPoll.get(projectId)
    if (last === undefined || this.now() - last >= POLL_INTERVAL_MS) {
      this.budget()
      void this.poll([projectId])
    }
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      const count = (this.watches.get(projectId) ?? 1) - 1
      if (count > 0) {
        this.watches.set(projectId, count)
        return
      }
      this.watches.delete(projectId)
      if (this.watches.size === 0 && this.stopTimer !== null) {
        this.stopTimer()
        this.stopTimer = null
      }
    }
  }

  /** Whether a poll goes on now. */
  polling(): boolean {
    return this.running !== null
  }

  /** A step of the timer: a new interval's budget if the last one is over, and every watched Project polled. */
  private async tick(): Promise<void> {
    // The timer and the clock are not one clock: a step may come a moment before the interval is over, and waits for it.
    const early = this.intervalAt === null ? 0 : this.intervalAt + POLL_INTERVAL_MS - this.now()
    if (this.intervalAt !== null && early > 0 && early <= TIMER_EARLY_MS) {
      const due = this.intervalAt + POLL_INTERVAL_MS
      await sleep(early)
      this.begin(due)
    } else this.budget()
    return this.poll([...this.watches.keys()])
  }

  /**
   * Begins a new interval of 30 gh calls once POLL_INTERVAL_MS have passed since the last began — never sooner, whether
   * the timer starts again or another Project is watched. Intervals begin 5 minutes apart at least, so the polls spend
   * at most 30 in an interval and 360 in the hour from any interval's start.
   */
  private budget(): void {
    const now = this.now()
    if (this.intervalAt === null || now - this.intervalAt >= POLL_INTERVAL_MS) this.begin(now)
  }

  private begin(at: number): void {
    this.intervalAt = at
    this.left = POLL_GH_CALLS
  }

  /** Polls these Projects, after the poll that goes on now if there is one. */
  private poll(projects: readonly string[]): Promise<void> {
    for (const projectId of projects) this.queued.add(projectId)
    this.running ??= (async () => {
      try {
        while (this.queued.size > 0) {
          const batch = [...this.queued]
          this.queued.clear()
          await this.pollOnce(batch)
        }
      } finally {
        this.running = null
      }
    })()
    return this.running
  }

  /** Reads the Tickets in work of the Projects again, as many as the interval's budget pays for, those read longest ago first. */
  private async pollOnce(projects: readonly string[]): Promise<void> {
    const due: { projectId: string; ref: TicketRef }[] = []
    for (const projectId of projects) {
      if (!this.watches.has(projectId)) continue
      try {
        const tickets = (await this.options.tickets(this.options.projectRoot(projectId))).filter(inWork)
        this.lastPoll.set(projectId, this.now())
        const now = new Set(tickets.map(ticketIdOf))
        // A Ticket that left work is forgotten — once its read ends, when one goes on: the next request reads its end.
        for (const id of this.working.get(projectId) ?? []) {
          if (!now.has(id)) this.forget(`${projectId}\n${id}`)
        }
        this.working.set(projectId, now)
        due.push(...tickets.map((ref) => ({ projectId, ref })))
      } catch (error) {
        ;(this.options.log ?? ((message: string) => console.warn(message)))(`[ticket-path] the Tickets in work of ${projectId} were not read: ${messageOf(error)}`)
      }
    }
    const readAt = (item: { projectId: string; ref: TicketRef }): number => this.entries.get(this.key(item.projectId, item.ref))?.state?.at ?? -Infinity
    for (const item of due.sort((a, b) => readAt(a) - readAt(b))) {
      if (this.left < GH_CALLS_PER_TICKET) break
      const ref = await this.current(item.projectId, item.ref)
      // Out of work since this poll began: its end is read when asked.
      if (!inWork(ref)) continue
      const entry = this.entries.get(this.key(item.projectId, ref))
      // GitHub did not answer for it when it was asked for within the interval: this poll does not ask again.
      if (entry?.state?.state === 'read' && entry.state.retry === 'later' && !entry.polled && !this.stale(entry, ref)) continue
      this.left -= GH_CALLS_PER_TICKET
      await (entry?.running ?? this.fetch(item.projectId, ref, undefined, true))
    }
  }

  /** Stops the poll; what is kept stays until the reader goes. */
  dispose(): void {
    this.stopTimer?.()
    this.stopTimer = null
    this.watches.clear()
  }

  private key(projectId: string, ref: Pick<Ticket, 'epic' | 'num'>): string {
    return `${projectId}\n${ticketIdOf(ref)}`
  }

  private forget(key: string): void {
    const entry = this.entries.get(key)
    if (entry === undefined) return
    if (entry.running === null) {
      this.entries.delete(key)
      return
    }
    void entry.running.then(() => {
      if (this.entries.get(key) === entry && entry.running === null) this.entries.delete(key)
    })
  }

  /**
   * Whether what is kept does not hold for the Ticket any more: it stands elsewhere now, or the read failed, or missed a
   * source that may answer now, the poll's interval ago — at once when a person asks (`byHand`) and that read ran no gh.
   * Any other path is read again only by the poll.
   */
  private stale(entry: Entry, ref: TicketRef, byHand = false): boolean {
    if (entry.standing !== standingOf(ref)) return true
    if (entry.state === null) return false
    const retry = entry.state.state === 'failed' ? 'now' : entry.state.retry
    if (retry === undefined) return false
    return (byHand && retry === 'now') || this.now() - entry.state.at >= POLL_INTERVAL_MS
  }

  /**
   * Whether the Ticket stands elsewhere than when its path was read. Then GitHub is asked at once: its answer of the last
   * minute (GITHUB_READ_INTERVAL_MS) may be older than the move, and the path made of it would be kept.
   */
  private moved(projectId: string, ref: TicketRef): boolean {
    const entry = this.entries.get(this.key(projectId, ref))
    return entry !== undefined && entry.state !== null && entry.standing !== standingOf(ref)
  }

  private fetch(projectId: string, ref: TicketRef, shared?: SharedRead, polled = false): Promise<Settled> {
    const key = this.key(projectId, ref)
    const entry = this.entries.get(key) ?? { state: null, standing: null, running: null, runningStanding: null, polled }
    this.entries.set(key, entry)
    const standing = standingOf(ref)
    const running = this.compute(projectId, ref, this.moved(projectId, ref), shared).then((state) => {
      entry.state = state
      entry.standing = standing
      entry.running = null
      entry.polled = polled
      for (const listener of this.listeners) listener(projectId, ticketIdOf(ref), state)
      return state
    })
    entry.running = running
    entry.runningStanding = standing
    return running
  }

  /** The changes of the Ticket file's Status line, from the git repository its Tickets root is in. */
  private async statusEvents(root: string, profile: Pick<RunProfile, 'mainBranch' | 'finish'>, ref: TicketRef, ticket: string, unread: Unread): Promise<StageEventFact[]> {
    const events: StageEventFact[] = []
    const ticketsRoot = this.options.ticketsRoot === undefined ? join(root, '.scratch') : await this.options.ticketsRoot(root)
    const where = await this.git(ticketsRoot, ['rev-parse', '--show-toplevel', '--show-prefix'])
    if (where.code === 0) {
      const [top = '', prefix = ''] = where.stdout.split('\n').map((line) => line.replace(/\r$/u, ''))
      // Its own file only, `NN-<slug>.md` or `NN.md`.
      const files = [`${prefix}${ref.epic}/issues/${pad(ref.num)}-*.md`, `${prefix}${ref.epic}/issues/${pad(ref.num)}.md`]
      try {
        for (const change of await readTicketStatusChanges({ repo: top, base: profile.mainBranch, finish: profile.finish, since: HISTORY_SINCE, prefix, pathspec: files, lines: this.lines })) {
          if (change.epic === ref.epic && Number(change.ticket) === ref.num) events.push({ ticket, at: change.at, source: 'git', event: 'status', state: change.to })
        }
      } catch (error) {
        unread.problems.push(`the history of its Status line was not read: ${messageOf(error)}`)
        unread.passing = true
      }
    } else if (where.code === null) {
      unread.problems.push(GIT_NO_ANSWER)
      unread.passing = true
    } else unread.problems.push(NO_HISTORY)
    const current = modelStatus(ticket, ref, events.at(-1))
    if (current !== null) events.push(current)
    return events
  }

  /** Whether the Project at `root` spans several repositories (SEVERAL_REPOS); unknown is one, as before. */
  private async several(root: string): Promise<boolean> {
    return (await this.options.severalRepos?.(root)) === true
  }

  /** The path of the Ticket from its sources; `retry` — gh runs at once; `shared` — the Profile and GitHub a read of its Epic has read already. */
  private async compute(projectId: string, ref: TicketRef, retry: boolean, shared?: SharedRead): Promise<Settled> {
    const ticket = ticketIdOf(ref)
    try {
      const root = this.options.projectRoot(projectId)
      const profile = shared?.profile ?? (await this.options.profile(root))
      const unread: Unread = { problems: [], passing: false }
      const { problems } = unread
      const events = await this.statusEvents(root, profile, ref, ticket, unread)

      // GitHub, for a Project whose Tickets end with a PR; null — gh did not answer, so no Ticket is known to have no PR.
      const branch = branchOfTicket(ref)
      let withPr: boolean | null = false
      let asked = false
      if (shared?.several ?? (await this.several(root))) {
        problems.push(SEVERAL_REPOS)
        withPr = null
      } else if (asksGithub(profile)) {
        asked = profile.accountUnread === undefined
        const read = profile.accountUnread === undefined ? await (shared?.github ?? this.github.read(root, [branch], { retry, tickets: [ref] })) : { answer: null, error: profile.accountUnread }
        // One read may be of the whole Epic: an undecided PR is a problem of its own Ticket only.
        const undecided = read.answer?.undecided?.prs.some((pr) => pr.headRefName === branch) === true ? read.answer.undecided.reason : null
        if (read.answer === null || undecided !== null) {
          problems.push(`GitHub did not answer: ${undecided ?? read.error}`)
          unread.passing = true
          withPr = null
        } else {
          const facts = githubFacts(read.answer, { tickets: [{ ticket, branch }], window: { start: HISTORY_SINCE, end: null }, account: profile.account, crossMachineGate: profile.crossMachineGate })
          events.push(...facts.ticketEvents)
          withPr = read.answer.prs.some((pr) => pr.headRefName === branch)
        }
      }

      // A Ticket without a PR that was worked on: its marks file and the reflog of its branch.
      const worked = ref.state !== 'open' || events.some((event) => event.event === 'status' && event.state !== 'open')
      if (withPr === false && worked) {
        const inFile = profile.name !== null && (await marksInFile(profile, async () => (await this.git(root, ['remote', 'get-url', 'origin'])).code === 0))
        const local = await readLocalVerdicts({
          repo: root,
          tickets: [{ ticket, epic: ref.epic, num: ref.num, branch }],
          marksFile: inFile && profile.name !== null ? { harnessHome: this.options.harnessHome, project: profile.name } : null,
          mainBranch: profile.mainBranch,
          git: this.git,
          ...(this.options.log === undefined ? {} : { log: this.options.log }),
        })
        events.push(...local.ticketEvents)
        for (const lost of local.lost) problems.push(LOST_SOURCE_LABELS[lost.source])
      }

      const now = this.now()
      return { state: 'read', path: ticketPath({ ticket, events, pipeline: profile.pipeline, now: new Date(now).toISOString() }), at: now, problems, ...(unread.passing ? { retry: asked ? 'later' : 'now' } : {}) }
    } catch (error) {
      return { state: 'failed', reason: messageOf(error), at: this.now() }
    }
  }
}
