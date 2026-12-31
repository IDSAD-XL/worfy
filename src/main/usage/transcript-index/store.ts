// The transcript index on disk (worfy-polish ticket 193): what it keeps of each file of `<Claude home>/projects/`, so
// the first question after a start reads only what changed since the app quit, not gigabytes. In worfy's data folder
// (`<WORFY_DATA_DIR>/usage-index/`, ADR-0005 and ADR-0092, the Amendments of 2026-12-01); never in the Claude home.
//
// - One file per transcript file, `files/<hash of its path>.json`: its folder and name, and each parse kept of it (the
//   cut-down records it took, with no text, or its responses; a Subagent's meta as read), with the stamp, the cursor
//   (`dev:ino` as a string), the hash of its first bytes and its last line's state.
// - Written whole to a temporary file and renamed over the old one, after the changes settle (SETTLE_MS, and at least
//   every SAVE_AT_LEAST_MS while they go on) and on the app's quit (flush). A parse of a file last written before
//   HORIZON_MS is not saved: the widest window the ledger reads is a month.
// - At a start each file is read back and trusted only as far as the transcript still is that file: one whose `dev:ino`
//   changed is parsed anew; one that changed otherwise is read on, or parsed anew, by the rules of TranscriptCache.grow
//   (the stamp, the first bytes). A file that does not parse, does not load, or is of another version is set aside
//   (`set-aside/`) and the index builds its part again. One a worker died in while it loaded it is set aside too, so the
//   next worker does not die there; one whose load the main process stopped, or the app's quit, is whole and stays, unless
//   the next load is stopped in it as well (worfy-polish ticket 619: 269 whole files were set aside in three days). What is
//   set aside, and a temporary file a write left behind (the app stopped in it), is removed at a start once older than
//   KEEP_ASIDE_MS: a version change would otherwise keep a whole old index forever.
// - A file that cannot be removed (no permission; on Windows, open in another program) stops nothing: a warning, the
//   other files are read, and the next start judges it again by the same rules and tries again.
// - A file that cannot be saved (no space; on Windows, open in another program) does not stop the save of the others: it
//   stays unsaved for the next save, with one warning until it is saved. One that is open only for a moment is waited for,
//   half a second at most for all the files of one save, or of one load.
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { stepDone } from '../../claude-home/steps'
import { moveWhenFree, sharedWait } from '../../storage/move'
import { removeFile } from '../../storage/remove'
import { AGENT_FILE, SESSION_FILE, statOf, type Kept, type Rest, type TranscriptCache } from '../../work-track/transcripts'
import { indexKey, TranscriptIndex, type OtherProjectsAnswer, type TranscriptIndexOptions } from './index'
import { agentGrowing, responsesGrowing, sessionGrowing, type Growing, type GrowingKind } from './parsers'
import type { IndexAnswers } from './protocol'

/** The form of the files; another one is set aside. */
export const INDEX_VERSION = 1
/** How long the changes must stop before the index is saved. */
export const SETTLE_MS = 5_000
/**
 * How long changes that go on may wait to be saved: well under the deadline of a question (QUESTION_DEADLINE_MS of
 * client.ts), so a worker stopped in a build longer than that leaves the next one what it read.
 */
export const SAVE_AT_LEAST_MS = 10_000
/** A parse of a file last written longer ago is not saved: a month is the widest window read, and a margin. */
export const HORIZON_MS = 35 * 24 * 60 * 60_000
/** A file set aside, or a temporary file left behind, is removed at a start once it is older than this. */
export const KEEP_ASIDE_MS = 3 * 24 * 60 * 60_000

/** In the file `loading`, after the name of the saved file: the load before this one was stopped in it too. */
const AGAIN = 'again'

type Json = Record<string, unknown>
type CacheName = 'sessions' | 'responses' | 'responsesCwd'
const CACHES: readonly CacheName[] = ['sessions', 'responses', 'responsesCwd']

