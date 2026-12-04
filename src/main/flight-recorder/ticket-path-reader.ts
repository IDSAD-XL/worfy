// The reader of a Ticket's life (worfy-ticket-path ticket 03): the events of one Ticket from the sources of Flight
// Recorder and the history of its `Status:` line, turned into its path by the model of ticket 01
// (src/shared/flight-recorder/ticket-path.ts). The card's `↺N`, the popover «path» and the summary of an Epic read
// paths here; a Linked machine asks by the Project's id as the Main machine does, and gets the same answer.
//
// - The sources: GitHub by the Ticket's branch (github.ts: its PRs, the runs of the branch and of the merge commit —
//   up to 3 gh calls), the history of the Ticket file's `Status:` line in git (src/main/work-track/ticket-status.ts,
//   only that file: 2 `git log`), and for a Ticket without a PR the marks file and the reflog of its branch
//   (local-verdicts.ts), as the Run service reads them. Only Projects whose Tickets end with a PR ask GitHub.
// - Kept in memory while worfy is open; nothing is written anywhere (ADR-0005), and a path is computed from the events
//   each time it is read, never stored (ADR-0092).
// - The Tickets in work (`claimed`, `blocked`: neither Queued nor Done) of a watched Project are read again every
//   POLL_INTERVAL_MS, at most POLL_GH_CALLS gh calls a poll: those read longest ago go first, the rest wait for the
//   next poll (owner 2026-12-04, question 1 of the spec: about 360 calls an hour, the quota is shared with PR inbox and
//   CI). Any other Ticket is read when asked and kept; one that left work is forgotten, so the next request reads its
//   end. While a Ticket is read for the first time it is «reading», not an empty path.
// - gh failing gives the path of the local sources and the reason; reads run one after another, so a poll does not
//   burst gh, and they are child processes: the main thread only parses their small answers.
import { LOST_SOURCE_LABELS, type StageEventFact } from '../../shared/flight-recorder/facts'
import { githubFacts } from '../../shared/flight-recorder/from-github'
import { ticketPath, type TicketPath } from '../../shared/flight-recorder/ticket-path'
import type { Ticket } from '../../shared/workflow/types'
import { appNow } from '../clock'
import type { GithubHealth } from '../github/github-health'
import { readTicketStatusChanges, type GitLines } from '../work-track/ticket-status'
import { branchOfTicket, gitRunner, marksInFile, type GitRunner } from '../workflow/stages'
import { GithubReader } from './github'
import { readLocalVerdicts } from './local-verdicts'
import type { RunProfile } from './service'

/** How often the Tickets in work of a watched Project are read again. */
export const POLL_INTERVAL_MS = 5 * 60_000
/** The gh calls of one poll at most: 10 Tickets in work, about 360 calls an hour. */
export const POLL_GH_CALLS = 30
/** What one Ticket's read may cost in gh: its PRs, the runs of its branch, the runs of the merge commit. */
export const GH_CALLS_PER_TICKET = 3
/** The start of a Ticket's history: before any Ticket file was written. */
export const HISTORY_SINCE = '2001-01-01T00:00:00.000Z'

/** What the reader needs of a Ticket: the workflow model's Ticket. */
export type TicketRef = Pick<Ticket, 'epic' | 'num' | 'branch' | 'state'>

export type TicketPathState =
  /** The first read of the Ticket goes on. */
  | { state: 'reading' }
  /** `problems`: the sources that did not answer, in words («GitHub did not answer: …», «branch deleted»). */
  | { state: 'read'; path: TicketPath; at: number; problems: string[] }
  /** The Project or its Profile could not be read; asked again after POLL_INTERVAL_MS. */
  | { state: 'failed'; reason: string; at: number }

export type TicketPathListener = (projectId: string, ticket: string, state: TicketPathState) => void

export interface TicketPathReaderOptions {
  /** The root of a Project of this Machine; throws for one that is not in the list. */
  projectRoot: (projectId: string) => string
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
  /** Starts the poll of a Project: `tick` every `ms`; answers the stop. setInterval by default. */
  schedule?: (tick: () => Promise<void>, ms: number) => () => void
  log?: (message: string) => void
}

interface Entry {
  state: Exclude<TicketPathState, { state: 'reading' }> | null
  running: Promise<TicketPathState> | null
}

