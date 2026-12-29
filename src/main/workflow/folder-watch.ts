// The watches of a Project on a Mac: folders only, never a file by itself (worfy-polish ticket 590).
//
// Why. On macOS fs.watch of a folder goes through FSEvents, and fs.watch of a single file through kqueue. When the disk a
// watched file lies on is pulled out, libuv aborts the whole process (`uv__fs_event < uv__io_poll`), with every Session in
// it; a watch of a folder says nothing and lives on, and speaks again once the disk is back at the same path. chokidar
// holds one fs.watch per file, so it watches nothing here that lies where a person keeps a Project.
//
// A FolderWatch speaks chokidar's events (`all`, `ready`, `error`), so WorkflowWatcher follows it by the rules it has for
// chokidar: a root that is gone is looked for, one that was replaced gets a new watch. It says that something changed,
// not what: every event is a 'change'. Its close is `end`.
//
// Events of the time before `ready` are dropped: FSEvents may tell of writes made just before the watch, and the caller
// reads after `ready` anyway. `ready` comes SETTLE_MS after the watches are made, since their stream starts a moment
// later (claude-home/registry.ts, WatchOptions.settleMs).
//
// What it costs: libuv makes that one stream of the process again whenever any watch of a folder starts or stops, and an
// event of that moment is lost (registry.ts, WatchOptions.pollMs). An edit of a Ticket that falls into it is seen at the next
// change; a watch of the file itself did not have that gap, a new or replaced file had it before too.
//
// A folder removed together with the one above it often says nothing: macOS tells only the watch of the topmost folder
// that went (measured: a removed Project gave the watches of its `.scratch` and `.git` no event, a removed `.scratch` told
// the watch of the Project). So the folder the Tickets root is in and the Project folder are watched as well, for
// themselves and that one entry (`watchPlace`). What goes with a folder still higher is found by the look once a minute
// (WorkflowWatcher.followFolder).
import { EventEmitter } from 'node:events'
import { realpathSync, statSync } from 'node:fs'
import * as nativePath from 'node:path'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type { FSWatcherEventMap } from 'chokidar'
import { LinkSafeWatch, nodeWatchFs, RETRY_DELAY_MS } from '../link-safe-watch'
import { notThere, watchWithNode, type NodeWatch, type WatchEvent } from '../watch-gone'

/** The wait for the event stream of a new watch. */
export const SETTLE_MS = 100

export class FolderWatch extends EventEmitter<FSWatcherEventMap> {
  private live = false
  private ended = false
  private settle: NodeJS.Timeout | null = null

  constructor(private readonly stop: () => Promise<void> | void) {
    super()
  }

  /** Says `ready` once `started` has settled and the event stream runs. */
  begin(started: Promise<unknown>): void {
    void started.then(() => {
      if (this.ended) return
      this.settle = setTimeout(() => {
        this.live = true
        this.emit('ready')
      }, SETTLE_MS)
    })
  }

  changed(path: string): void {
    if (this.live && !this.ended) this.emit('all', 'change', path)
  }

  failed(error: unknown): void {
    if (!this.ended) this.emit('error', error)
  }

  /** Whether `end` was called. */
  get over(): boolean {
    return this.ended
  }

  /** Ends the watch: nothing is said after it. */
  async end(): Promise<void> {
    this.ended = true
    if (this.settle) clearTimeout(this.settle)
    this.removeAllListeners()
    await this.stop()
  }
}

/** fs.watch that never holds a file: a file is watched through the folder it is in. */
export const watchFolder: NodeWatch = (path, recursive, onEvent, onError) => {
  if (statSync(path).isDirectory()) return watchWithNode(path, recursive, onEvent, onError)
  const file = basename(path)
  return watchWithNode(
    dirname(path),
    false,
    (name, event) => {
      if (name === null || name === file) onEvent(name, event)
    },
    onError,
  )
}

/** The name a watch of the folder at `path` gives the folder itself in its events: that of its real path. */
const ownName = (path: string): string => basename(realpathSync.native(path))

/** Watches whether the folder at `path` itself, or its entry `inside`, goes or comes, and nothing else in it. */
function watchPlace(path: string, inside: string, onEvent: () => void, onError: (error: unknown) => void, watchPath: NodeWatch = watchFolder): { close: () => void } {
  const own = ownName(path)
  return watchPath(
    path,
    false,
    (name, event) => {
      if (name === null || name === own || (name === inside && event !== 'change')) onEvent()
    },
    onError,
  )
}

/**
 * The watch of a Tickets root: one recursive watch of it, and one for each local link among its Tickets
 * (link-safe-watch.ts); and one of the folder it is in (`watchPlace`). `ignored` is ticketsIgnored: what `epic-status` does
 * not read is dropped.
 */
