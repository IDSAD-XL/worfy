// The transcript index of the Limits ledger and Work track (worfy-polish ticket 193): the parses of the files of
// `<Claude home>/projects/` kept between questions, answered from what it keeps. It runs in a worker thread
// (worker.ts), so the main process never parses a line of a transcript for them; it loads no Electron module.
//
// - What it keeps: of each folder its names, of each file its stamp (statOf) and its parses (TranscriptCache, by what
//   the parse reads: a Session's or a Subagent's for Work track, its responses for the pass over the other folders),
//   each with where its read stopped. A file that grew is read on from there (TranscriptCache.grow); one replaced, cut
//   shorter or written anew in place is parsed from its start.
// - What a question reads: the readers themselves (claudePart of src/main/work-track/transcripts.ts,
//   otherProjectsUsage of src/main/usage/other-projects.ts) over the index's files, so an answer is the one a read from
//   the start would give. A file last written before the period or the window asked is never read.
// - When a folder is listed and a file stated again: once it is marked changed (`mark`, the events of the file system,
//   watch.ts), when the last try failed, and at a sweep — every name and stamp taken anew, at the first question and
//   then at most every SWEEP_MS, to catch an event that was lost. With no watch running every question is a sweep.
import { basename, dirname, join, posix, win32 } from 'node:path'
import type { UsageRecord } from '../../../shared/usage/response.mjs'
import { readNewLines } from '../../claude-home/tail'
import { claudePart, listDir, sessionFiles, statOf, TranscriptCache, type ClaudePart, type ProjectTranscriptsInput, type Stamp, type Tail, type TranscriptFiles } from '../../work-track/transcripts'
import { otherProjectsUsage, type OtherProjectsInput } from '../other-projects'
import type { Growing } from './parsers'
import type { Watch } from './watch'

/** How long the index trusts what it keeps with no event telling otherwise: a lost event is caught within it. */
export const SWEEP_MS = 15 * 60_000
/** More changed paths than this waiting at once: a sweep is cheaper than to keep them. */
const MARKS_AT_MOST = 50_000

/** What the other folders gave a question: the responses, and how many files or folders could not be read. */
export interface OtherProjectsAnswer {
  usage: UsageRecord[]
  unreadable: number
}

export interface TranscriptIndexOptions {
  /** The Claude home: its `projects/` folder is indexed. */
  home?: string
  /**
   * The Claude Code folders of the Machine (src/main/storage/vendor-homes.ts, worfy-polish ticket 234): the `projects/`
   * folder of each is indexed, in their order. One of `home` and `homes`.
   */
  homes?: readonly string[]
  /** The rules of the paths of the index's keys; process.platform by default. */
  platform?: NodeJS.Platform
  /** The clock, in ms; Date.now by default. */
  now?: () => number
  /** The read of a file on from a cursor; readNewLines by default. */
  tail?: Tail
  /** The names in a folder; listDir by default (a test counts them). */
  list?: (dir: string) => Promise<string[]>
  /** A file's stamp; statOf by default (a test counts them). */
  stat?: (file: string) => Promise<Stamp | null>
  /** Whether the parses keep the records they took, for the index on disk. */
  saves?: boolean
  /** Told the folder and name of a file whose parse was set or let go: the index on disk saves it again. */
  onChange?: (dir: string, name: string) => void
  /** What tells of the changes under `<home>/projects` of each folder (watchRecursive in the app); none — every question sweeps. */
  watch?: Watch
}

/**
 * The key of a path in the index: the same file whatever the form of its path — `/` and `\` alike and no case on
 * Windows, as its file system has none; Unicode in NFC, as the folder names are compared.
 */
export function indexKey(path: string, platform: NodeJS.Platform): string {
  const nfc = path.normalize('NFC')
  return platform === 'win32' ? win32.normalize(nfc).toLowerCase() : posix.normalize(nfc)
}

