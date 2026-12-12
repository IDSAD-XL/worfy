// The worker thread of the transcript index whose watch runs and tells of nothing (src/main/usage/transcript-index/worker.ts
// has the real one): what a test of a lost event needs.
import { parentPort, workerData } from 'node:worker_threads'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { serve } from '../../src/main/usage/transcript-index/protocol'
import type { IndexStart } from '../../src/main/usage/transcript-index/start'

if (parentPort === null) throw new Error('The transcript index runs in a worker thread')
serve(parentPort, new TranscriptIndex({ ...(workerData as Pick<IndexStart, 'home' | 'homes'>), watch: () => ({ close: () => undefined }) }))
