// What the worker thread of the transcript index is started with, and the index it makes of it (worker.ts); the app's
// main process makes the same one in its own thread when the worker cannot start (app-index.ts).
import { SessionChanges, type TranscriptChange } from './changes'
import { TranscriptIndex } from './index'
import type { IndexAnswers } from './protocol'
import { SavedIndex } from './store'
import { watchRecursive } from './watch'

/** The worker's data: plain values, cloned into the thread. */
export interface IndexStart {
  /** The Claude home whose `projects/` is indexed. */
  home: string
  /** Where the index is kept on disk (`<WORFY_DATA_DIR>/usage-index`); null — in memory only. */
  folder: string | null
}

/**
 * The index of `start`: it hears of the changes in the Claude home by its recursive watch, tells `told` the Sessions
 * they are of, and keeps itself on disk.
 */
export function startIndex(start: IndexStart, told: (change: TranscriptChange) => void): IndexAnswers {
  const watch = new SessionChanges(start.home, told).over(watchRecursive)
  if (start.folder === null) return new TranscriptIndex({ home: start.home, watch })
  return new SavedIndex({ home: start.home, folder: start.folder, watch })
}
