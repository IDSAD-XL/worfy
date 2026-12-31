// The reader of the transcripts for Work track (worfy-work-track ticket 05): the turns and the
// Subagents of every Session of a Project on this Machine over a period, as the facts of the model
// (src/shared/work-track/facts.ts) — the Sessions on the Canvas, the hidden ones and those with no
// Node, of Claude Code and of Codex. Unlike the reader of Flight Recorder
// (src/main/flight-recorder/transcripts.ts) it is bound to no Run: it takes every file.
//
// - Where: the folders under `<Claude home>/projects/` named like the Project's root or like a folder
//   inside it (a worktree under `.claude/worktrees/`), as the registry matches them
//   (src/main/claude-home/registry.ts): `<session>.jsonl`, the Subagents in
//   `<session>/subagents/agent-<id>.jsonl` and `.meta.json`. A folder name is no proof: a Session is
//   the Project's when the first `cwd` its records name lies in the root.
// - Which files: those whose modification time is in the period or after its start — the one still
//   being written among them. A file last written before the period holds nothing of it.
// - How: streamed line by line, and each line cut down at once to names only (NamesOnly): the times,
//   the type of the record, an `Agent` call's name, description and type, the ids and the status of a
//   Subagent's result. The text of a prompt, an answer, a report or a tool's output never outlives its
//   line (owner decision 7). What is left is parsed as the Flight Recorder parses a Run's transcript
//   (src/shared/flight-recorder/from-transcript.ts): a turn runs from a prompt to its last answer, a
//   Subagent from its call to its report. A Subagent's own file gives the times of its records (where
//   one that never reported was last seen) and the Subagents it started itself (`parent`).
// - Responses: of a model response NamesOnly keeps its id, model and usage numbers too, and the reader
//   hands them on as a list of UsageRecord next to the facts (src/main/usage/transcript-responses.ts;
//   worfy-limits-ledger ticket 05), with the marks `compacted` and `limitsRefused` and no text.
// - Still going: a turn or a Subagent with no end is going on while its file was written within
//   LIVE_MS of `now`; otherwise its Claude Code stopped, and it is cut off at its last record.
// - Gaps: Claude Code deletes the transcripts last written more than `cleanupPeriodDays` ago (its
//   settings.json, read only; 30 by default). The part of the period before that limit and before the
//   oldest transcript left is a `SourceGap` with that reason.
// - Codex: the Project's threads from the history part of its driver (src/main/vendors/codex/history.ts),
//   read when updated in the period. That part lists no archived threads: they are a gap on a lane of
//   their own (CODEX_ARCHIVED_SESSION).
// - A Session's name: the title of its Node on the Canvas (a hidden Node too); with no Node, «Session
//   <first 4 of the id> · <worktree>», and it is `archived` (owner's decision: the title Claude Code
//   writes into a transcript is the model's text).
//
// The parse of each file is kept by (path, modification time, size) for the life of the app
// (TranscriptCache), a Codex thread by its update time. A file that only grew is read on from where
// the last read stopped, and its kept parse takes the new lines (TranscriptCache.grow; worfy-polish
// ticket 192: the live Orchestrator transcript of 142 MB was parsed from its first byte on every poll
// of the Limits ledger and held the main process).
//
// Where the files come from (TranscriptFiles): the file system through a TranscriptCache (filesOn), or
// the transcript index of the app (src/main/usage/transcript-index/, worfy-polish ticket 193), which
// runs the same Claude Code part (claudePart) in a worker thread over the files it keeps, knows a
// change by the events of the file system and keeps its parses on disk. The parses of a line
// (NamesOnly and the rest) are in src/main/usage/transcript-index/parsers.ts.
//
// The last line of a file with no line end: Claude Code writes every line with one, so such a line
// is being written and waits for its end. When the file has not changed for FINAL_MS and the line is
// a whole JSON object, it is final (a writer stopped half-way through the file, not the line) and is
// taken; should the file change again after that, it is parsed from its start.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, readdir, readFile, stat, type FileHandle } from 'node:fs/promises'
import { join, posix, win32 } from 'node:path'
import { createInterface } from 'node:readline'
import type { WorkFact as RecorderFact, TurnFact } from '../../shared/flight-recorder/facts'
import { SubagentParse, TranscriptParse } from '../../shared/flight-recorder/from-transcript'
import type { VendorId } from '../../shared/vendors/vendor'
import type { Period, SessionInfo, SourceGap, WorkFact, WorkSource } from '../../shared/work-track/facts'
import { periodBounds } from '../../shared/work-track/lanes'
import { beforePeriod } from '../../shared/usage/cache-loss'
import type { UsageRecord } from '../../shared/usage/response.mjs'
import { isInsidePath, projectDirName } from '../claude-home/project-dir'
import { stepDone } from '../claude-home/steps'
import { readNewLines, type TailChunk, type TailCursor } from '../claude-home/tail'
import { claudeHomes } from '../storage/vendor-homes'
import { agentGrowing, sessionGrowing, type AgentParse, type Growing, type SessionParse } from '../usage/transcript-index/parsers'
import { oneList } from '../usage/transcript-responses'
import type { HistoryPart, HistorySession } from '../vendors/history'
import { parseJsonText } from '../storage/json-text'

export { NamesOnly, type Growing } from '../usage/transcript-index/parsers'

type Env = Readonly<Record<string, string | undefined>>
type Iso = string
type Json = Record<string, unknown>

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * How long after its last write a file still counts as written: a Session or a Subagent waiting on a
 * tool call writes nothing until it returns, and Claude Code lets a command run 10 minutes at most.
 */
export const LIVE_MS = 15 * 60_000
/** `cleanupPeriodDays` when Claude Code's settings name none. */
export const DEFAULT_CLEANUP_DAYS = 30
/** The lane that stands for the Codex threads the history does not list. */
export const CODEX_ARCHIVED_SESSION = 'codex-archived'
const CODEX_ARCHIVED_NAME = 'Codex archived threads'
/** Where the cache keeps the Codex threads, by id: a name that is no folder. */
const CODEX_THREADS = 'codex:'
/**
 * How long a Codex thread that could not be read is left alone, and how long after a try in vain no other such thread is
 * tried: a try may hang to the time limit of Codex (30 s), and an open Day is computed again every few seconds. The
 * Limits ledger (src/main/usage/service.ts) waits as long between its own tries.
 */