/** A parse as saved: `json` — a small file read whole (a Subagent's meta). */
interface SavedParse {
  cache: CacheName
  kind: GrowingKind | 'json'
  mtimeMs: number
  size: number
  cursor?: { offset: number; fileId: string | null }
  head?: { bytes: number; hash: string }
  rest?: Rest
  value: unknown
}

interface SavedFile {
  version: number
  dir: string
  name: string
  parses: SavedParse[]
}

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const RESTS: readonly Rest[] = ['none', 'waiting', 'taken', 'settled']
const KINDS: readonly SavedParse['kind'][] = ['session', 'agent', 'responses', 'responses-cwd', 'json']

function savedParse(value: unknown): value is SavedParse {
  if (!isJson(value) || !CACHES.includes(value.cache as CacheName) || !KINDS.includes(value.kind as SavedParse['kind'])) return false
  if (typeof value.mtimeMs !== 'number' || typeof value.size !== 'number') return false
  const cursor = value.cursor
  if (cursor !== undefined && !(isJson(cursor) && typeof cursor.offset === 'number' && (cursor.fileId === null || typeof cursor.fileId === 'string'))) return false
  const head = value.head
  if (head !== undefined && !(isJson(head) && typeof head.bytes === 'number' && typeof head.hash === 'string')) return false
  return value.rest === undefined || RESTS.includes(value.rest as Rest)
}

function savedFile(value: unknown): value is SavedFile {
  return isJson(value) && value.version === INDEX_VERSION && typeof value.dir === 'string' && typeof value.name === 'string' && Array.isArray(value.parses) && value.parses.every(savedParse)
}

/** The name of a transcript file's saved state: a hash of its key, so any path fits a file name. */
export function savedName(path: string, platform: NodeJS.Platform): string {
  return `${createHash('sha256').update(indexKey(path, platform)).digest('hex').slice(0, 40)}.json`
}

/** The parse a saved one is of, as the readers make it for the file (its Session and Subagent from its path). */
function growingOf(kind: GrowingKind, dir: string, name: string): Growing<unknown> | null {
  // A Subagent's file is in `<session>/subagents/` (its name would pass for a Session's too).
  const inSubagents = basename(dir) === 'subagents'
  const agent = inSubagents ? AGENT_FILE.exec(name)?.[1] : undefined
  const session = inSubagents ? undefined : SESSION_FILE.exec(name)?.[1]
  const who = session !== undefined ? { session, subagent: null } : agent !== undefined ? { session: basename(dirname(dir)), subagent: agent } : null
  if (who === null) return null
  if (kind === 'session') return session === undefined ? null : (sessionGrowing(session, { keep: true }) as Growing<unknown>)
  if (kind === 'agent') return agent === undefined ? null : (agentGrowing(who.session, agent, { keep: true }) as Growing<unknown>)
  return responsesGrowing(who, kind === 'responses-cwd') as Growing<unknown>
}

/** The `dev:ino` of a file as the tail reads it (bigints: Windows' file ids have 64 bits); null when it is gone. */
async function fileIdOf(file: string): Promise<string | null> {
  try {
    const info = await stat(file, { bigint: true })
    return `${info.dev}:${info.ino}`
  } catch {
    return null
  }
}

export interface SavedIndexOptions extends Omit<TranscriptIndexOptions, 'saves' | 'onChange'> {
  /** The folder of the index on disk: `<WORFY_DATA_DIR>/usage-index`. */
  folder: string
  /** The main process stopped the worker before this one: the file it was loading stays (IndexStart). */
  stopped?: boolean
  /** A warning (a file set aside); console.warn by default. */
  warn?: (message: string) => void
}

