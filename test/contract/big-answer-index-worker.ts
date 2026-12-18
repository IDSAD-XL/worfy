// A worker thread of the transcript index whose index reads no file, through the same serve() as the app's worker
// (src/main/usage/transcript-index/worker.ts). For the tests of how main takes its answers
// (test/contract/transcript-index-answer-label.test.ts). What it answers, by workerData:
//   - otherProjects: `records` generated usage records, an answer of several pieces; with `afterSmall`, only once
//     projectTranscripts was asked and answered, so the small answer overtakes the big one;
//   - projectTranscripts: SMALL_ANSWER, at once;
//   - with `unpackable`, otherProjects answers a value that holds a function, which cannot be serialized.
import { parentPort, workerData } from 'node:worker_threads'
import type { ClaudePart } from '../../src/main/work-track/transcripts'
import { serve } from '../../src/main/usage/transcript-index/protocol'
import type { UsageRecord } from '../../src/shared/usage/response.mjs'

/** The answer of otherProjects: the test builds the same to compare. */
export function bigAnswer(records: number): { usage: UsageRecord[]; unreadable: number } {
  const usage = Array.from({ length: records }, (_, n) => ({ id: `r${n}`, at: 1_765_000_000_000 + n * 1000, model: 'claude-opus-5-5', tokens: { input: n, output: 2 * n, cacheRead: 3 * n } }))
  return { usage: usage as unknown as UsageRecord[], unreadable: 0 }
}

/** The answer of projectTranscripts. */
export const SMALL_ANSWER = { usage: [], facts: [], sessions: [{ id: 'small' }], gaps: [] } as unknown as ClaudePart

export interface BigAnswerWorkerData {
  records: number
  afterSmall?: boolean
  unpackable?: boolean
}

if (parentPort !== null) {
  const { records, afterSmall = false, unpackable = false } = workerData as BigAnswerWorkerData
  let smallAnswered: () => void = () => undefined
  const small = new Promise<void>((resolve) => (smallAnswered = resolve))
  serve(parentPort, {
    projectTranscripts: async () => {
      // Its reply is posted before the big one: the big answer waits for a turn of the event loop after this.
      setImmediate(smallAnswered)
      return SMALL_ANSWER
    },
    otherProjects: async () => {
      if (unpackable) return { usage: [], unreadable: 0, more: () => 1 } as never
      if (afterSmall) await small
      return bigAnswer(records)
    },
    sessionFiles: async () => ({}),
  })
}
