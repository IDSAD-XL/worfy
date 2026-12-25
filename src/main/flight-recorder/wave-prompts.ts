// When a Wave's prompt was sent, for a Wave the Journal names no Session of (worfy-perf ticket 10): the search through
// the transcripts of the Project's folder that reads none of them whole. Its answer is the one of wavePromptTimes over
// every line of every transcript, kept to the prompts within `slackMs` of the Wave's start: no other one is ever taken.
//
// - The records of a transcript come in the order of their times, give or take DISORDER_MS (Claude Code appends them):
//   where the records of the Wave's start lie is found by halving the file (a few reads of PROBE_BYTES), and the lines
//   are read from DISORDER_MS before it until a record of DISORDER_MS after it.
// - What was found is kept by file. A file whose stamp did not change is not opened; one that grew is read on from where
//   the last read stopped, and no further once a record past the Wave's start was seen; one replaced, cut shorter or
//   rewritten is searched anew.
// - Whether a transcript is the Project's is what the first `cwd` of its records says, read from its start.
//
// shortcut: a transcript whose records are out of order by more than DISORDER_MS may hide a prompt; redo with the parse
// of the transcript index keeping the times of the prompts once a writer of such transcripts is seen.
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { transcriptCwd, wavePromptTimes } from '../../shared/flight-recorder/from-transcript'
import { fileFacts, readNewLines, splitLines, type TailCursor } from '../claude-home/tail'
import type { Stamp } from '../work-track/transcripts'

type Iso = string

/** How far the records of a transcript may lie from the order of their times. */
export const DISORDER_MS = 60 * 60_000
/** How many bytes one look at a file reads, and how much of it is read on at once. */
export const PROBE_BYTES = 64 * 1024

/** How the folder is listed and its files stated: the transcript index's way, or the file system's. */
export interface PromptFs {
  list(dir: string): Promise<string[]>
  stat(file: string): Promise<Stamp | null>
}

export interface WavePrompt {
  /** The folder of the Project's transcripts. */
  dir: string
  /** The Session of a file's name; null for a file that is no transcript. */
  sessionOf: (name: string) => string | null
  text: string
  /** The Wave's start, ms. */
  at: number
  /** How far from it a prompt counts, ms. */
  slackMs: number
  /** Whether a transcript whose records name this folder is the Project's. */
  ofProject: (cwd: string) => boolean
}

/** What is kept of one transcript for one prompt. */
interface Found {
  stamp: Stamp
  /** Where the read goes on; null while no record of the file names its folder. */
  cursor: TailCursor | null
  times: Iso[]
  /** Nothing after the cursor can count: a record past the Wave's start was seen, or the file is another Project's. */
  past: boolean
}

const sameStamp = (a: Stamp, b: Stamp): boolean => a.size === b.size && a.mtimeMs === b.mtimeMs

function timeOf(line: string): number | null {
  if (!line.includes('"timestamp"')) return null
  try {
    const value = (JSON.parse(line) as { timestamp?: unknown } | null)?.timestamp
    // Only a string is a record's time (wavePromptTimes): Date.parse makes a year of a number.
    const at = typeof value === 'string' ? Date.parse(value) : NaN
    return Number.isNaN(at) ? null : at
  } catch {
    return null
  }
}

/**
 * A line start of the file (0, its start, for a small one) such that the records before it are older than `from`, by the
 * order of their times; null when there is no file. The read of an old turn finds its place the same way
 * (src/main/usage/transcript-index/turns.ts, worfy-agent-turn ticket 04).
 */
export async function startNear(file: string, from: number): Promise<TailCursor | null> {
  const handle = await open(file, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })
  if (handle === null) return null
  try {
    const { size, fileId } = await fileFacts(handle)
    /** The first record with a time whose line starts after `offset`: that time, and where the line starts. */
    const recordAfter = async (offset: number): Promise<{ at: number; start: number } | null> => {
      for (let length = PROBE_BYTES; ; length *= 2) {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, offset)
        const bytes = buffer.subarray(0, bytesRead)
        // What is before the first line end belongs to a line that started earlier.
        let start = bytes.indexOf(0x0a) + 1
        while (start > 0) {
          const end = bytes.indexOf(0x0a, start)
          if (end === -1) break
          const at = timeOf(splitLines(bytes.subarray(start, end + 1))[0] ?? '')
          if (at !== null) return { at, start: offset + start }
          start = end + 1
        }
        if (offset + length >= size || bytesRead < length) return null
      }
    }
    let low = 0
    let high = size
    while (high - low > 2 * PROBE_BYTES) {
      const middle = low + Math.floor((high - low) / 2)
      const record = await recordAfter(middle)
      if (record === null || record.at >= from) high = middle
      else low = record.start
    }
    return { offset: low, fileId }
  } finally {
    await handle.close()
  }
}

