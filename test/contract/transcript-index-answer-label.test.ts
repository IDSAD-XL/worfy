// How the main process takes a big answer of the transcript index's worker (worfy-polish ticket 249): the main-thread
// watchdog (src/main/perf/watchdog.ts) writes the time it spends on it under the label of the question,
// `transcriptIndex.<method>`, not as `unknown`. A clone of the answer would be deserialized in Node's native code before
// any callback runs, where no label reaches. The worker is bundled as the app's is and serves an index that reads no file
// (test/contract/big-answer-index-worker.ts).
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startWatchdog, type Block } from '../../src/main/perf/watchdog'
import { WorkerIndex } from '../../src/main/usage/transcript-index/client'
import { removeTestTree } from '../remove'
import { bigAnswer } from './big-answer-index-worker'
import { bundleIndexWorker } from './index-worker-bundle'

/** Records enough for an answer of several pieces (about 9 MB serialized). */
const RECORDS = 100_000

let base: string
let workerFile: string
beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'worfy-index-answer-label-')))
  workerFile = (await bundleIndexWorker(base, join(__dirname, 'big-answer-index-worker.ts'))).file
})
afterAll(() => {
  removeTestTree(base)
})

describe('a big answer of the transcript index, taken by the main process', () => {
  it('is written by the watchdog under the label of its question, and is the answer the index gave', async () => {
    const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { records: RECORDS } }))
    const blocks: Block[] = []
    // Every callback is kept, however short: the time of the answer is in the blocks of its label.
    const watchdog = startWatchdog({ write: (block) => blocks.push(block), thresholdMs: 0, schedule: () => () => undefined })
    let answer: unknown
    try {
      answer = await index.port.otherProjects({ root: '/projects/p', since: '2026-12-01T00:00:00.000Z' }, 'linux')
    } finally {
      watchdog.stop()
      await index.close()
    }
    expect(isDeepStrictEqual(answer, bigAnswer(RECORDS))).toBe(true)
    const labelled = blocks.filter((block) => block.label === 'transcriptIndex.otherProjects')
    expect(labelled.length, 'blocks under the label of the question').toBeGreaterThan(0)
    expect(labelled.reduce((sum, block) => sum + block.ms, 0), 'ms under the label of the question').toBeGreaterThan(0)
  })
})
