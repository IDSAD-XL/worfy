// The pass over the other folders of the Claude home for the Limits ledger (Epic worfy-limits-ledger, ticket 05; owner's
// decision Q7 (a), 2026-11-28). The window of the Limits is one per account, so the calibration of the share of the
// window divides by the responses of every Project of this Machine, not of this one alone.
//
// - Where: every folder under `<Claude home>/projects/` (claudeHome, the folder the readers of Work track and Flight
//   Recorder read): `<session>.jsonl` and the Subagents in `<session>/subagents/agent-<id>.jsonl`.
// - Not the Project's own Sessions: its readers count those. A Session lives in the folder named by the folder it
//   started in (projectDirName), so only a folder named like the Project's root, or starting so (a worktree inside
//   it, or another Project whose name starts the same), may hold one; there the first `cwd` of the file decides, as in
//   the Work track reader.
// - Which files: those last written at `since` or after. A Session whose own file was last written before is passed
//   over with its Subagents, as the Work track reader does.
// - What: only the lines of a response are parsed (and the lines up to the first `cwd`), and of each response only its
//   time, model, Session, Subagent and counts go on (responseOf of src/shared/usage/response.mjs, over responseFields).
//   No text, no folder name and no `cwd` leaves this module; a `<synthetic>` response is no model call and is skipped.
// - Not the folders the caller names (`exclude`): Sessions another source counts, as usage.json counts the Assistant's.
// - A file or a folder it may not read (no permission, gone half-way) is passed over: the other folders still count, and
//   the error — whose message names the folder — goes nowhere; only `onUnreadable` hears of it, so a caller can say
//   how many the calibration missed (ticket 07).
//
// What each file gave is kept in memory by (path, modification time, size) for the life of the app (TranscriptCache), a
// cache for each Project root, since whether a folder may be the Project's depends on it; the `cwd` of a file is kept
// only in such a folder. A file that only grew is read on from where the last read stopped, and what it gave takes the
// new responses (TranscriptCache.grow; worfy-polish ticket 192). Nothing is written anywhere (ADR-0005, ADR-0092).
import { join } from 'node:path'
import { mergeById, responseOf, type UsageRecord } from '../../shared/usage/response.mjs'
import { isInsidePath, projectDirName } from '../claude-home/registry'
import { readNewLines } from '../claude-home/tail'
import { claudeHome } from '../storage/paths'
import { AGENT_FILE, inParallel, listDir, SESSION_FILE, statOf, TranscriptCache, wholeFile, type Growing, type Tail } from '../work-track/transcripts'
import { oneList, responseFields, type Responder } from './transcript-responses'

type Env = Readonly<Record<string, string | undefined>>
type Json = Record<string, unknown>

export interface OtherProjectsInput {
  /** The Project's root: its own Sessions, in the root or a worktree inside it, are left to its readers. */
  root: string
  /** Where the window or the period starts (ISO): a file last written before it is not opened, a response before it not taken. */
  since: string
  /** Folders whose Sessions are counted elsewhere (the Assistant's: its usage.json): their folders here are not read. */
  exclude?: readonly string[]
}

export interface OtherProjectsOptions {
  env?: Env
  platform?: NodeJS.Platform
  /** What the files gave in earlier passes for this root; the app's own for the root (otherProjectsCache) by default. */
  cache?: TranscriptCache
  /**
   * Where the lines of a file come from, read whole at each change (a test's line source); none — the file is read on
   * from where the last read stopped (`tail`).
   */
  lines?: (file: string) => AsyncIterable<string>
  /** The read of a file's lines on from a cursor; readNewLines (src/main/claude-home/tail.ts) by default. */
  tail?: Tail
  /** Told once for each file or folder that could not be read and was passed over. */
  onUnreadable?: () => void
}

/** How many files are read at once. */
const READ_AT_ONCE = 8

/** The caches of the app for this pass, by Project root. */
const appCaches = new Map<string, TranscriptCache>()

/**
 * The cache of the app for the pass of a Project root. Its own, not the Work track reader's: the two keep other values
 * under the same files of the Project's folders.
 */
export function otherProjectsCache(root: string): TranscriptCache {
  const known = appCaches.get(root) ?? new TranscriptCache()
  appCaches.set(root, known)
  return known
}

/** What one file gave: the first `cwd` of its records when asked for (whose Session it is), and its responses, each once. */
interface FileResponses {
  cwd: string | undefined
  usage: UsageRecord[]
}

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a file gave as it grows: its responses so far, each once, by id. */
interface ResponsesState extends FileResponses {
  byId: Map<string, UsageRecord>
}

