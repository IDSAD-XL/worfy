// A timer to a moment of the clock on the wall, for the window; main has wallTimer (src/main/autopilot/limits-wait.ts).

/** The longest one timer runs: it stands still while the computer sleeps, so the clock is read again after it. */
const LOOK_MS = 60_000

/** Calls `fire` once the clock reaches `at` (ms since the epoch), within LOOK_MS after a sleep over it; answers the cancel. */
export function atWallTime(at: number, fire: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const look = (): void => {
    if (Date.now() >= at) fire()
    else wait()
  }
  const wait = (): void => {
    timer = setTimeout(look, Math.min(Math.max(at - Date.now(), 0), LOOK_MS))
  }
  wait()
  return () => clearTimeout(timer)
}
