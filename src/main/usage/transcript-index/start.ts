// What the worker thread of the transcript index is started with, and the index it makes of it (worker.ts); the app's
// main process makes the same one in its own thread when the worker cannot start (app-index.ts).
import { TranscriptIndex } from './index'
import type { IndexAnswers } from './protocol'
import { watchRecursive } from './watch'

/** The worker's data: plain values, cloned into the thread. */
export interface IndexStart {
  /** The Claude home whose `projects/` is indexed. */
  home: string
}

/** The index of `start`: it hears of the changes in the Claude home by its recursive watch. */
export function startIndex(start: IndexStart): IndexAnswers {
  return new TranscriptIndex({ home: start.home, watch: watchRecursive })
}
