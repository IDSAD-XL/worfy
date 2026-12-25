// The transcripts of the Runs of Autopilot for the Limits ledger (worfy-perf ticket 09) and for the timeline of an open
// Run (ticket 10, src/main/flight-recorder/run-timelines.ts), read where the ledger is computed: in the app in the worker
// thread of the transcript index (src/main/usage/transcript-index/protocol.ts), so the main process parses no line of
// them and their records stay here; in tests with no index, in the thread that asks.
//
// - A live Run is tailed (TailLines of src/main/flight-recorder/tail-lines.ts), by one tail for both: each read goes on
//   from where the last one stopped. A file read to its end is opened again only when its stamp changed, a Subagent's
//   `.meta.json` too; over the transcript index the stamps are those it keeps by the events of the file system. An event
//   that was lost is caught within LOOK_AGAIN_MS: the files of the Run are stated anew. What the tail keeps — the
//   cursors, the lines and their parses, together — is let go when the Run stops and when a read of it fails, and goes
//   with the thread when the worker dies: the next read starts over, so no line is lost or taken twice.
// - A live Run with a Wave that names no Session is tailed too: the times of its prompt are searched near the Wave's
//   start (src/main/flight-recorder/wave-prompts.ts), and no transcript but the Run's own is kept. One whose files did
//   not change is not computed again (`facts`): its answer has a version, which grows with the lines read.
// - A Run that is over is read whole, each transcript of it from its start, compacted as it is streamed. For a Wave that
//   names no Session the times of its prompt are searched near its start, as for a live Run.
// - The ledger's answer is kept by its version (RunSource) and serves every question of that version or an earlier one: a
//   Run that is over is read once while its Journal stays the same, the worker lives and it is among the Runs kept
//   (ENDED_RUNS_KEPT), a live one at most once per read of the ledger, whatever number of questions that read asks
//   and whatever other reads go on beside it.
//
// Nothing here writes anywhere (ADR 0005), and no Electron module is loaded.
import { join } from 'node:path'
import { projectDirName } from '../claude-home/project-dir'
import { readNewLines, type TailCursor } from '../claude-home/tail'
import { TailLines } from '../flight-recorder/tail-lines'
import { readRunTranscripts, streamLines, type ReadLines, type RunTranscripts, type TranscriptRun } from '../flight-recorder/transcripts'
import { WavePrompts, type WavePrompt } from '../flight-recorder/wave-prompts'
import type { Stamp } from '../work-track/transcripts'
import type { RunSource } from './ledger-view'
import { plainAgentFs, type AgentFs } from './transcript-index/agents'

/** How long a live Run's files are trusted to be as the index keeps them, with no event telling otherwise. */
export const LOOK_AGAIN_MS = 60_000

/**
 * How many Runs that are over keep their answer, the last ones asked for: 64 is two Runs on each day of the longest
 * period, a Month. An answer holds a record per model response of its Run, so with no limit the worker's memory grew with
 * every period looked at. A question of the ledger reads each of its Runs first (readRun) and then all of them for the
 * view: until it is answered they are kept however many they are, and after it as many as it had, so that no question
 * reads a Run twice (RunReads.answered).
 * shortcut: a question that failed before its view keeps its Runs until one that names them is answered, redo with an end
 * of the question told by the service once the worker's memory shows it.
 */
export const ENDED_RUNS_KEPT = 64

/** The files of the Runs as the readers here see them. */
export interface RunFs extends AgentFs {
  /** Has the next question about this path ask the file system again. */
  again?(path: string): void
}

export interface RunReadsOptions {
  /** WORFY_CLAUDE_HOME: where the transcripts are. */
  env: Readonly<Record<string, string | undefined>>
  /**
   * The Claude Code folders the transcripts are read from, asked at each read; the same array while they are the same.
   * Those of the Machine for `env` by default (readRunTranscripts).
   */
  homes?: () => readonly string[]
  /** The stamps of files as the transcript index keeps them; by default the file system is asked each time. */
  fs?: RunFs
  /** The read of a file on from a cursor; readNewLines by default (a test counts the reads). */
  tail?: typeof readNewLines
  /** The clock, in ms; Date.now by default. */
  now?: () => number
}