export const UNREAD_PAUSE_MS = 60_000
/** How many files are read at once. */
const READ_AT_ONCE = 8
const DAY_MS = 24 * 60 * 60_000
/** A Session's transcript in a folder of `<Claude home>/projects/`, and a Subagent's in `<session>/subagents/`: the id in group 1. */
export const SESSION_FILE = /^([A-Za-z0-9_-]{1,128})\.jsonl$/u
export const AGENT_FILE = /^agent-([A-Za-z0-9_-]{1,128})\.jsonl$/u

/** A Session that has a Node on the Canvas. */
export interface CanvasSession {
  id: string
  /** The title of its Node. */
  title: string
  hidden: boolean
}

export interface ProjectTranscriptsInput {
  /** The Project's root. */
  root: string
  period: Period
  /** The moment it is read: what still goes on lasts until then. */
  now: Iso
  /** The Sessions with a Node on the Canvas; any other is named by its id and worktree. */
  canvas: readonly CanvasSession[]
  /** Folders inside the root whose Sessions are not the Project's: worfy's own (src/main/storage/own-sessions.ts). */
  exclude?: readonly string[]
  /**
   * Only the Sessions in these Claude Code folders of the Machine's list, those of one Vendor account (foldersAmong):
   * what the ledger weighs in that account's window. Absent: every folder of the list.
   */
  homes?: readonly string[]
}

export interface ProjectTranscriptsOptions {
  env?: Env
  platform?: NodeJS.Platform
  /** The parses kept from earlier reads; the app's own (appTranscriptCache) by default. */
  cache?: TranscriptCache
  /** The history part of the Codex driver; none — no Codex threads are read. */
  codex?: HistoryPart | null
  /**
   * Where the lines of a file come from, read whole at each change (a test's line source); none — the file is read on
   * from where the last read stopped (`tail`).
   */
  lines?: (file: string) => AsyncIterable<string>
  /** The read of a file's lines on from a cursor; readNewLines (src/main/claude-home/tail.ts) by default. */
  tail?: Tail
  /**
   * Where the part of the Claude Code Sessions is computed: the transcript index of the app (its worker thread) over
   * the files it keeps; none — here, over `cache`, `lines` and `tail`.
   */
  claude?: (input: ProjectTranscriptsInput, platform: NodeJS.Platform) => Promise<ClaudePart>
}

export interface ProjectTranscripts {
  facts: WorkFact[]
  sessions: SessionInfo[]
  gaps: SourceGap[]
  /**
   * The model responses of the Project's Claude Code Sessions and their Subagents in the period, in time order, each
   * once (Epic worfy-limits-ledger): next to the facts, not inside them, as the losses of the prompt cache read the
   * responses of a conversation one after the other. None of Codex: its usage is read elsewhere.
   */
  usage: UsageRecord[]
  /** What the search for cache losses needs of those conversations before the period (beforePeriod); in no total. */
  earlier: UsageRecord[]
}

// ── the files ────────────────────────────────────────────────────────────────

const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')

/** The lines of a file, streamed, empty ones left out. */
export async function* fileLines(file: string): AsyncIterable<string> {
  const stream = createReadStream(file, { encoding: 'utf8' })
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) if (line !== '') yield line
  } finally {
    stream.destroy()
  }
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    const names = await readdir(dir)
    stepDone()
    return names
  } catch (error) {
    if (missing(error)) return []
    throw error
  }
}

/** Throws for a link whose target is not there: it may lie on a disk that is away, so what is behind it is not known. */
export async function linkLeads(path: string): Promise<void> {
  if ((await lstat(path).catch(() => null))?.isSymbolicLink() === true) await stat(path)
}

/**
 * Whether Claude Code still keeps the transcript of Session `id`: `<session>.jsonl` in any folder under
 * `<home>/projects/`, a worktree's folder too. Gone once Claude Code deleted it by `cleanupPeriodDays`; the Masking
 * store drops the Session's table then (worfy-prompt-privacy ticket 04). An id that names no transcript file has none.
 * Throws when it is in no folder that can be looked into, and one is a link whose target is not there (linkLeads).
 */
export async function claudeTranscriptLeft(home: string, id: string): Promise<boolean> {
  const name = `${id}.jsonl`
  if (!SESSION_FILE.test(name)) return false
  const projects = join(home, 'projects')
  const folders = await listDir(projects)
  for (const folder of folders) {
    if ((await statOf(join(projects, folder, name)))?.isFile === true) return true
  }
  for (const folder of folders) {
    await linkLeads(join(projects, folder))
    await linkLeads(join(projects, folder, name))
  }
  return false
}

/** A file's stamp: its modification time and size, and whether it is a regular file (not a folder by a file's name). */
export interface Stamp {
  mtimeMs: number
  size: number
  isFile: boolean
}

export async function statOf(file: string): Promise<Stamp | null> {
  try {
    const info = await stat(file)
    stepDone()
    return { mtimeMs: info.mtimeMs, size: info.size, isFile: info.isFile() }
  } catch (error) {
    if (missing(error)) return null
    throw error
  }
}

