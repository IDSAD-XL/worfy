// The entry of the worker thread of the transcript index (worfy-polish ticket 193), built by electron-vite as a file of
// its own (`?modulePath`, app-index.ts). It answers the questions of the main process (protocol.ts) from the index of
// the Claude home it is given, and posts a note of the Sessions whose files changed (changes.ts). Its first message says that it loaded, so one that dies
// later is started again rather than given up for the main thread (client.ts). It loads no Electron
// module: a test bundles it and runs it in plain Node (test/contract/transcript-index-worker.test.ts).
import { parentPort, workerData } from 'node:worker_threads'
import type { ChangeNote } from './changes'
import { startIndex, type IndexStart } from './start'
import { serve } from './protocol'

const port = parentPort
if (port === null) throw new Error('The transcript index runs in a worker thread')
serve(
  port,
  startIndex(workerData as IndexStart, (changed) => port.postMessage({ changed } satisfies ChangeNote)),
)
port.postMessage({ ready: true })