interface Watch {
  count: number
  stop: () => void
}

const READING: TicketPathState = { state: 'reading' }
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const pad = (num: number): string => String(num).padStart(2, '0')
/** A Ticket as the facts name it: `<epic>/<NN>`. */
export const ticketIdOf = (ref: Pick<Ticket, 'epic' | 'num'>): string => `${ref.epic}/${pad(ref.num)}`
const inWork = (ref: TicketRef): boolean => ref.state === 'work' || ref.state === 'blocked'

const defaultSchedule = (tick: () => Promise<void>, ms: number): (() => void) => {
  const timer = setInterval(() => void tick(), ms)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** Reads and keeps the paths of Tickets; polls the Tickets in work of the Projects watched. */
export class TicketPathReader {
  private readonly entries = new Map<string, Entry>()
  private readonly watches = new Map<string, Watch>()
  private readonly polls = new Map<string, Promise<void>>()
  private readonly lastPoll = new Map<string, number>()
  /** The Tickets in work at each Project's last poll. */
  private readonly working = new Map<string, Set<string>>()
  private readonly listeners = new Set<TicketPathListener>()
  private readonly github: GithubReader
  private readonly git: GitRunner
  private readonly lines: GitLines
  private readonly now: () => number
  /** gh calls so far: what a poll has spent. */
  private ghCalls = 0

  constructor(private readonly options: TicketPathReaderOptions) {
    this.now = options.now ?? appNow
    this.git = options.git ?? gitRunner
    this.lines = async (repo, args, onLine) => {
      const out = await this.git(repo, args)
      // Lines as readline gives them to the spawned git of ticket-status.ts: without a `\r` of Windows.
      for (const line of out.stdout.split('\n')) onLine(line.endsWith('\r') ? line.slice(0, -1) : line)
      return { code: out.code, stderr: '' }
    }
    const gh = (root: string, args: readonly string[]): Promise<string> => {
      this.ghCalls += 1
      return options.gh(root, args)
    }
    this.github = new GithubReader({ gh, now: this.now, ...(options.githubHealth === undefined ? {} : { health: options.githubHealth }) })
  }

  /** The path of the Ticket as known now: kept, or «reading» while the read this call starts goes on. */
  get(projectId: string, ref: TicketRef): TicketPathState {
    const entry = this.entries.get(this.key(projectId, ref))
    if (entry?.state?.state === 'read') return entry.state
    if (entry?.running) return READING
    if (entry?.state && !this.stale(entry.state)) return entry.state
    void this.read(projectId, ref)
    return READING
  }

  /** The path of the Ticket: kept, else read now. */
  read(projectId: string, ref: TicketRef): Promise<TicketPathState> {
    const entry = this.entries.get(this.key(projectId, ref))
    if (entry?.running) return entry.running
    if (entry?.state && !this.stale(entry.state)) return Promise.resolve(entry.state)
    return this.fetch(projectId, ref)
  }

  /** Told of every path read. */
  subscribe(listener: TicketPathListener): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Polls the Tickets in work of the Project while it is watched: now, unless it was polled within the interval, and every POLL_INTERVAL_MS. */
  watch(projectId: string): () => void {
    let watch = this.watches.get(projectId)
    if (watch === undefined) {
      watch = { count: 0, stop: (this.options.schedule ?? defaultSchedule)(() => this.poll(projectId), POLL_INTERVAL_MS) }
      this.watches.set(projectId, watch)
    }
    watch.count += 1
    const last = this.lastPoll.get(projectId)
    if (last === undefined || this.now() - last >= POLL_INTERVAL_MS) void this.poll(projectId)
    let stopped = false
    return () => {
      if (stopped) return
      stopped = true
      const current = this.watches.get(projectId)
      if (current === undefined || --current.count > 0) return
      current.stop()
      this.watches.delete(projectId)
    }
  }

  /** Whether a poll of the Project goes on now. */
  polling(projectId: string): boolean {
    return this.polls.has(projectId)
  }

  /** Reads the Tickets in work of the Project again, as many as POLL_GH_CALLS pays for, those read longest ago first. */
  poll(projectId: string): Promise<void> {
    const running = this.polls.get(projectId)
    if (running !== undefined) return running
    this.lastPoll.set(projectId, this.now())
    const poll = (async () => {
      try {
        const tickets = (await this.options.tickets(this.options.projectRoot(projectId))).filter(inWork)
        const now = new Set(tickets.map(ticketIdOf))
        // A Ticket that left work is forgotten: the next request reads it with its end.
        for (const id of this.working.get(projectId) ?? []) {
          const key = `${projectId}\n${id}`
          if (!now.has(id) && this.entries.get(key)?.running === null) this.entries.delete(key)
        }
        this.working.set(projectId, now)
        const readAt = (ref: TicketRef): number => {
          const state = this.entries.get(this.key(projectId, ref))?.state
          return state === null || state === undefined ? -Infinity : state.at
        }
        const order = [...tickets].sort((a, b) => readAt(a) - readAt(b))
        const start = this.ghCalls
        for (const ref of order) {
          if (this.ghCalls - start + GH_CALLS_PER_TICKET > POLL_GH_CALLS) break
          await (this.entries.get(this.key(projectId, ref))?.running ?? this.fetch(projectId, ref))
        }
      } catch (error) {
        ;(this.options.log ?? ((message: string) => console.warn(message)))(`[ticket-path] the Tickets in work of ${projectId} were not read: ${messageOf(error)}`)
      } finally {
        this.polls.delete(projectId)
      }
    })()
    this.polls.set(projectId, poll)
    return poll
  }

  /** Stops every poll; what is kept stays until the reader goes. */
  dispose(): void {
    for (const watch of this.watches.values()) watch.stop()
    this.watches.clear()
  }

  private key(projectId: string, ref: Pick<Ticket, 'epic' | 'num'>): string {
    return `${projectId}\n${ticketIdOf(ref)}`
  }

  /** A failed read is asked again after the poll's interval; a path is read again only by the poll. */
  private stale(state: Exclude<TicketPathState, { state: 'reading' }>): boolean {
    return state.state === 'failed' && this.now() - state.at >= POLL_INTERVAL_MS
  }

  private fetch(projectId: string, ref: TicketRef): Promise<TicketPathState> {
    const key = this.key(projectId, ref)
    const entry = this.entries.get(key) ?? { state: null, running: null }
    this.entries.set(key, entry)
    const running = this.compute(projectId, ref).then((state) => {
      entry.state = state
      entry.running = null
      for (const listener of this.listeners) listener(projectId, ticketIdOf(ref), state)
      return state
    })
    entry.running = running
    return running
  }

  private async compute(projectId: string, ref: TicketRef): Promise<Exclude<TicketPathState, { state: 'reading' }>> {
    const ticket = ticketIdOf(ref)
    try {
      const root = this.options.projectRoot(projectId)
      const profile = await this.options.profile(root)
      const events: StageEventFact[] = []
      const problems: string[] = []

      // The history of the Ticket file's Status line: its own file only, `NN-<slug>.md` or `NN.md`.
      try {
        const files = [`.scratch/${ref.epic}/issues/${pad(ref.num)}-*.md`, `.scratch/${ref.epic}/issues/${pad(ref.num)}.md`]
        for (const change of await readTicketStatusChanges({ repo: root, since: HISTORY_SINCE, pathspec: files, lines: this.lines })) {
          if (change.epic === ref.epic && Number(change.ticket) === ref.num) events.push({ ticket, at: change.at, source: 'git', event: 'status', state: change.to })
        }
      } catch (error) {
        problems.push(`the history of its Status line was not read: ${messageOf(error)}`)
      }

      // GitHub, for a Project whose Tickets end with a PR; null — gh did not answer, so no Ticket is known to have no PR.
      const branch = branchOfTicket(ref)
      let withPr: boolean | null = false
      if (profile.mode !== 'silent' && profile.finish !== 'local-green') {
        const read = await this.github.read(root, [branch])
        if (read.answer === null) {
          problems.push(`GitHub did not answer: ${read.error}`)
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
          git: this.git,
          ...(this.options.log === undefined ? {} : { log: this.options.log }),
        })
        events.push(...local.ticketEvents)
        for (const lost of local.lost) problems.push(LOST_SOURCE_LABELS[lost.source])
      }

      const now = this.now()
      return { state: 'read', path: ticketPath({ ticket, events, pipeline: profile.pipeline, now: new Date(now).toISOString() }), at: now, problems }
    } catch (error) {
      return { state: 'failed', reason: messageOf(error), at: this.now() }
    }
  }
}
