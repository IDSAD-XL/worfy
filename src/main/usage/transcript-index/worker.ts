// The entry of the worker thread of the transcript index (worfy-polish ticket 193), built by electron-vite as a file of
// its own (`?modulePath`, app-index.ts). It answers the questions of the main process (protocol.ts) from the index of
// the Claude home it is given. It loads no Electron module: a test bundles it and runs it in plain Node
// (test/contract/transcript-index-worker.test.ts).
import { parentPort, workerData } from 'node:worker_threads'
import { startIndex, type IndexStart } from './start'
import { serve } from './protocol'

if (parentPort === null) throw new Error('The transcript index runs in a worker thread')
serve(parentPort, startIndex(workerData as IndexStart))