/** A file's responses, the copies of one id merged as mergeById merges them, in file order; its first `cwd` when wanted. */
function responsesGrowing(who: Responder, wantCwd: boolean): Growing<ResponsesState> {
  return {
    start: () => ({ cwd: undefined, usage: [], byId: new Map() }),
    take: (state, lines) => {
      for (const line of lines) {
        // A line that names no assistant is no response: it is parsed only while a `cwd` is wanted and not known yet.
        if ((!wantCwd || state.cwd !== undefined) && !line.includes('"assistant"')) continue
        let record: unknown
        try {
          record = JSON.parse(line)
        } catch {
          continue
        }
        if (!isJson(record)) continue
        if (wantCwd && state.cwd === undefined && typeof record.cwd === 'string' && record.cwd !== '') state.cwd = record.cwd
        if (!isJson(record.message)) continue
        const response = responseOf({ type: record.type, timestamp: record.timestamp, message: responseFields(record.message) }, who)
        if (response === null) continue
        const seen = response.id === null ? undefined : state.byId.get(response.id)
        if (seen !== undefined) {
          mergeById([seen, response])
          continue
        }
        state.usage.push(response)
        if (response.id !== null) state.byId.set(response.id, response)
      }
    },
  }
}

/**
 * The responses of the Sessions of the other Projects of this Machine, and of their Subagents, from `since` on, in time
 * order, each once: the numbers of each response, its time, model, Session and Subagent, and nothing else.
 */
export async function readOtherProjectsUsage(input: OtherProjectsInput, options: OtherProjectsOptions = {}): Promise<UsageRecord[]> {
  const cache = options.cache ?? otherProjectsCache(input.root)
  const tail = options.tail ?? (options.lines === undefined ? readNewLines : wholeFile(options.lines))
  const platform = options.platform ?? process.platform
  const since = Date.parse(input.since)
  const projects = join(claudeHome(options.env), 'projects')
  const own = projectDirName(input.root)
  const root = input.root.normalize('NFC')
  const excluded = new Set((input.exclude ?? []).map(projectDirName))
  const unreadable = (): void => options.onUnreadable?.()

  /** What a file gave; null for a file that is gone, was last written before `since`, or could not be read. */
  const read = async (dir: string, name: string, who: Responder, wantCwd: boolean): Promise<FileResponses | null> => {
    const file = join(dir, name)
    try {
      const stamp = await statOf(file)
      if (stamp === null || stamp.mtimeMs < since) return null
      return await cache.grow(dir, name, stamp.mtimeMs, stamp.size, responsesGrowing(who, wantCwd), tail)
    } catch {
      // Its message names the folder: the file is passed over, the error goes nowhere.
      unreadable()
      return null
    }
  }
  /** The names in a folder; none for a folder that cannot be read, its error dropped as a file's is. */
  const namesIn = (dir: string): Promise<string[]> =>
    listDir(dir).catch(() => {
      unreadable()
      return []
    })

  const found: (readonly UsageRecord[])[] = []
  for (const folder of await namesIn(projects)) {
    if (excluded.has(folder)) continue
    const mayBeOwn = folder === own || folder.startsWith(`${own}-`)
    const dir = join(projects, folder)
    const names = await namesIn(dir)
    cache.prune(dir, new Set(names))
    const sessions = names.flatMap((name) => {
      const id = SESSION_FILE.exec(name)?.[1]
      return id === undefined ? [] : [{ id, name }]
    })
    const each = await inParallel(sessions, READ_AT_ONCE, async ({ id, name }): Promise<(readonly UsageRecord[])[]> => {
      const main = await read(dir, name, { session: id, subagent: null }, mayBeOwn)
      if (main === null) return []
      if (mayBeOwn && main.cwd !== undefined && isInsidePath(main.cwd.normalize('NFC'), root, platform)) return []
      const subagents = join(dir, id, 'subagents')
      const agentNames = await namesIn(subagents)
      cache.prune(subagents, new Set(agentNames))
      const agents = agentNames.flatMap((file) => {
        const agent = AGENT_FILE.exec(file)?.[1]
        return agent === undefined ? [] : [{ agent, file }]
      })
      const ofAgents = await inParallel(agents, READ_AT_ONCE, async ({ agent, file }) => (await read(subagents, file, { session: id, subagent: agent }, false))?.usage ?? [])
      return [main.usage, ...ofAgents]
    })
    found.push(...each.flat())
  }
  return oneList(found).filter((record) => record.ts >= since)
}
