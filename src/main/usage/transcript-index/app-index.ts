// The app's transcript index (worfy-polish ticket 193): one worker thread for the Limits ledger and Work track, started
// at their first question from the file electron-vite builds of worker.ts (`?modulePath`: a bundle of its own next to
// the main process's, in out/main/, packaged with it). Imported lazily by src/main/ipc/ledger.ts and
// src/main/ipc/work-track.ts, so a test that loads them starts no thread.
import { Worker } from 'node:worker_threads'
import { app } from 'electron'
import { claudeHome } from '../../storage/paths'
import workerPath from './worker?modulePath'
import { inThread, WorkerIndex, withFallback, type TranscriptIndexPort } from './client'
import { startIndex, type IndexStart } from './start'

/** How long the app's quit waits for the index to be saved. */
const FLUSH_ON_QUIT_MS = 2_000

let shared: TranscriptIndexPort | undefined

/** The index of the app, made on first use. */
export function appTranscriptIndex(): TranscriptIndexPort {
  if (shared !== undefined) return shared
  const start: IndexStart = { home: claudeHome() }
  const worker = new WorkerIndex(() => new Worker(workerPath, { workerData: start, name: 'worfy transcript index' }))
  app.on('will-quit', () => {
    worker.flushSync(FLUSH_ON_QUIT_MS)
  })
  shared = withFallback(worker, () => inThread(startIndex(start)))
  return shared
}