export function ticketsFolderWatch(ticketsRoot: string, ignored: (path: string) => boolean): FolderWatch {
  const root = resolve(ticketsRoot)
  const cares = (path: string): boolean => !ignored(path)
  const underRoot = (path: string): boolean => dirname(path) === root
  /** The files seen right under the root: only a folder there is an Epic, and a file that is gone no longer says what it was. */
  const files = new Set<string>()
  const entryChanged = async (path: string): Promise<void> => {
    const kind = await nodeWatchFs.kind(path).catch(() => null)
    if (kind === 'file') files.add(path)
    else if (!files.delete(path) || kind !== null) watch.changed(path)
  }
  const links = new LinkSafeWatch({
    root,
    allowed: [root],
    paths: nativePath,
    fs: { ...nodeWatchFs, watch: watchFolder },
    enter: cares,
    wanted: cares,
    linksComeByRename: true,
    onChange: (path) => {
      if (underRoot(path)) void entryChanged(path)
      else watch.changed(path)
    },
    onError: (error) => watch.failed(error),
  })
  let above: { close: () => void } | null = null
  const watch = new FolderWatch(() => {
    above?.close()
    return links.close()
  })
  const start = async (): Promise<void> => {
    await links.start()
    if (watch.over) return
    try {
      above = watchPlace(dirname(root), basename(root), () => watch.changed(root), (error) => watch.failed(error))
    } catch (error) {
      // Not there: the root is looked for, and its watch is then made anew (WorkflowWatcher.awaitTicketsRoot).
      if (!notThere(error)) watch.failed(error)
    }
  }
  watch.begin(start())
  return watch
}

/** The folders of a git folder that hold what the watch of the refs is about. */
const REF_FOLDERS = ['refs', 'worktrees']

/** Whether a path under the git folder is a branch, the main branch of a remote, `packed-refs`, or which branch a worktree is on. */
function isRef(path: string, event?: WatchEvent): boolean {
  const [top, second, third, ...deeper] = path.split(sep)
  if (top === 'packed-refs') return second === undefined
  // git writes `<ref>.lock` and renames it; no ref has such a name.
  if (top === 'refs') return (second === 'heads' || second === 'remotes') && !path.endsWith('.lock')
  // Index and logs of a worktree change on every git call.
  return top === 'worktrees' && (third === undefined ? event !== 'change' : third === 'HEAD' && deeper.length === 0)
}

/**
 * The watch of the refs of the git folder `common`: the folder itself, not recursive, for `packed-refs` and for a
 * `worktrees` that comes later, and `refs` and `worktrees` with everything below; and the Project folder `root`
 * (`watchPlace`). The objects of git are not watched.
 */
export function refsFolderWatch(common: string, root: string, watchPath: NodeWatch = watchFolder): FolderWatch {
  const handles = new Map<string, { close: () => void }>()
  const timers = new Set<NodeJS.Timeout>()
  let failing = false
  const later = (delay: number, job: () => void): void => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      job()
    }, delay)
    timer.unref()
    timers.add(timer)
  }
  const stop = (): void => {
    for (const handle of handles.values()) handle.close()
    handles.clear()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }
  /** A watch that cannot be made, or that the system ended: all are made again after a pause. Said once until they hold. */
  const fail = (error: unknown): void => {
    stop()
    if (!failing && !notThere(error)) watch.failed(error)
    failing = true
    later(RETRY_DELAY_MS, () => {
      open()
      if (handles.has('')) watch.changed(common)
    })
  }
  /** Watches the folder `name` of the git folder, '' for itself, unless it is watched already: a watch follows its path. */
  const add = (name: string): void => {
    if (handles.has(name)) return
    const folder = join(common, name)
    const own = ownName(folder)
    const mine: { handle: { close: () => void } | null } = { handle: null }
    const current = (): boolean => handles.get(name) === mine.handle
    mine.handle = watchPath(
      folder,
      name !== '',
      (event, kind) => {
        if (!current()) return
        // The folder itself went or came, or the system does not say what changed.
        if (event === null || event === own) return watch.changed(folder)
        const path = join(name, event)
        if (name === '' && REF_FOLDERS.includes(path)) {
          if (kind !== 'change') appeared(path)
        } else if (isRef(path, kind)) watch.changed(join(common, path))
      },
      (error) => {
        if (current()) fail(error)
      },
    )
    handles.set(name, mine.handle)
  }
  /** False when the watch failed, and all of them wait to be made again. */
  const addBelow = (name: string): boolean => {
    try {
      add(name)
    } catch (error) {
      // No worktree yet: the watch of the git folder tells when `worktrees` comes.
      if (!notThere(error)) {
        fail(error)
        return false
      }
    }
    return true
  }
  const appeared = (name: string): void => {
    if (!addBelow(name)) return
    watch.changed(join(common, name))
    // What was written before the stream of the new watch ran.
    later(SETTLE_MS, () => watch.changed(join(common, name)))
  }
  const open = (): void => {
    if (watch.over) return
    try {
      add('')
      handles.set(root, watchPlace(root, basename(common), () => watch.changed(root), fail, watchPath))
    } catch (error) {
      return fail(error)
    }
    if (REF_FOLDERS.every(addBelow)) failing = false
  }
  const watch = new FolderWatch(stop)
  // After the caller has put its listeners on.
  watch.begin(Promise.resolve().then(open))
  return watch
}
