// The one timer of the window for the time of the status lines (worfy-agent-activity ticket 02): every line shown
// reads the same clock, and one interval ticks it once a second while at least one line is shown. A line has no timer
// of its own, so dozens of lines on the Canvas and in the Session view cost one interval, not one each.
import { useEffect, useState } from 'react'

const TICK_MS = 1000

const listeners = new Set<(now: number) => void>()
let timer: ReturnType<typeof setInterval> | null = null

function tick(): void {
  const now = Date.now()
  for (const listener of listeners) listener(now)
}

/** Listens to the clock: the interval starts with the first listener and stops when the last one goes. */
function listen(listener: (now: number) => void): () => void {
  listeners.add(listener)
  timer ??= setInterval(tick, TICK_MS)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0 || timer === null) return
    clearInterval(timer)
    timer = null
  }
}

/** The time now: taken when the component mounts, then at each tick of the window's clock. */
export function useWindowClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    return listen(setNow)
  }, [])
  return now
}