export class TranscriptIndex {
  private folders: readonly string[]
  private readonly platform: NodeJS.Platform
  private readonly now: () => number
  private readonly tail: Tail
  private readonly listOf: (dir: string) => Promise<string[]>
  private readonly statFile: (file: string) => Promise<Stamp | null>
  /** The parses of Work track (a Session's, a Subagent's, a Subagent's meta), by folder and name. */
  readonly sessions: TranscriptCache
  /** The responses of a file for the pass over the other folders, with no `cwd`. */
  readonly responses: TranscriptCache
  /** The same with the file's first `cwd`: a file of a folder that may be a Project's own. */
  readonly responsesCwd: TranscriptCache
  /** The names of each folder, by key, with the sweep they were taken at. */
  private readonly listings = new Map<string, { names: string[]; sweep: number }>()
  /** The stamp of each file, by key, with the sweep it was taken at. */
  private readonly stamps = new Map<string, { stamp: Stamp | null; sweep: number }>()
  /** The folders and files marked changed since they were last listed or stated. */
  private readonly marked = new Set<string>()
  private sweep = 0
  private sweptAt = -Infinity
  private readonly watch: Watch | undefined
  /**
   * The watches running, by folder of `homes`. A folder without one (no `projects/` yet, or the system refused) is
   * listed and stated anew at every question, and its watch is tried again at the next; the others keep theirs.
   */
  private readonly watchers = new Map<string, { close(): void }>()
  readonly files: TranscriptFiles

  constructor(options: TranscriptIndexOptions) {
    this.folders = options.homes ?? (options.home === undefined ? [] : [options.home])
    this.platform = options.platform ?? process.platform
    this.now = options.now ?? Date.now
    this.tail = options.tail ?? readNewLines
    this.listOf = options.list ?? listDir
    this.statFile = options.stat ?? statOf
    this.watch = options.watch
    const cache = (): TranscriptCache => new TranscriptCache({ now: this.now, ...(options.onChange === undefined ? {} : { onChange: options.onChange }) })
    this.sessions = cache()
    this.responses = cache()
    this.responsesCwd = cache()
    this.files = {
      saves: options.saves === true,
      list: (dir) => this.list(dir),
      stat: (file) => this.stat(file),
      grow: <S>(dir: string, name: string, stamp: Stamp, growing: Growing<S>) => this.cacheOf(growing).grow(dir, name, stamp, growing, this.tail),
      get: (dir, name, stamp, read) => this.sessions.get(dir, name, stamp.mtimeMs, stamp.size, read),
      prune: (dir, names) => this.prune(dir, names),
    }
  }

  /** The folders whose `projects/` is indexed: the same array until setHomes takes another list. */
  get homes(): readonly string[] {
    return this.folders
  }

  /**
   * Takes another list of folders (worfy-polish ticket 455): an account added while worfy runs, or a folder the login
   * shell named late. What is kept of the files stays, that of a folder that left too, should it come back; a new
   * folder is listed and its watch started at the next question. A question under way ends with the list it began with.
   */
  setHomes(homes: readonly string[]): void {
    if (homes.length === this.folders.length && homes.every((home, index) => home === this.folders[index])) return
    this.folders = [...homes]
    for (const [home, watcher] of [...this.watchers]) {
      if (homes.includes(home)) continue
      this.watchers.delete(home)
      watcher.close()
    }
  }

  /** The Claude Code part of a Project's transcripts over a period (readProjectTranscripts without Codex). */
  async projectTranscripts(input: ProjectTranscriptsInput, platform: NodeJS.Platform): Promise<ClaudePart> {
    this.begin()
    return claudePart(input, this.files, this.homes, platform)
  }

  /** The responses of the other folders of the Claude home from `since` (readOtherProjectsUsage). */
  async otherProjects(input: OtherProjectsInput, platform: NodeJS.Platform): Promise<OtherProjectsAnswer> {
    this.begin()
    let unreadable = 0
    const usage = await otherProjectsUsage(input, this.files, this.homes, platform, () => void unreadable++)
    return { usage, unreadable }
  }

  /** The transcripts of these Sessions of a Project, by Session id (sessionFiles of src/main/work-track/transcripts.ts). */
  async sessionFiles(root: string, sessions: readonly string[], platform: NodeJS.Platform): Promise<Record<string, string>> {
    this.begin()
    return sessionFiles(root, sessions, this.files, this.homes, platform)
  }

  /** Marks a path changed — a file, or a folder whose names may have changed — and the folder it is in. */
  mark(path: string): void {
    if (this.marked.size >= MARKS_AT_MOST) {
      this.marked.clear()
      this.sweep++
      return
    }
    this.marked.add(indexKey(path, this.platform))
    this.marked.add(indexKey(dirname(path), this.platform))
  }

  /** Takes every name and stamp anew at the next question: a change may have gone untold. */
  invalidate(): void {
    this.marked.clear()
    this.sweep++
  }

