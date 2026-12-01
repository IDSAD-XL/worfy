// The messages between the main process and the worker thread of the transcript index (worker.ts, client.ts): a
// question with its id, its answer or its error with the same id. Plain data only: they are cloned across the thread.
// A flush also carries a shared buffer, which the worker sets and wakes once the index is saved (Atomics), so the main
// process can wait for it while it quits.
import type { ClaudePart, ProjectTranscriptsInput } from '../../work-track/transcripts'
import type { OtherProjectsInput } from '../other-projects'
import type { OtherProjectsAnswer } from './index'

export interface IndexQuestions {
  projectTranscripts: { args: [input: ProjectTranscriptsInput, platform: NodeJS.Platform]; answer: ClaudePart }
  otherProjects: { args: [input: OtherProjectsInput, platform: NodeJS.Platform]; answer: OtherProjectsAnswer }
}

export type IndexMethod = keyof IndexQuestions

export type IndexRequest = { [M in IndexMethod]: { id: number; method: M; args: IndexQuestions[M]['args'] } }[IndexMethod] | { id: number; method: 'flush'; done: SharedArrayBuffer }

export type IndexReply = { id: number; ok: true; answer: unknown } | { id: number; ok: false; error: { message: string; code?: string } }

/** What answers the questions: the index itself (TranscriptIndex, or the saving one of store.ts). */
export interface IndexAnswers {
  projectTranscripts(...args: IndexQuestions['projectTranscripts']['args']): Promise<ClaudePart>
  otherProjects(...args: IndexQuestions['otherProjects']['args']): Promise<OtherProjectsAnswer>
  /** Saves now what changed; none to save — nothing. */
  flush?(): void
}

/** An error as it crosses the thread: its message and its code (ENOENT, EISDIR) only. */
export function errorOf(error: unknown): { message: string; code?: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? { message, code } : { message }
}

/** The error again on the side that asked. */
export function errorFrom(error: { message: string; code?: string }): Error {
  return Object.assign(new Error(error.message), error.code === undefined ? {} : { code: error.code })
}

/** Answers the questions that come through `port` with `index`, each reply with its question's id. */
export function serve(port: { on(event: 'message', listener: (request: IndexRequest) => void): unknown; postMessage(reply: IndexReply): void }, index: IndexAnswers): void {
  port.on('message', (request) => {
    if (request.method === 'flush') {
      try {
        index.flush?.()
      } finally {
        const flag = new Int32Array(request.done)
        Atomics.store(flag, 0, 1)
        Atomics.notify(flag, 0)
      }
      return
    }
    const answer = request.method === 'projectTranscripts' ? index.projectTranscripts(...request.args) : index.otherProjects(...request.args)
    answer.then(
      (value) => port.postMessage({ id: request.id, ok: true, answer: value }),
      (error: unknown) => port.postMessage({ id: request.id, ok: false, error: errorOf(error) }),
    )
  })
}
