// The Limits ledger service (Epic worfy-limits-ledger, ticket 07): where the Limits of a Project went over a period, a
// Run, a Ticket or a Session, through the pure modules of src/shared/usage/. The `ledger` IPC domain
// (src/main/ipc/ledger.ts) serves it.
//
// The sources, all of this Machine and all only read:
// - the model responses of the Project's Claude Code Sessions and their Subagents with the Work track facts they fall
//   in (readProjectTranscripts of src/main/work-track/transcripts.ts, over the app's parse cache); the facts get no
//   Wave as their parent here: a response of a Run's Wave is placed by the Run first (src/shared/usage/ledger.ts);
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
// Nothing is written anywhere (ADR-0005, ADR-0092): limits.json and usage.json are read with no set-aside of a file
// that does not parse, which is the owners' (LimitsTracker, AssistantUsageLedger) to do.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsStateSchema, claudeWindowMinutes, type LimitsState } from '../../shared/agent/limits'
import { countedAt, usageLedgerSchema, type UsageLedger } from '../../shared/assistant/budget'
import { journalFacts, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { RunFacts } from '../../shared/flight-recorder/spans'
import type { LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import { CACHE_LOSS_CAUSES, cacheLosses, type CacheLoss, type JournalMark } from '../../shared/usage/cache-loss'
import { buildLedger, ledgerPlacer, type AssistantCall, type LedgerInput, type LedgerResponse, type SessionBinding } from '../../shared/usage/ledger'
import type { UsageRecord } from '../../shared/usage/response.mjs'
import { estimateShare, REASONS, shareOf, type ShareEstimate, type NoShareEstimate } from '../../shared/usage/share-estimate.mjs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { DEFAULT_PIPELINE } from '../../shared/workflow/pipeline'
import type { Period } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { LIMITS_FILE } from '../agent/limits'
import { USAGE_FILE } from '../assistant/budget/ledger'
import { listRuns, type RunSummary } from '../autopilot/journal'
import { readRunTranscripts } from '../flight-recorder/transcripts'
import { dataRoot } from '../storage/paths'
import type { HistoryPart } from '../vendors/history'
import { readProjectTranscripts, type CanvasSession, type TranscriptCache } from '../work-track/transcripts'
import { appLiveUsage, type LiveUsage } from './live'
import { otherProjectsCache, readOtherProjectsUsage } from './other-projects'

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
  /** The Bindings of the Sessions and Subagents of the Project on the Canvas; none by default. */
  bindings?: (projectId: string) => Promise<readonly SessionBinding[]>
  /** The history part of the Codex driver: the facts of Codex threads and Runs; null or absent — none are read. */
  codex?: () => HistoryPart | null
  /** The live Codex responses; the app's by default. */
  live?: LiveUsage
  /** The parses of the Project's transcripts kept between reads; the app's own by default. */
  transcriptCache?: TranscriptCache
  /** What the other folders' files gave in earlier reads; the app's own for the Project's root by default. */
  otherCache?: TranscriptCache
  platform?: NodeJS.Platform
  /** The clock, in ms; Date.now by default. */
  now?: () => number
}

/** What a Run's Journal and transcripts give the ledger. */
interface RunRead {
  journal: JournalFacts
  facts: RunFacts
  /** The responses of the Run's Claude Code transcripts within its Waves. */
  usage: UsageRecord[]
  /** Its `limits-hit` and `resumed` lines. */
  marks: JournalMark[]
  start: number
  /** Its stop, else its last line; now while it goes on. */
  end: number
  live: boolean
}

/** The Journal lines a cache loss reads: a wait for the Limits. */
const WAIT_KINDS = new Set(['limits-hit', 'resumed'])
const iso = (ms: number): string => new Date(ms).toISOString()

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

/** The cache losses of the responses, each conversation — a Session or one Subagent — on its own. */
function lossesOf(records: readonly UsageRecord[], marks: readonly JournalMark[]): CacheLoss[] {
  const conversations = new Map<string, UsageRecord[]>()
  for (const record of records) {
    const key = `${record.session}\0${record.subagent ?? ''}`
    const list = conversations.get(key)
    if (list === undefined) conversations.set(key, [record])
    else list.push(record)
  }
  return [...conversations.values()].flatMap((list) => cacheLosses(list, { journal: marks }))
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
  /** The Runs that are over, by Journal file, with its size and modification time when read. */
  private readonly runs = new Map<string, { size: number; mtimeMs: number; read: RunRead }>()

  constructor(private readonly options: LedgerServiceOptions) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.live = options.live ?? appLiveUsage
  }

  /** The ledger of the Project for the scope, computed now. */
  async read(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    const root = this.options.projectRoot(projectId)
    const now = this.now()
    const data = dataRoot(this.env)
    const [canvas, bindings, limits, assistant, summaries] = await Promise.all([
      this.options.canvas(projectId),
      this.options.bindings?.(projectId) ?? Promise.resolve([]),
      readData<LimitsState>(join(data, LIMITS_FILE), (value) => limitsStateSchema.safeParse(value)),
      readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)),
      listRuns(projectId, { env: this.env }),
    ])
    const platform = this.options.platform ?? process.platform
    const live = this.live.of(root, platform)

    // The window: U, and where W starts.
    const week = limits?.windows.seven_day
    const windowMinutes = claudeWindowMinutes('seven_day')
    const since = week?.resetsAt != null && windowMinutes !== null ? week.resetsAt * 1000 - windowMinutes * 60_000 : null

    // The scope's responses and the facts they are placed by.
    let bounds: { start: number; end: number }
    let responses: UsageRecord[]
    let runs: RunRead[]
    let workTrack: LedgerInput['workTrack'] = []
    let run: RunRead | null = null
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      run = summary === undefined ? null : await this.runOf(projectId, root, summary, summaries[0]?.run, now)
      if (run === null) throw new Error(`The Project has no Run ${scope.run}`)
      bounds = { start: run.start, end: run.end + 1 }
      const sessions = new Set(run.journal.waves.flatMap((wave) => (wave.session === undefined ? [] : [wave.session])))
      responses = [...run.usage, ...live.filter((record) => sessions.has(record.session) && record.ts >= bounds.start && record.ts < bounds.end)]
      runs = [run]
    } else {
      bounds = periodBounds(scope.period)
      const read = await this.projectTranscripts(root, scope.period, canvas, now, true)
      const inBounds = (record: UsageRecord): boolean => record.ts >= bounds.start && record.ts < bounds.end
      responses = [...read.usage, ...live.filter(inBounds)]
      if (scope.kind === 'session') responses = responses.filter((record) => record.session === scope.session)
      workTrack = read.facts
      runs = []
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        const each = await this.runOf(projectId, root, summary, summaries[0]?.run, now)
        if (each !== null && each.end >= bounds.start) runs.push(each)
      }
    }

    // What W counts: this Machine's Claude responses from the window start. The other folders are read once, from the
    // earlier of the window start and the period's start, for the period's row «Other Projects on this Machine».
    let unreadable = 0
    const otherSince = scope.kind === 'period' ? Math.min(since ?? Infinity, bounds.start) : since
    const [windowRead, others] = await Promise.all([
      since === null ? Promise.resolve(null) : this.projectTranscripts(root, { kind: 'month', start: iso(since) }, canvas, now, false),
      otherSince === null
        ? Promise.resolve([])
        : readOtherProjectsUsage(
            { root, since: iso(otherSince), exclude: this.options.exclude ?? [] },
            { env: this.env, platform, cache: this.options.otherCache ?? otherProjectsCache(root), onUnreadable: () => void unreadable++ },
          ),
    ])
    const calls = assistant?.calls ?? []
    const estimate = estimateShare({
      utilization: week?.utilization ?? null,
      resetsAt: week?.resetsAt ?? null,
      receivedAt: week?.receivedAt ?? null,
      windowMinutes,
      records: [...(windowRead?.usage ?? []), ...others],
      calls,
    })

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
    const marks = (scope.kind === 'run' ? [run!] : runs).flatMap((each) => each.marks)
    let losses = lossesOf(responses, marks).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
    if (scope.kind === 'ticket') {
      const place = ledgerPlacer(facts)
      losses = losses.filter((loss) => place(forLedger(loss.record)).ticket === scope.ticket)
    }

    const share = shareOf(estimate, ledger.total.weight)
    const actual = run?.journal.actual ?? null
    return {
      projectId,
      scope,
      now: iso(now),
      period: bounds,
      ledger,
      cacheLosses: lossSummary(losses),
      calibration: calibrationOf(estimate, unreadable),
      share,
      run: run === null ? null : { actual, estimate: share, notCounted: actual === null || share === null ? null : actual.share - share.share },
    }
  }

  /** The responses and the Work track facts of the Project's transcripts over a period; with the Codex threads when `withCodex`. */
  private projectTranscripts(root: string, period: Period, canvas: readonly CanvasSession[], now: number, withCodex: boolean) {
    return readProjectTranscripts(
      { root, period, now: iso(now), canvas: canvas.map(({ id, title, hidden }) => ({ id, title, hidden })) },
      {
        env: this.env,
        codex: withCodex ? (this.options.codex?.() ?? null) : null,
        ...(this.options.platform ? { platform: this.options.platform } : {}),
        ...(this.options.transcriptCache ? { cache: this.options.transcriptCache } : {}),
      },
    )
  }

  /** A Run of the Project: its Journal and transcripts; null for a Journal gone or unreadable. */
  private async runOf(projectId: string, root: string, summary: RunSummary, newest: string | undefined, now: number): Promise<RunRead | null> {
    const info = await stat(summary.file).catch(() => null)
    if (info === null) return null
    const kept = this.runs.get(summary.file)
    if (kept !== undefined && kept.size === info.size && kept.mtimeMs === info.mtimeMs) return kept.read
    const text = await readFile(summary.file, 'utf8').catch(() => null)
    if (text === null) return null
    const lines = text.split('\n').filter((line) => line.trim() !== '')
    const journal = journalFacts({ run: summary.run, lines })
    if (journal === null) return null
    const live = journal.run.stoppedAt === null && newest === summary.run && journal.epics.some((epic) => this.options.running(projectId, epic))
    const stoppedAt = journal.run.stoppedAt ?? (live ? null : (journal.run.lastSeenAt ?? null))
    // A Run of another Vendor is read through its history part: without one its transcripts give nothing here.
    const codex = this.options.codex?.() ?? null
    const claude = (journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    const transcripts =
      claude || codex !== null
        ? await readRunTranscripts(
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
    const read: RunRead = { journal, facts, usage: transcripts.usage, marks: marksOf(lines), start: Date.parse(journal.run.startedAt), end: stoppedAt === null ? now : Date.parse(stoppedAt), live }
    if (live) this.runs.delete(summary.file)
    else this.runs.set(summary.file, { size: info.size, mtimeMs: info.mtimeMs, read })
    return read
  }
}
