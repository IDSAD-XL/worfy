// Keeps the workflow model of a Project current and reports only what changed.
//
// Two kinds of change are watched (chokidar; on a Mac folder-watch.ts), both read-only:
// - the Tickets root (src/main/workflow/folder.ts: `.scratch/**` of the checkout in Full mode, the
//   Workflow folder's in Silent mode): Tickets, specs. After a 300 ms quiet period one full
//   `epic-status --json` runs; the result is compared with the previous snapshot. A steady stream
//   of events (an agent rewriting Tickets) does not postpone the read for good: it starts at the
//   latest 1 s after the first event of the series (max-wait).
// - in Full mode, the git refs of Ticket branches (`refs/heads/**`, `packed-refs`) and the worktree
//   list (`worktrees/<name>/HEAD`): only branches whose head moved are read again. A branch whose
//   read failed is read again by a timer once its wait is over (BRANCH_RETRY_MS: 30 s, 1 min, 2 min,
//   then every 5 minutes), with no event needed. In Silent mode the status lives in the Workflow
//   folder only (ADR-0042), so refs are not watched.
// - the main branch the checkout is read from (ADR-0107, main-ref.ts): `refs/remotes/**` and
//   `packed-refs` are watched with the branches, and its commit is the key of the checkout's read: a
//   ref that moved reads the checkout again, a change of the working tree alone does not. The ref is
//   kept current by a fetch (fetch.ts) while a window shows the Project: at the start, every 2 minutes,
//   and at a window's focus.
// Where the workflow lives is read once, when the watch starts. When that read fails (the `profile`
// call, src/main/workflow/folder.ts: no node, a broken registry, a timeout), nothing is watched:
// the model carries the reason, and the layout is asked again after 10 s, 30 s, 60 s and then every
// 5 minutes (`layoutRetryMs`) until it answers; then the watch starts and the Project is read,
// without a restart (worfy-harness ticket 37). When the failure points at the environment (no
// node), each retry first takes the login shell environment again (src/main/harness/script-env.ts),
// so node added by an rc file is found; otherwise only when the held one is the capture's fallback.
// First run's "Check again" captures the login shell again itself and then asks every failed layout
// at once (`WorkflowHub.retryFailedLayouts`), with the environment it just took: no second shell.
// That ask takes the place of the pending retry; the back-off keeps its step.
// Reads never overlap: a change during a read leads to exactly one more read after it.
//
// A Tickets root that is not a folder — not there at the start (a Project before its first Epic,
// a Workflow folder removed or on a disk not mounted), or removed later — is looked for every
// TICKETS_ROOT_RETRY_MS (worfy-harness ticket 41). Once it is a folder again, its watch is made
// anew and the Project is read. chokidar alone does not cover it: see `ticketsIgnored`. While the
// root is a folder there are no such looks. A root removed and made again before chokidar saw it
// gone is another folder at the same path: each read compares it with the one the watch holds and
// makes the watch anew when they differ (`checkRootReplaced`). This is the chokidar path's rule;
// on Windows link-safe-watch.ts follows a root that comes and goes itself.
//
// A Project folder that is not there at the start (a disk not mounted yet) fails the layout, and the
// retries above find it when it comes (profile.ts, `NO_FOLDER`). Once the layout is known, each read
// looks at the folder and at the git folder its refs are watched in (`checkFolder`, worfy-polish ticket
// 312). While one of them is gone, it is looked for as often as a missing Tickets root; when both are
// there again, the watch of the refs is made anew — chokidar does not wait for a folder whose parents
// are gone — and the Project is read. A folder that comes back piece by piece (a copy) may be there
// before git knows its repository: a repository that was watched is then asked for with a growing pause
// (`retryRefs`), and the Project is read again once git names it.
// A Workflow folder that is gone is looked for with them. Each find is told to whoever else reads those folders
// (`onProjectFolder`): the documents, HANDOFF.md and the ADRs, look for no folder of their own (worfy-polish ticket 322).
// A folder moved as a whole sends no event, so nothing would be read: the hub has the
// Project folder itself looked at once a minute (`followFolder`, PROJECT_FOLDER_LOOK_MS; worfy-polish ticket 580). When it
// went, came back or is another one now, the Project is read, and what is said above goes on from that read.
//
// The Profile may change while the Project is watched: `worktree.base`, `workflow.finish`, `tickets.root` (worfy-polish
// ticket 517). Its file is looked at every PROFILE_LOOK_MS (`followProfile`), by its stat and with no handle kept: Windows
// renames no folder a watch holds one in, and the Harness renames the Profile folder. A file that changed has the layout
// asked again, and one that says something else ends this watch: the hub starts another for the same subscribers
// (`WorkflowHub`, `profileChanged`). A Profile that is gone or does not answer, half written say, changes nothing: the one
// before it holds.
//
// On Windows the Tickets root is not watched by chokidar (worfy-windows ticket 20): chokidar calls
// realpath and stat on every link in a folder it watches, and a link to a share in a checked-out
// repository would make the system contact that host when the Project is opened. There
// link-safe-watch.ts watches it, and reads each link before anything follows it.
//
// On a Mac neither the Tickets root nor the git refs are watched by chokidar (worfy-polish ticket 590): it holds one
// fs.watch per file, and the disk of such a file pulled out ends the whole process. folder-watch.ts watches folders
// there, and what this file says of chokidar's watch of the Tickets root — a root gone, or another one — holds for it.
// The system may lose an event of such a watch, so the look once a minute also looks for a change that none told of
// (`lookForMissed`).
//
// The git refs are watched by chokidar on every other system. On Windows a folder it watches that is
// removed — `.git\worktrees` after `git worktree remove` of the last worktree, or the whole
// repository — keeps its handle and sends events without end that name the folder by its full path
// (worfy-windows ticket 37; the rule is watch-gone.ts's). The first such name closes the watch of
// the branches and makes it anew on the same paths.
import { realpath, stat } from 'node:fs/promises'
import * as nativePath from 'node:path'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { watch, type FSWatcher } from 'chokidar'
import { diffModels, onlyTextChanged, type WorkflowDelta, type WorkflowModel } from '../../shared/workflow/types'
import type { HarnessScriptEnvRequest, HarnessScriptEnvSource } from '../harness/script-env'
import { LinkSafeWatch, type WatchFs } from '../link-safe-watch'
import { closeForGood } from '../chokidar-close'
import { namesTheFolder } from '../watch-gone'
import type { LinkFs, PathRules } from '../remote-links'
import { failedLayout, readProjectLayout, type ProjectLayout } from './folder'
import { FolderWatch, refsFolderWatch, ticketsFolderWatch } from './folder-watch'
import { FetchSchedule, NoRemoteBranch, type FetchRunner } from './fetch'
import { FETCH_STALE_AFTER_MS, forgetPlace, mainRefMoved, resolveSource, runGit, sourceKey, sourceView, type WorkflowSource } from './main-ref'
import {
  applyBranches,
  epicStatusRunner,
  failedCheckout,
  readBranches,
  readCheckout,
  ticketWorktrees,
  worktreeListError,
  type BranchCache,
  type CheckoutModel,
  type EpicStatusRunner,
  type GitRunner,
} from './reader'

/** Whether a Project is watched by its folders alone (folder-watch.ts). */
const MAC = process.platform === 'darwin'

/** The time between two looks for a Tickets root that is not a folder. */
export const TICKETS_ROOT_RETRY_MS = 2000

/** The waits before each retry of a failed layout: 10 s, 30 s, 60 s, then every 5 minutes. */
export const LAYOUT_RETRY_MS: readonly number[] = Object.freeze([10_000, 30_000, 60_000, 300_000])

/** The time between two looks at the file of the Profile. */
export const PROFILE_LOOK_MS = 2000

/** The time between two looks at the Project folder itself. */
export const PROJECT_FOLDER_LOOK_MS = 60_000

/** How much older than the ask of the Profile its file may say it is and still have been written after it: the clock of a file system is coarser than ours. */
const FILE_CLOCK_MS = 100

/** The branches of origin a watch keeps fetched: the one it reads, and the one the Profile names while there is none here (MainRef.fetchToo). */
interface FetchTarget {
  branch: string
  too?: string
}

