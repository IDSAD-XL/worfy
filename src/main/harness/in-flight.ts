// The reads and installs of the Harness that run now (HarnessInstaller, src/main/harness/install.ts): a restart worfy makes
// by itself waits for them (src/main/update/restart.ts, worfy-polish ticket 575). A worfy that has just been updated reads
// the state of its Harness from Claude Code and Codex, and the next Update may be ready at that moment.
let inFlight = 0

/** Whether a read or an install of the Harness runs in this process. */
export const harnessWorks = (): boolean => inFlight > 0

/** Counts `work` until it settles; answers it as it is. */
export function harnessWork<T>(work: Promise<T>): Promise<T> {
  inFlight += 1
  const over = (): void => {
    inFlight -= 1
  }
  work.then(over, over)
  return work
}