/** What the transcripts of a live Run hold, and which answer it is: another `gen` — something of them changed. */
export interface LiveFacts {
  gen: string
  transcripts: RunTranscripts
}

/** A live Run's tail, and the read of it going on: one at a time, for two would take the same lines from one cursor. */
interface Tail {
  files: RunFiles
  kept: (LiveFacts & { key: string; version: string }) | null
  /** The ledger reads the Run: the tail stays when the Flight Recorder lets it go. */
  ledger: boolean
  busy: Promise<unknown>
}

/** An answer to the ledger about one Run (RunReads.answers). */
interface KeptAnswer {
  version: number
  live: boolean
  waited: boolean
  homes: readonly string[] | undefined
  answer: Promise<RunTranscripts>
}

const sameStamp = (a: Stamp | null, b: Stamp | null): boolean => (a === null || b === null ? a === b : a.size === b.size && a.mtimeMs === b.mtimeMs && a.isFile === b.isFile)

/** Which Run a question reads, and from which folders: the same key — the same facts, while its files are the same. */
const keyOf = ({ epic, root, startedAt, stoppedAt, waves, vendor }: TranscriptRun, homes: readonly string[] | undefined, platform: NodeJS.Platform): string =>
  JSON.stringify([platform, homes ?? null, epic, root, startedAt, stoppedAt, vendor ?? null, waves.map((wave) => [wave.number, wave.startedAt, wave.finishedAt, wave.tickets, wave.session ?? null, wave.text ?? null])])

/** The files of a live Run: their lines read on, and whether one of them changed since they were read. */
class RunFiles {
  readonly lines: TailLines
  private readonly metas = new Map<string, { stamp: Stamp | null; lines: readonly string[] | null }>()
  private metaChanges = 0
  private readonly prompts: WavePrompts
  /** The files the last read looked at, as it found them. */
  private readonly seen = new Map<string, Stamp | null>()
  /** The prompts the last read searched, and the folders and files it looked at for them. */
  private asked: WavePrompt[] = []
  private readonly searched = new Set<string>()
  private lookedAt: number

  constructor(
    private readonly fs: RunFs,
    tail: typeof readNewLines,
    private readonly now: () => number,
  ) {
    this.lines = new TailLines(this.tailOf(tail))
    this.prompts = new WavePrompts(
      {
        list: (dir) => (this.searched.add(dir), fs.list(dir)),
        stat: (file) => (this.searched.add(file), fs.stat(file)),
      },
      tail,
    )
    this.lookedAt = now()
  }

  /** Another one — a read since gave something new. */
  get version(): string {
    return `${this.lines.version}:${this.metaChanges}:${this.prompts.version}`
  }

  /** Before a question: the index told that it comes, and a lost event made up for. */
  begin(): void {
    this.fs.begin?.()
    const now = this.now()
    if (now - this.lookedAt < LOOK_AGAIN_MS) return
    this.lookedAt = now
    for (const path of [...this.seen.keys(), ...this.searched]) this.fs.again?.(path)
  }

  /** Whether no file the last read looked at changed since, and the prompts are where they were. */
  async unchanged(): Promise<boolean> {
    const same = await Promise.all([...this.seen].map(async ([file, stamp]) => sameStamp(stamp, await this.fs.stat(file))))
    if (same.includes(false)) return false
    const version = this.prompts.version
    for (const prompt of this.asked) await this.prompts.times(prompt)
    return this.prompts.version === version
  }

  async read(run: TranscriptRun, where: { env: RunReadsOptions['env']; homes: readonly string[] | undefined }, platform: NodeJS.Platform): Promise<RunTranscripts> {
    this.seen.clear()
    this.searched.clear()
    this.asked = []
    this.lines.begin()
    const prompts = (prompt: WavePrompt) => {
      this.asked.push(prompt)
      return this.prompts.times(prompt)
    }
    const transcripts = await readRunTranscripts(run, { env: where.env, homes: where.homes, platform, readLines: this.readLines, stat: (file) => this.stamp(file), parses: this.lines.parses, prompts })
    this.lines.settle()
    for (const file of this.metas.keys()) if (!this.seen.has(file)) this.metas.delete(file)
    return transcripts
  }

