// The window's side of the daily Reports (worfy-insights ticket 05; ADR-0130, point 6): what main says of them, and whether
// this window shows the notice that comes before the first one (InsightsNotice.tsx).
//
// Main gives the notice to one window: the first in front that asks (`insights.tell`). It waits for First run, which has the
// same text of its own. The person counts as told once either stood for NOTICE_SEEN_MS in a window in front, or its button was
// pressed. The channels are `local`: a window on a Project of a Linked machine speaks of its own Machine.
import { useEffect, useEffectEvent } from 'react'
import { create } from 'zustand'
import type { InsightsState } from '../../shared/ipc/insights'
import { NOTICE_SEEN_MS } from '../../shared/insights/notice'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'
import { useFirstRun } from '../shell/first-run-store'

interface InsightsStore {
  /** Null until main has answered. */
  state: InsightsState | null
  /** `closed`: by the person, so it does not come back in this window, whatever main could save. */
  notice: 'none' | 'shown' | 'closed'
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
    useInsights.setState({ state })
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
    if (!result.ok) console.error('insights.told failed:', result.error)
  })
}

export function closeNotice(): void {
  tellMain()
  useInsights.setState({ notice: 'closed' })
}

/** First run told the person: the notice has nothing left to say. */
export const toldInFirstRun = closeNotice

/** Calls `seen` once `shown` held for NOTICE_SEEN_MS in one go while the window was in front. */
export function useSeen(shown: boolean, seen: () => void): void {
  const onSeen = useEffectEvent(seen)
  useEffect(() => {
    if (!shown) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = (): void => {
      clearTimeout(timer)
      if (document.hasFocus() && document.visibilityState === 'visible') timer = setTimeout(() => onSeen(), NOTICE_SEEN_MS)
    }
    look()
    window.addEventListener('focus', look)
    window.addEventListener('blur', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', look)
      window.removeEventListener('blur', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [shown])
}

/** Whether this window shows the notice now. */
export function useInsightsNotice(): boolean {
  useEffect(followInsights, [])
  const state = useInsights((store) => store.state)
  const notice = useInsights((store) => store.notice)
  const firstRun = useFirstRun((store) => store.starting || store.open)
  const asks = state?.toTell === true && notice === 'none' && !firstRun
  useEffect(() => {
    if (!asks) return
    const ask = (): void => {
      if (!document.hasFocus()) return
      void invoke('insights.tell').then((result) => {
        if (result.ok && result.value && useInsights.getState().notice === 'none') useInsights.setState({ notice: 'shown' })
      })
    }
    ask()
    window.addEventListener('focus', ask)
    return () => window.removeEventListener('focus', ask)
  }, [asks])
  const shown = notice === 'shown' && !firstRun && state?.on === true
  useSeen(shown, tellMain)
  return shown
}