/** `each` of every item, at most `limit` at once; the answers in the order of the items. */
export async function inParallel<T, R>(items: readonly T[], limit: number, each: (item: T) => Promise<R>): Promise<R[]> {
  const answers = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      answers[index] = await each(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return answers
}

/**
 * How many bytes of a file one step of a read takes at most (a single longer line is taken whole): the lines of a step
 * are parsed in one go, and between two steps the event loop turns, so a cold read of gigabytes never holds the main
 * process for long.
 */
export const TAIL_CHUNK_BYTES = 256 * 1024

/**
 * How long a file must stay unchanged before a last line of it with no line end, a whole JSON object, is taken as
 * final: Claude Code writes a line in one write, so a writer that stopped a minute ago will not end it.
 */
export const FINAL_MS = 60_000

/** The read of a file's complete lines on from a cursor, as readNewLines of src/main/claude-home/tail.ts reads them. */
export type Tail = (file: string, cursor: TailCursor | undefined, options: { maxBytes: number }) => Promise<TailChunk>

/** The `fileId` of the cursor of a file read whole (wholeFile): it has no cursor, nor a last line left over. */
const WHOLE = 'whole'

/**
 * A Tail over a source that reads a file whole (the `lines` of a test): every read gives all the lines, as of a file
 * read anew, so the parse starts over.
 */
export function wholeFile(lines: (file: string) => AsyncIterable<string>): Tail {
  return async (file) => {
    const all: string[] = []
    for await (const line of lines(file)) all.push(line)
    return { lines: all, offsets: [], cursor: { offset: 0, fileId: WHOLE }, reset: true, more: false, bytesRead: 0 }
  }
}

/** Lets the event loop run: the IPC and the timers waiting behind a long read go first. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** How many of a file's first bytes a growing file is known by: a file written anew in place starts otherwise. */
const HEAD_BYTES = 4096

/** A hash of the first `bytes` bytes of a file; null when they cannot be read whole (the file gone or shorter). */
async function headOf(file: string, bytes: number): Promise<string | null> {
  let handle: FileHandle
  try {
    handle = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.alloc(bytes)
    let filled = 0
    while (filled < bytes) {
      const { bytesRead } = await handle.read(buffer, filled, bytes - filled, filled)
      if (bytesRead === 0) return null
      filled += bytesRead
    }
    return createHash('sha256').update(buffer).digest('hex').slice(0, 32)
  } catch {
    return null
  } finally {
    await handle.close()
  }
}

/** The bytes of a file from `offset` to its end; null when it cannot be read. */
async function restOf(file: string, offset: number): Promise<Buffer | null> {
  let handle: FileHandle
  try {
    handle = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.max(0, size - offset))
    let filled = 0
    while (filled < buffer.length) {
      const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, offset + filled)
      if (bytesRead === 0) break
      filled += bytesRead
    }
    return buffer.subarray(0, filled)
  } catch {
    return null
  } finally {
    await handle.close()
  }
}

/**
 * The bytes of a file after where its read stopped: `none` — none; `waiting` — the start of a line with no line end yet;
 * `taken` — a last line with no line end, taken as final (FINAL_MS); `settled` — such bytes, looked at after FINAL_MS
 * and not a JSON object, so left out.
 */
export type Rest = 'none' | 'waiting' | 'taken' | 'settled'

/** What a file's parse is kept as, with the stamp it was read at, and where a growing file's read stopped. */
export interface Kept {
  mtimeMs: number
  size: number
  value: unknown
  cursor?: TailCursor
  /** The hash of the file's first bytes, up to HEAD_BYTES and the cursor, when it was read. */
  head?: { bytes: number; hash: string }
  rest?: Rest
  /** The parse the value is of (grow): what saves it for the index on disk. None for a file read whole (get). */
  growing?: Growing<unknown>
}

export interface TranscriptCacheOptions {
  /** The clock, in ms; Date.now by default. */
  now?: () => number
  /** Told the folder and the name of a file whose kept parse was set or let go: the index on disk saves it. */
  onChange?: (dir: string, name: string) => void
}

/**
 * The parses of the transcript files read so far, by path, each with the modification time and the
 * size it was read at: a file is read again only when either changed. Kept for the life of the app (the transcript
 * index keeps its own on disk too); a file gone from its folder is let go at the next read of the folder.
 */
export class TranscriptCache {
  /** By folder, then by file name. */
  private readonly kept = new Map<string, Map<string, Kept>>()
  /** The read of each file going on now (grow): another read of the file waits for it. */
  private readonly busy = new Map<string, Promise<unknown>>()
  /**
   * The Codex threads whose last read failed, with the time each had last changed by then and when the read failed; the
   * one tried longest ago first (readThreads). A failed read is no parse: nothing of it is kept above.
   */
  readonly unread = new Map<string, { updatedAt: number | null; failedAt: number }>()
  /** When such a thread was last tried again in vain; -Infinity once one came. */
  retriedAt = -Infinity
  readonly now: () => number

  constructor(private readonly options: TranscriptCacheOptions = {}) {
    this.now = options.now ?? Date.now
  }

  private filesOf(dir: string): Map<string, Kept> {
    const files = this.kept.get(dir) ?? new Map<string, Kept>()
    this.kept.set(dir, files)
    return files
  }

  private set(dir: string, name: string, kept: Kept): void {
    this.filesOf(dir).set(name, kept)
    this.options.onChange?.(dir, name)
  }

  private drop(dir: string, name: string): void {
    const files = this.kept.get(dir)
    if (files?.delete(name) !== true) return
    if (files.size === 0) this.kept.delete(dir)
    this.options.onChange?.(dir, name)
  }

  async get<T>(dir: string, name: string, mtimeMs: number, size: number, read: () => Promise<T>): Promise<T> {
    const known = this.kept.get(dir)?.get(name)
    if (known !== undefined && known.mtimeMs === mtimeMs && known.size === size) return known.value as T
    const value = await read()
    this.set(dir, name, { mtimeMs, size, value })
    return value
  }

  /**
   * The parse of a transcript file whose stamp (statOf) is `stamp`; a folder by a file's name fails the read (EISDIR),
   * as a streamed read of it did — on Windows the tail opens a folder and reads it as an empty file, so it is refused
   * by its stamp, before any read. A file that only grew since the last read — larger, its first HEAD_BYTES the same,
   * the same file (`dev:ino`), the byte before where that read stopped still a line end — is read on from there, and its
   * kept parse takes the new complete lines; a half-written last line waits for the next read, and is taken once the
   * file has stayed unchanged for FINAL_MS and it is a whole JSON object. A file read for the first time, replaced,
   * cut shorter, or changed after such a last line was taken is parsed from its start. The file is read in steps of
   * TAIL_CHUNK_BYTES, the event loop turning between them. One read of a file at a time: a second one waits for the
   * first, then finds the parse it left. A read that fails keeps nothing of the file, so the next one starts over.
   */
  grow<S>(dir: string, name: string, stamp: Stamp, growing: Growing<S>, tail: Tail = readNewLines): Promise<S> {
    const file = join(dir, name)
    if (!stamp.isFile) return Promise.reject(Object.assign(new Error(`EISDIR: illegal operation on a directory, read '${file}'`), { code: 'EISDIR' }))
    const { mtimeMs, size } = stamp
    const now = (): Promise<S> => this.growNow(dir, name, mtimeMs, size, growing, tail)
    const before = this.busy.get(file)
    const read = before === undefined ? now() : before.then(now, now)
    this.busy.set(file, read)
    const done = (): void => {
      if (this.busy.get(file) === read) this.busy.delete(file)
    }
    read.then(done, done)
    return read
  }

