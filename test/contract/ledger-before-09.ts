// The Limits ledger's service as main had it before worfy-perf ticket 09 (origin/main 8cfa6e832, src/main/usage/service.ts,
// without the lines before a cache loss and canvasBindings), copied as it was with its imports pointed here: the old path
// that tails a live Run in the thread that asks, with no transcript index, which the same-answer tests compare the new one
// with (ledger-live-run.test.ts). Changed in the copy: the Bindings take what ledgerSessions gives today, and a Run's
// records go into the question as they did (`source: null`). Never update the rest: it stands for the code before the
// ticket.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitsStateSchema, type LimitsState } from '../../src/shared/agent/limits'
import { usageLedgerSchema, type UsageLedger } from '../../src/shared/assistant/budget'
import { journalFacts, type JournalFacts } from '../../src/shared/flight-recorder/from-journal'
import type { RunFacts } from '../../src/shared/flight-recorder/spans'
import type { LedgerScope, LedgerView } from '../../src/shared/ipc/ledger'
import type { JournalMark } from '../../src/shared/usage/cache-loss'
import type { SessionBinding } from '../../src/shared/usage/ledger'
import { mergeById, type UsageRecord } from '../../src/shared/usage/response.mjs'
import { UNNAMED_VENDOR } from '../../src/shared/vendors/vendor'
import { DEFAULT_PIPELINE } from '../../src/shared/workflow/pipeline'
import type { WorkFact } from '../../src/shared/work-track/facts'
import { periodBounds } from '../../src/shared/work-track/lanes'
import { LIMITS_FILE } from '../../src/main/agent/limits'
import { USAGE_FILE } from '../../src/main/assistant/budget/ledger'
import { listRuns, type RunSummary } from '../../src/main/autopilot/journal'
import { TailLines } from '../../src/main/flight-recorder/tail-lines'
import { readRunTranscripts, type RunTranscripts, type TranscriptReadOptions, type TranscriptRun } from '../../src/main/flight-recorder/transcripts'
import { claudeHome, dataRoot } from '../../src/main/storage/paths'
import type { HistoryPart } from '../../src/main/vendors/history'
import { journalRunFacts, type JournalWave } from '../../src/main/work-track/service'
import { appTranscriptCache, claudePart, codexPart, filesOn, type CanvasSession, type ClaudePart, type TranscriptCache } from '../../src/main/work-track/transcripts'
import { ledgerCacheView, ledgerSessions, ledgerView, type LedgerCanvasSession, type LedgerQuestion, type LedgerRun, type LedgerSession, type LedgerTranscripts } from '../../src/main/usage/ledger-view'
import { appLiveUsage, type LiveUsage } from '../../src/main/usage/live'
import { otherProjectsCache, readOtherProjectsUsage } from '../../src/main/usage/other-projects'
import type { TranscriptIndexPort } from '../../src/main/usage/transcript-index/client'

type Env = Readonly<Record<string, string | undefined>>

export interface LedgerBefore09Options {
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
  bindings?: (project: { id: string; root: string }, sessions: readonly LedgerSession[]) => Promise<readonly SessionBinding[]>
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
  earlier: UsageRecord[]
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
  source: null,
  facts: run.facts,
  usage: run.usage,
  earlier: run.earlier,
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

export class LedgerServiceBefore09 {
  private readonly env: Env
  private readonly now: () => number
  private readonly live: LiveUsage
  /** The Runs that are over, by Journal file. */
  private readonly runs = new Map<string, KeptRun>()
  /** The live Runs whose transcripts are tailed, by Journal file: their lines and parses, and the read of them going on. */
  private readonly tails = new Map<string, { lines: TailLines; busy: Promise<unknown> }>()
  /** The reads going on, by what they read: a read of the same while one goes on gets its answer. */
  private readonly pending = new Map<string, Promise<unknown>>()

  constructor(private readonly options: LedgerBefore09Options) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.live = options.live ?? appLiveUsage
  }

  /** The ledger of the Project for the scope, computed now; while the same one is being computed, its answer. */
  read(projectId: string, scope: LedgerScope): Promise<LedgerView> {
    return this.once(`read\0${projectId}\0${JSON.stringify(scope)}`, () => this.computeRead(projectId, scope))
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
      over: [],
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
   * Where the ledger is computed: the transcript index's worker (`index`), or this thread over the readers of the
   * transcript caches — the same code (ledger-view.ts) either way.
   */
  private ledger(): Pick<TranscriptIndexPort, 'ledgerSessions' | 'ledgerView' | 'ledgerCache'> {
    if (this.options.index !== undefined) return this.options.index
    const platform = this.options.platform ?? process.platform
    const transcripts: LedgerTranscripts = {
      claude: (input) => claudePart(input, filesOn(this.options.transcriptCache ?? appTranscriptCache), [claudeHome(this.env)], platform),
      others: async (input) => {
        let unreadable = 0
        const usage = await readOtherProjectsUsage(input, { env: this.env, platform, cache: this.options.otherCache ?? otherProjectsCache(input.root), onUnreadable: () => void unreadable++ })
        return { usage, unreadable }
      },
      // The old path put the Runs' records in the question (`source: null`) and found the Sessions' transcripts itself.
      run: () => Promise.reject(new Error('the old path reads the Runs itself')),
      sessionFiles: () => Promise.resolve({}),
      runFile: (root, session) => `${root}/${session}`,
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
        : { work: [], turns: [], lost: [], usage: [], earlier: [] }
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
    kept.read = { ...kept.journal, facts, usage: transcripts.usage, earlier: transcripts.earlier }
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
