// The steps of the long reads of the Claude home (worfy-polish ticket 619): a folder listed, a file stated, a part of a
// transcript read, a file of the transcript index loaded; and of the Limits ledger made of them. The worker thread of the
// transcript index listens, so the main process can tell a worker that works for longer than a question waits from one that
// hangs (src/main/usage/transcript-index/client.ts). No listener, as in the main process: a call that does nothing.
let listener: (() => void) | null = null

/** One step of a read is done. */
export const stepDone = (): void => listener?.()

/** Has `told` called at each step in this thread, in place of the listener before it. */
export function onStep(told: () => void): void {
  listener = told
}