  private readonly readLines: ReadLines = async (file) => {
    if (file.endsWith('.jsonl')) return this.lines.read(file)
    const stamp = await this.stamp(file)
    const known = this.metas.get(file)
    if (known !== undefined && sameStamp(known.stamp, stamp)) return known.lines
    const lines = stamp === null ? null : await streamLines(file)
    if ((known?.lines ?? []).join('\n') !== (lines ?? []).join('\n')) this.metaChanges += 1
    this.metas.set(file, { stamp, lines })
    return lines
  }

  /** A file's stamp as a read finds it, before it reads: what is appended during it is another stamp, and read by the next one. */
  private async stamp(file: string): Promise<Stamp | null> {
    const stamp = await this.fs.stat(file)
    this.seen.set(file, stamp)
    return stamp
  }

  /** The incremental read of the tail: a file read to its end is not opened again while it keeps its stamp. */
  private tailOf(tail: typeof readNewLines): typeof readNewLines {
    const ends = new Map<string, { cursor: TailCursor; stamp: Stamp }>()
    return async (file, cursor, options) => {
      const stamp = await this.stamp(file)
      const end = ends.get(file)
      // The very cursor that read gave: a tail that starts over has none, and reads.
      if (end !== undefined && end.cursor === cursor && sameStamp(end.stamp, stamp)) return { lines: [], offsets: [], cursor, reset: false, more: false, bytesRead: 0 }
      const chunk = await tail(file, cursor, options)
      if (chunk.more || stamp === null) ends.delete(file)
      else ends.set(file, { cursor: chunk.cursor, stamp })
      return chunk
    }
  }
}

/** A part of every `gen` of this thread: another thread's (a worker started again) are others. */
const thread = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

export class RunReads {
  /** The tails of the live Runs, by Journal file. */
  private readonly tails = new Map<string, Tail>()
  /**
   * The ledger's last answer of each Run, by Journal file, the one asked for last at the end; `waited`: read for a
   * question not answered yet; `homes`: the folders it stands for.
   */
  private readonly answers = new Map<string, KeptAnswer>()
  private readonly fs: RunFs
  private readonly thread = thread()
  private gens = 0

  constructor(private readonly options: RunReadsOptions) {
    this.fs = options.fs ?? plainAgentFs
  }

  /**
   * What the transcripts of the Run hold, as of `source.version` or later; an answer that failed is not kept. Once the
   * folders are others it stands only when they change nothing in it (overOthers).
   */
  read(source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const known = this.answers.get(source.file)
    const homes = this.options.homes?.()
    this.answers.delete(source.file)
    const current = known !== undefined && known.version >= source.version
    if (current && known.homes === homes) {
      known.waited = true
      this.answers.set(source.file, known)
      return known.answer
    }
    const answer = current ? this.overOthers(known, homes ?? [], source, platform) : this.compute(source, platform)
    this.answers.set(source.file, { version: current ? known.version : source.version, live: source.live, waited: true, homes, answer })
    answer.catch(() => {
      if (this.answers.get(source.file)?.answer === answer) this.answers.delete(source.file)
    })
    return answer
  }

  /**
   * The answer `known` over another list of folders (worfy-polish ticket 455), read again when a Wave of it had no
   * transcript — it may lie in a new folder — or a new folder has a copy of a Session of it, which may be the newer one
   * (ADR-0124, point 3). Any other new folder changes nothing in it.
   */
  private async overOthers(known: KeptAnswer, homes: readonly string[], source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const before = await known.answer.catch(() => null)
    if (before === null || before.lost.length > 0) return this.compute(source, platform)
    const { root, waves } = source.run
    const sessions = new Set([...waves, ...before.turns].flatMap(({ session }) => session ?? []))
    const added = homes.filter((home) => known.homes?.includes(home) !== true)
    this.fs.begin?.()
    const copies = await Promise.all(added.flatMap((home) => [...sessions].map((session) => this.fs.stat(join(home, 'projects', projectDirName(root), `${session}.jsonl`)))))
    return copies.some((stamp) => stamp !== null) ? this.compute(source, platform) : before
  }

