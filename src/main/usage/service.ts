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
// its parses on disk across starts. The ledger itself is computed there too (ledger-view.ts): this service reads what
// only the main process has, sends it as a question, and gets the view back, not the records. A live Run's transcripts
// are tailed here as the Flight Recorder tails them (TailLines of src/main/flight-recorder/service.ts), and what the
// tail kept stays while the Run goes on and is let go when the Run stops or when its read fails.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsStateSchema, type LimitsState } from '../../shared/agent/limits'
import { usageLedgerSchema, type UsageLedger } from '../../shared/assistant/budget'
import { resolveAgentBindings } from '../../shared/binding/agents'
import type { BindingWorkflow } from '../../shared/binding/resolve'
import { journalFacts, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { RunFacts } from '../../shared/flight-recorder/spans'
import { agentKey, type ManualBinding, type SessionBindingSignals } from '../../shared/ipc/bindings'
import type { LedgerCacheView, LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import type { JournalMark } from '../../shared/usage/cache-loss'
import type { SessionBinding } from '../../shared/usage/ledger'
import { mergeById, type UsageRecord } from '../../shared/usage/response.mjs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { DEFAULT_PIPELINE } from '../../shared/workflow/pipeline'
import type { WorkFact } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { LIMITS_FILE } from '../agent/limits'
import { USAGE_FILE } from '../assistant/budget/ledger'
import { listRuns, type RunSummary } from '../autopilot/journal'
import { TailLines } from '../flight-recorder/service'
import { readRunTranscripts, type RunTranscripts, type TranscriptReadOptions, type TranscriptRun } from '../flight-recorder/transcripts'
import { claudeHome, dataRoot } from '../storage/paths'
import type { HistoryPart } from '../vendors/history'
import { journalRunFacts, type JournalWave } from '../work-track/service'
import { appTranscriptCache, claudePart, codexPart, filesOn, type CanvasSession, type ClaudePart, type TranscriptCache } from '../work-track/transcripts'
import { ledgerCacheView, ledgerSessions, ledgerView, type LedgerCanvasSession, type LedgerQuestion, type LedgerRun, type LedgerTranscripts } from './ledger-view'
import { appLiveUsage, type LiveUsage } from './live'
import { otherProjectsCache, readOtherProjectsUsage } from './other-projects'
import type { TranscriptIndexPort } from './transcript-index/client'

export type { LedgerCanvasSession }

type Env = Readonly<Record<string, string | undefined>>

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
/** The Canvas Sessions as plain data, as the transcript readers take them. */
const plainCanvas = (canvas: readonly CanvasSession[]): CanvasSession[] => canvas.map(({ id, title, hidden }) => ({ id, title, hidden }))
/** The Canvas Sessions as plain data for a ledger question. */
const ledgerCanvas = (canvas: readonly LedgerCanvasSession[]): LedgerCanvasSession[] => canvas.map(({ id, title, hidden, orchestrator }) => ({ id, title, hidden, orchestrator }))
/** A Run's read as plain data for a ledger question. */
const ledgerRun = (run: RunRead): LedgerRun => ({
  facts: run.facts,
  usage: run.usage,
  marks: run.marks,
  sessions: [...run.sessions],
  track: run.track,
  start: run.start,
  end: run.end,
  vendor: run.journal.vendor ?? null,
  actual: run.journal.actual ?? null,
})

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

    // The Runs of the scope, with their transcripts: the Run itself, or those that overlap the period.
    const runs: RunRead[] = []
    let codex: ClaudePart | null = null
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      const kept = summary === undefined ? null : await this.journalOf(projectId, summary, summaries[0]?.run, now)
      if (kept === null) throw new Error(`The Project has no Run ${scope.run}`)
      runs.push(await this.runOf(root, kept, now))
    } else {
      const bounds = periodBounds(scope.period)
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        // A Run is dropped by its Journal's dates before its transcripts are read.
        const kept = await this.journalOf(projectId, summary, summaries[0]?.run, now)
        if (kept === null || kept.journal.start >= bounds.end || kept.journal.end < bounds.start) continue
        runs.push(await this.runOf(root, kept, now))
      }
      const history = this.options.codex?.() ?? null
      if (history !== null) codex = await codexPart({ root, period: scope.period, now: iso(now), canvas: plainCanvas(canvas) }, history, this.options.transcriptCache)
    }
    const question: LedgerQuestion = {
      projectId,
      scope,
      now,
      root,
      platform,
      canvas: ledgerCanvas(canvas),
      limits,
      assistant,
      runs: runs.map(ledgerRun),
      live,
      codex,
      exclude: this.options.exclude ?? [],
      bindings: [],
    }
    // The Bindings of the Sessions of the scope's responses, which the transcripts name; then the ledger, in the
    // transcript index's worker when there is one: what comes back is the view, not the records.
    const ledger = this.ledger()
    const { bindings } = this.options
    if (bindings !== undefined) question.bindings = await bindings({ id: projectId, root }, await ledger.ledgerSessions(question))
    return ledger.ledgerView(question)
  }

  /**
   * What the lines before a cache loss of `session` read (worfy-limits-ledger ticket 11; ledgerCacheView of
   * ledger-view.ts), in the transcript index's worker when there is one.
   */
  private async computeCache(projectId: string, session: string): Promise<LedgerCacheView> {
    const root = this.options.projectRoot(projectId)
    const data = dataRoot(this.env)
    const [canvas, limits, assistant] = await Promise.all([
      this.options.canvas(projectId),
      readData<LimitsState>(join(data, LIMITS_FILE), (value) => limitsStateSchema.safeParse(value)),
      readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)),
    ])
    const platform = this.options.platform ?? process.platform
    return this.ledger().ledgerCache({ projectId, session, now: this.now(), root, platform, canvas: ledgerCanvas(canvas), limits, assistant, exclude: this.options.exclude ?? [] })
  }

  /**
   * Where the ledger is computed: the transcript index's worker (`index`), or this thread over the readers of the
   * transcript caches — the same code (ledger-view.ts) either way.
   */
  private ledger(): Pick<TranscriptIndexPort, 'ledgerSessions' | 'ledgerView' | 'ledgerCache'> {
    if (this.options.index !== undefined) return this.options.index
    const platform = this.options.platform ?? process.platform
    const transcripts: LedgerTranscripts = {
      claude: (input) => claudePart(input, filesOn(this.options.transcriptCache ?? appTranscriptCache), claudeHome(this.env), platform),
      others: async (input) => {
        let unreadable = 0
        const usage = await readOtherProjectsUsage(input, { env: this.env, platform, cache: this.options.otherCache ?? otherProjectsCache(input.root), onUnreadable: () => void unreadable++ })
        return { usage, unreadable }
      },
    }
    return {
      ledgerSessions: (question) => ledgerSessions(question, transcripts),
      ledgerView: (question) => ledgerView(question, transcripts),
      ledgerCache: (question) => ledgerCacheView(question, transcripts),
    }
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