  /** How many files are being read now: a read's entry goes once it is over, whatever its end. */
  get reading(): number {
    return this.busy.size
  }

  private async growNow<S>(dir: string, name: string, mtimeMs: number, size: number, growing: Growing<S>, tail: Tail): Promise<S> {
    const file = join(dir, name)
    const known = this.kept.get(dir)?.get(name)
    const final = this.now() - mtimeMs >= FINAL_MS
    if (known?.cursor !== undefined && known.mtimeMs === mtimeMs && known.size === size) {
      if (known.rest !== 'waiting' || !final) return known.value as S
      // Unchanged since FINAL_MS, its last line still with no line end: it is final.
      await this.settle(file, known, growing)
      this.options.onChange?.(dir, name)
      return known.value as S
    }
    // Read on only a file that grew and whose first bytes are those read before: the same size with another time, or
    // another start, is the file written anew in place, which the byte before the cursor need not tell (it may be a
    // line end again). A last line taken with no line end may have been written on: the file is parsed anew.
    const goesOn = known?.cursor !== undefined && known.rest !== 'taken' && known.head !== undefined && size > known.size && (await headOf(file, known.head.bytes)) === known.head.hash
    let cursor = goesOn ? known.cursor : undefined
    let state = goesOn ? (known.value as S) : growing.start()
    try {
      for (;;) {
        const chunk = await tail(file, cursor, { maxBytes: TAIL_CHUNK_BYTES })
        // Gone since its stat: as a streamed read of it failed.
        if (chunk.cursor.fileId === null) throw Object.assign(new Error(`ENOENT: no such file, open '${file}'`), { code: 'ENOENT' })
        // Another file under the name, or this one cut shorter or rewritten: what was read of it no longer stands.
        if (chunk.reset) state = growing.start()
        growing.take(state, chunk.lines)
        cursor = chunk.cursor
        if (!chunk.more) break
        await nextTurn()
      }
    } catch (error) {
      // The kept parse may have taken some of the lines: it matches no cursor any more.
      this.drop(dir, name)
      throw error
    }
    const bytes = Math.min(HEAD_BYTES, cursor?.offset ?? 0)
    const hash = await headOf(file, bytes)
    const kept: Kept = { mtimeMs, size, value: state, cursor, rest: cursor?.fileId !== WHOLE && (cursor?.offset ?? 0) < size ? 'waiting' : 'none', growing: growing as Growing<unknown> }
    if (hash !== null) kept.head = { bytes, hash }
    if (kept.rest === 'waiting' && final) await this.settle(file, kept, growing)
    this.set(dir, name, kept)
    return state
  }

  /** The bytes after the cursor of a file unchanged since FINAL_MS: a whole JSON object with no line end is taken. */
  private async settle<S>(file: string, kept: Kept, growing: Growing<S>): Promise<void> {
    const rest = await restOf(file, kept.cursor?.offset ?? 0)
    // Gone, or more lines came since the stat: the next read sees the file changed.
    if (rest === null || rest.includes(0x0a)) return
    kept.rest = 'settled'
    const line = rest.toString('utf8').replace(/\r$/u, '')
    try {
      const record: unknown = JSON.parse(line)
      if (typeof record !== 'object' || record === null || Array.isArray(record)) return
    } catch {
      return
    }
    growing.take(kept.value as S, [line])
    kept.rest = 'taken'
  }

  /** Lets go the files of `dir` that are not among `names`. */
  prune(dir: string, names: ReadonlySet<string>): void {
    const files = this.kept.get(dir)
    if (files === undefined) return
    for (const name of [...files.keys()]) if (!names.has(name)) this.drop(dir, name)
  }

  /** The kept parse of a file, if any. */
  entry(dir: string, name: string): Kept | undefined {
    return this.kept.get(dir)?.get(name)
  }

  /** Every file kept, with its folder and name. */
  *entries(): IterableIterator<{ dir: string; name: string; kept: Kept }> {
    for (const [dir, files] of this.kept) for (const [name, kept] of files) yield { dir, name, kept }
  }

  /** Keeps a parse loaded from the index on disk, as a read would have left it; no change is told. */
  restore(dir: string, name: string, kept: Kept): void {
    this.filesOf(dir).set(name, kept)
  }
}

/** The cache of the app: kept from one opening of Work track to the next. */
export const appTranscriptCache = new TranscriptCache()

/**
 * Where a reader takes the files of the Claude home from: the names in a folder (none for a folder that is not there),
 * the stamp of a file (null for one that is not there), the kept parse of a transcript and of a small JSON file, and the
 * files let go when they left their folder.
 */
export interface TranscriptFiles {
  list(dir: string): Promise<string[]>
  stat(file: string): Promise<Stamp | null>
  grow<S>(dir: string, name: string, stamp: Stamp, growing: Growing<S>): Promise<S>
  get<T>(dir: string, name: string, stamp: Stamp, read: () => Promise<T>): Promise<T>
  prune(dir: string, names: ReadonlySet<string>): void
  /** The parses are saved (the index on disk): they keep the records they took. */
  readonly saves?: boolean
}

