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
// - the Runs of the Project (src/main/autopilot/journal.ts): each Journal with the Run's transcripts (RunReads of
//   run-reads.ts, where the ledger is computed) gives the facts a response is placed by, its `limits-hit` and `resumed`
//   lines for the cache losses, and `run-stopped.actual`. A Run that is over is kept in memory by its Journal's size and
//   modification time;
// - the responses of the other folders of the Claude home (readOtherProjectsUsage of other-projects.ts), but those of
//   `exclude`: the Assistant's Sessions, which usage.json counts (the Session of its Chat keeps a transcript); the
//   Project's own transcripts leave them out too, when its folder holds worfy's data folder;
// - the Codex responses worfy saw live (live.ts): Codex's history has sums with no time, so they are the only ones;
// - the Assistant's calls of `<WORFY_DATA_DIR>/assistant/usage.json`, a call of a wake at the time of its wake
//   (countedAt of src/shared/assistant/budget.ts), as the Assistant's own screen counts it;
// - the 7-day window of `<WORFY_DATA_DIR>/limits.json`: U, its reset and when it was read.
//
// The window is that of the Project's Claude Code account (worfy-accounts ticket 07; owner's decision 9): U comes from
// that account's Limits file (limitsFileOf), only the folders of that account are read for W — the Project's own
// transcripts there too (worfy-polish ticket 455) —, and the Assistant's calls count only for the first account, which
// the Assistant goes through. A Machine with one account reads as before.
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
// only the main process has, sends it as a question, and gets the view back, not the records. A Claude Run's transcripts
// are read there too (worfy-perf ticket 09): the question names the Run, and main parses no line of them and sends no
// record. The Binding signals come from the worker as well, by the transcript the worker names for each Session.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsStateSchema, type LimitsState } from '../../shared/agent/limits'
import { usageLedgerSchema, type UsageLedger } from '../../shared/assistant/budget'
import { resolveAgentBindings } from '../../shared/binding/agents'
import type { BindingWorkflow } from '../../shared/binding/resolve'
import { journalFacts, runGoesOn, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import type { RunFacts } from '../../shared/flight-recorder/spans'
import { agentKey, type ManualBinding, type SessionBindingSignals } from '../../shared/ipc/bindings'
import type { LedgerCacheView, LedgerScope, LedgerView } from '../../shared/ipc/ledger'
import type { JournalMark } from '../../shared/usage/cache-loss'
import type { SessionBinding } from '../../shared/usage/ledger'
import { mergeById } from '../../shared/usage/response.mjs'
import { UNNAMED_VENDOR } from '../../shared/vendors/vendor'
import { DEFAULT_PIPELINE } from '../../shared/workflow/pipeline'
import type { WorkFact } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { isFirstAccount, limitsFileOf } from '../agent/limits'
import { projectSettingsAccountOf, type ProjectAccountOf } from '../agent/project-limits'
import { USAGE_FILE } from '../assistant/budget/ledger'
import { listRuns, type RunSummary } from '../autopilot/journal'
import { readRunTranscripts, type RunTranscripts } from '../flight-recorder/transcripts'
import { dataRoot } from '../storage/paths'
import { claudeHomeFolders, type VendorHome } from '../storage/vendor-homes'
import type { HistoryPart } from '../vendors/history'
import { journalRunFacts, type JournalWave } from '../work-track/service'
import { appTranscriptCache, claudePart, codexPart, filesOn, sessionFiles, UNREAD_PAUSE_MS, type CanvasSession, type ClaudePart, type TranscriptCache } from '../work-track/transcripts'
import { ledgerCacheView, ledgerSessions, ledgerView, type LedgerCanvasSession, type LedgerQuestion, type LedgerRun, type LedgerSession, type LedgerTranscripts } from './ledger-view'
import { appLiveUsage, type LiveUsage } from './live'
import { otherProjectsCache, readOtherProjectsUsage } from './other-projects'
import { RunReads } from './run-reads'
import type { TranscriptIndexPort } from './transcript-index/client'
import { runFile } from './transcript-index/protocol'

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
  /** The folders whose Sessions usage.json counts (the Assistant's): their transcripts are not read. Asked at each question. */
  exclude?: () => readonly string[]
  /**
   * The Bindings on the Canvas of these Sessions of the Project and of their Subagents (canvasBindings); none by
   * default. A response neither a Run nor Work track places on a Ticket goes to its Binding's.
   */
  bindings?: (project: { id: string; root: string }, sessions: readonly LedgerSession[]) => Promise<readonly SessionBinding[]>
  /** The history part of the Codex driver: the facts of Codex threads and Runs; null or absent — none are read. */
  codex?: () => HistoryPart | null | Promise<HistoryPart | null>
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
  /**
   * The Vendor account of a Project (worfy-accounts ticket 07); by default the one its settings.json in WORFY_DATA_DIR
   * names (projectSettingsAccountOf), the first account for a Project that names none.
   */
  account?: ProjectAccountOf
  /**
   * The Claude Code folders of the Machine, each with its Vendor account; claudeHomeFolders(env) by default. The window
   * of a Project's account is shared only by the other Sessions in that account's folders.
   */
  homes?: () => Promise<readonly VendorHome[]>
}

