export interface Steps {
  /** Runs `cf` in the folder of the small Worker and returns what it printed. Throws when it fails. */
  cf: (...args: string[]) => string
  fetch: (address: string) => Promise<Response>
  say: (line: string) => void
  wait: (ms: number) => Promise<unknown>
}
export function tryApns(steps: Steps): Promise<boolean>