/** The transcript index that keeps what it read on disk: loaded before its first answer, saved as its parses change. */
export class SavedIndex implements IndexAnswers {
  readonly index: TranscriptIndex
  private readonly folder: string
  private readonly files: string
  private readonly platform: NodeJS.Platform
  private readonly now: () => number
  private readonly warn: (message: string) => void
  /** The transcript files whose parses changed since they were last saved, by path. */
  private readonly unsaved = new Map<string, { dir: string; name: string }>()
  /** Those of them whose last save failed: each was warned of, and is not again until it is saved. */
  private readonly refused = new Set<string>()
  private firstUnsaved: number | null = null
  /** Names the saved file being loaded; there at a start — the last load ended in that file (its worker died, or was stopped). */
  private readonly loading: string
  private readonly stopped: boolean
  /** The app quits: a load that goes on names its files no more, as it ends with the app. */
  private quitting = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private loaded: Promise<void> | null = null
  /** The wait for the files another program holds, one for each save and for the load. */
  private wait = sharedWait()

  constructor(options: SavedIndexOptions) {
    this.folder = options.folder
    this.files = join(options.folder, 'files')
    this.loading = join(options.folder, 'loading')
    this.stopped = options.stopped === true
    this.platform = options.platform ?? process.platform
    this.now = options.now ?? Date.now
    this.warn = options.warn ?? console.warn
    this.index = new TranscriptIndex({ ...options, saves: true, onChange: (dir, name) => this.changed(dir, name) })
  }

  async projectTranscripts(...args: Parameters<TranscriptIndex['projectTranscripts']>): ReturnType<TranscriptIndex['projectTranscripts']> {
    await this.load()
    return this.index.projectTranscripts(...args)
  }

  async otherProjects(...args: Parameters<TranscriptIndex['otherProjects']>): Promise<OtherProjectsAnswer> {
    await this.load()
    return this.index.otherProjects(...args)
  }

  async sessionFiles(...args: Parameters<TranscriptIndex['sessionFiles']>): ReturnType<TranscriptIndex['sessionFiles']> {
    await this.load()
    return this.index.sessionFiles(...args)
  }

  /** Saves now the files whose parses changed; one that cannot be saved stays unsaved, for the next flush. Never throws. */
  flush(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.firstUnsaved = null
    this.wait = sharedWait()
    const horizon = this.now() - HORIZON_MS
    // The files that fail for the first time, and why the first of them did.
    const failed: string[] = []
    let why = ''
    for (const [path, { dir, name }] of [...this.unsaved]) {
      try {
        this.write(dir, name, horizon)
        this.unsaved.delete(path)
        this.refused.delete(path)
      } catch (error) {
        if (this.refused.has(path)) continue
        this.refused.add(path)
        if (failed.length === 0) why = `${name}: ${error instanceof Error ? error.message : String(error)}`
        failed.push(name)
      }
    }
    if (failed.length === 0) return
    this.warn(`worfy: ${failed.length === 1 ? 'a file of the transcript index was' : `${failed.length} files of the transcript index were`} not saved, the next save tries again: ${why}`)
  }

  /** The app quits: saves what changed, and a load the quit cuts off leaves no name behind. */
  quit(): void {
    this.flush()
    this.quitting = true
    try {
      removeFile(this.loading, { wait: this.wait })
    } catch {
      // Not to be removed now: at worst the next start sets one file aside and builds it again.
    }
  }