/** What the Bindings of the Canvas are read from: the app's stores, or a test's. */
export interface BindingSources {
  /** The Project's stored Bindings (src/main/layout/bindings.ts): manual and launch. */
  stored(projectId: string): readonly ManualBinding[]
  /**
   * The Binding signals of a Session's transcript and its Subagents' (BindingSignalReader.session); null without one.
   * `transcript` is the Session's, as the ledger's readers found it; null for a Session they read none of (Codex).
   */
  signals(root: string, sessionId: string, transcript: string | null): Promise<Pick<SessionBindingSignals, 'session' | 'subagents'> | null>
  /** The workflow model a Binding is checked against; undefined while it is unknown. */
  workflow(root: string): Promise<BindingWorkflow | undefined>
}

/**
 * The Bindings of the Sessions and their Subagents as the Canvas resolves them (resolveAgentBindings of
 * src/shared/binding/agents.ts): the manual one, the launch one, else the signals of the agent's transcript — a
 * `/ship-ticket` call, a claim, a branch or worktree, a Subagent's Ticket path in its task.
 */
export function canvasBindings(sources: BindingSources): NonNullable<LedgerServiceOptions['bindings']> {
  return async (project, asked) => {
    const sessions = asked.map(({ session }) => session)
    const signals = new Map<string, SessionBindingSignals>()
    for (const { session, transcript } of asked) {
      const found = await sources.signals(project.root, session, transcript)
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

/** A Journal read, by its file's size and modification time. */
interface KeptRun {
  /** The Journal's file. */
  file: string
  size: number
  mtimeMs: number
  journal: JournalRead
  /** The Run as the ledger reads it, once a read needed it: of one that is over. */
  run: LedgerRun | null
  /** The threads of a Run on another Vendor its history did not give when `run` was read, the one tried longest ago first. */
  unread: string[]
  /** When a thread of `unread` was last asked for in vain (runOf, askAgain): the Run tried longest ago is next. */
  failedAt: number
}

/** The Journal lines a cache loss reads: a wait for the Limits. */
const WAIT_KINDS = new Set(['limits-hit', 'resumed'])
const iso = (ms: number): string => new Date(ms).toISOString()
/** The Canvas Sessions as plain data, as the transcript readers take them. */
const plainCanvas = (canvas: readonly CanvasSession[]): CanvasSession[] => canvas.map(({ id, title, hidden }) => ({ id, title, hidden }))
/** The Canvas Sessions as plain data for a ledger question. */
const ledgerCanvas = (canvas: readonly LedgerCanvasSession[]): LedgerCanvasSession[] => canvas.map(({ id, title, hidden, orchestrator }) => ({ id, title, hidden, orchestrator }))
/** A Run with no facts of its transcripts, for a question that reads none. */
const withoutFacts = (run: LedgerRun): LedgerRun => ({ ...run, facts: { ...run.facts, work: [], turns: [], lost: [] } })

/** `history`, its read putting the id of each Session it does not give into `unread`. */
const noting = (history: HistoryPart, unread: string[]): Pick<HistoryPart, 'list' | 'read'> => ({
  list: (cwd) => history.list(cwd),
  read: (id, cwd) =>
    history.read(id, cwd).catch((error: unknown) => {
      unread.push(id)
      throw error
    }),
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

/** How many Runs were named to whoever reads their transcripts (RunSource.version): one count, as the app's worker serves every service. */
let named = 0

export class LedgerService {
  private readonly env: Env
  private readonly now: () => number
  private readonly live: LiveUsage
  /** The Runs that are over, by Journal file. */
  private readonly runs = new Map<string, KeptRun>()
  /** The Project of each live Claude Run asked for, by Journal file: told to whoever keeps its transcripts once it is over or its Journal gone. */
  private readonly asked = new Map<string, string>()
  /** The transcripts of the Runs, read in this thread when there is no index. */
  private readonly runReads: RunReads
  /** When a thread its history did not give was last asked for again in vain (askAgain); -Infinity once one came. */
  private retriedAt = -Infinity
  /** The reads going on, by what they read: a read of the same while one goes on gets its answer. */
  private readonly pending = new Map<string, Promise<unknown>>()

  constructor(private readonly options: LedgerServiceOptions) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.live = options.live ?? appLiveUsage
    this.runReads = new RunReads({ env: this.env })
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

  /**
   * The window the Project's share is of (worfy-accounts ticket 07): the Limits file of its Claude Code account, the
   * Claude Code folders of that account — only their Sessions share the window; none named when every folder of the
   * Machine is its —, and the Assistant's calls only when the account is the first, the one the Assistant goes through.
   */
  private async accountWindow(projectId: string): Promise<{ limits: Promise<LimitsState | null>; assistant: Promise<UsageLedger | null>; homes?: readonly string[] }> {
    const data = dataRoot(this.env)
    const account = (this.options.account ?? projectSettingsAccountOf((id) => join(data, id)))(projectId, 'claude')
    const first = isFirstAccount(account)
    const all = await this.homeFolders()
    const own = all.filter((home) => home.account === (first ? null : account)).map((home) => home.folder)
    return {
      limits: readData<LimitsState>(join(data, limitsFileOf(account)), (value) => limitsStateSchema.safeParse(value)),
      assistant: first ? readData<UsageLedger>(join(data, USAGE_FILE), (value) => usageLedgerSchema.safeParse(value)) : Promise.resolve(null),
      ...(own.length === all.length ? {} : { homes: own }),
    }
  }

  /** The Claude Code folders of the Machine with their accounts (the option `homes`). */
  private homeFolders(): Promise<readonly VendorHome[]> {
    return this.options.homes?.() ?? claudeHomeFolders(this.env)
  }

  /** The same folders without the accounts. */
  private async folders(): Promise<string[]> {
    return (await this.homeFolders()).map((home) => home.folder)
  }

  private async computeRead(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    const root = this.options.projectRoot(projectId)
    const now = this.now()
    const window = await this.accountWindow(projectId)
    const [canvas, limits, assistant, summaries] = await Promise.all([this.options.canvas(projectId), window.limits, window.assistant, listRuns(projectId, { env: this.env })])
    const platform = this.options.platform ?? process.platform
    // A response noted twice (a turn's usage sent again) counts once.
    const live = mergeById(this.live.of(root, platform)).records

    // The Runs of the scope, with their transcripts: the Run itself, or those that overlap the period.
    const runs: LedgerRun[] = []
    let codex: ClaudePart | null = null
    if (scope.kind === 'run') {
      const summary = summaries.find((item) => item.run === scope.run)
      const kept = summary === undefined ? null : await this.journalOf(projectId, summary, summaries[0]?.run, now)
      if (kept === null) throw new Error(`The Project has no Run ${scope.run}`)
      await this.askAgain(root, [kept])
      runs.push(await this.runOf(projectId, root, kept, now))
    } else {
      const bounds = periodBounds(scope.period)
      const inPeriod: KeptRun[] = []
      for (const summary of summaries) {
        if (Date.parse(summary.startedAt) >= bounds.end) continue
        // A Run is dropped by its Journal's dates before its transcripts are read.
        const kept = await this.journalOf(projectId, summary, summaries[0]?.run, now)
        if (kept === null || kept.journal.start >= bounds.end || kept.journal.end < bounds.start) continue
        inPeriod.push(kept)
      }
      await this.askAgain(root, inPeriod)
      for (const kept of inPeriod) runs.push(await this.runOf(projectId, root, kept, now))
      const history = (await this.options.codex?.()) ?? null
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
      runs,
      over: [],
      live,
      codex,
      exclude: this.options.exclude?.() ?? [],
      ...(window.homes === undefined ? {} : { homes: window.homes }),
      bindings: [],
    }
    // The Bindings of the Sessions of the scope's responses, which the transcripts name; then the ledger, in the
    // transcript index's worker when there is one: what comes back is the view, not the records. Each Run is read by a
    // question of its own first: a first read of many long ones would not fit in the deadline of one.
    const ledger = this.ledger()
    for (const run of runs) if (run.source !== null) await ledger.readRun(run.source, platform)
    const { bindings } = this.options
    // The Sessions are asked with no Run but the scope's own, and with no facts of a Run of another Vendor: those go once.
    if (bindings !== undefined) question.bindings = await bindings({ id: projectId, root }, await ledger.ledgerSessions({ ...question, runs: scope.kind === 'run' ? runs.map(withoutFacts) : [] }))
    const there = new Set(summaries.map((summary) => summary.file))
    question.over = [...this.asked].flatMap(([file, project]) => (this.runs.has(file) || (project === projectId && !there.has(file)) ? [file] : []))
    const view = await ledger.ledgerView(question)
    for (const file of question.over) this.asked.delete(file)
    return view
  }

  /**
   * What the lines before a cache loss of `session` read (worfy-limits-ledger ticket 11; ledgerCacheView of
   * ledger-view.ts), in the transcript index's worker when there is one.
   */
  private async computeCache(projectId: string, session: string): Promise<LedgerCacheView> {
    const root = this.options.projectRoot(projectId)
    const window = await this.accountWindow(projectId)
    const [canvas, limits, assistant] = await Promise.all([this.options.canvas(projectId), window.limits, window.assistant])
    const platform = this.options.platform ?? process.platform
    return this.ledger().ledgerCache({ projectId, session, now: this.now(), root, platform, canvas: ledgerCanvas(canvas), limits, assistant, exclude: this.options.exclude?.() ?? [], ...(window.homes === undefined ? {} : { homes: window.homes }) })
  }

  /**
   * Where the ledger is computed: the transcript index's worker (`index`), or this thread over the readers of the
   * transcript caches — the same code (ledger-view.ts) either way.
   */
  private ledger(): Pick<TranscriptIndexPort, 'readRun' | 'ledgerSessions' | 'ledgerView' | 'ledgerCache'> {
    if (this.options.index !== undefined) return this.options.index
    const platform = this.options.platform ?? process.platform
    const transcripts: LedgerTranscripts = {
      claude: async (input) => claudePart(input, filesOn(this.options.transcriptCache ?? appTranscriptCache), await this.folders(), platform),
      others: async (input) => {
        let unreadable = 0
        const usage = await readOtherProjectsUsage(input, { env: this.env, folders: await this.folders(), platform, cache: this.options.otherCache ?? otherProjectsCache(input.root), onUnreadable: () => void unreadable++ })
        return { usage, unreadable }
      },
      run: (source) => this.runReads.read(source, platform),
      sessionFiles: async (root, sessions) => sessionFiles(root, sessions, filesOn(this.options.transcriptCache ?? appTranscriptCache), await this.folders(), platform),
      runFile: async (root, session) => runFile(await this.folders(), root, session),
    }
    return {
      readRun: async (source) => void (await this.runReads.read(source, platform)),
      ledgerSessions: (question) => ledgerSessions(question, transcripts),
      ledgerView: (question) => {
        this.runReads.over(question.over)
        return ledgerView(question, transcripts).finally(() => this.runReads.answered(question.runs.map((run) => run.source)))
      },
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
    const live = runGoesOn(journal, newest === summary.run, (epic) => this.options.running(projectId, epic))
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
      run: null,
      unread: [],
      failedAt: 0,
    }
    if (live) this.runs.delete(summary.file)
    else this.runs.set(summary.file, entry)
    return entry
  }

  /**
   * Asks the history again for a thread it did not give of each of these Runs, and lets go the read of a Run it gives one
   * of now, so runOf reads that Run anew. One after another, the Run tried longest ago first, and only until a try fails,
   * which ends them for UNREAD_PAUSE_MS: each starts a `codex app-server`, so while Codex does not answer they cost one
   * a minute for all the Runs (worfy-polish ticket 449), and a thread it can never give keeps no other Run waiting.
   */
  private async askAgain(root: string, runs: readonly KeptRun[]): Promise<void> {
    const start = this.now()
    const failed = runs.filter((kept) => kept.unread.length > 0 && start - kept.failedAt >= UNREAD_PAUSE_MS).sort((a, b) => a.failedAt - b.failedAt)
    const codex = failed.length === 0 ? null : ((await this.options.codex?.()) ?? null)
    if (codex === null) return
    for (const kept of failed) {
      const [thread] = kept.unread
      if (thread === undefined) continue
      if (this.now() - this.retriedAt < UNREAD_PAUSE_MS) return
      // Set before the read: another read of the ledger meanwhile tries none.
      this.retriedAt = this.now()
      try {
        await codex.read(thread, root)
      } catch {
        kept.failedAt = this.retriedAt = this.now()
        // Last in the order of the tries.
        kept.unread = [...kept.unread.filter((id) => id !== thread), thread]
        return
      }
      this.retriedAt = -Infinity
      kept.run = null
    }
  }

  /**
   * A Run as the ledger reads it, made once for a Run that is over. A Claude Run's transcripts are named, not read here
   * (RunSource); a Run of another Vendor is read through its history part: without one its transcripts give nothing.
   * The threads it did not give are asked for again (askAgain).
   */
  private async runOf(projectId: string, root: string, kept: KeptRun, now: number): Promise<LedgerRun> {
    if (kept.run !== null) return kept.run
    const { file } = kept
    const { journal, stoppedAt, live } = kept.journal
    const run = { epic: journal.epic, root, startedAt: journal.run.startedAt, stoppedAt, waves: journal.waves, vendor: journal.vendor }
    const claude = (journal.vendor ?? UNNAMED_VENDOR) === UNNAMED_VENDOR
    const codex = (await this.options.codex?.()) ?? null
    let read: RunTranscripts = { work: [], turns: [], lost: [], usage: [], earlier: [] }
    const unread: string[] = []
    if (claude) {
      if (live) this.asked.set(file, projectId)
    } else if (codex !== null) read = await readRunTranscripts(run, { env: this.env, history: () => noting(codex, unread), ...(this.options.platform ? { platform: this.options.platform } : {}) })
    const facts: RunFacts = {
      run: { ...journal.run, live },
      now: iso(now),
      pipeline: DEFAULT_PIPELINE,
      waves: journal.waves,
      ticketEvents: journal.ticketEvents,
      work: read.work,
      retryCauses: journal.retryCauses,
      waits: journal.waits,
      turns: read.turns,
      lost: read.lost,
      orchestratorMarks: journal.orchestratorMarks,
    }
    kept.unread = unread
    kept.failedAt = this.now()
    kept.run = {
      // A live Run is read anew by every read of the ledger; one that is over, when its Journal changes.
      source: claude ? { file, version: ++named, live, run } : null,
      facts,
      usage: read.usage,
      earlier: read.earlier,
      marks: kept.journal.marks,
      sessions: [...kept.journal.sessions],
      track: kept.journal.track,
      start: kept.journal.start,
      end: kept.journal.end,
      vendor: journal.vendor ?? null,
      actual: journal.actual ?? null,
    }
    return kept.run
  }
}