/** The searches of one Run, kept from one read to the next. */
export class WavePrompts {
  /**
   * What was found, by prompt (the folder searched, its Wave's start and its text) and by file: a Project may have
   * transcripts in several folders of Claude Code, and a search of one takes the files it does not list for gone.
   */
  private readonly found = new Map<string, Map<string, Found>>()
  private changes = 0

  constructor(
    private readonly fs: PromptFs,
    private readonly tail: typeof readNewLines = readNewLines,
  ) {}

  /** Grows whenever a search found other times than it had. */
  get version(): number {
    return this.changes
  }

  /** The times of the prompt in each transcript of the Project that has any, by Session, in the order of the names. */
  async times(prompt: WavePrompt): Promise<Map<string, Iso[]>> {
    const times = new Map<string, Iso[]>()
    const key = `${prompt.dir}\n${prompt.at}\n${prompt.text}`
    const found = this.found.get(key) ?? new Map<string, Found>()
    this.found.set(key, found)
    const names = await this.fs.list(prompt.dir)
    const here = new Set<string>()
    for (const name of [...names].sort()) {
      const session = prompt.sessionOf(name)
      if (session === null) continue
      const file = join(prompt.dir, name)
      here.add(file)
      const of = await this.timesIn(file, prompt, found)
      if (of.length > 0) times.set(session, of)
    }
    // A transcript that is gone takes its times with it.
    for (const [file, known] of found) {
      if (here.has(file)) continue
      found.delete(file)
      if (known.times.length > 0) this.changes += 1
    }
    return times
  }

  private async timesIn(file: string, prompt: WavePrompt, found: Map<string, Found>): Promise<Iso[]> {
    const stamp = await this.fs.stat(file)
    const known = found.get(file)
    if (known !== undefined && stamp !== null && sameStamp(known.stamp, stamp)) return known.times
    const next = stamp === null || !stamp.isFile ? null : await this.search(file, prompt, known, stamp)
    if (next === null) found.delete(file)
    else found.set(file, next)
    const times = next?.times ?? []
    if ((known?.times ?? []).join() !== times.join()) this.changes += 1
    return times
  }

  /** The search of one file: on from where it stopped; anew the first time, and when the file is not the one it was. */
  private async search(file: string, prompt: WavePrompt, known: Found | undefined, stamp: Stamp): Promise<Found | null> {
    const { at, slackMs, text } = prompt
    let found = known === undefined || known.cursor === null ? await this.begin(file, prompt, stamp) : { ...known, stamp }
    while (found !== null && found.cursor !== null) {
      // Past the Wave's start only whether the file is still the one that was read is asked: no more than a line of it.
      const chunk = await this.tail(file, found.cursor, { maxBytes: found.past ? 1 : PROBE_BYTES })
      if (chunk.reset || chunk.cursor.fileId !== found.cursor.fileId) {
        found = await this.begin(file, prompt, stamp)
        continue
      }
      if (found.past) return found
      const near = wavePromptTimes(chunk.lines, text).filter((time) => Math.abs(Date.parse(time) - at) <= slackMs)
      found = {
        stamp,
        cursor: chunk.cursor,
        times: near.length === 0 ? found.times : [...found.times, ...near],
        past: chunk.lines.some((line) => (timeOf(line) ?? -Infinity) > at + slackMs + DISORDER_MS),
      }
      if (found.past || !chunk.more) return found
    }
    return found
  }

  /** Where the search of a file starts: nowhere yet when no record names its folder, not at all in another Project's. */
  private async begin(file: string, prompt: WavePrompt, stamp: Stamp): Promise<Found | null> {
    let head: TailCursor | undefined
    let cwd: string | undefined
    for (;;) {
      const chunk = await this.tail(file, head, { maxBytes: PROBE_BYTES })
      if (chunk.cursor.fileId === null) return null
      head = chunk.cursor
      cwd = transcriptCwd(chunk.lines)
      if (cwd !== undefined || !chunk.more) break
    }
    if (cwd === undefined) return { stamp, cursor: null, times: [], past: false }
    if (!prompt.ofProject(cwd)) return { stamp, cursor: head, times: [], past: true }
    const cursor = await startNear(file, prompt.at - prompt.slackMs - DISORDER_MS)
    return cursor === null ? null : { stamp, cursor, times: [], past: false }
  }
}
