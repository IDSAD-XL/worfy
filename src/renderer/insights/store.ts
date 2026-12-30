// The window's side of the daily Reports (worfy-insights ticket 05; ADR-0130, point 6): what main says of them, and whether
// this window shows the notice that comes before the first one (InsightsNotice.tsx).
//
// Main gives the notice to one window: the first in front that asks (`insights.tell`), which gives it back when it goes behind
// before the person was told. It waits for First run, which has the same text of its own. The person counts as told once either
// stood for NOTICE_SEEN_MS in a window in front, or its button was pressed; when main could not write that down, the notice
// comes back as a window comes in front again. It comes once more when the server asks this computer to look for causes itself
// (ticket 06), with a paragraph about that. The channels are `local`: a window on a Project of a Linked machine speaks of its own Machine.
import { useEffect, useEffectEvent } from 'react'
import { create } from 'zustand'
import type { InsightsState } from '../../shared/ipc/insights'
import { NOTICE_SEEN_MS } from '../../shared/insights/notice'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'
import { useFirstRun } from '../shell/first-run-store'

interface InsightsStore {
  /** Null until main has answered. */
  state: InsightsState | null
  /** `closed`: by the person. `later`: closed, but main could not save it: it is asked for when the window comes in front again. */
  notice: 'none' | 'shown' | 'closed' | 'later'
}

export const useInsights = create<InsightsStore>(() => ({ state: null, notice: 'none' }))

let started = false

/** Asks main once per window load, and follows it. */
export function followInsights(): void {
  if (started || !hasPreloadBridge()) return
  started = true
  let heard = false
  subscribe('insights.changed', (state) => {
    heard = true
    // There is more to say than the person read: a notice that was closed may come again.
    const anew = state.toTell && useInsights.getState().state?.toTell === false && useInsights.getState().notice === 'closed'
    useInsights.setState({ state, ...(anew ? { notice: 'none' } : {}) })
  })
  void invoke('insights.state').then((result) => {
    if (!result.ok) console.error('insights.state failed:', result.error)
    else if (!heard) useInsights.setState({ state: result.value })
  })
}

/** Tells main that the person was told. */
function tellMain(): void {
  if (useInsights.getState().state?.toTell !== true) return
  void invoke('insights.told').then((result) => {
    if (result.ok) return
    console.error('insights.told failed:', result.error)
    if (useInsights.getState().notice === 'closed') useInsights.setState({ notice: 'later' })
  })
}

export function closeNotice(): void {
  useInsights.setState({ notice: 'closed' })
  tellMain()
  // The next one, with more to say, is for the window that is in front then.
  void invoke('insights.tell', false)
}

/** The window went behind before the person was told: another one may show the notice. */
function giveBack(): void {
  if (useInsights.getState().state?.toTell !== true) return
  useInsights.setState({ notice: 'none' })
  void invoke('insights.tell', false)
}

/** First run told the person: the notice has nothing left to say. */
export const toldInFirstRun = closeNotice

const inFront = (): boolean => document.hasFocus() && document.visibilityState === 'visible'

/** How often a window that shows the notice looks whether it is in front: a page is not always told that worfy went behind. */
const LOOK_MS = 500

/** Calls `seen` once the window was in front for NOTICE_SEEN_MS in one go, `behind` when it is not in front; answers its end. */
export function watchSeen(seen: () => void, behind?: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let held = 0
  const look = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      held += LOOK_MS
      look()
    }, LOOK_MS)
    if (!inFront()) {
      held = 0
      behind?.()
    } else if (held === NOTICE_SEEN_MS) {
      // Once: when main could not save it, the button tries again, and so does the next time in front.
      seen()
    }
  }
  look()
  window.addEventListener('blur', look)
  document.addEventListener('visibilitychange', look)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('blur', look)
    document.removeEventListener('visibilitychange', look)
  }
}

/** The same while `shown` holds. */
export function useSeen(shown: boolean, seen: () => void, behind?: () => void): void {
  const onSeen = useEffectEvent(seen)
  const onBehind = useEffectEvent(() => behind?.())
  useEffect(() => {
    if (!shown) return
    return watchSeen(
      () => onSeen(),
      () => onBehind(),
    )
  }, [shown])
}

/** Whether this window shows the notice now. */
export function useInsightsNotice(): boolean {
  useEffect(followInsights, [])
  const state = useInsights((store) => store.state)
  const notice = useInsights((store) => store.notice)
  const firstRun = useFirstRun((store) => store.starting || store.open)
  const asks = state?.toTell === true && (notice === 'none' || notice === 'later') && !firstRun
  // Each word of main asks again: another window may have given the notice back.
  useEffect(() => {
    if (!asks) return
    const ask = (): void => {
      if (!inFront()) return
      void invoke('insights.tell', true).then((result) => {
        const now = useInsights.getState().notice
        if (result.ok && result.value && (now === 'none' || now === 'later')) useInsights.setState({ notice: 'shown' })
      })
    }
    if (notice === 'none') ask()
    window.addEventListener('focus', ask)
    return () => window.removeEventListener('focus', ask)
  }, [asks, notice, state])
  const shown = notice === 'shown' && !firstRun && state?.on === true
  // Once the person was told, nothing is asked of the clock any more.
  useSeen(shown && state.toTell, tellMain, giveBack)
  return shown
}
