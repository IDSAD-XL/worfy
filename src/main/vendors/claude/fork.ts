// Main's side of «Fork from here» (worfy-polish ticket 180): each fork runs in a worker thread of its own, started from
// the file electron-vite builds of fork-worker.ts (`?modulePath`: a bundle of its own next to the main process's,
// packaged with it); main gets the new Session's id or the words of a refusal, and parses nothing of a transcript
// (ADR-0116, point 7). Imported at the first fork (history.ts), so a test that loads the driver needs no such file.
//
// A worker that cannot start, dies or does not answer in time is a refusal, never a copy made in main; the file it was
// writing is removed. A copy that was not told of yet — the thread stopped right between making the file and saying
// so — or one of an app that was killed meanwhile stays.
import { rm } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { FORK_REFUSALS } from '../../../shared/ipc/sessions'
import { forkFile } from './fork-copy'
import workerPath from './fork-worker?modulePath'
import type { ForkReply, ForkStart } from './fork-worker'

/** How long a fork may take before its worker is stopped: a bound of the app, not of a test. */
const FORK_DEADLINE_MS = 60_000

const startWorker = (start: ForkStart): Worker => new Worker(workerPath, { workerData: start, name: 'worfy fork' })

/**
 * Copies the transcript at `path`, of the Session `sessionId`, up to the message of record `messageUuid` (fork-copy.ts);
 * answers the id of the new Session.
 */
export function forkTranscript(
  path: string,
  sessionId: string,
  messageUuid: string,
  { start = startWorker, deadlineMs = FORK_DEADLINE_MS }: { start?: (start: ForkStart) => Worker; deadlineMs?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = start({ path, sessionId, messageUuid })
    } catch (cause) {
      return reject(new Error(FORK_REFUSALS.stopped, { cause }))
    }
    /** The file the worker writes now. */
    let half: string | null = null
    let over = false
    const end = (): boolean => {
      clearTimeout(timer)
      if (over) return false
      return (over = true)
    }
    /** The worker is gone or stopped without an answer. */
    const stopped = async (cause: unknown): Promise<void> => {
      if (!end()) return
      console.warn('worfy: the worker of a fork stopped:', cause)
      // The thread is over before its file goes: it writes no more of it.
      await worker.terminate().catch(() => undefined)
      if (half !== null) await rm(half, { force: true }).catch(() => undefined)
      reject(new Error(FORK_REFUSALS.stopped, { cause }))
    }
    const timer = setTimeout(() => void stopped(new Error(`no answer within ${deadlineMs} ms`)), deadlineMs)
    timer.unref()
    // The worker never keeps the app running: it quits when the app does.
    worker.unref()
    worker.on('message', (reply: ForkReply) => {
      if ('writing' in reply) half = forkFile(path, sessionId, reply.writing)
      else if (!end()) return
      else if ('forked' in reply) resolve(reply.forked)
      else reject(new Error(reply.refused))
    })
    worker.on('error', (error) => void stopped(error))
    worker.on('exit', (code) => void stopped(new Error(`exit code ${code}`)))
  })
}