/** The files of the file system, each folder listed and each file stated at every read, the parses in `cache`. */
export function filesOn(cache: TranscriptCache, tail: Tail = readNewLines): TranscriptFiles {
  return {
    list: listDir,
    stat: statOf,
    grow: (dir, name, stamp, growing) => cache.grow(dir, name, stamp, growing, tail),
    get: (dir, name, stamp, read) => cache.get(dir, name, stamp.mtimeMs, stamp.size, read),
    prune: (dir, names) => cache.prune(dir, names),
  }
}

async function readMeta(file: string): Promise<unknown> {
  try {
    return parseJsonText(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** `cleanupPeriodDays` of Claude Code's settings: a positive number, else the default. */
async function cleanupDays(home: string): Promise<number> {
  const settings = await readMeta(join(home, 'settings.json'))
  const days = isJson(settings) ? settings.cleanupPeriodDays : undefined
  return typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : DEFAULT_CLEANUP_DAYS
}

// ── the facts ────────────────────────────────────────────────────────────────

/** A turn or a Subagent as a parse gives it, before it is placed in the period. */
interface Raw {
  kind: 'turn' | 'subagent'
  id: string
  title: string
  start: Iso
  end: Iso | null
  outcome: WorkFact['outcome']
  parent?: string
  /** Where a stretch with no end was last seen; its start when nothing later is known. */
  lastSeen: Iso
  /** Its file is still being written. */
  live: boolean
}

const later = (a: Iso, b: Iso | undefined): Iso => (b !== undefined && Date.parse(b) > Date.parse(a) ? b : a)

/** What a Subagent's stretch of work is read as: the Flight Recorder's agent fact, its names and times only. */
type Stretch = Pick<RecorderFact, 'id' | 'name' | 'start' | 'end' | 'outcome' | 'lastSeenAt' | 'agent'>

/** A Subagent of the Flight Recorder's parse as a raw fact of the Session `session`. */
function rawAgent(fact: Stretch, session: string, live: (agent: string | undefined) => boolean, parent?: string): Raw {
  const raw: Raw = {
    kind: 'subagent',
    id: `subagent:${session}:${fact.id}`,
    title: fact.name,
    start: fact.start,
    end: fact.end,
    outcome: fact.end === null ? null : (fact.outcome ?? 'ok'),
    lastSeen: later(fact.start, fact.lastSeenAt),
    live: live(fact.agent),
  }
  if (parent !== undefined) raw.parent = parent
  return raw
}

/** The facts of one Session from its parse: its turns, then its Subagents and those they started. */
function sessionFacts(session: string, title: string, main: SessionParse, agents: ReadonlyMap<string, { parse: AgentParse; live: boolean; meta: unknown }>, mainLive: boolean): Raw[] {
  const subagents = new Map(
    [...agents].map(([id, agent]) => {
      const parse = new SubagentParse()
      for (const at of agent.parse.times) parse.records.push({ at: new Date(at).toISOString(), ms: at, cwd: undefined, text: null })
      return [id, { meta: agent.meta, parse }] as const
    }),
  )
  const live = (agent: string | undefined): boolean => (agent === undefined ? mainLive : (agents.get(agent)?.live ?? mainLive))
  const facts = main.parse.facts({ session, epic: '', subagents })
  const raws: Raw[] = facts.turns.map((turn, index) => ({
    kind: 'turn',
    id: `turn:${turn.id}`,
    title,
    start: turn.start,
    end: turn.end,
    outcome: turn.end === null ? null : 'ok',
    // The last turn was last seen at the file's last record; an earlier one ended before the next prompt.
    lastSeen: index === facts.turns.length - 1 ? later(turn.start, main.lastAt) : turn.start,
    live: mainLive && index === facts.turns.length - 1,
  }))
  // The Subagents, then those each started in its own file, nested under the stretch of it that was going then.
  let level: { fact: Stretch; parent?: string }[] = facts.work.map((fact) => ({ fact }))
  const seen = new Set<string>()
  while (level.length > 0) {
    const next: typeof level = []
    const byAgent = new Map<string, Stretch[]>()
    for (const { fact, parent } of level) {
      raws.push(rawAgent(fact, session, live, parent))
      if (fact.agent !== undefined && !seen.has(fact.agent)) byAgent.set(fact.agent, [...(byAgent.get(fact.agent) ?? []), fact])
    }
    for (const [id, own] of byAgent) {
      seen.add(id)
      for (const fact of agents.get(id)?.parse.parse.facts({ session, epic: '', subagents }).work ?? []) {
        const by = own.findLast((stretch) => Date.parse(stretch.start) <= Date.parse(fact.start)) ?? own[0]!
        next.push({ fact, parent: `subagent:${session}:${by.id}` })
      }
    }
    level = next
  }
  return raws
}

/** The raw facts placed in the period: an open one still going lasts until now, one that stopped is cut off where it was last seen. */
function placed(raws: readonly Raw[], session: string, source: WorkSource, bounds: { start: number; end: number }): WorkFact[] {
  return raws.flatMap((raw) => {
    let { end, outcome } = raw
    if (end === null && !raw.live) [end, outcome] = [raw.lastSeen, 'cut-off']
    const start = Date.parse(raw.start)
    if (start >= bounds.end || (end !== null && Date.parse(end) < bounds.start)) return []
    const fact: WorkFact = { id: raw.id, kind: raw.kind, start: raw.start, end, outcome, session, source, title: raw.title }
    if (raw.parent !== undefined) fact.parent = raw.parent
    return [fact]
  })
}

/** The last part of a path, by either separator. */
const lastPart = (path: string): string => path.split(/[\\/]/u).filter((part) => part !== '').at(-1) ?? path

function sessionInfo(id: string, vendor: VendorId, cwd: string | null | undefined, canvas: ReadonlyMap<string, CanvasSession>): SessionInfo {
  const node = canvas.get(id)
  if (node !== undefined) return { id, name: node.title, vendor, hidden: node.hidden, archived: false }
  const name = `Session ${id.slice(0, 4)}${cwd ? ` · ${lastPart(cwd)}` : ''}`
  return { id, name, vendor, hidden: false, archived: true }
}

const firstStart = (facts: readonly WorkFact[]): number => facts.reduce((first, fact) => Math.min(first, Date.parse(fact.start)), Infinity)

interface Read {
  facts: WorkFact[]
  sessions: { info: SessionInfo; first: number }[]
  gaps: SourceGap[]
  /** The responses of each file read, as its parse keeps them. */
  usage: (readonly UsageRecord[])[]
}

/**
 * The part of the Claude Code Sessions of a Project: its facts and its Sessions in their order, the gaps, and the
 * responses of the period in time order, each once — what readProjectTranscripts gives of them. The transcript index
 * computes it in its worker thread; it crosses the thread whole, so it holds plain data only.
 */
export interface ClaudePart {
  facts: WorkFact[]
  sessions: { info: SessionInfo; first: number }[]
  gaps: SourceGap[]
  usage: UsageRecord[]
  /** As ProjectTranscripts.earlier. */
  earlier: UsageRecord[]
}

const byStart = (a: WorkFact, b: WorkFact): number => Date.parse(a.start) - Date.parse(b.start) || a.id.localeCompare(b.id)
const byFirst = (a: Read['sessions'][number], b: Read['sessions'][number]): number => a.first - b.first || a.info.id.localeCompare(b.info.id)

/** Those of the folders `homes` that are among `wanted`, compared as their file system compares paths; all with no `wanted`. */
export function foldersAmong(homes: readonly string[], wanted: readonly string[] | undefined, platform: NodeJS.Platform): readonly string[] {
  if (wanted === undefined) return homes
  const rules = platform === 'win32' ? win32 : posix
  const keyOf = (folder: string): string => (platform === 'win32' || platform === 'darwin' ? rules.resolve(folder).toLowerCase() : rules.resolve(folder))
  const keys = new Set(wanted.map(keyOf))
  return homes.filter((home) => keys.has(keyOf(home)))
}

/** The Claude Code part of the Project's transcripts over the period, from the files of the Claude Code folders `homes`. */
export async function claudePart(input: ProjectTranscriptsInput, files: TranscriptFiles, homes: readonly string[], platform: NodeJS.Platform): Promise<ClaudePart> {
  const bounds = periodBounds(input.period)
  const read = await readClaude(input, files, foldersAmong(homes, input.homes, platform), platform, new Map(input.canvas.map((session) => [session.id, session])))
  const all = oneList(read.usage)
  return {
    facts: read.facts.sort(byStart),
    sessions: read.sessions.sort(byFirst),
    gaps: read.gaps,
    usage: all.filter((record) => record.ts >= bounds.start && record.ts < bounds.end),
    earlier: beforePeriod(all, bounds.start),
  }
}

/** The folders of `projects/` that may hold the Project's transcripts: its root's, and those of the folders inside it. */
function ownFolders(names: readonly string[], root: string): string[] {
  const own = projectDirName(root)
  return names.filter((name) => name === own || name.startsWith(`${own}-`))
}

/**
 * The transcript files of `listed` to pass over: a Session whose transcript lies in more than one of the folders (a
 * Claude Code folder copied into another, worfy-polish ticket 234) is read once, from its newest file, as the registry
 * lists it (src/main/claude-home/registry.ts).
 */
export async function olderCopies(listed: readonly { dir: string; names: readonly string[] }[], files: Pick<TranscriptFiles, 'stat'>): Promise<Set<string>> {
  const copies = new Map<string, string[]>()
  for (const { dir, names } of listed) {
    for (const name of names) {
      const id = SESSION_FILE.exec(name)?.[1]
      if (id !== undefined) copies.set(id, [...(copies.get(id) ?? []), join(dir, name)])
    }
  }
  const older = new Set<string>()
  for (const each of copies.values()) {
    if (each.length < 2) continue
    const stamps = await Promise.all(each.map((file) => files.stat(file).catch(() => null)))
    let newest = 0
    for (const [index, stamp] of stamps.entries()) if ((stamp?.mtimeMs ?? -Infinity) > (stamps[newest]?.mtimeMs ?? -Infinity)) newest = index
    for (const [index, file] of each.entries()) if (index !== newest) older.add(file)
  }
  return older
}

/** The Claude Code Sessions of the Project. */
async function readClaude(input: ProjectTranscriptsInput, files: TranscriptFiles, homes: readonly string[], platform: NodeJS.Platform, canvas: ReadonlyMap<string, CanvasSession>): Promise<Read> {
  const bounds = periodBounds(input.period)
  const now = Date.parse(input.now)
  // The index on disk saves the records a parse took.
  const keep = { keep: files.saves === true }
  const dirs: string[] = []
  for (const home of homes) {
    const projects = join(home, 'projects')
    dirs.push(...ownFolders(await files.list(projects), input.root).map((name) => join(projects, name)))
  }
  const root = input.root.normalize('NFC')
  const excluded = (input.exclude ?? []).map((folder) => folder.normalize('NFC'))

  // The oldest record of the Project the files still hold: a file last written before the period began before it.
  let oldest = Infinity
  const read: Read = { facts: [], sessions: [], gaps: [], usage: [] }
  const listed: { dir: string; names: string[] }[] = []
  for (const dir of dirs) {
    const names = await files.list(dir)
    files.prune(dir, new Set(names))
    listed.push({ dir, names })
  }
  const older = await olderCopies(listed, files)
  for (const { dir, names } of listed) {
    const sessions = names.flatMap((name) => {
      const id = SESSION_FILE.exec(name)?.[1]
      const file = join(dir, name)
      return id === undefined || older.has(file) ? [] : [{ id, name, file }]
    })
    const found = await inParallel(sessions, READ_AT_ONCE, async ({ id, name, file }) => {
      const stamp = await files.stat(file)
      if (stamp === null) return null
      if (stamp.mtimeMs < bounds.start) {
        oldest = Math.min(oldest, stamp.mtimeMs)
        return null
      }
      const main: SessionParse = await files.grow(dir, name, stamp, sessionGrowing(id, keep))
      if (main.cwd === undefined) return null
      const cwd = main.cwd.normalize('NFC')
      if (!isInsidePath(cwd, root, platform) || excluded.some((folder) => isInsidePath(cwd, folder, platform))) return null
      if (main.firstAt !== undefined) oldest = Math.min(oldest, Date.parse(main.firstAt))
      return { id, main, live: now - stamp.mtimeMs < LIVE_MS }
    })
    for (const session of found) {
      if (session === null) continue
      const folder = join(dir, session.id, 'subagents')
      const agentNames = await files.list(folder)
      files.prune(folder, new Set(agentNames))
      const agentFiles = agentNames.flatMap((name) => {
        const id = AGENT_FILE.exec(name)?.[1]
        return id === undefined ? [] : [{ id, name, file: join(folder, name), metaName: `agent-${id}.meta.json` }]
      })
      const agents = new Map<string, { parse: AgentParse; live: boolean; meta: unknown }>()
      const parsed = await inParallel(agentFiles, READ_AT_ONCE, async ({ id, name, file, metaName }) => {
        const stamp = await files.stat(file)
        if (stamp === null || stamp.mtimeMs < bounds.start) return null
        const parse: AgentParse = await files.grow(folder, name, stamp, agentGrowing(session.id, id, keep))
        const metaFile = join(folder, metaName)
        const metaStamp = await files.stat(metaFile)
        const meta = metaStamp === null ? null : await files.get(folder, metaName, metaStamp, () => readMeta(metaFile))
        return { id, value: { parse, live: now - stamp.mtimeMs < LIVE_MS, meta } }
      })
      for (const each of parsed) if (each !== null) agents.set(each.id, each.value)
      read.usage.push(session.main.usage, ...[...agents.values()].map((agent) => agent.parse.usage))
      const info = sessionInfo(session.id, 'claude', session.main.cwd, canvas)
      const facts = placed(sessionFacts(session.id, info.name, session.main, agents, session.live), session.id, 'transcript', bounds)
      if (facts.length === 0) continue
      read.facts.push(...facts)
      read.sessions.push({ info, first: firstStart(facts) })
    }
  }

  // The shortest time any of the folders keeps transcripts: a gap of no data is not hidden by another folder's longer one.
  const days = homes.length === 0 ? DEFAULT_CLEANUP_DAYS : Math.min(...(await Promise.all(homes.map(cleanupDays))))
  const end = Math.min(oldest, now - days * DAY_MS, bounds.end)
  if (end > bounds.start) {
    read.gaps.push({
      source: 'transcript',
      start: new Date(bounds.start).toISOString(),
      end: new Date(end).toISOString(),
      why: `Claude Code deletes transcripts after ${days} days (cleanupPeriodDays): none is left from this time`,
    })
  }
  return read
}

/**
 * The transcript files of these Claude Code Sessions of the Project, by Session id, where claudePart reads them from: a
 * Session whose file lies in none of the Project's folders, or whose cwd is outside the root, is left out. A file
 * claudePart has read is not read again (its kept parse tells the cwd).
 */
export async function sessionFiles(root: string, sessions: readonly string[], files: TranscriptFiles, homes: readonly string[], platform: NodeJS.Platform): Promise<Record<string, string>> {
  const wanted = new Set(sessions)
  const found: Record<string, string> = {}
  const dirs: string[] = []
  for (const home of homes) {
    const projects = join(home, 'projects')
    dirs.push(...ownFolders(await files.list(projects), root).sort().map((name) => join(projects, name)))
  }
  const listed: { dir: string; names: string[] }[] = []
  for (const dir of dirs) listed.push({ dir, names: await files.list(dir) })
  // The file claudePart reads of a Session with copies in two folders: the newest.
  const older = await olderCopies(listed, files)
  for (const { dir, names } of listed) {
    for (const name of names) {
      const id = SESSION_FILE.exec(name)?.[1]
      const file = join(dir, name)
      if (id === undefined || !wanted.has(id) || older.has(file)) continue
      const stamp = await files.stat(file)
      if (stamp === null) continue
      const { cwd }: SessionParse = await files.grow(dir, name, stamp, sessionGrowing(id, { keep: files.saves === true }))
      if (cwd === undefined || !isInsidePath(cwd.normalize('NFC'), root.normalize('NFC'), platform)) continue
      wanted.delete(id)
      found[id] = file
    }
  }
  return found
}

/** What is kept of a Codex thread: only the times and the names, as a reason of the parse is the first line of a report. */
interface ThreadParse {
  facts: { turns: Pick<TurnFact, 'id' | 'start' | 'end'>[]; work: Stretch[] }
  lastAt: Iso | undefined
}

async function parseThread(id: string, root: string, history: HistoryPart): Promise<ThreadParse> {
  const all = await history.read(id, root)
  const { turns, work } = new TranscriptParse().appendEntries(all).facts({ session: id, epic: '' })
  return {
    facts: {
      turns: turns.map(({ id, start, end }) => ({ id, start, end })),
      work: work.map(({ id, name, start, end, outcome, lastSeenAt, agent }) => ({ id, name, start, end, ...(outcome === undefined ? {} : { outcome }), ...(lastSeenAt === undefined ? {} : { lastSeenAt }), ...(agent === undefined ? {} : { agent }) })),
    },
    lastAt: all.findLast((entry) => entry.timestamp !== undefined)?.timestamp,
  }
}

/**
 * The parses of these threads by id, each kept in `cache` while the thread is unchanged; none for a thread Codex did not
 * give. Each read starts a `codex app-server` of its own, so they go one after another. A thread that failed is left
 * alone for UNREAD_PAUSE_MS, also when it changed meanwhile. Then a call tries it again, after the others and the one
 * tried longest ago first, and only until such a try fails, which ends those tries for UNREAD_PAUSE_MS: while Codex does
 * not answer they cost one try a minute, not one for each such thread, and a thread it can never give keeps no other one
 * waiting (worfy-polish ticket 449).
 */
async function readThreads(threads: readonly HistorySession[], root: string, history: HistoryPart, cache: TranscriptCache): Promise<Map<string, ThreadParse>> {
  const { unread } = cache
  const start = cache.now()
  const due = threads.filter(({ id }) => start - (unread.get(id)?.failedAt ?? -Infinity) >= UNREAD_PAUSE_MS)
  /** Failed, and not changed since. */
  const again = ({ id, updatedAt }: HistorySession): boolean => unread.get(id)?.updatedAt === updatedAt
  const known = [...unread.keys()].flatMap((id) => due.find((thread) => thread.id === id) ?? []).filter(again)
  const parses = new Map<string, ThreadParse>()
  /** Whether Codex gave the thread. */
  const read = async ({ id, updatedAt }: HistorySession): Promise<boolean> => {
    const parse = (): Promise<ThreadParse> => parseThread(id, root, history)
    try {
      parses.set(id, updatedAt === null ? await parse() : await cache.get(CODEX_THREADS, id, updatedAt, 0, parse))
      unread.delete(id)
      return true
    } catch {
      // Last in the order of the tries.
      unread.delete(id)
      unread.set(id, { updatedAt, failedAt: cache.now() })
      return false
    }
  }
  for (const thread of due.filter((each) => !again(each))) await read(thread)
  for (const thread of known) {
    if (cache.now() - cache.retriedAt < UNREAD_PAUSE_MS) break
    // Set before the read: another call meanwhile tries none.
    cache.retriedAt = cache.now()
    cache.retriedAt = (await read(thread)) ? -Infinity : cache.now()
  }
  return parses
}

/** The Codex threads of the Project. */
async function readCodex(input: ProjectTranscriptsInput, history: HistoryPart, cache: TranscriptCache, canvas: ReadonlyMap<string, CanvasSession>): Promise<Read> {
  const bounds = periodBounds(input.period)
  const now = Date.parse(input.now)
  const whole = { start: new Date(bounds.start).toISOString(), end: new Date(Math.min(bounds.end, now)).toISOString() }
  let listed: Awaited<ReturnType<HistoryPart['list']>>
  try {
    listed = await history.list(input.root)
  } catch {
    return { facts: [], sessions: [], gaps: [{ source: 'codex', ...whole, why: 'Codex history did not answer' }], usage: [] }
  }
  const read: Read = { facts: [], sessions: [], gaps: [], usage: [] }
  if (listed.length > 0) {
    // The history lists no archived thread (history.ts asks `archived: false`): they are a lane of no data.
    read.sessions.push({ info: { id: CODEX_ARCHIVED_SESSION, name: CODEX_ARCHIVED_NAME, vendor: 'codex', hidden: false, archived: true }, first: Infinity })
    read.gaps.push({ source: 'codex', session: CODEX_ARCHIVED_SESSION, ...whole, why: 'Codex archived threads are not read: the Codex history lists only the threads that are not archived' })
  }
  const threads = listed.filter((thread) => thread.updatedAt === null || thread.updatedAt >= bounds.start)
  const parses = await readThreads(threads, input.root, history, cache)
  for (const thread of threads) {
    const info = sessionInfo(thread.id, 'codex', thread.cwd, canvas)
    const parsed = parses.get(thread.id)
    if (parsed === undefined) {
      read.gaps.push({ source: 'codex', session: thread.id, ...whole, why: 'Codex did not give this thread' })
      read.sessions.push({ info, first: bounds.start })
      continue
    }
    const live = thread.updatedAt !== null && now - thread.updatedAt < LIVE_MS
    const { turns, work } = parsed.facts
    const raws: Raw[] = [
      ...turns.map(
        (turn, index): Raw => ({
          kind: 'turn',
          id: `turn:${turn.id}`,
          title: info.name,
          start: turn.start,
          end: turn.end,
          outcome: turn.end === null ? null : 'ok',
          lastSeen: index === turns.length - 1 ? later(turn.start, parsed.lastAt) : turn.start,
          live: live && index === turns.length - 1,
        }),
      ),
      ...work.map((fact) => rawAgent(fact, thread.id, () => live)),
    ]
    const facts = placed(raws, thread.id, 'codex', bounds)
    if (facts.length === 0) continue
    read.facts.push(...facts)
    read.sessions.push({ info, first: firstStart(facts) })
  }
  return read
}

/** The turns and the Subagents of every Session of the Project over the period, its Sessions and the gaps. */
export async function readProjectTranscripts(input: ProjectTranscriptsInput, options: ProjectTranscriptsOptions = {}): Promise<ProjectTranscripts> {
  const platform = options.platform ?? process.platform
  let claude: ClaudePart
  if (options.claude !== undefined) claude = await options.claude(input, platform)
  else {
    const tail = options.tail ?? (options.lines === undefined ? readNewLines : wholeFile(options.lines))
    claude = await claudePart(input, filesOn(options.cache ?? appTranscriptCache, tail), await claudeHomes(options.env), platform)
  }
  return withCodexPart(claude, options.codex ? await codexPart(input, options.codex, options.cache) : null)
}

/** The part of the Project's Codex threads over the period: their facts, Sessions and gaps, and no responses. */
export async function codexPart(input: ProjectTranscriptsInput, history: HistoryPart, cache: TranscriptCache = appTranscriptCache): Promise<ClaudePart> {
  const { facts, sessions, gaps } = await readCodex(input, history, cache, new Map(input.canvas.map((session) => [session.id, session])))
  return { facts, sessions, gaps, usage: [], earlier: [] }
}

/**
 * The Project's transcripts of the Claude Code part and the Codex part (none — Claude Code alone), as
 * readProjectTranscripts gives them: the transcript index's worker joins them so too (src/main/usage/ledger-view.ts).
 */
export function withCodexPart(claude: ClaudePart, codex: ClaudePart | null): ProjectTranscripts {
  if (codex === null) return { facts: claude.facts, sessions: claude.sessions.map((session) => session.info), gaps: claude.gaps, usage: claude.usage, earlier: claude.earlier }
  // Codex threads give no responses (their usage is read elsewhere): the Claude part's are the whole list.
  return {
    facts: [...claude.facts, ...codex.facts].sort(byStart),
    sessions: [...claude.sessions, ...codex.sessions].sort(byFirst).map((session) => session.info),
    gaps: [...claude.gaps, ...codex.gaps],
    usage: claude.usage,
    earlier: claude.earlier,
  }
}
