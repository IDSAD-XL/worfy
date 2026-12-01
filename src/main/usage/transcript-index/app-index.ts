// The app's transcript index (worfy-polish ticket 193): one worker thread for the Limits ledger and Work track, started
// at their first question from the file electron-vite builds of worker.ts (`?modulePath`: a bundle of its own next to
// the main process's, in out/main/, packaged with it). Imported lazily by src/main/ipc/ledger.ts and
// src/main/ipc/work-track.ts, so a test that loads them starts no thread.
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { app } from 'electron'
import { claudeHome, dataRoot } from '../../storage/paths'
import workerPath from './worker?modulePath'
import { inThread, WorkerIndex, withFallback, type TranscriptIndexPort } from './client'
import type { IndexAnswers } from './protocol'
import { startIndex, type IndexStart } from './start'

/** How long the app's quit waits for the index to be saved. */
const FLUSH_ON_QUIT_MS = 2_000

let shared: TranscriptIndexPort | undefined

/** The index of the app, made on first use. */
export function appTranscriptIndex(): TranscriptIndexPort {
  if (shared !== undefined) return shared
  // Its state on disk in worfy's data folder (ADR-0005, the Amendment of 2026-12-01), never in the Claude home.
  const start: IndexStart = { home: claudeHome(), folder: join(dataRoot(), 'usage-index') }
  const worker = new WorkerIndex(() => new Worker(workerPath, { workerData: start, name: 'worfy transcript index' }))
  /** The index in this thread, once the worker could not start. */
  let local: IndexAnswers | null = null
  app.on('will-quit', () => {
    worker.flushSync(FLUSH_ON_QUIT_MS)
    local?.flush?.()
  })
  shared = withFallback(worker.port, () => inThread((local = startIndex(start))))
  return shared
}
