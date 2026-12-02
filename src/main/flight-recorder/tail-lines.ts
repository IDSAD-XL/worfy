// The lines of a live Run's transcript files, read on from where the last read of each file stopped. The Flight Recorder
// (service.ts) tails with it in the main process, the Limits ledger (src/main/usage/run-reads.ts) in the worker thread of
// the transcript index: no Electron module here, and no Vendor's driver.
import { stat } from 'node:fs/promises'
import { readNewLines, type TailCursor } from '../claude-home/tail'
import { streamLines, TranscriptCompactor, TranscriptParses, type ReadLines } from './transcripts'

/** What TailLines keeps of one file. */
interface TailedFile {
  /** Where the next read starts; undefined for a file that is not there (yet): read from its start. */
  cursor: TailCursor | undefined
  /**
   * The lines read so far, each compacted once (TranscriptCompactor): only what the facts read. Grown
   * in place while the file only grows, a new array after a reset: the parse of the file
   * (TranscriptParses) takes the lines past those it has from the array it parsed (ReadLines).
   */
  lines: string[]
  compactor: TranscriptCompactor
  /** The size of the file the last time it was looked at: a read, or `changed`. */
  size: number
}

/**
 * The lines of transcript files, read on from where the last read of each file stopped. A `.jsonl`
 * file is tailed (tail.ts: complete lines only, a replaced or truncated file read again from its
 * start), and each new line is parsed once and kept compacted (TranscriptCompactor of
 * transcripts.ts); any other file (a Subagent's `.meta.json`, one JSON value) is small and read whole.
 * `parses` keeps the parse of each file for readRunTranscripts, and is let go with the lines.
 */
export class TailLines {
  private readonly files = new Map<string, TailedFile>()
  private used = new Set<string>()
  readonly parses = new TranscriptParses()

  constructor(private readonly tail: typeof readNewLines = readNewLines) {}

  readonly read: ReadLines = async (file) => {
    if (!file.endsWith('.jsonl')) return streamLines(file)
    this.used.add(file)
    const known = this.files.get(file)
    let cursor = known?.cursor
    let compactor = known?.compactor ?? new TranscriptCompactor()
    let reset = false
    // The new lines go into the kept array only once the whole read is through: a read that fails
    // on a later chunk leaves the array and the cursor as they were, and the next read takes the
    // same lines once. (The compactor may have seen them already; seeing an agent call twice is the same.)
    const added: string[] = []
    for (;;) {
      const chunk = await this.tail(file, cursor)
      if (chunk.cursor.fileId === null) {
        // Not there: a Subagent's file before its first line, a transcript deleted. Kept with size -1,
        // so `changed` sees the file when it comes.
        this.files.set(file, { cursor: undefined, lines: [], compactor: new TranscriptCompactor(), size: -1 })
        return null
      }
      if (chunk.reset) {
        // Another file, or this one rewritten: what was read of it no longer stands.
        added.length = 0
        compactor = new TranscriptCompactor()
        reset = true
      }
      for (const line of chunk.lines) {
        const compact = compactor.line(line)
        if (compact !== null) added.push(compact)
      }
      cursor = chunk.cursor
      if (!chunk.more) break
    }
    // A half-written last line lies past the cursor: the size `changed` saw last stays, so a line
    // that is never finished does not count as new on every step.
    const offset = cursor?.offset ?? 0
    const size = known === undefined || reset ? offset : Math.max(known.size, offset)
    // The same array, grown, while the file only grows; a new one after a reset (ReadLines).
    const lines = known === undefined || reset ? added : known.lines
    if (lines !== added) for (const line of added) lines.push(line)
    this.files.set(file, { cursor, lines, compactor, size })
    return lines
  }

  /** Starts a computation: the files it does not read again are let go at `settle`. */
  begin(): void {
    this.used = new Set()
  }

  settle(): void {
    for (const file of this.files.keys()) if (!this.used.has(file)) this.files.delete(file)
  }

  /** Whether a file read so far has another size than it had: new lines, or a file replaced or gone. */
  async changed(): Promise<boolean> {
    let changed = false
    for (const [file, entry] of this.files) {
      const size = await stat(file).then(
        (info) => info.size,
        () => -1,
      )
      if (size !== entry.size) {
        entry.size = size
        changed = true
      }
    }
    return changed
  }

  clear(): void {
    this.files.clear()
    this.parses.clear()
  }
}
