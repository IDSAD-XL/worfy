// The app's transcript index (worfy-polish ticket 193): one worker thread for the Limits ledger and Work track, started
// at their first question from the file electron-vite builds of worker.ts (`?modulePath`: a bundle of its own next to
// the main process's, in out/main/, packaged with it). Imported lazily by src/main/ipc/ledger.ts and
// src/main/ipc/work-track.ts, so a test that loads them starts no thread.
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { app } from 'electron'
import { dataRoot } from '../../storage/paths'
import { claudeHomes } from '../../storage/vendor-homes'
import workerPath from './worker?modulePath'
import { onRefreshTranscript, tellTranscriptChange, type ChangeNote } from './changes'
import { inThread, WorkerIndex, withFallback, type TranscriptIndexPort } from './client'
import { refresh, type IndexAnswers, type IndexRequest } from './protocol'
import { startIndex, type IndexStart } from './start'

/** How long the app's quit waits for the index to be saved. */
const FLUSH_ON_QUIT_MS = 2_000

let shared: TranscriptIndexPort | undefined

/** The index of the app, made on first use. */
export function appTranscriptIndex(): TranscriptIndexPort {
  if (shared !== undefined) return shared
  // Its state on disk in worfy's data folder (ADR-0005, the Amendment of 2026-12-01), never in the Claude home.
  const start: IndexStart = { homes: [], folder: join(dataRoot(), 'usage-index') }
  // The Claude Code folders of the Machine come from the agent environment (worfy-polish ticket 234): the index starts,
  // in its thread or this one, only once they are known.
  const ready = claudeHomes().then((homes) => {
    start.homes = homes
  })
  /** The worker that runs, for what is said to it beside the questions. */
  let running: Worker | null = null
  const worker = new WorkerIndex(() => {
    const thread = new Worker(workerPath, { workerData: start, name: 'worfy transcript index' })
    thread.on('message', (message: Partial<ChangeNote>) => {
      if (message.changed !== undefined) tellTranscriptChange(message.changed)
    })
    thread.on('exit', () => {
      if (running === thread) running = null
      // Its watch is gone with it: the next question starts another, and this has whoever listens ask one.
      tellTranscriptChange({ sessions: null, at: Date.now() })
    })
    return (running = thread)
  })
  /** The index in this thread, once the worker could not start. */
  let local: IndexAnswers | null = null
  app.on('will-quit', () => {
    worker.flushSync(FLUSH_ON_QUIT_MS)
    local?.flush?.()
  })
  onRefreshTranscript((path) => {
    running?.postMessage({ id: -1, method: 'refresh', path } satisfies IndexRequest)
    if (local !== null) refresh(local, path)
  })
  shared = afterReady(ready, withFallback(worker.port, () => inThread((local = startIndex(start, tellTranscriptChange)))))
  return shared
}

/** `port`, each question of which is asked once `ready` has settled. */
function afterReady(ready: Promise<void>, port: TranscriptIndexPort): TranscriptIndexPort {
  const asked = Object.entries(port).map(([method, ask]) => {
    const question = ask as (...each: unknown[]) => Promise<unknown>
    return [
      method,
      async (...args: unknown[]) => {
        await ready
        return question(...args)
      },
    ]
  })
  return Object.fromEntries(asked) as TranscriptIndexPort
}
