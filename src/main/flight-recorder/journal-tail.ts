// The Journal of an open Run, parsed as it grows (worfy-perf ticket 10): each read takes the lines written since the last
// one (src/main/claude-home/tail.ts) and the facts are made of the events kept, so a step of a live Run parses no line
// twice. A Journal cut shorter, replaced or rewritten is read again from its start. The facts are those of a whole read
// (journalFacts over the whole file) at every moment: a last line with no line end — half of one that is being written,
// or the last one of an observer that writes none — is read beside the kept lines, and again until it has its end.
// Nothing is written.
import { open, stat } from 'node:fs/promises'
import { journalFacts, type JournalFacts } from '../../shared/flight-recorder/from-journal'
import { parseJournal, type ParsedJournal } from '../../shared/flight-recorder/journal-walk.mjs'
import { readNewLines, type TailCursor } from '../claude-home/tail'

/** A Journal line's `kind`, `run` and `project`; null for a line that is not a JSON object. */
function parseLine(line: string): { kind?: unknown; run?: unknown; project?: unknown } | null {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as { kind?: unknown; run?: unknown; project?: unknown }) : null
  } catch {
    return null
  }
}

/** The Project of a Run: that of its run-started line, as listRuns reads it; undefined when no line of `lines` says. */
export function projectOfLines(run: string, lines: readonly string[]): unknown {
  for (const line of lines) {
    const value = parseLine(line)
    if (value !== null && value.kind === 'run-started' && value.run === run) return value.project
  }
  return undefined
}

/** The bytes of a file from `offset` to its end, as text. */
async function textFrom(file: string, offset: number): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const length = (await handle.stat()).size - offset
    if (length <= 0) return ''
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

const merged = (kept: ParsedJournal, more: ParsedJournal): ParsedJournal => ({
  lines: kept.lines + more.lines,
  notJson: kept.notJson + more.notJson,
  unknownKind: kept.unknownKind + more.unknownKind,
  badFields: kept.badFields + more.badFields,
  events: more.events.length === 0 ? kept.events : kept.events.concat(more.events),
})

/** The facts of a Journal (null when no line of it can be read) and the Project its run-started names. */
export interface JournalRead {
  facts: JournalFacts | null
  project: unknown
}

export class JournalTail {
  private cursor: TailCursor | undefined
  private parsed: ParsedJournal = parseJournal('')
  private project: unknown
  /** The file as the last read found it, and what that read gave. */
  private last: { size: number; mtimeMs: number; read: JournalRead } | null = null

  constructor(
    private readonly file: string,
    private readonly run: string,
  ) {}

  /** What the Journal says now; a file that did not change since the last read is not opened. Throws when there is none. */
  async read(): Promise<JournalRead> {
    // Before the read: a line appended meanwhile is another size, and the next read takes it.
    const { size, mtimeMs } = await stat(this.file)
    if (this.last !== null && this.last.size === size && this.last.mtimeMs === mtimeMs) return this.last.read
    let cursor: TailCursor
    for (;;) {
      const chunk = await readNewLines(this.file, this.cursor)
      if (chunk.reset) {
        this.parsed = parseJournal('')
        this.project = undefined
      }
      this.parsed = merged(this.parsed, parseJournal(chunk.lines.join('\n')))
      this.project ??= projectOfLines(this.run, chunk.lines)
      this.cursor = cursor = chunk.cursor
      if (!chunk.more) break
    }
    const rest = (await textFrom(this.file, cursor.offset)).split('\n').filter((line) => line.trim() !== '')
    const facts = journalFacts({ run: this.run, lines: [], parsed: merged(this.parsed, parseJournal(rest.join('\n'))) })
    const read = { facts, project: this.project ?? projectOfLines(this.run, rest) }
    this.last = { size, mtimeMs, read }
    return read
  }
}