export interface WatchOptions {
  root: string
  claudeHome: string
  /**
   * The environment `epic-status`, `profile` and `ticket` run with: the login shell's
   * (src/main/harness/script-env.ts), never worfy's own, whose PATH from Finder has no node.
   */
  env: HarnessScriptEnvSource
  /** Quiet period after the last file event before a read (default 300 ms). */
  debounceMs?: number
  /**
   * Longest wait after the first file event of a series before a read, however often events keep
   * coming (default 1000 ms). Measured on another project of the owner (682 Tickets): one checkout `epic-status --json`
   * takes about 0.8 s, so a stream of saves shows its first change within about 1.8 s. While the
   * stream lasts, a read starts about once a second; reads never overlap.
   */
  maxWaitMs?: number
  /**
   * Called with what changed after every read that changed something; `textOnly` when only the text
   * of Ticket files did (onlyTextChanged).
   */
  onChange: (delta: WorkflowDelta, textOnly: boolean) => void
  /** Replaces the real script, for tests. */
  run?: EpicStatusRunner
  /** Runs git for the list of worktrees (ticketWorktrees); tests replace it. */
  git?: GitRunner
  /**
   * Where the workflow lives; read from the Harness (src/main/workflow/folder.ts) by default, with
   * `env(request)`. Tests that replace it get the request too.
   */
  layout?: (root: string, request?: HarnessScriptEnvRequest) => Promise<ProjectLayout>
  /**
   * How long after a failed read of the layout it is asked again: one wait, or one per retry with
   * the last repeated (LAYOUT_RETRY_MS by default).
   */
  layoutRetryMs?: number | readonly number[]
  /** How long a branch whose read failed waits before it is read again, one wait per failure in a row (BRANCH_RETRY_MS by default). */
  branchRetryMs?: readonly number[]
  /**
   * How the Tickets root is watched: 'links-read-first' (link-safe-watch.ts) on Windows, 'folders' (folder-watch.ts) on a
   * Mac, 'chokidar' elsewhere. Tests name one to run it on any system.
   */
  ticketsWatch?: 'links-read-first' | 'folders' | 'chokidar'
  /** How the git refs are watched: 'folders' (folder-watch.ts) on a Mac, 'chokidar' elsewhere. */
  refsWatch?: 'folders' | 'chokidar'
  /**
   * Whether a name in an event of the branches watch is a full path, which says the watched folder
   * is gone; this system's rule by default. Tests give path.win32's to run the Windows case anywhere.
   */
  isAbsolute?: (name: string) => boolean
  /** Called once, when the Profile says something else than this watch was started with; not given, its file is not looked at. */
  onProfileChange?: () => void
  /** The time between two looks at the file of the Profile (default PROFILE_LOOK_MS). */
  profileLookMs?: number
  /** The time between two looks at the Project folder itself (`followFolder`); not given, there are none. The hub gives PROJECT_FOLDER_LOOK_MS. */
  folderLookMs?: number
  /** What the first read that has the folders of the Project says of them (`projectFolderFound`); 'there' by default. */
  folderFound?: FolderFound
  /** The time between two looks for a Tickets root that is not a folder (default TICKETS_ROOT_RETRY_MS). */
  ticketsRootRetryMs?: number
  /** Whether the Tickets root is a folder now; replaced in tests. */
  ticketsRootThere?: (ticketsRoot: string) => Promise<boolean>
  /**
   * Makes the chokidar watch of the Tickets root; replaced in tests by one that reports nothing,
   * as when the system's notification about the root is lost.
   */
  watchTicketsRoot?: (ticketsRoot: string, ignored: ReturnType<typeof ticketsIgnored>) => FSWatcher
  /**
   * Whether the main branch is fetched at all: only while a window shows the Project (WorkflowHub, a subscriber with
   * `window`); false by default. `setFetching` changes it. Projects only Autopilot or the notices follow read what the
   * last fetch brought, and a terminal's fetch.
   */
  fetching?: boolean
  /**
   * The fetch of the main branch; none when not given. The app's hub passes the real one (fetch.ts gitFetch,
   * src/main/ipc/workflow.ts); a test passes one only when it tests the fetch, against a repository on the disk.
   */
  fetch?: FetchRunner
  /** How often the main branch is fetched (FETCH_EVERY_MS by default). */
  fetchEveryMs?: number
  /** The least time between two fetches a window's focus asks for (FETCH_FOCUS_MIN_MS by default). */
  fetchFocusMinMs?: number
  /** How long fetch may fail before the model says the list may be old (FETCH_STALE_AFTER_MS by default). */
  fetchStaleAfterMs?: number
}

/**
 * What the watch of a Tickets root skips: everything `epic-status` does not read, and the Code stories
 * worfy reads itself (worfy-code-stories ticket 08). `epic-status` reads the Epic folders right under
 * the root, their `spec.md` and `map.md`, and `issues/*.md`; the stories are the Epic's `story.md`
 * and `stories/*.md` (harness/bin/TICKETS.md, "Code story"). The rest of a
 * Tickets root can be anything — evidence, logs, a Python `.venv`, `node_modules` or links to one —
 * and chokidar holds one open file per file it watches: an Arbor `.scratch` with links to
 * `node_modules` reached 30 000 of them, and worfy hung at start on EMFILE.
 *
 * This function alone bounds the walk; the watch has no `depth` option. When the Tickets root does
 * not exist at the start (a new Project before its first Epic), chokidar watches the parent folder
 * and counts `depth` from there, so a limit that fits an existing root would cut off `issues` of a
 * root made later. For the same reason a path outside the root is never skipped: chokidar asks about
 * the parent folder too. Outside means `..` or `../…`; a folder inside the root named `..x` is an
 * Epic like any other.
 *
 * What chokidar 5 does for a root that is not there, and what it does not (worfy-harness ticket 41,
 * measured on macOS): it watches the parent folder, without listing it, and waits there for an entry
 * of the root's name. So the root made later is seen only through one notification of that folder;
 * when the notification is lost, nothing is read until something else changes right in the parent.
 * When the parent is not there either, it goes up one level but still waits for the root's own
 * name, now in the wrong folder: a Workflow folder made later together with its `.scratch` is never
 * seen. A root that is removed is not waited for at all: a root made again under the same name, or
 * replaced before the next read, is not watched. The watcher covers all of these by looking for
 * the root itself while it is not a folder, and by making the watch anew once the root is removed
 * (WorkflowWatcher, `awaitTicketsRoot`).
 *
 * `spec.md`, `map.md`, `issues`, `story.md` and `stories` are compared without regard to case: on a disk that ignores
 * case (the default on macOS and Windows) `epic-status` finds `Issues/` or `Spec.md` as well. On a disk
 * that keeps case apart this watches a few files more than needed; a save of one costs a read that
 * changes nothing. The `.md` ending of a Ticket is compared as written, as the glob of `epic-status`
 * compares it: it does not read `01-a.MD` on any disk.
 *
 * Right under the root only a folder is an Epic. A name alone does not say what a path is, so a
 * file there is skipped when the caller says it is one: chokidar asks about each path twice, the
 * second time with its stats. Without them the path is kept, as a folder would be.
 */
export function ticketsIgnored(
  ticketsRoot: string,
  paths: Pick<PathRules, 'relative' | 'isAbsolute' | 'sep'> = nativePath,
): (path: string, stats?: { isFile: () => boolean }) => boolean {
  return (path, stats) => {
    const rel = paths.relative(ticketsRoot, path)
    if (rel === '' || rel === '..' || rel.startsWith(`..${paths.sep}`) || paths.isAbsolute(rel)) return false
    const [, inEpic, inIssues, ...deeper] = rel.split(paths.sep)
    if (inEpic === undefined) return typeof stats?.isFile === 'function' && stats.isFile()
    const name = inEpic.toLowerCase()
    if (inIssues === undefined) return name !== 'spec.md' && name !== 'map.md' && name !== 'story.md' && name !== 'issues' && name !== 'stories'
    return (name !== 'issues' && name !== 'stories') || !inIssues.endsWith('.md') || deeper.length > 0
  }
}

/** A watch of a part of the Project: chokidar's, or on a Mac that of its folders. */
type PartWatch = FSWatcher | FolderWatch

const endWatch = (watcher: PartWatch): Promise<void> => (watcher instanceof FolderWatch ? watcher.end() : closeForGood(watcher))

export interface TicketsWatchOptions {
  ticketsRoot: string
  /** The folders the paths may lead into though they lie on a share: the Project root, as written and as a real path. */
  allowed: readonly string[]
  onChange: () => void
  onError: (error: unknown) => void
  /** The path rules of the platform; path.win32 in tests on any system. */
  paths?: PathRules
  links?: LinkFs
  fs?: WatchFs
  scanDelayMs?: number
}

/**
 * The watch of a Tickets root that reads every link before anything follows it (link-safe-watch.ts).
 * It cares about what `ticketsIgnored` does not skip: links are looked for in the root, in the
 * Epic folders and in their `issues` and `stories`, and a change is reported for the same paths.
 */
export function ticketsWatch(options: TicketsWatchOptions): LinkSafeWatch {
  const paths = options.paths ?? nativePath
  const ignored = ticketsIgnored(options.ticketsRoot, paths)
  const cares = (path: string): boolean => !ignored(path)
  return new LinkSafeWatch({
    root: options.ticketsRoot,
    allowed: [...options.allowed, options.ticketsRoot],
    paths,
    links: options.links,
    fs: options.fs,
    enter: cares,
    wanted: cares,
    onChange: () => options.onChange(),
    onError: options.onError,
    scanDelayMs: options.scanDelayMs,
  })
}

/** Git was ended before it answered (runGit gives it a minute). */
const NO_ANSWER = Symbol('git gave no answer')

/**
 * The git folder of the repository `root` is in, shared by its worktrees; null when git answers that there is none,
 * undefined when git did not start: `root` is not there, or there is no git (a string code is the system's, an exit
 * code is a number).
 */
function gitCommonDir(root: string): Promise<string | null | undefined | typeof NO_ANSWER> {
  return runGit(root, ['rev-parse', '--git-common-dir']).then(
    (stdout) => resolve(root, stdout.trim()),
    (error: unknown) => {
      const { code } = error as { code?: unknown }
      return typeof code === 'string' ? undefined : typeof code === 'number' ? null : NO_ANSWER
    },
  )
}

