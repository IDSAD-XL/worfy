// The worker thread of one «Fork from here» (worfy-polish ticket 180; ADR-0116, point 7): it copies the transcript
// (fork-copy.ts) and answers main (fork.ts) with the new Session's id or the words of the refusal. No Electron module
// is loaded here.
import { parentPort, workerData } from 'node:worker_threads'
import { copyTranscript } from './fork-copy'

/** What a fork starts with: plain values, cloned into the thread. */
export interface ForkStart {
  /** The transcript to copy. */
  path: string
  /** The Session it is of. */
  sessionId: string
  /** The record of the message the copy ends with. */
  messageUuid: string
}

/** What the worker says: the copy's file is made and being written, then the fork or why there is none. */
export type ForkReply = { writing: string } | { forked: string } | { refused: string }

if (parentPort === null) throw new Error('A fork runs in a worker thread')
const main = parentPort
const say = (reply: ForkReply): void => main.postMessage(reply)
const { path, sessionId, messageUuid } = workerData as ForkStart
copyTranscript(path, sessionId, messageUuid, (forkId) => say({ writing: forkId })).then(
  (forkId) => say({ forked: forkId }),
  (error: unknown) => say({ refused: error instanceof Error ? error.message : String(error) }),
)
