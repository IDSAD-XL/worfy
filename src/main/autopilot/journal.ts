// The Autopilot run journal on disk: `<WORFY_DATA_DIR>/autopilot/<run>.jsonl`, one file per run.
// The format, and how an observer appends to it without worfy code, is described at the top of
// src/shared/autopilot/journal.ts; this module only opens, appends to, lists and reads the files.
//
// worfy writes nowhere but its data folder (ADR-0005): not to a Project's repository, not to
// ~/.claude. A line is appended with one appendFile call (O_APPEND), so a line the observer
// appends from outside lands between two lines of worfy, never inside one.
//
// Beside a journal without its run-stopped lies `<run>.alive`: the time worfy last had the run going (RunJournal.alive,
// worfy-polish ticket 444). A run that waits writes no line for hours, so after a crash the later of that time and the
// last line's says when it was cut off (checkpoint.ts). No line of the journal: it says nothing of the run, and a line
// every few minutes would bury the ones that do.
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { appendFileSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
import {
  RUN_ID_SUFFIX_LENGTH,
  formatJournalLine,
  isRunId,
  journalFileName,
  makeRunId,
  parseJournal,
  type JournalEvent,
  type JournalEventFields,
  type ParsedJournal,
  type RunStartedBy,
} from '../../shared/autopilot/journal'
import type { RunMode } from '../../shared/autopilot/run-mode'
import { runEpics } from '../../shared/flight-recorder/journal-walk.mjs'
import type { AutoApprovalMode } from '../../shared/settings/app-settings'
import { sessionAccountFields, type SessionAccount } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'
import { dataRoot } from '../storage/paths'

type Env = Readonly<Record<string, string | undefined>>

export interface JournalOptions {
  /** Where WORFY_DATA_DIR is read from; tests pass their own. */
  env?: Env
  /** Clock for the run id and each line's `at`; tests pass a fixed one. */
  now?: () => Date
  /** The hex digits that end a run id; tests pass fixed ones. */
  suffix?: () => string
}

/** The folder of the run journals. */
export function journalDir(env: Env = process.env): string {
  return join(dataRoot(env), 'autopilot')
}

/** The file of the mark that the run is alive, beside its journal. */
const aliveFile = (journal: string): string => journal.replace(/\.jsonl$/u, '.alive')

function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

const randomSuffix = (): string => randomBytes(RUN_ID_SUFFIX_LENGTH / 2).toString('hex')

/** How many run ids to try when the file of a new one already exists (same millisecond and suffix). */
const OPEN_ATTEMPTS = 5

const lineListeners = new Set<(event: JournalEvent) => void>()

/**
 * Hears each line worfy appended to a run journal, once it is written (the attention core, worfy-assistant ticket 03).
 * A line an observer appends from outside is not heard: the core reads those back at its start. Answers the unsubscribe.
 */
export function onJournalLine(listener: (event: JournalEvent) => void): () => void {
  lineListeners.add(listener)
  return () => lineListeners.delete(listener)
}

/** Whether the file ends inside a line. One that cannot be read counts as such: readers skip a blank line, never a glued one. */
async function endsTorn(file: string): Promise<boolean> {
  try {
    const text = await readFile(file, 'utf8')
    return text !== '' && !text.endsWith('\n')
  } catch {
    return true
  }
}

/** The same at once (RunJournal.writeAtOnce). */
function endsTornNow(file: string): boolean {
  try {
    const text = readFileSync(file, 'utf8')
    return text !== '' && !text.endsWith('\n')
  } catch {
    return true
  }
}

/** One open run: appends its events to its file, in the order append() was called. */
export class RunJournal {
  /** The lines whose write has not begun, in the order of their calls. */
  private readonly waiting = new Set<{ readonly line: string }>()
  /** From writeAtOnce() on. */
  private atOnce = false
  /** The previous append; the next one starts after it settles, so lines keep the call order. */
  private tail: Promise<void> = Promise.resolve()
  /** The last write failed and may have left part of its line: the next one ends that part first (worfy-polish ticket 273). */
  private failed = false
  /** Its run-stopped is written: the run is not marked alive any more. */
  private ended = false

  constructor(
    readonly run: string,
    readonly file: string,
    readonly project: string,
    readonly epic: string,
    private readonly now: () => Date,
  ) {}

  /**
   * Appends one event as one line. Rejects, and writes nothing, when the event is outside the
   * format; a failed write rejects this call only, the next append still runs, on a line of its own. `epic`: the Epic
   * the line is about, in a run over a queue of Epics (worfy-autopilot-queue ticket 14); the run's first when absent.
   */
  append(fields: JournalEventFields, epic: string = this.epic): Promise<void> {
    let line: string
    try {
      line = formatJournalLine({
        ...fields,
        at: this.now().toISOString(),
        run: this.run,
        project: this.project,
        epic,
      } as JournalEvent)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    const own = { line }
    this.waiting.add(own)
    if (this.atOnce) {
      try {
        this.writeWaiting()
      } catch (error) {
        this.waiting.delete(own)
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    }
    const write = this.tail.then(async () => {
      // Else writeWaiting() has written it meanwhile.
      if (this.waiting.delete(own)) {
        const newline = this.failed && (await endsTorn(this.file)) ? '\n' : ''
        this.failed = true
        await appendFile(this.file, `${newline}${line}`)
        this.failed = false
      }
      // An ended run is never cut off: its mark goes.
      if (fields.kind === 'run-stopped') {
        this.ended = true
        await rm(aliveFile(this.file), { force: true }).catch(() => undefined)
      }
      // The listeners hear the line as written: the parsed event, without the keys the format dropped.
      const event = JSON.parse(line) as JournalEvent
      for (const listener of lineListeners) {
        try {
          listener(event)
        } catch (error) {
          console.warn('[autopilot] a journal line listener failed', error)
        }
      }
    })
    this.tail = write.catch(() => undefined)
    return write
  }

  /**
   * From now on a line is in the file when append() returns, and so are, after this call, those that wait. For a shutdown of
   * Windows alone (Autopilot.recordQuit): it may end worfy before the next turn of the event loop. A line whose write is
   * under way stays with that write.
   */
  writeAtOnce(): void {
    this.atOnce = true
    try {
      this.writeWaiting()
    } catch {
      // Each of them is still tried on its own turn, and rejects there.
    }
  }

  private writeWaiting(): void {
    if (this.waiting.size === 0) return
    const lines = [...this.waiting].map(({ line }) => line).join('')
    const newline = this.failed && endsTornNow(this.file) ? '\n' : ''
    // Left so: the next line looks at the end of the file once more, and a write under way says itself how it went.
    this.failed = true
    appendFileSync(this.file, `${newline}${lines}`)
    this.waiting.clear()
  }

  /** Marks that the run is alive now, after the lines appended before; the mark before it is overwritten. Nothing once the run has ended. */
  alive(): Promise<void> {
    const write = this.tail.then(async () => {
      if (!this.ended) await writeFile(aliveFile(this.file), `${this.now().toISOString()}\n`)
    })
    this.tail = write.catch(() => undefined)
    return write
  }
}

/** What `run-started` says besides the Project and the Epic (openRun). */
export interface RunStart {
  project: string
  epic: string
  /** A run over a queue of more than one Epic: its Epics in order, `epic` first (worfy-autopilot-queue ticket 14). */
  epics?: string[]
  /** The key of the Project's origin; absent without one. */
  origin?: string
  /** The start went past the question to the Linked machines ("Start anyway"). */
  override?: true
  /** The Linked machines that could not be asked; absent when every one answered. */
  unasked?: string[]
  /** Who started the run (worfy-flight-recorder ticket 11); absent in a start that does not say. */
  by?: RunStartedBy
  /** A run over named Tickets: their numbers, `01`; absent for the whole Epic. */
  tickets?: string[]
  /** The Run mode (worfy-resource-planner ticket 05); absent in a start that does not say. */
  mode?: RunMode
  /** The Vendor of the run's Orchestrator (worfy-multi-vendor ticket 37); absent in a start that does not say, read as Claude Code. */
  vendor?: VendorId
  /** The Vendor account of the run's Orchestrator (worfy-accounts ticket 06); absent in a start that does not say, read as the first. */
  account?: SessionAccount
  /** The Auto-approval mode at the start (worfy-auto-approve ticket 04); absent at Off. */
  autoApproval?: AutoApprovalMode
  /**
   * The run id to open the journal under: the one the run's folder for temporary files is named by
   * (worfy-auto-approve ticket 04). Absent: a new one. A file of that id already there is an error.
   */
  run?: string
}

/**
 * Starts a new run of `epic` in `project`: creates its file with the `run-started` line, which
 * carries the run's origin key, `override` and the Linked machines not asked when given
 * (worfy-link ticket 15), who started it and its named Tickets (worfy-flight-recorder ticket 11), and
 * its Run mode (worfy-resource-planner ticket 05) and the Vendor of its Orchestrator (worfy-multi-vendor
 * ticket 37), and its Auto-approval mode (worfy-auto-approve ticket 04), and the Vendor account of its Orchestrator
 * (worfy-accounts ticket 06). With `start.run` the run has that id.
 */
export async function openRun(start: RunStart, options: JournalOptions = {}): Promise<RunJournal> {
  const now = options.now ?? (() => new Date())
  const suffix = options.suffix ?? randomSuffix
  if (start.run !== undefined && !isRunId(start.run)) throw new Error(`not a run id: ${start.run}`)
  const dir = journalDir(options.env)
  await mkdir(dir, { recursive: true })

  for (let attempt = 1; ; attempt++) {
    const at = now()
    const run = start.run ?? makeRunId(at, suffix())
    const file = join(dir, journalFileName(run))
    const line = formatJournalLine({
      at: at.toISOString(),
      run,
      project: start.project,
      epic: start.epic,
      kind: 'run-started',
      ...(start.epics === undefined ? {} : { epics: [...start.epics] }),
      ...(start.origin === undefined ? {} : { origin: start.origin }),
      ...(start.override === true ? { override: true } : {}),
      ...(start.unasked === undefined || start.unasked.length === 0 ? {} : { unasked: [...start.unasked] }),
      ...(start.by === undefined ? {} : { by: start.by }),
      ...(start.tickets === undefined ? {} : { tickets: [...start.tickets] }),
      ...(start.mode === undefined ? {} : { mode: start.mode }),
      ...(start.vendor === undefined ? {} : { vendor: start.vendor }),
      ...sessionAccountFields(start.account),
      ...(start.autoApproval === undefined ? {} : { autoApproval: start.autoApproval }),
    })
    try {
      // 'wx': a new run never appends to the file of another one.
      await writeFile(file, line, { flag: 'wx' })
    } catch (error) {
      if (isCode(error, 'EEXIST') && attempt < OPEN_ATTEMPTS && start.run === undefined) continue
      throw error
    }
    return new RunJournal(run, file, start.project, start.epic, now)
  }
}

/**
 * Opens the journal of an earlier run to append to it, under its id (worfy-continuity ticket 06): a Run a restart of
 * the app cut off goes on in its own file. Its Project and Epic are its first readable line's. A last line a killed app
 * tore is ended with a newline first, so the next line is a line of its own. Throws when the file does not exist or
 * has no readable line.
 */
export async function reopenRun(run: string, options: JournalOptions = {}): Promise<RunJournal> {
  if (!isRunId(run)) throw new Error(`not a run id: ${run}`)
  const file = join(journalDir(options.env), journalFileName(run))
  const text = await readFile(file, 'utf8')
  const first = parseJournal(text).events[0]
  if (first === undefined) throw new Error(`the journal of ${run} has no readable line`)
  if (text !== '' && !text.endsWith('\n')) await appendFile(file, '\n')
  return new RunJournal(run, file, first.project, first.epic, options.now ?? (() => new Date()))
}

/** When worfy last marked the run alive (RunJournal.alive), ISO time; null without a mark, or with one that does not read. */
export async function readAlive(run: string, options: Pick<JournalOptions, 'env'> = {}): Promise<string | null> {
  if (!isRunId(run)) throw new Error(`not a run id: ${JSON.stringify(run)}`)
  const at = Date.parse((await readIfPresent(aliveFile(join(journalDir(options.env), journalFileName(run)))))?.trim() ?? '')
  return Number.isFinite(at) ? new Date(at).toISOString() : null
}

export interface RunSummary {
  run: string
  project: string
  /** The Epic the run began with. */
  epic: string
  /** The Epics of the run in queue order, `epic` first (worfy-autopilot-queue ticket 18): `[epic]` for a run of one Epic. */
  epics: string[]
  /** `at` of the run's first readable line, normally `run-started`. */
  startedAt: string
  file: string
}

/** Reads a file, or undefined when it does not exist (also when it was removed just now). */
async function readIfPresent(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (isCode(error, 'ENOENT')) return undefined
    throw error
  }
}

export interface ReadRunsOptions extends Pick<JournalOptions, 'env'> {
  /**
   * A journal the system refuses to read fails the whole read. For the Autopilot, which goes on with the newest run or
   * with what it left: without that file an older run would pass for the newest one.
   */
  strict?: boolean
  /** Told the run of each journal that was left out as the system refused to read it. */
  onRefused?: (run: string) => void
}

/** The journals told of in the log as not readable, by path, until they are read again. */
const refusedFiles = new Set<string>()

/**
 * The text of a run's journal for a list of runs; undefined when there is none. One the system refuses to read says so in
 * the log, once, and is left out like one that is gone: the folder holds the journals of every Project, and one bad file
 * must not hide the runs of all of them (worfy-polish ticket 518). With `strict` the refusal is thrown.
 */
async function readListed(file: string, { strict, onRefused }: ReadRunsOptions): Promise<string | undefined> {
  try {
    const text = await readIfPresent(file)
    refusedFiles.delete(file)
    return text
  } catch (error) {
    if (strict === true) throw error
    if (!refusedFiles.has(file)) console.warn(`[autopilot] ${basename(file)} could not be read and is left out of the runs`, error)
    refusedFiles.add(file)
    onRefused?.(basename(file, '.jsonl'))
    return undefined
  }
}

/** The runs of a Project with their events, newest first: listRuns and readPastRuns. */
async function readRuns(project: string, options: ReadRunsOptions): Promise<{ summary: RunSummary; events: JournalEvent[] }[]> {
  const dir = journalDir(options.env)
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if (isCode(error, 'ENOENT')) return []
    throw error
  }

  const runs = names.filter((name) => name.endsWith('.jsonl') && isRunId(name.slice(0, -'.jsonl'.length))).map((name) => name.slice(0, -'.jsonl'.length))
  const read = await Promise.all(
    runs.map(async (run) => {
      const file = join(dir, journalFileName(run))
      const text = await readListed(file, options)
      if (text === undefined) return undefined
      const { events } = parseJournal(text)
      const first = events.find((event) => event.kind === 'run-started') ?? events[0]
      if (first?.project !== project) return undefined
      return { summary: { run, project, epic: first.epic, epics: runEpics(events), startedAt: first.at, file }, events }
    }),
  )
  return read.filter((each) => each !== undefined).sort(({ summary: a }, { summary: b }) => (a.run < b.run ? 1 : a.run > b.run ? -1 : 0))
}

/**
 * The runs of a Project, newest first. A file without a single readable line belongs to no
 * Project and is left out, and so is one that cannot be read (readListed). Reading never creates the folder.
 */
export async function listRuns(project: string, options: ReadRunsOptions = {}): Promise<RunSummary[]> {
  return (await readRuns(project, options)).map(({ summary }) => summary)
}

/**
 * The events of every run of a Project, newest first: what the next run of each Epic goes on with (checkpoint.ts,
 * leftOvers). No number of runs bounds it (worfy-polish ticket 567): a run may hand on what it was given, and a mark of
 * Unknown side effects stays until a person checks it, so an older run left out is a Ticket the Autopilot button
 * offers and the run does not take. listRuns reads every file anyway.
 */
export async function readPastRuns(project: string, options: ReadRunsOptions = {}): Promise<JournalEvent[][]> {
  return (await readRuns(project, options)).map(({ events }) => events)
}

/** One run's events and the number of skipped lines; undefined when the run has no file. */
export async function readRun(run: string, options: Pick<JournalOptions, 'env'> = {}): Promise<ParsedJournal | undefined> {
  if (!isRunId(run)) throw new Error(`not a run id: ${JSON.stringify(run)}`)
  const text = await readIfPresent(join(journalDir(options.env), journalFileName(run)))
  return text === undefined ? undefined : parseJournal(text)
}

/**
 * How many of a Project's newest runs the Wave estimate reads (worfy-throughput ticket 40).
 * shortcut: a fixed count of runs, not "until 10 Waves counted"; redo when runs with fewer than one
 * counted Wave each crowd the estimate out (many short or failed runs in a row).
 */
export const ESTIMATE_RUNS = 30

/** The events of a Project's newest runs (at most `limit`, newest first); a file gone or not readable meanwhile is left out. */
export async function readRecentRuns(project: string, options: ReadRunsOptions & { limit?: number } = {}): Promise<JournalEvent[][]> {
  const runs = (await listRuns(project, options)).slice(0, options.limit ?? ESTIMATE_RUNS)
  const read = await Promise.all(runs.map((summary) => readListed(summary.file, options)))
  return read.flatMap((text) => (text === undefined ? [] : [parseJournal(text).events]))
}

/**
 * The events of a Project's newest run; null without one. `leftOut` is called when a journal newer than it could not be
 * read: whose run that is nobody knows, so the answer may be an older run than the newest, and is not to be kept.
 */
export async function readNewestRun(project: string, leftOut: () => void, options: Pick<JournalOptions, 'env'> = {}): Promise<JournalEvent[] | null> {
  const refused: string[] = []
  const events = (await readRecentRuns(project, { ...options, limit: 1, onRefused: (run) => refused.push(run) }))[0] ?? null
  const newest = events?.[0]?.run
  if (refused.some((run) => newest === undefined || run > newest)) leftOut()
  return events
}
