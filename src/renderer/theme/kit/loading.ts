// The rules of waiting, one place for every view (worfy-polish ticket 621): what Skeleton.tsx draws while something is
// read, and when. A quick answer shows nothing, so the view does not blink; a long one says so in words, with the name of
// the Linked machine the window reads from.
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'

/** A wait shorter than this shows nothing. */
export const LOADING_SHOWN_MS = 150
/** After this long the outlines alone look like a fault: words stand over them. */
export const LOADING_LONG_MS = 5000

/** `held`: too short to show yet; `shown`; `long`: with the words. */
export type WaitPhase = 'held' | 'shown' | 'long'

/** The phase of a wait of `waited` ms. */
const phaseAt = (waited: number): WaitPhase => (waited >= LOADING_LONG_MS ? 'long' : waited >= LOADING_SHOWN_MS ? 'shown' : 'held')

/** How long the component that calls it has waited: from its first render, or from `since` (useWaitSince). */
export function useWait(since?: number): WaitPhase {
  const [start] = useState(() => since ?? performance.now())
  const [phase, setPhase] = useState(() => phaseAt(performance.now() - start))
  useEffect(() => {
    const waited = performance.now() - start
    const timers = [LOADING_SHOWN_MS, LOADING_LONG_MS].filter((ms) => ms > waited).map((ms) => setTimeout(() => setPhase(phaseAt(ms)), ms - waited))
    return () => timers.forEach(clearTimeout)
  }, [start])
  return phase
}

/**
 * When the wait for `of` began, for a wait whose outlines more than one component draws in turn: held above them, it goes
 * on as one gives way to the next. null: nothing is waited for, and the next wait is a new one. `first`: the wait the
 * caller itself was mounted in began then.
 */
export function useWaitSince(of: string | null, first?: number): number {
  const [wait, setWait] = useState(() => ({ of, at: first ?? performance.now() }))
  // React renders the caller again with the new one before it draws anything.
  if (wait.of !== of) setWait(() => ({ of, at: performance.now() }))
  return wait.at
}

/** The name of the Linked machine whose Projects the window shows (machines/LoadingFromMachine.tsx); null in a window on this Machine. */
export const LoadingFrom = createContext<string | null>(null)

/** The words of a long wait. `here`: this Machine itself reads it, whatever Machine the window shows. */
export function useLongWords(here = false): string {
  const from = useContext(LoadingFrom)
  return from === null || here ? 'Still loading\u2026' : `Still loading from ${from}\u2026`
}

function onVisibility(changed: () => void): () => void {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/** `data-still` of what moves: set while the window is hidden, where nobody sees it move (skeleton.css, spinner.css). */
export function useStill(): '' | undefined {
  return useSyncExternalStore(onVisibility, () => document.visibilityState === 'hidden') ? '' : undefined
}
