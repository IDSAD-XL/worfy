// What the worker thread of the transcript index is started with, and the index it makes of it (worker.ts); the app's
// main process makes the same one in its own thread when the worker cannot start (app-index.ts).
import { SessionChanges, type TranscriptChange } from './changes'
import { TranscriptIndex } from './index'
import type { IndexAnswers } from './protocol'
import { SavedIndex } from './store'
import { watchRecursive } from './watch'

/** The worker's data: plain values, cloned into the thread. */
export interface IndexStart {
  /**
   * The Claude Code folders of the Machine whose `projects/` is indexed (src/main/storage/vendor-homes.ts, claudeHomes),
   * as they are at the start; a list that changes later is told to the index that runs (setHomes of protocol.ts).
   */
  homes?: readonly string[]
  /** One Claude home in place of `homes`: a test's fixture. */
  home?: string
  /** Where the index is kept on disk (`<WORFY_DATA_DIR>/usage-index`); null — in memory only. */
  folder: string | null
  /** The main process stopped the worker before this one (WorkerIndex of client.ts): the file it was loading is not to blame. */
  stopped?: boolean
}

/**
 * The index of `start`: it hears of the changes in the Claude home by its recursive watch, tells `told` the Sessions
 * they are of, and keeps itself on disk.
 */
export function startIndex(start: IndexStart, told: (change: TranscriptChange) => void): IndexAnswers {
  const homes = start.homes ?? (start.home === undefined ? [] : [start.home])
  const watch = new SessionChanges(told).over(watchRecursive)
  if (start.folder === null) return new TranscriptIndex({ homes, watch })
  return new SavedIndex({ homes, folder: start.folder, stopped: start.stopped === true, watch })
}