/**
 * Which folder is at `path` now: device, inode and birth time, or null when it is not a folder or
 * cannot be looked at. A folder removed and made again at the same path gets another one; the
 * birth time tells them apart where the system gives the inode number of the removed folder again.
 * Read as bigints: an inode number can have 64 bits (an NTFS file id puts its sequence number above
 * a 48-bit record number) and a number keeps 53, so two folders made one after the other could read
 * as one (worfy-polish 47, the same rounding as in src/main/images/protocol.ts).
 */
function folderIdentity(path: string): Promise<string | null> {
  return stat(path, { bigint: true }).then(
    (stats) => (stats.isDirectory() ? `${stats.dev}:${stats.ino}:${stats.birthtimeNs}` : null),
    () => null,
  )
}

/** What tells one content of the file at `path` from the next, and when it last changed; null when it is no file or cannot be looked at. */
function fileState(path: string): Promise<{ key: string; changedAt: number } | null> {
  return stat(path, { bigint: true }).then(
    (stats) => (stats.isFile() ? { key: `${stats.ino}:${stats.size}:${stats.mtimeNs}:${stats.ctimeNs}`, changedAt: Number(stats.ctimeMs) } : null),
    () => null,
  )
}

/**
 * Calls `fire` once `quietMs` pass without a new `trigger`, but no later than `maxWaitMs` after the
 * first `trigger` of a series. Without the cap, events closer together than `quietMs` would put
 * the call off for as long as they keep coming. Timers are the global ones, so fake timers in
 * tests drive it.
 */
export class Debounce {
  private quiet: ReturnType<typeof setTimeout> | null = null
  private deadline: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly quietMs: number,
    private readonly maxWaitMs: number,
    private readonly fire: () => void,
  ) {}

  /** Whether a call is scheduled. */
  get scheduled(): boolean {
    return this.quiet !== null
  }

  trigger(): void {
    if (this.quiet) clearTimeout(this.quiet)
    this.quiet = setTimeout(() => this.flush(), this.quietMs)
    this.deadline ??= setTimeout(() => this.flush(), this.maxWaitMs)
  }

  /** Drops the scheduled call, if any. */
  cancel(): void {
    if (this.quiet) clearTimeout(this.quiet)
    if (this.deadline) clearTimeout(this.deadline)
    this.quiet = null
    this.deadline = null
  }

  private flush(): void {
    this.cancel()
    this.fire()
  }
}

/**
 * How a watcher found the folders of its Project: 'there' at its start, or 'back' — they were gone, the Harness had
 * not said where the workflow lives until now, or the Profile changed — so what was read of them, and of their place, before is out of date.
 */
export type FolderFound = 'there' | 'back'

const folderListeners = new Set<(root: string, found: FolderFound) => void>()

/** Says that a read found the Project folder at `root` and its Workflow folder there. */
export function projectFolderFound(root: string, found: FolderFound): void {
  for (const listener of [...folderListeners]) {
    try {
      listener(root, found)
    } catch (error) {
      console.error('[workflow] a listener of the Project folder failed', error)
    }
  }
}

/** Calls `listener` with the root of each Project whose folders a watcher finds; the answer stops it. */
export function onProjectFolder(listener: (root: string, found: FolderFound) => void): () => void {
  folderListeners.add(listener)
  return () => folderListeners.delete(listener)
}

/** Watches one Project. Create with `WorkflowWatcher.start`, stop with `close`. */
export class WorkflowWatcher {
  private model: WorkflowModel | null = null
  private checkout: CheckoutModel | null = null
  private branches: BranchCache = new Map()
  private readonly watchers: PartWatch[] = []
  /** The watch of the Tickets root on Windows. */
  private tickets: LinkSafeWatch | null = null
  /** The watch of the Tickets root elsewhere, also held in `watchers`. */
  private ticketsWatcher: PartWatch | null = null
  /** The timer of the next look for a Tickets root that is not a folder. */
  private rootLook: NodeJS.Timeout | null = null
  /** Set while the looks for the Tickets root go on: a timer or a look running. */
  private awaitingRoot = false
  /** The watch of the Tickets root being made anew (`rewatchTickets`); one at a time. */
  private rewatching: Promise<void> | null = null
  /** Whether this watcher looks after a Tickets root that goes or is replaced (link-safe-watch.ts on Windows does it itself). */
  private looksAfterRoot = false
  /**
   * Resolves the wait of `watch` for the first watch of the Tickets root. A watch made anew before
   * it was ready takes it over: chokidar's close removes the 'ready' listener, and the start would
   * otherwise wait for good. Calling it again does nothing.
   */
  private ticketsFirstReady: () => void = () => undefined
  /** Watches made anew in a row because chokidar did not hold a root that is a folder. */
  private unheldRemakes = 0
  /**
   * Which folder the watch of the Tickets root holds (`folderIdentity`), taken as the
   * watch is made; null while it is not known (no watch, the root not a folder then).
   */
  private ticketsRootId: string | null = null
  /** The git folder whose refs are watched, and which folder it was as its watch was made; null when none is watched. */
  private refs: { common: string; id: string | null } | null = null
  /** The watch of the refs, also held in `watchers`. */
  private refsWatcher: PartWatch | null = null
  /** The watch of the refs being made anew (`rewatchRefs`); one at a time. */
  private rewatchingRefs: Promise<void> | null = null
  /** The timer of the next look for a Project folder that is gone, and whether those looks go on. */
  private folderLook: NodeJS.Timeout | null = null
  private awaitingFolder = false
  /** The timer of the next look at the Project folder itself (`followFolder`). */
  private folderTimer: NodeJS.Timeout | null = null
  /** The stamps of a watch of folders at the last read of what it watches; none while they are being taken (`noteStamps`). */
  private readonly stampsRead = new WeakMap<FolderWatch, string>()
  /** What the next read that has the folders says of them (`projectFolderFound`); null once it is said. */
  private folderFound: FolderFound | null
  /** Whether the refs of the Project were watched before, or git was too slow to say: it is asked again, also while git says there is no repository. */
  private refsKnown = false
  /** The timer of the next ask for the git folder of such a Project, and the asks so far, for the pause before the next. */
  private refsRetry: NodeJS.Timeout | null = null
  private refsRetries = 0
  /** Whether a failed look at the Tickets root other than "not there" has been logged. */
  private rootErrorSaid = false
  private readonly debounce: Debounce
  private layout: ProjectLayout | null = null
  /** When the layout was asked last. */
  private layoutAskedAt = 0
  /** The timer of the next look at the file of the Profile, and the look that runs (`followProfile`). */
  private profileTimer: NodeJS.Timeout | null = null
  private profileLook: Promise<void> | null = null
  /** Set when the failed layout is to be asked again before the next read. */
  private layoutStale = false
  /**
   * How that ask takes the environment, when it is not the retry timer's choice: a plain request
   * after "Check again", which has just captured the login shell (`retryFailedLayout`).
   */
  private layoutRequest: HarnessScriptEnvRequest | null = null
  private retry: NodeJS.Timeout | null = null
  /** The timer of the next read of a branch whose read failed (`retryBranches`). */
  private branchRetry: NodeJS.Timeout | null = null
  /** Retries of the failed layout so far, for the wait before the next one. */
  private retries = 0
  /** Resolves when `close` is called: a watch waiting for chokidar's `ready` stops waiting. */
  private readonly closing: Promise<void>
  private markClosed: () => void = () => undefined
  private dirtyCheckout = false
  private dirtyBranches = false
  /** Where the checkout held was read from (main-ref.ts): its commit is the key of that read. */
  private source: WorkflowSource | null = null
  /** The periodic fetch of the main branch, once a read found one to fetch (fetch.ts). */
  private fetcher: FetchSchedule | null = null
  /** The branches `fetcher` fetches. */
  private fetched: FetchTarget | null = null
  /** What the last read found to fetch, whether or not it is fetched now (`fetching`). */
  private wantedFetch: FetchTarget | null = null
  /** Whether the main branch is fetched (WatchOptions.fetching, setFetching). */
  private fetching: boolean
  private running: Promise<void> | null = null
  private pending = false
  private starting = true
  private closed = false

  private constructor(private readonly options: WatchOptions & { root: string; run: EpicStatusRunner }) {
    this.debounce = new Debounce(options.debounceMs ?? 300, options.maxWaitMs ?? 1000, () => this.request())
    this.fetching = options.fetching ?? false
    this.folderFound = options.folderFound ?? 'there'
    this.closing = new Promise((done) => {
      this.markClosed = done
    })
  }

  /**
   * Starts watching, then reads the Project. The watchers are ready before the first read begins,
   * so a change made while it runs is seen and read again; `start` resolves once no read is left
   * running, and `current` then already holds such a change. No `onChange` is sent before that.
   */
  static async start(options: WatchOptions): Promise<WorkflowWatcher> {
    const root = resolve(options.root)
    const run = options.run ?? epicStatusRunner(options.claudeHome, options.env)
    const watcher = new WorkflowWatcher({ ...options, root, run })
    try {
      watcher.followFolder()
      watcher.layout = await watcher.readLayout()
      // A failed layout names no Tickets root to watch: the reads ask it again (readOnce).
      if (!watcher.layout.failed) await watcher.watch()
      watcher.dirtyCheckout = true
      watcher.dirtyBranches = true
      watcher.request()
      while (watcher.running) await watcher.running
      if (!watcher.model) throw new Error(`workflow: the first read of ${root} failed`)
    } catch (error) {
      await watcher.close()
      throw error
    }
    watcher.starting = false
    return watcher
  }

