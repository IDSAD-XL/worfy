// A worker thread of the transcript index whose index reads no file: it answers otherProjects with `records` generated
// usage records (workerData), through the same serve() as the app's worker (src/main/usage/transcript-index/worker.ts).
// For a test of how main takes a big answer (test/contract/transcript-index-answer-label.test.ts).
import { parentPort, workerData } from 'node:worker_threads'
import { serve } from '../../src/main/usage/transcript-index/protocol'
import type { UsageRecord } from '../../src/shared/usage/response.mjs'

/** The answer the worker gives: the test builds the same to compare. */
export function bigAnswer(records: number): { usage: UsageRecord[]; unreadable: number } {
  const usage = Array.from({ length: records }, (_, n) => ({ id: `r${n}`, at: 1_765_000_000_000 + n * 1000, model: 'claude-opus-5-5', tokens: { input: n, output: 2 * n, cacheRead: 3 * n } }))
  return { usage: usage as unknown as UsageRecord[], unreadable: 0 }
}

if (parentPort !== null) {
  const { records } = workerData as { records: number }
  serve(parentPort, {
    projectTranscripts: async () => ({ usage: [], facts: [], sessions: [], gaps: [] }) as never,
    otherProjects: async () => bigAnswer(records),
    sessionFiles: async () => ({}),
  })
}