  /**
   * Lists and states anew, at the next question, the files of the Session whose transcript is at `transcript`: the
   * transcript, and all in the Session's own folder beside it.
   */
  forget(transcript: string): void {
    const own = indexKey(transcript, this.platform)
    const folder = indexKey(join(dirname(transcript), basename(transcript, '.jsonl')), this.platform)
    const inside = folder + (this.platform === 'win32' ? '\\' : '/')
    for (const kept of [this.stamps, this.listings]) {
      for (const key of kept.keys()) if (key === own || key === folder || key.startsWith(inside)) kept.delete(key)
    }
  }

  /** How many paths are marked changed and not yet looked at again. */
  get pending(): number {
    return this.marked.size
  }

  /** Stops the watches. */
  close(): void {
    const running = [...this.watchers.values()]
    this.watchers.clear()
    for (const watcher of running) watcher.close()
  }

  /**
   * Before a question: the watch started when it is not running, and a sweep when none ran within SWEEP_MS, when no
   * watch runs, or when it has just started (what changed before it was not told). The questions of Subagents and
   * Bindings call it too (agents.ts, indexedAgentFs of protocol.ts).
   */
  begin(): void {
    const now = this.now()
    if (this.watching() === 'running' && now - this.sweptAt < SWEEP_MS) {
      this.forgetUnwatched()
      return
    }
    this.sweptAt = now
    this.invalidate()
  }

  /**
   * Whether changes are told: by the watches running since an earlier question, ones started now (a sweep catches what
   * changed before), or none. Each folder's watch starts on its own: one that cannot start leaves the others running.
   */
  private watching(): 'running' | 'started' | 'none' {
    if (this.watch === undefined) return 'none'
    let started = false
    for (const home of this.homes) {
      if (this.watchers.has(home)) continue
      try {
        const watcher = this.watch(
          join(home, 'projects'),
          (path) => (path === null ? this.invalidate() : this.mark(path)),
          () => {
            // Stopped: its folder is swept at every question until its watch runs again; the others keep theirs.
            if (this.watchers.get(home) !== watcher) return
            this.watchers.delete(home)
            watcher.close()
          },
        )
        this.watchers.set(home, watcher)
        started = true
      } catch {
        // No folder yet, or the system refuses: this folder is swept at every question, and its watch tried at the next.
      }
    }
    if (this.watchers.size === 0) return 'none'
    return started ? 'started' : 'running'
  }

  /** Takes anew, at this question, the names and stamps under the `projects/` of each folder no watch runs for. */
  private forgetUnwatched(): void {
    if (this.watchers.size === this.homes.length) return
    const separator = this.platform === 'win32' ? '\\' : '/'
    const folders = this.homes.filter((home) => !this.watchers.has(home)).map((home) => indexKey(join(home, 'projects'), this.platform))
    for (const kept of [this.stamps, this.listings]) {
      for (const key of kept.keys()) if (folders.some((folder) => key === folder || key.startsWith(folder + separator))) kept.delete(key)
    }
  }

  private cacheOf(growing: Growing<unknown>): TranscriptCache {
    if (growing.kind === 'responses') return this.responses
    if (growing.kind === 'responses-cwd') return this.responsesCwd
    return this.sessions
  }

  private async list(dir: string): Promise<string[]> {
    const key = indexKey(dir, this.platform)
    const known = this.listings.get(key)
    if (known !== undefined && known.sweep === this.sweep && !this.marked.has(key)) return known.names
    // Unmarked before the read: a change during it marks the folder again.
    this.marked.delete(key)
    const sweep = this.sweep
    let names: string[]
    try {
      names = await this.listOf(dir)
    } catch (error) {
      // Its mark is gone: with no names kept, the next question lists it whatever is marked.
      this.listings.delete(key)
      throw error
    }
    this.listings.set(key, { names, sweep })
    return names
  }

  private async stat(file: string): Promise<Stamp | null> {
    const key = indexKey(file, this.platform)
    const known = this.stamps.get(key)
    if (known !== undefined && known.sweep === this.sweep && !this.marked.has(key)) return known.stamp
    this.marked.delete(key)
    const sweep = this.sweep
    let stamp: Stamp | null
    try {
      stamp = await this.statFile(file)
    } catch (error) {
      // As for a folder: the next question states it.
      this.stamps.delete(key)
      throw error
    }
    this.stamps.set(key, { stamp, sweep })
    return stamp
  }

  /** Lets go the files of `dir` not among `names`: their parses and stamps. */
  private prune(dir: string, names: ReadonlySet<string>): void {
    for (const cache of [this.sessions, this.responses, this.responsesCwd]) cache.prune(dir, names)
  }
}
