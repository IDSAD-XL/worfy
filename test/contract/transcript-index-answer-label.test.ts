// How the main process takes a big answer of the transcript index's worker (worfy-polish ticket 249): the main-thread
// watchdog (src/main/perf/watchdog.ts) writes the time it spends on it under the label of the question,
// `transcriptIndex.<method>`, not as `unknown`. A clone of the answer would be deserialized in Node's native code before
// any callback runs, where no label reaches. The worker is bundled as the app's is and serves an index that reads no file
// (test/contract/big-answer-index-worker.ts). An answer taken in pieces still goes to its own question when a later
// small one overtakes it, its question's deadline ends when it comes, and its worker quitting meanwhile fails it not; an
// answer the worker cannot serialize is its question's error.
import { once } from 'node:events'
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { Worker } from 'node:worker_threads'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startWatchdog, type Block } from '../../src/main/perf/watchdog'
import { WorkerIndex, workerStopped } from '../../src/main/usage/transcript-index/client'
import { pack, type Packed } from '../../src/main/usage/transcript-index/pack'
import type { ProjectTranscriptsInput } from '../../src/main/work-track/transcripts'
import { removeTestTree } from '../remove'
import { bigAnswer, SMALL_ANSWER, type BigAnswerWorkerData } from './big-answer-index-worker'
import { bundleIndexWorker } from './index-worker-bundle'

/** Records enough for an answer of several pieces (about 9 MB serialized). */
const RECORDS = 100_000
const OTHERS = { root: '/projects/p', since: '2026-12-01T00:00:00.000Z' }
const PROJECT: ProjectTranscriptsInput = { root: '/projects/p', period: { kind: 'week', start: '2026-12-01T00:00:00.000Z' }, now: '2026-12-03T00:00:00.000Z', canvas: [] }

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
      answer = await index.port.otherProjects(OTHERS, 'linux')
    } finally {
      watchdog.stop()
      await index.close()
    }
    expect(isDeepStrictEqual(answer, bigAnswer(RECORDS))).toBe(true)
    const labelled = blocks.filter((block) => block.label === 'transcriptIndex.otherProjects')
    expect(labelled.length, 'blocks under the label of the question').toBeGreaterThan(0)
    expect(labelled.reduce((sum, block) => sum + block.ms, 0), 'ms under the label of the question').toBeGreaterThan(0)
  })

  it('goes to the question it answers when a small answer to a later question overtakes it', async () => {
    const index = new WorkerIndex(() => new Worker(workerFile, { workerData: { records: RECORDS, afterSmall: true } satisfies BigAnswerWorkerData }))
    const settled: string[] = []
    try {
      const big = index.port.otherProjects(OTHERS, 'linux').then((answer) => (settled.push('big'), answer))
      const small = index.port.projectTranscripts(PROJECT, 'linux').then((answer) => (settled.push('small'), answer))
      const [bigGot, smallGot] = await Promise.all([big, small])
      expect(settled).toEqual(['small', 'big'])
      expect(smallGot).toEqual(SMALL_ANSWER)
      expect(isDeepStrictEqual(bigGot, bigAnswer(RECORDS))).toBe(true)
    } finally {
      await index.close()
    }
  })

  it('that cannot be serialized is the error of its question, the worker still running', async () => {
    let started = 0
    const index = new WorkerIndex(() => (started++, new Worker(workerFile, { workerData: { records: 0, unpackable: true } satisfies BigAnswerWorkerData })))
    try {
      const error: unknown = await index.port.otherProjects(OTHERS, 'linux').catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/could not be cloned/u)
      expect(workerStopped(error)).toBe(false)
      // The worker that failed to pack still answers.
      expect(await index.port.projectTranscripts(PROJECT, 'linux')).toEqual(SMALL_ANSWER)
      expect(started).toBe(1)
    } finally {
      await index.close()
    }
  })
})

describe('a packed answer of a worker, taken in pieces', () => {
  /** A worker that answers its first question with `packed` — and, `exit`, quits at once after it posted it. */
  const fake = (packed: Packed, exit: boolean) =>
    new Worker(
      `const { parentPort, workerData } = require('node:worker_threads'); parentPort.on('message', (m) => { parentPort.postMessage({ id: m.id, ok: true, packed: workerData.packed }); if (workerData.exit) setImmediate(() => process.exit(0)) })`,
      { eval: true, workerData: { packed, exit } },
    )
  const packed = pack(bigAnswer(RECORDS)).packed

  /** A WorkerIndex over `fake`, its workers' exits counted. */
  function fakeIndex(exit: boolean, deadlineMs?: number) {
    const exits: Promise<unknown>[] = []
    let exited = 0
    const index = new WorkerIndex(() => {
      const worker = fake(packed, exit)
      worker.once('exit', () => (exited += 1))
      exits.push(once(worker, 'exit'))
      return worker
    }, deadlineMs)
    return { index, exits, exited: () => exited }
  }

  it('is the answer of its question when its worker quits while it is taken', async () => {
    const { index, exits } = fakeIndex(true)
    try {
      const answer = await index.port.otherProjects(OTHERS, 'linux')
      expect(isDeepStrictEqual(answer, bigAnswer(RECORDS))).toBe(true)
      // The worker did quit: its exit did not fail the question it had answered.
      await exits[0]
      expect(exits).toHaveLength(1)
    } finally {
      await index.close()
    }
  })

  it('ends the deadline of its question when it comes: the worker that answered is not stopped after it', async () => {
    const deadlineMs = 200
    const { index, exits, exited } = fakeIndex(false, deadlineMs)
    try {
      const answer = await index.port.otherProjects(OTHERS, 'linux')
      expect(isDeepStrictEqual(answer, bigAnswer(RECORDS))).toBe(true)
      // Past the deadline the question had: a deadline still running would have stopped the worker by now.
      await delay(3 * deadlineMs)
      expect(exited()).toBe(0)
      expect(exits).toHaveLength(1)
    } finally {
      await index.close()
    }
  })
})