  /** The latest model. */
  get current(): WorkflowModel {
    if (!this.model) throw new Error('workflow: the watcher has not read the Project yet')
    return this.model
  }

  /** Resolves once no read is running or scheduled; for tests and shutdown. */
  async idle(): Promise<void> {
    while (this.running || this.debounce.scheduled || this.rewatching || this.rewatchingRefs) {
      if (this.rewatching) await this.rewatching
      else if (this.rewatchingRefs) await this.rewatchingRefs
      else if (this.running) await this.running
      else await new Promise((done) => setTimeout(done, 10))
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.markClosed()
    this.debounce.cancel()
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    if (this.branchRetry) clearTimeout(this.branchRetry)
    this.branchRetry = null
    if (this.rootLook) clearTimeout(this.rootLook)
    this.rootLook = null
    if (this.folderLook) clearTimeout(this.folderLook)
    this.folderLook = null
    if (this.folderTimer) clearTimeout(this.folderTimer)
    this.folderTimer = null
    this.stopRefsRetry()
    if (this.profileTimer) clearTimeout(this.profileTimer)
    this.profileTimer = null
    await Promise.all([this.unwatch(), this.stopFetch(), this.profileLook])
    if (this.running) await this.running
    // A read that ran may have started the fetch after the stop above.
    await this.stopFetch()
    // A watch of the Tickets root being made anew adds nothing after the close, but its close of
    // the previous one is waited for. The same for the watch of the refs.
    if (this.rewatching) await this.rewatching
    if (this.rewatchingRefs) await this.rewatchingRefs
    // A read that got the layout again may have started the watch while it ran.
    await this.unwatch()
  }

  /**
   * A window of the app got the focus: the main branch is fetched now, unless a fetch runs or began less than 30 s
   * ago (fetch.ts). Does nothing while nothing is fetched (Silent mode, a local main branch, outside git).
   */
  focus(): void {
    if (!this.closed) this.fetcher?.focus()
  }

  /**
   * Starts or stops the fetch of the main branch: on while a window shows the Project (WorkflowHub). Stopped, the
   * list keeps the commit last fetched, and a fetch from a terminal still moves it.
   */
  setFetching(on: boolean): void {
    if (this.closed || on === this.fetching) return
    this.fetching = on
    this.followFetch(this.wantedFetch)
  }

  /** Starts the fetch of `wanted` while fetching is on, or moves it to another branch; one schedule at a time. */
  private followFetch(wanted: FetchTarget | null): void {
    this.wantedFetch = wanted
    const run = this.options.fetch
    const target = this.fetching && run !== undefined ? wanted : null
    if (this.closed || (target?.branch === this.fetched?.branch && target?.too === this.fetched?.too)) return
    void this.stopFetch()
    this.fetched = target
    if (target === null || run === undefined) return
    const root = this.options.root
    const fetcher = new FetchSchedule({
      fetch: async (signal) => {
        const failed = await run(root, target.branch, signal).then(() => null, (error: unknown) => ({ error }))
        // One after the other, for both write the refs of origin. The server may have no such branch, which is no failure of
        // the fetch: the status is that of the branch read. After a failure of that one no second is asked, which would hold the
        // notice back up to its own timeout, but where the server did answer that the branch read is gone: its default
        // branch may have been renamed to the one the Profile names.
        if (target.too !== undefined && !signal.aborted && (failed === null || failed.error instanceof NoRemoteBranch)) await run(root, target.too, signal).catch(() => undefined)
        if (failed !== null) throw failed.error
      },
      // A fetch that worked moved refs/remotes/origin/<main>, which the watch of the refs sees too; a read here also
      // covers a missed event, and carries a failure that went on too long to the model.
      onDone: () => this.schedule('branches'),
      ...(this.options.fetchEveryMs === undefined ? {} : { everyMs: this.options.fetchEveryMs }),
      ...(this.options.fetchFocusMinMs === undefined ? {} : { focusMinMs: this.options.fetchFocusMinMs }),
    })
    this.fetcher = fetcher
    fetcher.start()
  }

  private async stopFetch(): Promise<void> {
    const fetcher = this.fetcher
    this.fetcher = null
    this.fetched = null
    await fetcher?.close()
  }

  private async unwatch(): Promise<void> {
    const tickets = this.tickets
    this.tickets = null
    this.ticketsWatcher = null
    // The look of the Tickets root that was running ends first: after the close it asks nothing more.
    await Promise.all([tickets?.close(), ...this.watchers.splice(0).map(endWatch)])
  }

  /**
   * Asks the failed layout again now, not at the retry timer: the caller has just captured the login
   * shell again (First run's "Check again", `WorkflowHub.retryFailedLayouts`), so this ask takes the
   * environment held now and starts no shell of its own. Any failed layout is asked, not only one
   * that points at the environment: an old node on the captured PATH exits with 1, and the user
   * who put a new one first presses "Check again" for it. The pending timer is dropped, as this ask
   * takes its place, but the back-off keeps its step: a failure after this waits for the step after
   * the dropped one. Every show of Settings -> Health runs the checks, so a reset would ask a
   * Project that does not recover four times in the next 100 s after each show. Returns false, and
   * does nothing, when the layout has not failed or the watcher is closed.
   */
  retryFailedLayout(): boolean {
    if (this.closed || !this.layout?.failed) return false
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    this.layoutStale = true
    this.layoutRequest = {}
    this.request()
    return true
  }

  /** Reads the layout; after a failure, `fresh` says when the environment is to be captured again. */
  private readLayout(request?: HarnessScriptEnvRequest, log?: (message: string) => void): Promise<ProjectLayout> {
    const { options } = this
    this.layoutAskedAt = Date.now()
    if (options.layout) return options.layout(options.root, request)
    return (async () => readProjectLayout({ root: options.root, claudeHome: options.claudeHome, env: await options.env(request), log }))()
  }

  /** The wait before retry `n` (from 0) of a layout that failed. */
  private layoutWait(n: number): number {
    const waits = this.options.layoutRetryMs ?? LAYOUT_RETRY_MS
    return typeof waits === 'number' ? waits : (waits[Math.min(n, waits.length - 1)] ?? LAYOUT_RETRY_MS[0]!)
  }

  /**
   * Looks at the file of the Profile every `profileLookMs`, the first time at once, and asks the layout again when it
   * changed since the layout held was asked. Another layout is told (`onProfileChange`) and ends the looks. The same one, after a
   * change of a field this watch does not read, is not. A Profile that is gone or does not answer keeps the one before it: its file is asked
   * again once it changes, or after the waits of a failed layout.
   */
  private followProfile(): void {
    const { onProfileChange, profileLookMs = PROFILE_LOOK_MS } = this.options
    const layout = this.layout
    const path = layout?.profileFile
    if (path === undefined || onProfileChange === undefined || this.closed) return
    const askedAt = this.layoutAskedAt
    /** The file the layout held was read from; null until the first look tells. */
    let read: string | null = null
    let refused: { key: string; times: number; until: number } | null = null
    /** Whether the looks go on. */
    const look = async (): Promise<boolean> => {
      const file = await fileState(path)
      if (this.closed) return false
      if (file === null) return true
      // Written between that ask and this look, it may be another one.
      if (read === null && file.changedAt < askedAt - FILE_CLOCK_MS) read = file.key
      if (file.key === read || (refused?.key === file.key && Date.now() < refused.until)) return true
      const next = await this.readLayout(undefined, () => undefined).catch((error: unknown) => failedLayout(this.options.root, error instanceof Error ? error.message : String(error)))
      if (this.closed) return false
      if (next.failed || next.profileFile === undefined) {
        const times = refused?.key === file.key ? refused.times + 1 : 0
        if (times === 0) console.warn(`[workflow] ${this.options.root}: the changed Profile does not answer, so the one before it holds: ${next.reason ?? 'no reason given'}`)
        refused = { key: file.key, times, until: Date.now() + this.layoutWait(times) }
        return true
      }
      read = file.key
      if (isDeepStrictEqual(next, layout)) return true
      onProfileChange()
      return false
    }
    const run = (): void => {
      this.profileLook = look().then((goesOn) => {
        this.profileLook = null
        if (!goesOn || this.closed) return
        this.profileTimer = setTimeout(run, profileLookMs)
        this.profileTimer.unref?.()
      })
    }
    run()
  }

  /**
   * Looks at the Project folder, and in Silent mode at its Workflow folder, every `folderLookMs`, the first time at once, to
   * know which folder it is. When one went, came back or is another one, the Project is read, and that read finds what is to be watched anew (`checkFolder`,
   * `awaitTicketsRoot`, `checkRootReplaced`); a layout that failed is asked again once the folder came. The same look finds
   * a change no event told of (`lookForMissed`). One look at a time: on a network disk it may take long.
   */
  private followFolder(): void {
    const { root, folderLookMs } = this.options
    if (folderLookMs === undefined) return
    const look = async (before: ReadonlyMap<string, string | null>): Promise<void> => {
      const places = [...new Set([root, this.layout?.workflowFolder ?? root])]
      const [found] = await Promise.all([Promise.all(places.map(async (path) => [path, await folderIdentity(path)] as const)), this.lookForMissed()])
      const now = new Map(found)
      if (this.closed) return
      // The Workflow folder is known only since the layout is: one that is gone at its first look went since the read.
      const changed = (path: string): boolean => (before.has(path) ? before.get(path) !== now.get(path) : before.size > 0 && now.get(path) === null)
      // Without a layout yet, the first read is still to come.
      if (this.layout !== null && places.some(changed)) {
        if (!this.layout.failed) {
          // The branches too: what is read from a commit is not read again for a change of the folder alone.
          this.schedule('checkout')
          this.schedule('branches')
        } else if (now.get(root) !== null) this.retryFailedLayout()
      }
      this.folderTimer = setTimeout(() => void look(now), folderLookMs)
      this.folderTimer.unref?.()
    }
    void look(new Map())
  }

  /**
   * Before a read of what `watcher` watches: takes its stamps, for `lookForMissed` to compare with. Only a watch of folders
   * has them, and only a watcher that looks needs them.
   */
  private async noteStamps(watcher: PartWatch | null): Promise<void> {
    if (!(watcher instanceof FolderWatch) || this.options.folderLookMs === undefined) return
    this.stampsRead.delete(watcher)
    this.stampsRead.set(watcher, await watcher.stamps())
  }

  /** Reads what changed since its last read with no event: libuv loses those of a moment (folder-watch.ts). */
  private async lookForMissed(): Promise<void> {
    for (const what of ['checkout', 'branches'] as const) {
      const watcher = what === 'checkout' ? this.ticketsWatcher : this.refsWatcher
      const read = watcher instanceof FolderWatch ? this.stampsRead.get(watcher) : undefined
      if (!(watcher instanceof FolderWatch) || read === undefined) continue
      const now = await watcher.stamps()
      // A read that began meanwhile, or is asked for already, has it or will.
      const asked = what === 'checkout' ? this.dirtyCheckout : this.dirtyBranches
      if (now !== read && !asked && this.stampsRead.get(watcher) === read) this.schedule(what)
    }
  }

  /** Asks the failed layout again after the next wait of `layoutRetryMs`, with a read; one timer at a time. */
  private retryLayout(): void {
    if (this.retry || this.closed) return
    const wait = this.layoutWait(this.retries)
    this.retries += 1
    this.retry = setTimeout(() => {
      this.retry = null
      if (this.closed) return
      this.layoutStale = true
      this.dirtyCheckout = true
      this.request()
    }, wait)
    this.retry.unref?.()
  }

  /** Reads the branches again when the earliest wait of a failed branch read is over; one timer, set anew after each read. */
  private retryBranches(): void {
    if (this.branchRetry) clearTimeout(this.branchRetry)
    this.branchRetry = null
    const due = Math.min(...[...this.branches.values()].map((snapshot) => snapshot.retry?.at ?? Infinity))
    if (this.closed || due === Infinity) return
    this.branchRetry = setTimeout(() => {
      this.branchRetry = null
      this.schedule('branches')
    }, Math.max(0, due - Date.now()))
    this.branchRetry.unref?.()
  }

  private async watch(): Promise<void> {
    const { root } = this.options
    const layout = this.layout!
    this.followProfile()
    // `ready` is awaited through a promise made right away: it may fire while git answers below.
    const ready: Promise<void>[] = []
    const how = this.options.ticketsWatch ?? (sep === '\\' ? 'links-read-first' : MAC ? 'folders' : 'chokidar')
    if (how === 'links-read-first') {
      // The Project root is the user's own folder, also when it is a link to a share of theirs.
      const real = await realpath(root).catch(() => null)
      const tickets = ticketsWatch({
        ticketsRoot: layout.ticketsRoot,
        allowed: real === null ? [root] : [root, real],
        onChange: () => this.schedule('checkout'),
        onError: (error) => console.error('[workflow] checkout watch error', error),
      })
      this.tickets = tickets
      ready.push(
        tickets.start().then((state) => {
          if (state === 'refused') console.error(`[workflow] the Tickets root ${layout.ticketsRoot} leads off this machine, or cannot be checked: it is not watched`)
        }),
      )
    } else {
      this.looksAfterRoot = true
      ready.push(
        new Promise<void>((done) => {
          this.ticketsFirstReady = done
          this.watchTickets(layout.ticketsRoot, done)
        }),
      )
    }

    const refs = layout.mode === 'silent' ? Promise.resolve() : this.refsReady()
    ready.push(refs)
    // chokidar's close removes the 'ready' listener, so a watch closed before it was ready never
    // gets the event: close() would then wait for this read for good.
    await Promise.race([Promise.all(ready), this.closing])
    // Ends on a close too, once git has answered.
    await refs
  }

  /**
   * Watches the refs (`watchRefs`) and resolves once that watch is ready or the watcher closes, and never while git
   * still runs in the Project folder: Windows neither removes nor renames a folder a process works in.
   */
  private async refsReady(): Promise<void> {
    let asked = Promise.resolve()
    // chokidar's close removes the 'ready' listener: a close meanwhile ends the wait.
    const ready = new Promise<void>((done, fail) => {
      asked = this.watchRefs(done)
      asked.catch(fail)
    })
    await Promise.race([ready, this.closing])
    await asked
  }

  /**
   * Watches the git refs of the branches, the main branch and the list of worktrees. `ready` is called once the watch
   * is ready, or at once when there is none: the Project is in no repository, or its folder is not there and is then
   * looked for (`awaitFolder`).
   */
  private async watchRefs(ready: () => void): Promise<void> {
    const common = await this.commonDir()
    // The folder is asked before chokidar looks at it, as the Tickets root is (`watchTickets`).
    const id = common ? await folderIdentity(common) : null
    // A close while git answered has closed what was watched; nothing more is added.
    if (this.closed) return ready()
    if (!common) {
      if (common === undefined) this.awaitFolder()
      else if (this.refsKnown) this.retryRefs()
      return ready()
    }
    this.refsKnown = true
    this.refsRetries = 0
    const worktrees = join(common, 'worktrees')
    // Only the HEAD file of each linked worktree matters; index and logs change on every git call.
    const ignored = (path: string) => {
      const rel = relative(worktrees, path)
      if (rel.startsWith('..') || isAbsolute(rel) || rel === '') return false
      const parts = rel.split(sep)
      return parts.length > 2 || (parts.length === 2 && parts[1] !== 'HEAD')
    }
    // refs/remotes: the main branch the workflow is read from (ADR-0107) moves there on a fetch, worfy's or a terminal's.
    const paths = [join(common, 'refs', 'heads'), join(common, 'refs', 'remotes'), join(common, 'packed-refs'), worktrees]
    this.refs = { common, id }
    if ((this.options.refsWatch ?? (MAC ? 'folders' : 'chokidar')) === 'folders') {
      const watcher = refsFolderWatch(common, this.options.root)
      this.refsWatcher = watcher
      watcher.once('ready', () => ready())
      return this.follow(watcher, 'branches')
    }
    // A watch made anew before it was ready passes `ready` on to the new one: see watchBranches.
    this.follow(this.watchBranches(paths, ignored, ready), 'branches')
  }

  /**
   * The git folder of the Project; null when there is none to watch, undefined when the Project folder is gone. A git
   * that did not start though the folder is there is asked once more: the folder has just come, or this machine has no
   * git to start, and then nothing is watched, as for a folder that is no repository.
   */
  private async commonDir(): Promise<string | null | undefined> {
    const { root } = this.options
    for (let ask = 0; ask < 2; ask += 1) {
      const common = await gitCommonDir(root)
      if (common === NO_ANSWER) {
        // Not a word that there is none: it is asked again later, as for a repository.
        this.refsKnown = true
        return null
      }
      if (common !== undefined) return common
      if ((await folderIdentity(root)) === null) return undefined
    }
    return null
  }

  /**
   * Asks for the git folder again after a pause that doubles from `ticketsRootRetryMs` up to the longest of
   * LAYOUT_RETRY_MS: git gives none now for a Project whose refs were watched. The Project is read once git names it.
   */
  private retryRefs(): void {
    if (this.refsRetry || this.closed) return
    const wait = Math.min((this.options.ticketsRootRetryMs ?? TICKETS_ROOT_RETRY_MS) * 2 ** this.refsRetries, LAYOUT_RETRY_MS.at(-1)!)
    this.refsRetries += 1
    this.refsRetry = setTimeout(() => {
      this.refsRetry = null
      this.rewatchRefs('found')
    }, wait)
    this.refsRetry.unref?.()
  }

  private stopRefsRetry(): void {
    if (this.refsRetry) clearTimeout(this.refsRetry)
    this.refsRetry = null
    this.refsRetries = 0
  }

  /** The folders of the Project: its own, its Workflow folder (the same one in Full mode), and last the git folder of its watched refs. */
  private folders(): string[] {
    const { root } = this.options
    return [...new Set([root, this.layout?.workflowFolder ?? root]), ...(this.refs === null ? [] : [this.refs.common])]
  }

  /**
   * After a read in a known layout. A folder of the Project (`folders`) that is gone is looked for (`awaitFolder`). A
   * git folder that is another one than the watched one, removed and made again between two reads, gets its watch made
   * anew. With all of them there and nothing to make anew, a find not told yet is told.
   */
  private async checkFolder(): Promise<void> {
    const refs = this.refs
    const found = await Promise.all(this.folders().map(folderIdentity))
    if (this.closed || this.refs !== refs) return
    if (found.includes(null)) return this.awaitFolder()
    if (refs !== null && found.at(-1) !== refs.id) return this.rewatchRefs()
    if (this.folderFound === null || this.awaitingFolder) return
    const say = this.folderFound
    this.folderFound = null
    projectFolderFound(this.options.root, say)
  }

  /**
   * Looks for the folders of the Project (`folders`) every `ticketsRootRetryMs` until all of them
   * are there; then the refs are watched anew, in Full mode, and the Project is read. One run of looks at a time;
   * `close` ends it, as in `awaitTicketsRoot`.
   */
  private awaitFolder(): void {
    if (this.awaitingFolder || this.closed) return
    this.awaitingFolder = true
    // The folder is looked for from here; its repository is asked for once it is there.
    this.stopRefsRetry()
    const look = (): void => {
      this.folderLook = setTimeout(() => {
        this.folderLook = null
        void Promise.all(this.folders().map(folderIdentity)).then((found) => {
          if (this.closed) return
          if (found.includes(null)) return look()
          this.awaitingFolder = false
          if (this.layout?.mode === 'silent') {
            this.folderFound = 'back'
            this.schedule('checkout')
          } else this.rewatchRefs()
        })
      }, this.options.ticketsRootRetryMs ?? TICKETS_ROOT_RETRY_MS)
      this.folderLook.unref?.()
    }
    look()
  }

  /**
   * Closes the watch of the refs, makes it anew, and reads once it is ready: what moved with no watch there is seen
   * only by a read. `found`: reads only when there is a repository to watch now (`retryRefs`).
   */
  private rewatchRefs(read: 'always' | 'found' = 'always'): void {
    if (this.closed || this.rewatchingRefs) return
    this.rewatchingRefs = this.remakeRefs(read).finally(() => {
      this.rewatchingRefs = null
    })
  }

  private async remakeRefs(read: 'always' | 'found'): Promise<void> {
    const previous = this.refsWatcher
    this.refs = null
    this.refsWatcher = null
    if (previous) {
      const at = this.watchers.indexOf(previous)
      if (at !== -1) this.watchers.splice(at, 1)
      await endWatch(previous).catch((error: unknown) => console.error('[workflow] closing the branches watch failed', error))
    }
    if (!this.closed) await this.refsReady().catch((error: unknown) => console.error('[workflow] the branches watch was not made anew', error))
    if (read === 'found' && this.refs === null) return
    // What git said of the place of the Project while its folder was not whole does not count.
    forgetPlace(this.options.root)
    this.folderFound = 'back'
    this.schedule('checkout')
    this.schedule('branches')
  }

  /**
   * Makes the watch of the Tickets root, chokidar's or on a Mac that of its folder; once it is ready, looks at the root
   * (`checkTicketsRoot`) and then calls `ready`. The removal of the root itself makes the watch anew
   * (`rewatchTickets`): chokidar does not wait for a root that is gone, and a root made again
   * before the read that the removal asks for would otherwise stay unwatched. The removal of an
   * Epic folder or any other path does not.
   */
  private watchTickets(ticketsRoot: string, ready: () => void): void {
    const folders = (this.options.ticketsWatch ?? (MAC ? 'folders' : 'chokidar')) === 'folders'
    const make = this.options.watchTicketsRoot ?? ((path, ignored): PartWatch => (folders ? ticketsFolderWatch(path, ignored) : watch(path, { ignoreInitial: true, ignored })))
    // The folder is asked before chokidar looks at it: a root replaced in between is then seen as
    // another folder by the next read, which makes the watch anew once more, rather than missed.
    const identity = folderIdentity(ticketsRoot)
    // No `depth`: see `ticketsIgnored`.
    const watcher = make(ticketsRoot, ticketsIgnored(ticketsRoot))
    void identity.then((id) => {
      if (this.ticketsWatcher === watcher) this.ticketsRootId = id
    })
    watcher.on('unlinkDir', (path: string) => {
      if (resolve(path) === resolve(ticketsRoot) && this.ticketsWatcher === watcher) this.rewatchTickets()
    })
    // The look comes after `ready`, and so after chokidar's own look at the root: a root made
    // between the two is seen here.
    watcher.once('ready', () => void this.checkTicketsRoot(ticketsRoot, watcher).finally(ready))
    this.follow(watcher, 'checkout')
    this.ticketsWatcher = watcher
  }

  /**
   * After a watch of the Tickets root is ready: a root that is not a folder is looked for
   * (`awaitTicketsRoot`); a root that is a folder but that chokidar does not hold — made between
   * chokidar's look and `ready` — gets its watch made anew, once in a row (a second miss is logged
   * and left: making it anew again could repeat for good).
   */
  private async checkTicketsRoot(ticketsRoot: string, watcher: PartWatch): Promise<void> {
    const there = await this.ticketsRootThere(ticketsRoot)
    if (this.closed || this.ticketsWatcher !== watcher) return
    if (!there) return this.awaitTicketsRoot(ticketsRoot)
    // The watch of a folder waits for the root itself, and it and a replaced watch (tests) have no getWatched: taken to hold it.
    const held = !('getWatched' in watcher) || Object.keys(watcher.getWatched()).some((path) => resolve(path) === resolve(ticketsRoot))
    if (held) {
      this.unheldRemakes = 0
      return
    }
    // shortcut: a second miss in a row is only logged, and the root then rests on chokidar's own
    // notifications; redo it (a look on a timer until chokidar holds the root) if this line is
    // ever seen in a log.
    if (this.unheldRemakes > 0) return console.warn(`[workflow] chokidar does not hold the Tickets root ${ticketsRoot}, though it is a folder`)
    this.unheldRemakes += 1
    this.rewatchTickets()
  }

  /**
   * After a read finds the Tickets root a folder: when it is another folder than the one the watch
   * holds, the watch is made anew. A root removed and made again before chokidar looks at it after
   * the removal events (a few ms; tens under load) is a folder again by then, so chokidar reports
   * the removal of what was in it but never of the root itself (`unlinkDir` of the root above never
   * comes), and its watch of the root stays on the removed folder: the read those events ask for
   * shows the new Epics, and nothing in them was seen again (measured on macOS, chokidar 5.0.0). A
   * watch being made anew is left alone: its read comes here after it with a new identity.
   */
  private async checkRootReplaced(ticketsRoot: string): Promise<void> {
    const held = this.ticketsRootId
    if (held === null || this.rewatching) return
    const now = await folderIdentity(ticketsRoot)
    if (this.closed || now === null || now === held || this.ticketsRootId !== held || this.rewatching) return
    console.warn(`[workflow] the Tickets root ${ticketsRoot} is another folder than the one watched: the watch is made anew`)
    this.rewatchTickets()
  }

  private ticketsRootThere(ticketsRoot: string): Promise<boolean> {
    const there = this.options.ticketsRootThere ?? ((path: string) => stat(path).then((stats) => stats.isDirectory()))
    return there(ticketsRoot).catch((error: unknown) => {
      // Not there, or a file on the way: the usual answer. Anything else (no access, a loop of
      // links) is said once; the looks go on.
      const code = (error as { code?: unknown } | null)?.code
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && !this.rootErrorSaid) {
        this.rootErrorSaid = true
        console.warn(`[workflow] cannot look at the Tickets root ${ticketsRoot}; it is looked for every ${this.options.ticketsRootRetryMs ?? TICKETS_ROOT_RETRY_MS} ms`, error)
      }
      return false
    })
  }

