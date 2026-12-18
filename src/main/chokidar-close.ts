// The one way worfy closes a chokidar watch (worfy-windows tickets 75 and 76). Every chokidar
// FSWatcher in src/main is closed through closeForGood, never by its own close():
// test/unit/chokidar-close-callers.test.ts checks that.
import type { FSWatcher } from 'chokidar'

/**
 * The longest closeForGood closes handles in a row before it gives the event loop back (worfy-polish
 * ticket 250). On macOS libuv watches every folder through one FSEvents stream per process; closing a
 * folder's handle stops that stream and starts it again with every path still watched, and main waits
 * for that. chokidar's close() closes them all in one turn: for a Project with 300 worktree folders
 * that was one block of 300 ms (test/contract/claude-home-close-cost.test.ts), the owner's main-thread
 * log had 11.2 s. Well under the main thread's 50 ms budget, so one slow close past it still fits.
 */
export const CLOSE_SLICE_MS = 10

const nextTurn = (): Promise<void> => new Promise((done) => setImmediate(done))

/** The close of each watcher closeForGood was called for: a repeat call returns it. */
const inFlight = new WeakMap<FSWatcher, Promise<void>>()

/**
 * Closes a chokidar watch so that it stays closed. chokidar 5.0.0 can open a watch again after
 * close(): a file listener whose stat of a removed file fails after the close calls `_remove`,
 * which calls `add()` on the closed watcher (index.js:723), and `add()` sets `closed` back to
 * false and watches the nearest folder still there. Nobody closes that fs.watch handle again, and
 * once the folder is removed it sends events without end. With `add` made a no-op first, the
 * late call adds nothing and `closed` stays true, so the walks still in flight stop as well.
 * close() also removes every listener, and a walk still in flight whose realpath fails (EPERM while
 * Windows removes the folder) then emits 'error' with no listener: EventEmitter throws it, and it
 * became an unhandled rejection. The listener added after the close drops those late errors.
 * The handles themselves are taken from the watcher before its close() and closed here, a run of
 * at most CLOSE_SLICE_MS at a time; the promise resolves once the last one is closed. The watcher is
 * closed and silent from the first, synchronous part on: a handle still open meanwhile reports to
 * chokidar's listener, which drops what a closed watcher gets. Each handle is shared by the watchers
 * of one path (chokidar's FsWatchInstances), so a new watch of the same paths opened meanwhile keeps it.
 * shortcut: covers only a late re-add through `add()`, redo when chokidar is upgraded and opens a
 * watch after close() another way (test/unit/chokidar-close.test.ts and
 * test/contract/workflow-branches-handles.test.ts count them). The handles are read from chokidar's
 * `_closers`, a field its typings declare public but its docs do not name: redo when an upgrade
 * moves it (test/unit/chokidar-close.test.ts fails then).
 */
export function closeForGood(watcher: FSWatcher): Promise<void> {
  // A watcher closed again while its handles still close (src/main/workflow/watch.ts closes a watcher it is
  // replacing, then the whole watch): the second call waits for the same handles, not for an empty list.
  const closing = inFlight.get(watcher)
  if (closing) return closing
  watcher.add = () => watcher
  // A fake watch of a test has no `_closers`.
  const held = (watcher as { _closers?: FSWatcher['_closers'] })._closers
  const closers = held ? [...held.values()].flat() : []
  held?.clear()
  const closed = watcher.close()
  watcher.on('error', () => undefined)
  const done = Promise.all([closed, closeInSlices(closers)]).then(() => undefined)
  inFlight.set(watcher, done)
  return done
}

/** Runs `closers` a run of at most CLOSE_SLICE_MS at a time; every one runs, the first failure is thrown at the end. */
async function closeInSlices(closers: readonly unknown[]): Promise<void> {
  const waits: Promise<unknown>[] = []
  let failed: { error: unknown } | undefined
  let sliceStart = performance.now()
  for (const closer of closers) {
    if (performance.now() - sliceStart >= CLOSE_SLICE_MS) {
      await nextTurn()
      sliceStart = performance.now()
    }
    try {
      const result: unknown = (closer as () => unknown)()
      if (result instanceof Promise) waits.push(result)
    } catch (error) {
      failed ??= { error }
    }
  }
  await Promise.all(waits)
  if (failed) throw failed.error
}