  /**
   * The ledger's question about these Runs is answered: of the Runs that are over and that no other question waits for,
   * the last ones asked for are kept, ENDED_RUNS_KEPT or as many as this question had.
   */
  answered(sources: readonly (RunSource | null)[]): void {
    for (const source of sources) {
      const known = source === null ? undefined : this.answers.get(source.file)
      if (known !== undefined) known.waited = false
    }
    const idle = [...this.answers].filter(([, { live, waited }]) => !live && !waited)
    for (const [file] of idle.slice(0, Math.max(0, idle.length - Math.max(ENDED_RUNS_KEPT, sources.length)))) this.answers.delete(file)
  }

  /** What the transcripts of a live Run hold now; with no file of them changed, the facts of the last read and their `gen`. */
  facts(file: string, run: TranscriptRun, platform: NodeJS.Platform): Promise<LiveFacts> {
    return this.ofTail(file, this.tailAt(file), run, platform)
  }

  /** What the transcripts of a Run hold, read whole and compacted; the prompts of its Waves searched near their starts. Nothing is kept. */
  whole(run: TranscriptRun, platform: NodeJS.Platform): Promise<RunTranscripts> {
    this.fs.begin?.()
    // The folder is listed anew: this answer is kept, and a transcript whose event was lost would be missing from it for good.
    const list = (dir: string): Promise<string[]> => (this.fs.again?.(dir), this.fs.list(dir))
    const prompts = new WavePrompts({ list, stat: (file) => this.fs.stat(file) }, this.options.tail)
    return readRunTranscripts(run, { env: this.options.env, homes: this.options.homes?.(), platform, stat: (file) => this.fs.stat(file), prompts: (prompt) => prompts.times(prompt) })
  }

  /** The Flight Recorder lets the tail of a Run go: no window holds it open, or it is over. The ledger's stays. */
  letGo(file: string): void {
    if (this.tails.get(file)?.ledger === false) this.tails.delete(file)
  }

  /** Lets go what was kept of these Runs while they went on, by Journal file: they are over now, or their Journal is gone. */
  over(files: readonly string[]): void {
    for (const file of files) {
      this.tails.delete(file)
      if (this.answers.get(file)?.live === true) this.answers.delete(file)
    }
  }

  /** How many live Runs are tailed. */
  get tailed(): number {
    return this.tails.size
  }

  private async compute({ file, live, run }: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    if (!live) {
      this.tails.delete(file)
      return this.whole(run, platform)
    }
    const tail = this.tailAt(file)
    tail.ledger = true
    return (await this.ofTail(file, tail, run, platform)).transcripts
  }

  private tailAt(file: string): Tail {
    const known = this.tails.get(file)
    if (known !== undefined) return known
    const tail: Tail = { files: new RunFiles(this.fs, this.options.tail ?? readNewLines, this.options.now ?? Date.now), kept: null, ledger: false, busy: Promise.resolve() }
    this.tails.set(file, tail)
    return tail
  }

  private ofTail(file: string, tail: Tail, run: TranscriptRun, platform: NodeJS.Platform): Promise<LiveFacts> {
    const read = async (): Promise<LiveFacts> => {
      const homes = this.options.homes?.()
      const key = keyOf(run, homes, platform)
      try {
        tail.files.begin()
        const { kept } = tail
        if (kept !== null && kept.key === key && (await tail.files.unchanged())) return kept
        const transcripts = await tail.files.read(run, { env: this.options.env, homes }, platform)
        const { version } = tail.files
        // Read again, and nothing came of it: half a line, a file of the folder that is not the Run's.
        if (kept !== null && kept.key === key && kept.version === version) return kept
        const facts = { key, version, gen: `${this.thread}:${++this.gens}`, transcripts }
        tail.kept = facts
        return facts
      } catch (error) {
        // What the tail kept no longer matches a cursor: let go, the next read starts over.
        tail.files.lines.clear()
        tail.kept = null
        if (this.tails.get(file) === tail) this.tails.delete(file)
        throw error
      }
    }
    const answer = tail.busy.then(read, read)
    tail.busy = answer.catch(() => undefined)
    return answer
  }
}