  /**
   * Looks for the Tickets root every `ticketsRootRetryMs` until it is a folder, then makes its watch
   * anew, which reads the Project. One run of looks at a time; `close` drops the timer, and a look
   * that is running when the watcher closes changes nothing.
   */
  private awaitTicketsRoot(ticketsRoot: string): void {
    if (this.awaitingRoot || this.closed) return
    this.awaitingRoot = true
    const look = (): void => {
      this.rootLook = setTimeout(() => {
        this.rootLook = null
        void this.ticketsRootThere(ticketsRoot).then((there) => {
          if (this.closed) return
          if (!there) return look()
          this.awaitingRoot = false
          this.rewatchTickets()
        })
      }, this.options.ticketsRootRetryMs ?? TICKETS_ROOT_RETRY_MS)
      this.rootLook.unref?.()
    }
    look()
  }

  /**
   * Closes the watch of the Tickets root, makes it anew on the same path, and reads once it is
   * ready: what changed while no watch was there is seen only by a read. The previous watch is
   * closed first, so one change is never reported by two watches.
   */
  private rewatchTickets(): void {
    if (this.closed) return
    const next = (this.rewatching ?? Promise.resolve()).then(() => this.remakeTicketsWatch())
    this.rewatching = next
    void next.finally(() => {
      if (this.rewatching === next) this.rewatching = null
    })
  }