  /** Saves the parses of one transcript file: written whole, then renamed over their old state; none left — removed. */
  private write(dir: string, name: string, horizon: number): void {
    mkdirSync(this.files, { recursive: true })
    const target = join(this.files, savedName(join(dir, name), this.platform))
    const parses: SavedParse[] = []
    for (const cache of CACHES) {
      const kept = this.cacheOf(cache).entry(dir, name)
      if (kept === undefined || kept.mtimeMs < horizon) continue
      const saved = this.saved(cache, kept)
      if (saved !== null) parses.push(saved)
    }
    if (parses.length === 0) {
      removeFile(target, { wait: this.wait })
      return
    }
    const temporary = `${target}.${process.pid}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify({ version: INDEX_VERSION, dir, name, parses } satisfies SavedFile))
      moveWhenFree(temporary, target, { wait: this.wait })
    } catch (error) {
      try {
        // On a full disk the half written files of a whole save would take the space that is left.
        removeFile(temporary, { wait: this.wait })
      } catch {
        // Not there, or not to be removed now: a start removes it once it is old (removeOld).
      }
      throw error
    }
  }

  /** Stops the watch and the timer; what changed and was not saved stays unsaved. */
  close(): void {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.index.close()
  }

  private cacheOf(name: CacheName): TranscriptCache {
    return name === 'sessions' ? this.index.sessions : name === 'responses' ? this.index.responses : this.index.responsesCwd
  }

  private saved(cache: CacheName, kept: Kept): SavedParse | null {
    const base = { cache, mtimeMs: kept.mtimeMs, size: kept.size }
    if (kept.growing === undefined) return { ...base, kind: 'json', value: kept.value }
    const { kind, save } = kept.growing
    if (kind === undefined || save === undefined || kept.cursor === undefined) return null
    return { ...base, kind, cursor: kept.cursor, ...(kept.head === undefined ? {} : { head: kept.head }), ...(kept.rest === undefined ? {} : { rest: kept.rest }), value: save(kept.value) }
  }

  /** A parse was set or let go: its file is saved once the changes settle, or at the latest SAVE_AT_LEAST_MS after the first. */
  private changed(dir: string, name: string): void {
    this.unsaved.set(join(dir, name), { dir, name })
    const now = this.now()
    this.firstUnsaved ??= now
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), Math.max(0, Math.min(SETTLE_MS, this.firstUnsaved + SAVE_AT_LEAST_MS - now)))
    this.timer.unref?.()
  }

  private load(): Promise<void> {
    this.loaded ??= this.read()
    return this.loaded
  }

  /** Reads the index on disk back into the caches: each file as far as its transcript is still the file it read. */
  private async read(): Promise<void> {
    this.removeOld(join(this.folder, 'set-aside'), () => true)
    this.removeOld(this.files, (name) => name.endsWith('.tmp'))
    let names: string[]
    try {
      names = readdirSync(this.files).filter((name) => name.endsWith('.json'))
    } catch {
      return
    }
    const cutOff = this.cutOff()
    // Loaded again after one stop only: a file that holds the load itself would have every worker after it stopped.
    const spared = this.stopped && cutOff?.again === false ? cutOff.file : null
    const loading = this.markLoading()
    for (const file of names) {
      const path = join(this.files, file)
      stepDone()
      if (file === cutOff?.file && file !== spared) {
        this.setAside(path, cutOff.again ? 'its last two loads did not end' : 'its last load did not end')
        continue
      }
      loading.at(file, file === spared)
      let saved: unknown
      try {
        saved = JSON.parse(readFileSync(path, 'utf8'))
      } catch {
        this.setAside(path, 'it does not parse')
        continue
      }
      if (!savedFile(saved)) {
        this.setAside(path, 'it is of another version or form')
        continue
      }
      const transcript = join(saved.dir, saved.name)
      const [stamp, fileId] = await Promise.all([statOf(transcript).catch(() => null), fileIdOf(transcript)])
      if (stamp === null || fileId === null || stamp.mtimeMs < this.now() - HORIZON_MS) {
        // Gone, or out of every window the ledger reads: nothing to read on.
        this.remove(path)
        continue
      }
      const restored: { cache: CacheName; kept: Kept }[] = []
      let broken = false
      for (const parse of saved.parses) {
        // Another file under the name: what was read of the old one no longer stands.
        if (parse.cursor !== undefined && parse.cursor.fileId !== fileId) continue
        if (parse.kind === 'json') {
          restored.push({ cache: parse.cache, kept: { mtimeMs: parse.mtimeMs, size: parse.size, value: parse.value } })
          continue
        }
        const growing = growingOf(parse.kind, saved.dir, saved.name)
        let value: unknown = null
        try {
          value = growing?.load?.(parse.value) ?? null
        } catch {
          // Set aside below: a load that threw out of here would fail this question and every one after it.
        }
        if (growing === null || value === null || parse.cursor === undefined) {
          broken = true
          break
        }
        const kept: Kept = { mtimeMs: parse.mtimeMs, size: parse.size, value, cursor: parse.cursor, growing }
        if (parse.head !== undefined) kept.head = parse.head
        if (parse.rest !== undefined) kept.rest = parse.rest
        restored.push({ cache: parse.cache, kept })
      }
      if (broken) {
        this.setAside(path, 'a parse in it does not load')
        continue
      }
      for (const { cache, kept } of restored) this.cacheOf(cache).restore(saved.dir, saved.name, kept)
    }
    loading.done()
  }

  /**
   * The saved file the last load ended in, never to be caught there: its worker ran out of memory or was stopped;
   * `again` — the load before it was stopped in the same file.
   */
  private cutOff(): { file: string; again: boolean } | null {
    try {
      const [file, mark] = readFileSync(this.loading, 'utf8').split('\n')
      return { file: file!, again: mark === AGAIN }
    } catch {
      return null
    }
  }

  /** Writes down which saved file is being loaded (cutOff), in one open file. A disk that refuses it fails no load. */
  private markLoading(): { at(file: string, again: boolean): void; done(): void } {
    const quietly = <T>(act: () => T): T | null => {
      try {
        return act()
      } catch {
        return null
      }
    }
    const fd = quietly(() => openSync(this.loading, 'w'))
    if (fd === null) return { at: () => undefined, done: () => undefined }
    return {
      // The names are of one length (savedName), and so are the marks: each writes over the whole of the one before.
      at: (file, again) => {
        if (!this.quitting) quietly(() => writeSync(fd, `${file}\n${again ? AGAIN : ' '.repeat(AGAIN.length)}\n`, 0))
      },
      done: () => {
        quietly(() => closeSync(fd))
        if (!this.quitting) quietly(() => removeFile(this.loading, { wait: this.wait }))
      },
    }
  }

  /** Removes the files of `folder` that `which` names and that were last written more than KEEP_ASIDE_MS ago. */
  private removeOld(folder: string, which: (name: string) => boolean): void {
    let names: string[]
    try {
      names = readdirSync(folder).filter(which)
    } catch {
      return
    }
    for (const name of names) {
      const path = join(folder, name)
      try {
        if (statSync(path).mtimeMs < this.now() - KEEP_ASIDE_MS) removeFile(path, { wait: this.wait })
      } catch {
        // Gone already, or not to be removed now: the next start tries again.
      }
    }
  }

  /**
   * Removes a saved file at a start; false, with a warning, when it cannot be removed now. Thrown out of the load, that
   * would fail this question and every one after it.
   */
  private remove(path: string): boolean {
    try {
      removeFile(path, { wait: this.wait })
      return true
    } catch (error) {
      this.warn(`worfy: a file of the transcript index was not removed, the next start tries again: ${basename(path)}: ${error instanceof Error ? error.message : String(error)}`)
      return false
    }
  }

  /** Moves a saved file that cannot be trusted out of the way, under a name not taken yet; the index builds it anew. */
  private setAside(path: string, why: string): void {
    const folder = join(this.folder, 'set-aside')
    try {
      mkdirSync(folder, { recursive: true })
      const aside = join(folder, `${basename(path, '.json')}.${new Date(this.now()).toISOString().replace(/[:.]/gu, '-')}.json`)
      moveWhenFree(path, aside, { wait: this.wait })
      // Dated when it was set aside: its age is counted from then (removeOld).
      const now = new Date(this.now())
      utimesSync(aside, now, now)
    } catch {
      if (!this.remove(path)) return
    }
    this.warn(`worfy: a file of the transcript index was set aside (${why}): ${basename(path)}`)
  }
}
