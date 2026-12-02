// The transcripts of the Runs of Autopilot for the Limits ledger (worfy-perf ticket 09), read where the ledger is
// computed: in the app in the worker thread of the transcript index (src/main/usage/transcript-index/protocol.ts), so the
// main process parses no line of them and their records stay here; in tests with no index, in the thread that asks.
//
// - A live Run whose Waves all name their Session is tailed, as the Flight Recorder tails it (TailLines of
//   src/main/flight-recorder/tail-lines.ts): each read goes on from where the last one stopped. Over the transcript index
//   a `.jsonl` file read to its end is opened again only when its stamp changed, which the index knows by the events of
//   the file system; the `.meta.json` files of the Subagents are read at every read. What the tail keeps — the cursors, the lines and their parses, together — is let go when the Run stops and when a read of it
//   fails, and goes with the thread when the worker dies: the next read starts over, so no line is lost or taken twice.
// - Any other Run is read whole: one that is over, or a live one with a Wave found by its text, which would have every
//   transcript of the folder kept.
// - The answer is kept by its version (RunSource) and serves every question of that version or an earlier one: a Run that
//   is over is read once while its Journal stays the same and the worker lives, a live one at most once per read of the
//   ledger, whatever number of questions that read asks and whatever other reads go on beside it.
//
// Nothing here writes anywhere (ADR 0005), and no Electron module is loaded.
import { readNewLines, type TailCursor } from '../claude-home/tail'
import { TailLines } from '../flight-recorder/tail-lines'
import { readRunTranscripts, type RunTranscripts } from '../flight-recorder/transcripts'
import type { Stamp } from '../work-track/transcripts'
import type { RunSource } from './ledger-view'
import type { AgentFs } from './transcript-index/agents'

export interface RunReadsOptions {
  /** WORFY_CLAUDE_HOME: where the transcripts are. */
  env: Readonly<Record<string, string | undefined>>
  /** The stamps of files as the transcript index keeps them; none — every read of a live Run opens its files. */
  fs?: AgentFs
  /** The read of a file on from a cursor; readNewLines by default (a test counts the reads). */
  tail?: typeof readNewLines
}

/** A live Run's tail, and the read of it going on: one at a time, for two would take the same lines from one cursor. */
interface Tail {
  lines: TailLines
  busy: Promise<unknown>
}

const sameStamp = (a: Stamp, b: Stamp | null): boolean => b !== null && a.size === b.size && a.mtimeMs === b.mtimeMs && a.isFile === b.isFile

export class RunReads {
  /** The tails of the live Runs, by Journal file. */
  private readonly tails = new Map<string, Tail>()
  /** The last answer of each Run, by Journal file. */
  private readonly answers = new Map<string, { version: number; live: boolean; answer: Promise<RunTranscripts> }>()

  constructor(private readonly options: RunReadsOptions) {}

  /** What the transcripts of the Run hold, as of `source.version` or later; an answer that failed is not kept. */
  read(source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const known = this.answers.get(source.file)
    if (known !== undefined && known.version >= source.version) return known.answer
    const answer = this.compute(source, platform)
    this.answers.set(source.file, { version: source.version, live: source.live, answer })
    answer.catch(() => {
      if (this.answers.get(source.file)?.answer === answer) this.answers.delete(source.file)
    })
    return answer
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

  private compute(source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const options = { env: this.options.env, platform }
    const { file, live, run } = source
    if (!live || run.waves.some((wave) => wave.session === undefined)) {
      this.tails.delete(file)
      return readRunTranscripts(run, options)
    }
    const tail = this.tails.get(file) ?? { lines: new TailLines(this.tailOf()), busy: Promise.resolve() }
    this.tails.set(file, tail)
    const read = async (): Promise<RunTranscripts> => {
      this.options.fs?.begin?.()
      tail.lines.begin()
      try {
        const transcripts = await readRunTranscripts(run, { ...options, readLines: tail.lines.read, parses: tail.lines.parses })
        tail.lines.settle()
        return transcripts
      } catch (error) {
        // What the tail kept no longer matches a cursor: let go, the next read starts over.
        tail.lines.clear()
        if (this.tails.get(file) === tail) this.tails.delete(file)
        throw error
      }
    }
    const answer = tail.busy.then(read, read)
    tail.busy = answer.catch(() => undefined)
    return answer
  }

  /** The incremental read of a tail: a file read to its end is not opened again while it keeps its stamp. */
  private tailOf(): typeof readNewLines {
    const { fs, tail = readNewLines } = this.options
    if (fs === undefined) return tail
    const ends = new Map<string, { cursor: TailCursor; stamp: Stamp }>()
    return async (file, cursor, options) => {
      // The stamp before the read: what is appended during it is another stamp, and read by the next one.
      const stamp = await fs.stat(file)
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