  private async remakeTicketsWatch(): Promise<void> {
    const previous = this.ticketsWatcher
    this.ticketsRootId = null
    if (previous) {
      this.ticketsWatcher = null
      const at = this.watchers.indexOf(previous)
      if (at !== -1) this.watchers.splice(at, 1)
      await endWatch(previous).catch((error: unknown) => console.error('[workflow] closing the Tickets watch failed', error))
    }
    const layout = this.layout
    if (this.closed || !layout || layout.failed) return
    try {
      // The new watch takes over the wait of the start when the previous one was not ready yet.
      // chokidar's close removes the 'ready' listener: a close meanwhile ends the wait.
      await Promise.race([
        new Promise<void>((done) =>
          this.watchTickets(layout.ticketsRoot, () => {
            this.ticketsFirstReady()
            done()
          }),
        ),
        this.closing,
      ])
    } catch (error) {
      console.error('[workflow] the Tickets watch was not made anew', error)
      this.ticketsFirstReady()
    }
    this.schedule('checkout')
  }

  /** Reads again on every event of a watch, and holds it for `close`. */
  private follow(watcher: PartWatch, what: 'checkout' | 'branches'): void {
    watcher.on('all', () => this.schedule(what))
    // Without a listener the 'error' event throws, and every failed watch became an
    // unhandled rejection.
    watcher.on('error', (error) => console.error(`[workflow] ${what} watch error`, error))
    this.watchers.push(watcher)
  }

