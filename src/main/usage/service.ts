// The Limits ledger service (Epic worfy-limits-ledger, ticket 07): where the Limits of a Project went over a period, a
// Run, a Ticket or a Session, through the pure modules of src/shared/usage/. The `ledger` IPC domain
// (src/main/ipc/ledger.ts) serves it. It also gives the lines before a cache loss of a Session (`cache`, ticket 11)
// what they read: k of the current window, the Session's last response and what a new Session starts with.
//
// The sources, all of this Machine and all only read:
// - the model responses of the Project's Claude Code Sessions and their Subagents with the Work track facts they fall
//   in (readProjectTranscripts of src/main/work-track/transcripts.ts, over the app's parse cache), with the Waves of
//   the Runs as the parents of their Sessions' turns and Subagents, as Work track has them (withWaveParents of
//   src/main/work-track/service.ts);
// - the Bindings of the Sessions and their Subagents on the Canvas (canvasBindings): a response neither a Run nor Work
//   track places on a Ticket — a `/ship-ticket` or a Wave run by hand — goes to its agent's Binding;
// - the Runs of the Project (src/main/autopilot/journal.ts): each Journal with the Run's transcripts
//   (readRunTranscripts of src/main/flight-recorder/transcripts.ts) gives the facts a response is placed by, its
//   `limits-hit` and `resumed` lines for the cache losses, and `run-stopped.actual`. A Run that is over is kept in
//   memory by its Journal's size and modification time;
// - the responses of the other folders of the Claude home (readOtherProjectsUsage of other-projects.ts), but those of
//   `exclude`: the Assistant's Sessions, which usage.json counts (they run with no transcript, and stay out if one
//   ever comes);
// - the Codex responses worfy saw live (live.ts): Codex's history has sums with no time, so they are the only ones;
// - the Assistant's calls of `<WORFY_DATA_DIR>/assistant/usage.json`, a call of a wake at the time of its wake
//   (countedAt of src/shared/assistant/budget.ts), as the Assistant's own screen counts it;
// - the 7-day window of `<WORFY_DATA_DIR>/limits.json`: U, its reset and when it was read.
//
// The calibration (estimateShare of share-estimate.mjs) divides U by the weight W of every Claude response of this
// Machine from the window start to the moment U was read: the Project's, the other folders' and the Assistant's calls.
// Codex weighs nothing in this Epic. How many files of the other folders could not be read goes with it (`unreadable`):
// W counts none of them.
//
// The service writes nothing: limits.json and usage.json are read with no set-aside of a file that does not parse,
// which is the owners' (LimitsTracker, AssistantUsageLedger) to do. The transcript index it reads through (`index`)
// keeps its own state in `<WORFY_DATA_DIR>/usage-index/` (ADR-0005 and ADR-0092, the Amendments of 2026-12-01).
//
// The cost of a read (worfy-polish tickets 192 and 193): the renderer asks every two minutes, and a read went over
// gigabytes of transcripts in the main process. A read of a scope while the same one goes on waits for it and gets its
// answer. In the app the Project's transcripts and the other folders are read by the transcript index in its worker
// thread (src/main/usage/transcript-index/): it hears of changed files by events, reads only their new bytes, and keeps
// its parses on disk across starts. A live Run's transcripts are tailed here as the Flight Recorder tails them (TailLines
// of src/main/flight-recorder/service.ts), and what the tail kept is let go when the Run stops, when its read fails, or
// when a period read does not reach it.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsStateSchema, claudeWindowMinutes, type LimitsState } from '../../shared/agent/limits'
import { countedAt, usageLedgerSchema, type UsageLedger } from '../../shared/assistant/budget'
import { resolveAgentBindings } from '../../shared/binding/agents'
import type { BindingWorkflow } from '../../shared/binding/resolve'
import { journalFacts, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { RunFacts } from '../../shared/flight-recorder/spans'
import { agentKey, type ManualBinding, type SessionBindingSignals } from '../../shared/ipc/bindings'
import type { LedgerCacheView, LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import { CACHE_LOSS_CAUSES, cacheLosses, lifetimeOf, newStartEstimate, type CacheLoss, type JournalMark } from '../../shared/usage/cache-loss'
import { buildLedger, ledgerPlacer, type AssistantCall, type LedgerInput, type LedgerResponse, type SessionBinding } from '../../shared/usage/ledger'
import { contextOf, mergeById, type UsageRecord } from '../../shared/usage/response.mjs'
import { estimateShare, REASONS, shareOf, type ShareEstimate, type NoShareEstimate } from '../../shared/usage/share-estimate.mjs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { DEFAULT_PIPELINE } from '../../shared/workflow/pipeline'
import type { Period, WorkFact } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { LIMITS_FILE } from '../agent/limits'
import { USAGE_FILE } from '../assistant/budget/ledger'
import { listRuns, type RunSummary } from '../autopilot/journal'
import { TailLines } from '../flight-recorder/service'
import { readRunTranscripts, type RunTranscripts, type TranscriptReadOptions, type TranscriptRun } from '../flight-recorder/transcripts'
import { dataRoot } from '../storage/paths'
import type { HistoryPart } from '../vendors/history'
import { journalRunFacts, withWaveParents, type JournalWave } from '../work-track/service'
import { readProjectTranscripts, type CanvasSession, type TranscriptCache } from '../work-track/transcripts'
import { appLiveUsage, type LiveUsage } from './live'
import { otherProjectsCache, readOtherProjectsUsage } from './other-projects'
import type { TranscriptIndexPort } from './transcript-index/client'

type Env = Readonly<Record<string, string | undefined>>

/** A Session with a Node on the Canvas; `orchestrator` for the Orchestrator Node's. */
export interface LedgerCanvasSession extends CanvasSession {
  orchestrator: boolean
}

export interface LedgerServiceOptions {
  /** WORFY_DATA_DIR (Journals, limits.json, usage.json) and WORFY_CLAUDE_HOME (the transcripts); process.env by default. */
  env?: Env
  /** The root of a Project of this Machine; throws for one that is not in the list. */
  projectRoot: (projectId: string) => string
  /** The Sessions of the Project with a Node on the Canvas. */
  canvas: (projectId: string) => Promise<readonly LedgerCanvasSession[]>
  /** Whether Autopilot works on this Epic of the Project now (running or waiting, not stopped). */
  running: (projectId: string, epic: string) => boolean
  /** The folders whose Sessions usage.json counts (the Assistant's): their transcripts are not read. */
  exclude?: readonly string[]
  /**
   * The Bindings on the Canvas of these Sessions of the Project and of their Subagents (canvasBindings); none by
   * default. A response neither a Run nor Work track places on a Ticket goes to its Binding's.
   */
  bindings?: (project: { id: string; root: string }, sessions: readonly string[]) => Promise<readonly SessionBinding[]>
  /** The history part of the Codex driver: the facts of Codex threads and Runs; null or absent — none are read. */
  codex?: () => HistoryPart | null
  /** The live Codex responses; the app's by default. */
  live?: LiveUsage
  /** The parses of the Project's transcripts kept between reads; the app's own by default. */
  transcriptCache?: TranscriptCache
  /** What the other folders' files gave in earlier reads; the app's own for the Project's root by default. */
  otherCache?: TranscriptCache
  /**
   * The transcript index (src/main/usage/transcript-index/; the app's, in its worker thread): the Project's transcripts
   * and the other folders are read through it, and `transcriptCache` and `otherCache` are not used. None — they are read
   * here, over those caches.
   */
  index?: TranscriptIndexPort
  platform?: NodeJS.Platform
  /** The clock, in ms; Date.now by default. */
  now?: () => number
}

/** What the Bindings of the Canvas are read from: the app's stores, or a test's. */
export interface BindingSources {
  /** The Project's stored Bindings (src/main/layout/bindings.ts): manual and launch. */
  stored(projectId: string): readonly ManualBinding[]
  /** The Binding signals of a Session's transcript and its Subagents' (BindingSignalReader.session); null without one. */
  signals(root: string, sessionId: string): Promise<Pick<SessionBindingSignals, 'session' | 'subagents'> | null>
  /** The workflow model a Binding is checked against; undefined while it is unknown. */
  workflow(root: string): Promise<BindingWorkflow | undefined>
}

/**
 * The Bindings of the Sessions and their Subagents as the Canvas resolves them (resolveAgentBindings of
 * src/shared/binding/agents.ts): the manual one, the launch one, else the signals of the agent's transcript — a
 * `/ship-ticket` call, a claim, a branch or worktree, a Subagent's Ticket path in its task.
 */
export function canvasBindings(sources: BindingSources): NonNullable<LedgerServiceOptions['bindings']> {
  return async (project, sessions) => {
    const signals = new Map<string, SessionBindingSignals>()
    for (const session of sessions) {
      const found = await sources.signals(project.root, session)
      if (found !== null) signals.set(session, { found: true, ...found })
    }
    const manual = sources.stored(project.id)
    const resolved = resolveAgentBindings({ sessionIds: sessions, signals, manual, workflow: await sources.workflow(project.root) })
    return sessions.flatMap((session) => {
      const agents = new Set<string | null>([null, ...(signals.get(session)?.subagents ?? []).map((agent) => agent.agentId)])
      for (const binding of manual) if (binding.sessionId === session && binding.agentId) agents.add(binding.agentId)
      return [...agents].flatMap((subagent): SessionBinding[] => {
        const binding = resolved.get(agentKey(session, subagent))
        return binding === undefined ? [] : [{ session, subagent, target: binding.target }]
      })
    })
  }
}

/** A Run's Journal: its facts and its `limits-hit` and `resumed` lines, with its times. */
interface JournalRead {
  journal: JournalFacts
  /** Its `limits-hit` and `resumed` lines. */
  marks: JournalMark[]
  /** The Sessions its Waves went to. */
  sessions: ReadonlySet<string>
  /** Its facts as Work track shows them (journalRunFacts): the Run, its Waves with their Tickets, its restarts. */
  track: { facts: WorkFact[]; waves: JournalWave[] }
  start: number
  /** Its stop, else its last line; now while it goes on. */
  end: number
  /** The `stoppedAt` its transcripts are read to: null while it goes on. */
  stoppedAt: string | null
  live: boolean
}

/** What a Run's Journal and transcripts give the ledger. */
interface RunRead extends JournalRead {
  facts: RunFacts
  /** The responses of the Run's Claude Code transcripts within its Waves. */
  usage: UsageRecord[]
}

/** A Journal read, by its file's size and modification time, with its transcripts once a read needed them. */
interface KeptRun {
  /** The Journal's file. */
  file: string
  size: number
  mtimeMs: number
  journal: JournalRead
  read: RunRead | null
}

/** The Journal lines a cache loss reads: a wait for the Limits. */
const WAIT_KINDS = new Set(['limits-hit', 'resumed'])
const iso = (ms: number): string => new Date(ms).toISOString()
/** How far back the lines before a cache loss read the Project's transcripts when the window is not known. */
const WEEK_MS = 7 * 24 * 60 * 60_000

/** A JSON file of worfy's data folder as `schema` reads it; null when it is not there or does not parse. */
async function readData<T>(file: string, parse: (value: unknown) => { success: true; data: T } | { success: false }): Promise<T | null> {
  const text = await readFile(file, 'utf8').catch(() => null)
  if (text === null) return null
  try {
    const parsed = parse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function marksOf(lines: readonly string[]): JournalMark[] {
  const marks: JournalMark[] = []
  for (const line of lines) {
    if (!line.includes('limits-hit') && !line.includes('resumed')) continue
    try {
      const event = JSON.parse(line) as { kind?: unknown; at?: unknown }
      if (typeof event.kind === 'string' && WAIT_KINDS.has(event.kind) && typeof event.at === 'string') marks.push({ kind: event.kind, at: event.at })
    } catch {
      // Not a line of the Journal: journalFacts leaves it out too.
    }
  }
  return marks
}

/**
 * The cache losses of the responses, each conversation — a Session or one Subagent — on its own, with the Journal lines
 * of the Runs whose Waves went to its Session (none outside every Run): cacheLosses takes the Journal of the Run the
 * conversation ran in.
 */
function lossesOf(records: readonly UsageRecord[], marksOf: (session: string) => JournalMark[]): CacheLoss[] {
  const conversations = new Map<string, UsageRecord[]>()
  for (const record of records) {
    const key = `${record.session}\0${record.subagent ?? ''}`
    const list = conversations.get(key)
    if (list === undefined) conversations.set(key, [record])
    else list.push(record)
  }
  return [...conversations.values()].flatMap((list) => cacheLosses(list, { journal: marksOf(list[0]!.session) }))
}

function lossSummary(losses: readonly CacheLoss[]): LedgerView['cacheLosses'] {
  const sum = (list: readonly CacheLoss[]) => ({ losses: list.length, tokens: list.reduce((all, loss) => all + loss.tokens, 0), cost: list.reduce((all, loss) => all + loss.cost, 0) })
  return { byCause: CACHE_LOSS_CAUSES.map((cause) => ({ cause, ...sum(losses.filter((loss) => loss.cause === cause)) })), total: sum(losses) }
}

function calibrationOf(estimate: ShareEstimate | NoShareEstimate, unreadable: number): LedgerView['calibration'] {
  if (estimate.estimate) {
    const { utilization, since, until, weight, k, low, high } = estimate
    return { estimate: true, utilization, since, until, weight, k, low, high, unreadable }
  }
  const { reason, utilization, since, until, weight } = estimate
  return { estimate: false, reason, why: REASONS[reason], utilization, since, until, weight, unreadable }
}

/** A response for the ledger: a Codex one keeps its Vendor, a Claude one has none (Claude Code). */
const forLedger = (record: UsageRecord & { vendor?: 'codex' }): LedgerResponse => record

export class LedgerService {
  private readonly env: Env
  private readonly now: () => number
  private readonly live: LiveUsage
  /** The Runs that are over, by Journal file. */
  private readonly runs = new Map<string, KeptRun>()
  /** The live Runs whose transcripts are tailed, by Journal file: their lines and parses, and the read of them going on. */
  private readonly tails = new Map<string, { lines: TailLines; busy: Promise<unknown> }>()
  /** The reads going on, by what they read: a read of the same while one goes on gets its answer. */
  private readonly pending = new Map<string, Promise<unknown>>()

  constructor(private readonly options: LedgerServiceOptions) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.live = options.live ?? appLiveUsage
  }

  /** The ledger of the Project for the scope, computed now; while the same one is being computed, its answer. */
  read(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    return this.once(`read\0${projectId}\0${JSON.stringify(scope)}`, () => this.computeRead(projectId, scope))
  }

  /** What the lines before a cache loss of `session` read (computeCache); while the same is being computed, its answer. */
  cache(projectId: string, session: string): Promise<LedgerCacheView> {
    return this.once(`cache\0${projectId}\0${session}`, () => this.computeCache(projectId, session))
  }

  /** The answer of `compute`, shared by every call with the same key while it goes on. */
  private once<T>(key: string, compute: () => Promise<T>): Promise<T> {
    const going = this.pending.get(key)
    if (going !== undefined) return going as Promise<T>
    const answer = compute()
    this.pending.set(key, answer)
    const done = (): void => {
      if (this.pending.get(key) === answer) this.pending.delete(key)
    }
    answer.then(done, done)
    return answer
  }

  private async computeRead(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    const root = this.options.projectRoot(projectId)
    const now = this.now()
    const data = dataRoot(this.env)
    const [canvas, limits, assistant, summaries] = await Promise.all([
      this.options.canvas(projectId),
      readData<LimitsState>(join(data, LIMITS_FILE), (value) => limitsStateSchema.safeParse(value)),
      readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)),
      listRuns(projectId, { env: this.env }),
    ])
    const platform = this.options.platform ?? process.platform
    // A response noted twice (a turn's usage sent again) counts once.
    const live = mergeById(this.live.of(root, platform)).records

    // The scope's responses and the facts they are placed by.
    let bounds: { start: number; end: number }
    let responses: UsageRecord[]
    let runs: RunRead[]
    let workTrack: LedgerInput['workTrack'] = []
    let run: RunRead | null = null
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      const kept = summary === undefined ? null : await this.journalOf(projectId, summary, summaries[0]?.run, now)
      if (kept === null) throw new Error(`The Project has no Run ${scope.run}`)
      run = await this.runOf(root, kept, now)
      bounds = { start: run.start, end: run.end + 1 }
      // The live responses of the Run's Sessions; the ledger and the cache losses keep those within the Run's time.
      const { sessions } = run
      responses = [...run.usage, ...live.filter((record) => sessions.has(record.session))]
      runs = [run]
    } else {
      bounds = periodBounds(scope.period)
      runs = []
      /** The Journals of the live Runs this read tailed. */
      const tailed = new Set<string>()
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        // A Run is dropped by its Journal's dates before its transcripts are read.
        const kept = await this.journalOf(projectId, summary, summaries[0]?.run, now)
        if (kept === null || kept.journal.start >= bounds.end || kept.journal.end < bounds.start) continue
        runs.push(await this.runOf(root, kept, now))
        if (kept.journal.live) tailed.add(kept.file)
      }
      // What was tailed of a Run that is not going on now, or that this read did not reach, is let go.
      for (const file of [...this.tails.keys()]) if (!tailed.has(file)) this.tails.delete(file)
      const read = await this.projectTranscripts(root, scope.period, canvas, now, true)
      const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
      responses = [...read.usage, ...live.filter(inBounds)]
      if (scope.kind === 'session') responses = responses.filter((record) => record.session === scope.session)
      // The turns and Subagents of a Run's Wave Session get that Wave as their parent, as Work track shows them; the
      // Wave names its Ticket when it was sent with one.
      const facts: WorkFact[] = [...read.facts, ...runs.flatMap((each) => each.track.facts)]
      workTrack = withWaveParents(facts, runs.flatMap((each) => each.track.waves), iso(now))
    }
    const sessions = [...new Set(responses.map((record) => record.session))]
    const bindings = (await this.options.bindings?.({ id: projectId, root }, sessions)) ?? []

    // The period's row «Other Projects on this Machine» has what of the period falls in the window.
    const { estimate, unreadable, others } = await this.calibrate(root, canvas, limits, assistant, now)
    const calls = assistant?.calls ?? []

    // The ledger. A Limits refusal is no model call: the slices leave it out, the cache losses read it.
    const wakeTimes = new Map((assistant?.wakes ?? []).map((wake) => [wake.id, wake.at]))
    const assistantCalls: AssistantCall[] = scope.kind === 'period' ? calls.map((call) => ({ at: countedAt(call, wakeTimes), model: call.model, usage: call.usage, costUsd: call.costUsd })) : []
    const facts = {
      runs: runs.map((each) => each.facts),
      workTrack,
      orchestrators: canvas.filter((session) => session.orchestrator).map((session) => session.id),
      bindings,
    }
    const ledger = buildLedger({
      period: bounds,
      responses: responses.filter((record) => !record.limitsRefused).map(forLedger),
      ...facts,
      assistant: assistantCalls,
      otherProjects: scope.kind === 'period' ? others : [],
      ...(scope.kind === 'ticket' ? { ticket: scope.ticket } : {}),
    })

    // The cache losses of the scope's conversations; a Ticket keeps those of its responses.
    // A conversation waits for the Limits only in a Run: its Session took one of the Run's Waves (cacheLosses reads
    // the Journal of the Run it ran in). In the Run's own scope every response is the Run's.
    const marksFor = (session: string): JournalMark[] => (run !== null ? run.marks : runs.filter((each) => each.sessions.has(session)).flatMap((each) => each.marks))
    let losses = lossesOf(responses, marksFor).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
    if (scope.kind === 'ticket') {
      const place = ledgerPlacer(facts)
      losses = losses.filter((loss) => place(forLedger(loss.record)).ticket === scope.ticket)
    }

    const share = shareOf(estimate, ledger.total.weight)
    const actual = run?.journal.actual ?? null
    // The estimate is of the Run's Claude responses on this Machine: a Run of another Vendor has none to weigh. «Not
    // counted» compares it with an `actual` that counted all the Run's Waves; a Run in progress has no `actual` yet.
    const claudeRun = run !== null && (run.journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    const runEstimate = claudeRun ? share : null
    const whole = actual !== null && actual.counted >= actual.waves
    return {
      projectId,
      scope,
      now: iso(now),
      period: bounds,
      ledger,
      cacheLosses: lossSummary(losses),
      calibration: calibrationOf(estimate, unreadable),
      share,
      run: run === null ? null : { actual, estimate: runEstimate, notCounted: whole && runEstimate !== null ? actual.share - runEstimate.share : null },
    }
  }

  /**
   * What the lines before a cache loss of `session` read (worfy-limits-ledger ticket 11): `k` of the current window, the
   * Session's last response of its own and what a new Session starts with — the first response of the Orchestrator's
   * latest Session, else of the Project's latest Session. Read from the Project's transcripts since the window start,
   * or over the last week without a window.
   */
  private async computeCache(projectId: string, session: string): Promise<LedgerCacheView> {
    const root = this.options.projectRoot(projectId)
    const now = this.now()
    const data = dataRoot(this.env)
    const [canvas, limits, assistant] = await Promise.all([
      this.options.canvas(projectId),
      readData<LimitsState>(join(data, LIMITS_FILE), (value) => limitsStateSchema.safeParse(value)),
      readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)),
    ])
    const { estimate, unreadable, windowRead } = await this.calibrate(root, canvas, limits, assistant, now)
    const read = windowRead ?? (await this.projectTranscripts(root, { kind: 'week', start: iso(now - WEEK_MS) }, canvas, now, false))
    // The conversations of the Sessions themselves, in time order: a Subagent's cache is its own, and a refusal of the
    // Limits is no response.
    const bySession = new Map<string, UsageRecord[]>()
    for (const record of [...read.usage].sort((a, b) => a.ts - b.ts)) {
      if (record.subagent !== null || record.limitsRefused) continue
      const list = bySession.get(record.session)
      if (list === undefined) bySession.set(record.session, [record])
      else list.push(record)
    }
    const own = bySession.get(session) ?? []
    const lastRecord = own.at(-1)
    const writer = own.findLast((record) => record.write5m + record.write1h > 0)
    // shortcut: a Session begun before the window (or the week) read has its first response there taken for its start;
    // the latest Session is taken, which as a rule began inside it. Redo when the readers tell a transcript's first line.
    const latest = (ids: Iterable<string>): UsageRecord[] | undefined => {
      let found: UsageRecord[] | undefined
      for (const id of ids) {
        const list = bySession.get(id)
        if (list?.[0] !== undefined && (found?.[0] === undefined || list[0].ts > found[0].ts)) found = list
      }
      return found
    }
    const orchestrator = latest(canvas.filter((each) => each.orchestrator).map((each) => each.id))
    const start = orchestrator ?? latest(bySession.keys())
    const newStart = start === undefined ? null : newStartEstimate(start)
    return {
      projectId,
      calibration: calibrationOf(estimate, unreadable),
      last: lastRecord === undefined ? null : { at: lastRecord.ts, model: lastRecord.model, lifetime: writer === undefined ? '5m' : lifetimeOf(writer), context: contextOf(lastRecord) },
      newStart: newStart === null ? null : { ...newStart, orchestrator: orchestrator !== undefined },
    }
  }

  /**
   * The calibration of the current window (estimateShare): U over the weight W of this Machine's Claude responses from
   * the window start — the Project's, the other folders' and the Assistant's calls. The other folders are read once,
   * from the window start (spec.md, the risk that reading transcripts is costly). With the Project's transcripts and the
   * other folders' responses from the window start: null and none without a window.
   */
  private async calibrate(root: string, canvas: readonly CanvasSession[], limits: LimitsState | null, assistant: UsageLedger | null, now: number) {
    const week = limits?.windows.seven_day
    const windowMinutes = claudeWindowMinutes('seven_day')
    const since = week?.resetsAt != null && windowMinutes !== null ? week.resetsAt * 1000 - windowMinutes * 60_000 : null
    const platform = this.options.platform ?? process.platform
    let unreadable = 0
    const otherFolders = async (from: number): Promise<UsageRecord[]> => {
      const input = { root, since: iso(from), exclude: this.options.exclude ?? [] }
      if (this.options.index === undefined) return readOtherProjectsUsage(input, { env: this.env, platform, cache: this.options.otherCache ?? otherProjectsCache(root), onUnreadable: () => void unreadable++ })
      const answer = await this.options.index.otherProjects(input, platform)
      unreadable += answer.unreadable
      return answer.usage
    }
    const [windowRead, others] = await Promise.all([
      since === null ? Promise.resolve(null) : this.projectTranscripts(root, { kind: 'month', start: iso(since) }, canvas, now, false),
      since === null ? Promise.resolve([]) : otherFolders(since),
    ])
    const estimate = estimateShare({
      utilization: week?.utilization ?? null,
      resetsAt: week?.resetsAt ?? null,
      receivedAt: week?.receivedAt ?? null,
      windowMinutes,
      records: [...(windowRead?.usage ?? []), ...others],
      calls: assistant?.calls ?? [],
    })
    return { estimate, unreadable, windowRead, others }
  }

  /** The responses and the Work track facts of the Project's transcripts over a period; with the Codex threads when `withCodex`. */
  private projectTranscripts(root: string, period: Period, canvas: readonly CanvasSession[], now: number, withCodex: boolean) {
    const { index } = this.options
    return readProjectTranscripts(
      { root, period, now: iso(now), canvas: canvas.map(({ id, title, hidden }) => ({ id, title, hidden })) },
      {
        env: this.env,
        codex: withCodex ? (this.options.codex?.() ?? null) : null,
        ...(this.options.platform ? { platform: this.options.platform } : {}),
        ...(this.options.transcriptCache ? { cache: this.options.transcriptCache } : {}),
        ...(index ? { claude: (input, platform) => index.projectTranscripts(input, platform) } : {}),
      },
    )
  }

  /** A Run's Journal, kept while its file stays the same once the Run is over; null for a Journal gone or unreadable. */
  private async journalOf(projectId: string, summary: RunSummary, newest: string | undefined, now: number): Promise<KeptRun | null> {
    const info = await stat(summary.file).catch(() => null)
    if (info === null) return null
    const kept = this.runs.get(summary.file)
    if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept
    const text = await readFile(summary.file, 'utf8').catch(() => null)
    if (text === null) return null
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    const journal = journalFacts({ run: summary.run, lines })
    if (journal === null) return null
    const live = journal.run.stoppedAt === null && newest === summary.run && journal.epics.some((epic) => this.options.running(projectId, epic))
    const stoppedAt = journal.run.stoppedAt ?? (live ? null : (journal.run.lastSeenAt ?? null))
    const entry: KeptRun = {
      file: summary.file,
      size: info.size,
      mtimeMs: info.mtimeMs,
      journal: {
        journal,
        marks: marksOf(lines),
        sessions: new Set(journal.waves.flatMap((wave) => (wave.session === undefined ? [] : [wave.session]))),
        track: journalRunFacts(summary.run, journal, live),
        start: Date.parse(journal.run.startedAt),
        end: stoppedAt === null ? now : Date.parse(stoppedAt),
        stoppedAt,
        live,
      },
      read: null,
    }
    if (live) this.runs.delete(summary.file)
    else {
      this.runs.set(summary.file, entry)
      // The Run is over: what its transcripts' tail kept goes; its read is kept whole with the Run.
      this.tails.delete(summary.file)
    }
    return entry
  }

  /** A Run with its transcripts, read once for a Run that is over. */
  private async runOf(root: string, kept: KeptRun, now: number): Promise<RunRead> {
    if (kept.read !== null) return kept.read
    const { journal, stoppedAt, live } = kept.journal
    // A Run of another Vendor is read through its history part: without one its transcripts give nothing here.
    const codex = this.options.codex?.() ?? null
    const claude = (journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    // A live Claude Run whose Waves all name their Session is tailed, as the Flight Recorder tails it; a Wave found by its
    // text would have every transcript of the folder read and kept.
    const tailed = live && claude && journal.waves.every((wave) => wave.session !== undefined)
    if (!tailed) this.tails.delete(kept.file)
    const transcripts =
      claude || codex !== null
        ? await this.runTranscripts(
            kept.file,
            tailed,
            { epic: journal.epic, root, startedAt: journal.run.startedAt, stoppedAt, waves: journal.waves, vendor: journal.vendor },
            { env: this.env, ...(codex === null ? {} : { history: () => codex }), ...(this.options.platform ? { platform: this.options.platform } : {}) },
          )
        : { work: [], turns: [], lost: [], usage: [] }
    const facts: RunFacts = {
      run: { ...journal.run, live },
      now: iso(now),
      pipeline: DEFAULT_PIPELINE,
      waves: journal.waves,
      ticketEvents: journal.ticketEvents,
      work: transcripts.work,
      retryCauses: journal.retryCauses,
      waits: journal.waits,
      turns: transcripts.turns,
      lost: transcripts.lost,
      orchestratorMarks: journal.orchestratorMarks,
    }
    kept.read = { ...kept.journal, facts, usage: transcripts.usage }
    return kept.read
  }

  /**
   * The transcripts of a Run. Tailed: read on from where the last read of the Run's Journal `file` stopped, each file's
   * parse kept (TailLines), one read of the Run at a time; a read that fails lets go what was kept. Otherwise read whole.
   */
  private runTranscripts(file: string, tailed: boolean, run: TranscriptRun, options: TranscriptReadOptions): Promise<RunTranscripts> {
    if (!tailed) return readRunTranscripts(run, options)
    const kept = this.tails.get(file) ?? { lines: new TailLines(), busy: Promise.resolve() }
    this.tails.set(file, kept)
    const read = async (): Promise<RunTranscripts> => {
      kept.lines.begin()
      try {
        const transcripts = await readRunTranscripts(run, { ...options, readLines: kept.lines.read, parses: kept.lines.parses })
        kept.lines.settle()
        return transcripts
      } catch (error) {
        // What the tail kept no longer matches a cursor: let go, the next read starts over.
        kept.lines.clear()
        if (this.tails.get(file) === kept) this.tails.delete(file)
        throw error
      }
    }
    const answer = kept.busy.then(read, read)
    kept.busy = answer.catch(() => undefined)
    return answer
  }
}
