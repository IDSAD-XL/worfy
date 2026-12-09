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
// - Only the folders of the Project's Vendor account when the caller names them (`homes`; worfy-accounts ticket 07): the
//   window is one per account, so another account's responses weigh nothing in this one's.
// - A file or a folder it may not read (no permission, gone half-way) is passed over: the other folders still count, and
//   the error — whose message names the folder — goes nowhere; only `onUnreadable` hears of it, so a caller can say
//   how many the calibration missed (ticket 07).
//
// What each file gave is kept by (path, modification time, size) for the life of the app (TranscriptCache), a cache for
// each Project root, since whether a folder may be the Project's depends on it; the `cwd` of a file is kept only in such
// a folder (in the transcript index, as a parse of its own: `responses-cwd`). A file that only grew is read on from where the last read stopped, and what it gave takes the new responses
// (TranscriptCache.grow; worfy-polish ticket 192). In the app the pass runs in the worker thread of the transcript index
// (otherProjectsUsage over its files; src/main/usage/transcript-index/, worfy-polish ticket 193), which keeps what each
// file gave on disk, in worfy's data folder (ADR-0005 and ADR-0092, the Amendments of 2026-12-01).
import { join, posix, win32 } from 'node:path'
import type { UsageRecord } from '../../shared/usage/response.mjs'
import { isInsidePath, projectDirName } from '../claude-home/project-dir'
import { readNewLines } from '../claude-home/tail'
import { claudeHomes } from '../storage/vendor-homes'
import { AGENT_FILE, filesOn, inParallel, olderCopies, SESSION_FILE, TranscriptCache, wholeFile, type Tail, type TranscriptFiles } from '../work-track/transcripts'
import { responsesGrowing, type FileResponses } from './transcript-index/parsers'
import { oneList, type Responder } from './transcript-responses'

type Env = Readonly<Record<string, string | undefined>>

export interface OtherProjectsInput {
  /** The Project's root: its own Sessions, in the root or a worktree inside it, are left to its readers. */
  root: string
  /** Where the window or the period starts (ISO): a file last written before it is not opened, a response before it not taken. */
  since: string
  /** Folders whose Sessions are counted elsewhere (the Assistant's: its usage.json): their folders here are not read. */
  exclude?: readonly string[]
  /**
   * The Claude Code folders whose Sessions share the window (worfy-accounts ticket 07): those of the Project's account. A
   * folder of the Machine's list that is not one of them is not read — another account's responses weigh nothing in
   * this one's window. Absent: every folder of the list.
   */
  homes?: readonly string[]
}

export interface OtherProjectsOptions {
  env?: Env
  /** The Claude Code folders of the Machine; claudeHomes(env) by default. */
  folders?: readonly string[]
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

/**
 * The responses of the Sessions of the other Projects of this Machine, and of their Subagents, from `since` on, in time
 * order, each once: the numbers of each response, its time, model, Session and Subagent, and nothing else.
 */
export async function readOtherProjectsUsage(input: OtherProjectsInput, options: OtherProjectsOptions = {}): Promise<UsageRecord[]> {
  const cache = options.cache ?? otherProjectsCache(input.root)
  const tail = options.tail ?? (options.lines === undefined ? readNewLines : wholeFile(options.lines))
  return otherProjectsUsage(input, filesOn(cache, tail), options.folders ?? (await claudeHomes(options.env)), options.platform ?? process.platform, () => options.onUnreadable?.())
}

/** readOtherProjectsUsage over the files of the Claude Code folders `homes` as `files` gives them: the transcript index runs it too. */
export async function otherProjectsUsage(input: OtherProjectsInput, files: TranscriptFiles, homes: readonly string[], platform: NodeJS.Platform, unreadable: () => void): Promise<UsageRecord[]> {
  const since = Date.parse(input.since)
  const own = projectDirName(input.root)
  const root = input.root.normalize('NFC')
  const excluded = new Set((input.exclude ?? []).map(projectDirName))

  /** What a file gave; null for a file that is gone, was last written before `since`, or could not be read. */
  const read = async (dir: string, name: string, who: Responder, wantCwd: boolean): Promise<FileResponses | null> => {
    const file = join(dir, name)
    try {
      const stamp = await files.stat(file)
      if (stamp === null || stamp.mtimeMs < since) return null
      return await files.grow(dir, name, stamp, responsesGrowing(who, wantCwd))
    } catch {
      // Its message names the folder: the file is passed over, the error goes nowhere.
      unreadable()
      return null
    }
  }
  /** The names in a folder; none for a folder that cannot be read, its error dropped as a file's is. */
  const namesIn = (dir: string): Promise<string[]> =>
    files.list(dir).catch(() => {
      unreadable()
      return []
    })

  const found: (readonly UsageRecord[])[] = []
  const folders: { projects: string; folder: string }[] = []
  const rules = platform === 'win32' ? win32 : posix
  const sameFolder = (a: string, b: string): boolean => (platform === 'win32' || platform === 'darwin' ? rules.resolve(a).toLowerCase() === rules.resolve(b).toLowerCase() : rules.resolve(a) === rules.resolve(b))
  const wanted = input.homes
  for (const home of wanted === undefined ? homes : homes.filter((each) => wanted.some((other) => sameFolder(each, other)))) {
    const projects = join(home, 'projects')
    for (const folder of await namesIn(projects)) folders.push({ projects, folder })
  }
  const listed: { dir: string; names: string[]; mayBeOwn: boolean }[] = []
  for (const { projects, folder } of folders) {
    if (excluded.has(folder)) continue
    const dir = join(projects, folder)
    const names = await namesIn(dir)
    files.prune(dir, new Set(names))
    listed.push({ dir, names, mayBeOwn: folder === own || folder.startsWith(`${own}-`) })
  }
  // A Session with copies in two Claude Code folders (one copied into another) is counted once, from its newest file.
  const older = await olderCopies(listed, files)
  for (const { dir, names, mayBeOwn } of listed) {
    const sessions = names.flatMap((name) => {
      const id = SESSION_FILE.exec(name)?.[1]
      return id === undefined || older.has(join(dir, name)) ? [] : [{ id, name }]
    })
    const each = await inParallel(sessions, READ_AT_ONCE, async ({ id, name }): Promise<(readonly UsageRecord[])[]> => {
      const main = await read(dir, name, { session: id, subagent: null }, mayBeOwn)
      if (main === null) return []
      if (mayBeOwn && main.cwd !== undefined && isInsidePath(main.cwd.normalize('NFC'), root, platform)) return []
      const subagents = join(dir, id, 'subagents')
      const agentNames = await namesIn(subagents)
      files.prune(subagents, new Set(agentNames))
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