  /**
   * Watches the git refs of the branches. A `raw` event whose name is a full path comes from a
   * watched folder that is gone (Windows; see the top of the file): the watch is closed and made
   * anew on the same paths, which chokidar then follows from the nearest folder still there. Only
   * fs.watch events carry `watchedPath`; a polled watch names every changed file by its full path
   * and is left alone.
   *
   * `ready` is called once this watch, or the one made anew in its place, is ready: chokidar's close
   * removes the 'ready' listener, and the start of the watch would otherwise wait for a watch closed
   * before it was ready until the Project is closed.
   */
  private watchBranches(paths: string[], ignored: (path: string) => boolean, ready: () => void = () => undefined): FSWatcher {
    const full = this.options.isAbsolute ?? isAbsolute
    const watcher = watch(paths, { ignoreInitial: true, ignored })
    this.refsWatcher = watcher
    watcher.once('ready', () => ready())
    let gone = false
    watcher.on('raw', (_event, name, details) => {
      const folder = (details as { watchedPath?: unknown } | null | undefined)?.watchedPath
      if (gone || this.closed || typeof folder !== 'string' || !namesTheFolder(typeof name === 'string' ? name : null, full)) return
      // The run of events goes on until the close below is through: one line, one new watch.
      gone = true
      // chokidar names a path it was given with `/` on Windows, one it found below with `\`.
      console.warn(`[workflow] the folder ${nativePath.normalize(folder)} is gone: the watch of the branches is made anew`)
      void this.remakeBranches(watcher, paths, ignored, ready)
    })
    return watcher
  }

  private async remakeBranches(gone: FSWatcher, paths: string[], ignored: (path: string) => boolean, ready: () => void): Promise<void> {
    await closeForGood(gone).catch((error: unknown) => console.error('[workflow] closing the branches watch failed', error))
    // close() has closed every watch, this one too, and nothing more is watched after it. Nor when the
    // watch was made anew meanwhile for a folder that came back (`remakeRefs`).
    if (this.closed || this.refsWatcher !== gone) return
    const at = this.watchers.indexOf(gone)
    if (at !== -1) this.watchers.splice(at, 1)
    this.follow(this.watchBranches(paths, ignored, ready), 'branches')
    // What the removal changed: a worktree or the whole repository is gone.
    this.schedule('branches')
  }

  private schedule(what: 'checkout' | 'branches'): void {
    if (this.closed) return
    if (what === 'checkout') this.dirtyCheckout = true
    else this.dirtyBranches = true
    this.debounce.trigger()
  }

  /** The model with the view of its source, and what the fetches say of it (main-ref.ts, sourceView). */
  private withSource(model: WorkflowModel): WorkflowModel {
    if (this.source === null) return model
    const view = sourceView(this.source, this.fetcher?.status ?? null, Date.now(), this.options.fetchStaleAfterMs ?? FETCH_STALE_AFTER_MS)
    const rest = { ...model }
    delete rest.source
    return view === null ? rest : { ...rest, source: view }
  }

  /** Starts a read, or asks for one more after the read in progress. */
  private request(): void {
    if (this.running) {
      this.pending = true
      return
    }
    this.running = this.loop().finally(() => {
      this.running = null
    })
  }

  private async loop(): Promise<void> {
    do {
      this.pending = false
      await this.readOnce()
    } while (this.pending && !this.closed)
  }

  private async readOnce(): Promise<void> {
    const { root, run } = this.options
    const request = this.layoutRequest
    const stale = this.layoutStale
    this.layoutRequest = null
    this.layoutStale = false
    // Only a failed layout is asked again: a read that "Check again" queued behind the read that
    // recovered must not start the watch a second time.
    if (stale && this.layout?.failed) {
      const previous = this.layout
      // readProjectLayout never throws; an injected layout that does stays failed until the next retry.
      const layout = await this.readLayout(request ?? { fresh: previous.environmentFailure === true ? 'always' : 'if-fallback' }).catch((error: unknown) => ({
        ...previous,
        reason: error instanceof Error ? error.message : String(error),
      }))
      // Closed while the layout was asked: no watch and no read after the close.
      if (this.closed) return
      this.layout = layout
      if (!layout.failed) {
        this.retries = 0
        this.folderFound = 'back'
        // A timer the read before this one set when it failed (a "Check again" came during it).
        if (this.retry) clearTimeout(this.retry)
        this.retry = null
        // Watched before the read below, so a change made while it runs is read again.
        await this.watch().catch((error: unknown) => console.error('[workflow] the watch did not start', error))
        if (this.closed) return
        // The checkout held is the failed layout's: read it whatever cleared the mark meanwhile (a
        // failed read in flight when "Check again" queued this one).
        this.dirtyCheckout = true
        this.dirtyBranches = true
      }
    }
    const layout = this.layout!
    const checkoutChanged = this.dirtyCheckout || !this.checkout
    const branchesChanged = this.dirtyBranches
    this.dirtyCheckout = false
    this.dirtyBranches = false
    // Taken before the read: what changes while it runs is another change.
    if (checkoutChanged) await this.noteStamps(this.ticketsWatcher)
    if (branchesChanged) await this.noteStamps(this.refsWatcher)

    try {
      let checkout = this.checkout
      if (layout.failed) {
        checkout = this.checkout = failedCheckout(root, layout)
        this.source = null
        this.retryLayout()
      } else if (checkoutChanged || branchesChanged || !checkout) {
        // Where the workflow is read from now (ADR-0107): the commit of the main branch is the key of the checkout's
        // read. Read from a commit, a change in the working tree changes nothing, and a ref that moved — a fetch, a
        // merge — reads the checkout again. Refs move only where the watch of the refs looks (refs/heads,
        // refs/remotes, packed-refs), so a change of the Tickets root alone asks git nothing more than before.
        const source = this.source === null || branchesChanged || !checkout ? await resolveSource(root, layout) : this.source
        if (this.closed) return
        const moved = sourceKey(source) !== sourceKey(this.source)
        if (!checkout || moved || checkout.error !== null || (checkoutChanged && source.kind === 'tree')) {
          checkout = this.checkout = await readCheckout(root, run, layout.ticketsRoot, layout.headings, source)
          // A root removed without an event about the root itself (it was lost; only events about
          // what was in it came) is looked for from here.
          if (this.looksAfterRoot && !(await this.ticketsRootThere(layout.ticketsRoot)) && !this.closed) this.awaitTicketsRoot(layout.ticketsRoot)
          else if (this.looksAfterRoot) await this.checkRootReplaced(layout.ticketsRoot)
        }
        if (moved && this.source !== null && source.kind === 'ref') mainRefMoved(root)
        this.source = source
        this.followFetch(source.fetchBranch === null ? null : { branch: source.fetchBranch, ...(source.kind === 'ref' && source.fetchToo !== undefined ? { too: source.fetchToo } : {}) })
      }
      if (checkout.error || layout.mode === 'silent') this.branches = new Map()
      else if (checkoutChanged || branchesChanged) {
        // A failed list keeps what was read and holds the open Tickets (reader.ts, unlistedBranches); retryBranches asks it again.
        const worktrees = await ticketWorktrees(root, this.options.git, this.source?.kind === 'ref').catch(worktreeListError)
        this.branches = await readBranches(root, checkout, worktrees, this.branches, run, this.options.branchRetryMs ? { retryMs: this.options.branchRetryMs } : {})
      }
      this.retryBranches()
      if (!layout.failed) await this.checkFolder()
      const previous = this.model
      const next = this.withSource(applyBranches(checkout, this.branches))
      this.model = next
      const delta = previous ? diffModels(previous, next) : null
      if (delta && previous && !this.starting && !this.closed) this.options.onChange(delta, onlyTextChanged(previous, next))
    } catch (error) {
      // The reader never throws; a throw here is a bug in onChange. Keep watching.
      console.error('[workflow] read failed', error)
    }
  }
}

