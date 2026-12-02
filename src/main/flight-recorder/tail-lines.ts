// The lines of a live Run's transcript files, read on from where the last read of each file stopped: one tail of a Run for
// the Flight Recorder and the Limits ledger (src/main/usage/run-reads.ts), in the app in the worker thread of the
// transcript index: no Electron module here, and no Vendor's driver.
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
  private changes = 0
  readonly parses = new TranscriptParses()

  constructor(private readonly tail: typeof readNewLines = readNewLines) {}

  /** Grows with the lines read: when a file gave new ones, was read again from its start, came or went. */
  get version(): number {
    return this.changes
  }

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
        // Not there: a Subagent's file before its first line, a transcript deleted.
        if (known?.cursor !== undefined) this.changes += 1
        this.files.set(file, { cursor: undefined, lines: [], compactor: new TranscriptCompactor() })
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
    if (known?.cursor === undefined || reset || added.length > 0) this.changes += 1
    // The same array, grown, while the file only grows; a new one after a reset (ReadLines).
    const lines = known === undefined || reset ? added : known.lines
    if (lines !== added) for (const line of added) lines.push(line)
    this.files.set(file, { cursor, lines, compactor })
    return lines
  }

  /** Starts a computation: the files it does not read again are let go at `settle`. */
  begin(): void {
    this.used = new Set()
  }

  settle(): void {
    for (const file of this.files.keys()) if (!this.used.has(file)) this.files.delete(file)
  }

  clear(): void {
    this.files.clear()
    this.parses.clear()
  }
}
