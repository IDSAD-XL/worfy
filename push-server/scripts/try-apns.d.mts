export interface Steps {
  /** Runs `cf` in the folder of the small Worker and returns what it printed. Throws when it fails. */
  cf: (...args: string[]) => string
  fetch: (address: string) => Promise<Response>
  say: (line: string) => void
  wait: (ms: number) => Promise<unknown>
  /** The program that is stopped by a signal: this one, unless a test gives another. */
  program?: { on: (signal: string, stop: () => void) => unknown; exit: (code: number) => unknown }
}
export function tryApns(steps: Steps): Promise<boolean>