/**
 * Something that receives `workflow.changed` events: a client of the app (src/main/clients.ts) or
 * Autopilot's own subscriber. The id rule there keeps their ids apart.
 */
export interface WorkflowSubscriber {
  readonly id: number | string
  /**
   * True for a subscriber that reads only the Tickets' fields, never their text (the Stages, Autopilot):
   * a change of Ticket files' text alone is not sent to it. With hundreds of Tickets each such change
   * would cost it a `profile` run or a fresh read of the whole workflow (worfy-polish ticket 36).
   */
  readonly fieldsOnly?: boolean
  /**
   * True for a window that shows the Project (src/main/ipc/workflow.ts): while one does, its main branch is fetched
   * (ADR-0107). Autopilot and the notices follow every listed Project and fetch nothing.
   */
  readonly window?: boolean
  send(delta: WorkflowDelta): void
}

interface HubProject {
  watcher: Promise<WorkflowWatcher>
  subscribers: Map<number | string, WorkflowSubscriber>
  /** How many holds (`WorkflowHub.hold`) keep the watch closed now. */
  held: number
  /** The Profile changed: the watch started next is another one's, and tells who reads by the Profile. */
  profileChanged: boolean
  /** While held: the model the subscribers were last sent, which the change after the hold is measured from. */
  sent: WorkflowModel | null
}

/** Whether a window among the subscribers shows the Project, so its main branch is fetched. */
function wantsFetch(subscribers: ReadonlyMap<number | string, WorkflowSubscriber>): boolean {
  for (const subscriber of subscribers.values()) if (subscriber.window === true) return true
  return false
}

/** Sends a change to the subscribers; one that reads only the Tickets' fields does not get a change of their text alone. */
function deliver(project: Pick<HubProject, 'subscribers'>, delta: WorkflowDelta, textOnly: boolean): void {
  for (const target of project.subscribers.values()) if (!(textOnly && target.fieldsOnly === true)) target.send(delta)
}

/**
 * One watcher per Project root, shared by every subscriber of that root. The watcher stops when
 * its last subscriber leaves.
 */
export class WorkflowHub {
  private readonly projects = new Map<string, HubProject>()

  constructor(private readonly options: Omit<WatchOptions, 'root' | 'onChange' | 'onProfileChange' | 'folderFound'>) {}

  /** Starts the watcher of `key` for the subscribers of `project`. */
  private start(key: string, project: Pick<HubProject, 'subscribers'>, folderFound: FolderFound = 'there'): Promise<WorkflowWatcher> {
    return WorkflowWatcher.start({
      folderLookMs: PROJECT_FOLDER_LOOK_MS,
      ...this.options,
      root: key,
      folderFound,
      onProfileChange: () => void this.profileChanged(key).catch((error: unknown) => console.error(`[workflow] ${key}: the changed Profile was not taken`, error)),
      fetching: wantsFetch(project.subscribers),
      onChange: (delta, textOnly) => deliver(project, delta, textOnly),
    })
  }

  /** A watcher that fails to start takes its Project out of the hub, unless another has taken its place. */
  private forgetOnFailure(key: string, project: HubProject): void {
    const watcher = project.watcher
    watcher.catch(() => {
      if (this.projects.get(key) === project && project.watcher === watcher) this.projects.delete(key)
    })
  }

  /** Starts watching `root` for `subscriber` (once per subscriber) and returns the current model. */
  async open(root: string, subscriber: WorkflowSubscriber): Promise<WorkflowModel> {
    const key = resolve(root)
    let project = this.projects.get(key)
    if (!project) {
      const subscribers = new Map<number | string, WorkflowSubscriber>()
      const fresh: HubProject = { subscribers, held: 0, profileChanged: false, sent: null, watcher: this.start(key, { subscribers }) }
      this.projects.set(key, fresh)
      this.forgetOnFailure(key, fresh)
      project = fresh
    }
    project.subscribers.set(subscriber.id, subscriber)
    const watcher = await project.watcher
    watcher.setFetching(wantsFetch(project.subscribers))
    return watcher.current
  }

  /**
   * Closes the watch of `root` and keeps its subscribers while something else renames or removes
   * the folders it watches: Windows refuses to rename a folder while a watch holds a handle inside
   * it (EPERM), and the Harness's `project-connect --remove` renames the Profile folder, which holds
   * a Silent Project's Workflow folder (src/main/projects/remove.ts). An `open` meanwhile gets the
   * last model and starts nothing. The returned function watches `root` again for the subscribers
   * left, once every hold of it has let go, and sends them what changed since the model they were
   * last sent, with the same rule for a change of Tickets' text alone. When the last subscriber
   * leaves during a hold, nothing is watched again. Nothing is held when `root` is not watched.
   */
  async hold(root: string): Promise<() => Promise<void>> {
    const key = resolve(root)
    const project = this.projects.get(key)
    if (!project) return () => Promise.resolve()
    project.held += 1
    const first = project.held === 1
    const before = await project.watcher.catch(() => null)
    // What the subscribers were last sent: taken before the close, since a read running now still
    // sets the watcher's model after it, and sends nothing then (the watch is closed).
    if (first) project.sent = before ? before.current : null
    await before?.close()
    let released = false
    return async () => {
      if (released) return
      released = true
      project.held -= 1
      if (project.held > 0 || this.projects.get(key) !== project) return
      const sent = project.sent
      project.sent = null
      const { profileChanged } = project
      project.profileChanged = false
      project.watcher = this.start(key, project, profileChanged ? 'back' : 'there')
      this.forgetOnFailure(key, project)
      const fresh = await project.watcher.catch(() => null)
      if (fresh === null || this.projects.get(key) !== project) return
      // The new watch has no source before its first to see main move from: another branch may be main now.
      if (profileChanged) mainRefMoved(key)
      const delta = diffModels(sent, fresh.current)
      if (delta) deliver(project, delta, sent !== null && onlyTextChanged(sent, fresh.current))
    }
  }

  /**
   * The Profile of `key` says something else than its watch was started with (worfy-polish ticket 517): a new watch, by the
   * Profile as it is now, takes its place for the same subscribers, who get what changed.
   */
  private async profileChanged(key: string): Promise<void> {
    const project = this.projects.get(key)
    if (!project) return
    project.profileChanged = true
    const watchAgain = await this.hold(key)
    await watchAgain()
  }

  /**
   * The current model of `root` when it is being watched (src/main/ipc/checks.ts asks which branches
   * the model names); null when it is not, or its first read failed. Starts nothing.
   */
  async model(root: string): Promise<WorkflowModel | null> {
    const project = this.projects.get(resolve(root))
    if (!project) return null
    return project.watcher.then(
      (watcher) => watcher.current,
      () => null,
    )
  }

  /**
   * Makes every watched Project whose layout failed ask it again now (`retryFailedLayout`), after
   * First run's "Check again" captured the login shell again (src/main/harness/script-env.ts,
   * `recaptureForCheckAgain`). A healthy Project is not touched, a closed one is not started again,
   * and a Project whose first read failed is not watched at all. Each Project is asked as soon as
   * its own start has ended, so a slow start of another one does not hold it back. Resolves with
   * how many were asked, once each has been asked, not when their reads end; never rejects.
   */
  async retryFailedLayouts(): Promise<number> {
    const asked = await Promise.all(
      [...this.projects.values()].map((project) =>
        project.watcher.then(
          (watcher) => watcher.retryFailedLayout(),
          () => false,
        ),
      ),
    )
    return asked.filter(Boolean).length
  }

  /**
   * A window of the app got the focus: each Project a window shows fetches its main branch, unless it did less than
   * 30 s ago (WorkflowWatcher.focus). Starts nothing for a Project no window shows, or whose watch has not started.
   */
  focus(): void {
    for (const project of this.projects.values()) {
      project.watcher.then(
        (watcher) => watcher.focus(),
        () => undefined,
      )
    }
  }

  /** Stops `subscriber`'s interest in `root`; returns false when it was not subscribed. */
  async close(root: string, subscriberId: number | string): Promise<boolean> {
    const key = resolve(root)
    const project = this.projects.get(key)
    if (!project || !project.subscribers.delete(subscriberId)) return false
    if (project.subscribers.size === 0) {
      this.projects.delete(key)
      await (await project.watcher).close()
    } else {
      // The last window left: the fetch stops, the others go on reading.
      const watcher = await project.watcher.catch(() => null)
      watcher?.setFetching(wantsFetch(project.subscribers))
    }
    return true
  }

  /** Drops a subscriber from every Project, e.g. when its window is gone. */
  async drop(subscriberId: number | string): Promise<void> {
    await Promise.all([...this.projects.keys()].map((root) => this.close(root, subscriberId)))
  }

  /** The roots being watched; for tests. */
  get roots(): string[] {
    return [...this.projects.keys()]
  }

  async closeAll(): Promise<void> {
    const projects = [...this.projects.values()]
    this.projects.clear()
    await Promise.all(projects.map(async (project) => (await project.watcher).close()))
  }
}
