// The worker thread of the transcript index with no watch (src/main/usage/transcript-index/worker.ts has one): every
// question lists and states anew, so a test that writes a transcript and asks at once waits for no file event.
import { parentPort, workerData } from 'node:worker_threads'
import { TranscriptIndex } from '../../src/main/usage/transcript-index/index'
import { serve } from '../../src/main/usage/transcript-index/protocol'
import type { IndexStart } from '../../src/main/usage/transcript-index/start'

if (parentPort === null) throw new Error('The transcript index runs in a worker thread')
serve(parentPort, new TranscriptIndex({ ...(workerData as Pick<IndexStart, 'home' | 'homes'>) }))
