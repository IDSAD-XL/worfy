// The Limits for the toolbar: what main knows (`limits.open`) — Claude's windows and those of every
// other Vendor signed in to — kept current through `limits.changed`, and a clock that redraws the bars
// so old data is dimmed in time. A window on a Linked machine shows the Limits of this Machine too: that one answers the
// same channel since worfy-mobile ticket 21, so this Machine is named (invokeOn, subscribeOn).
import { useEffect, useState } from 'react'
import { emptyLimitsView, type LimitsView } from '../../shared/agent/limits'
import { invokeOn, subscribeOn } from '../ipc'

/** How often the bars are redrawn, so a bar is dimmed once its data gets old. */
const REDRAW_MS = 60 * 1000

/** The Limits from main, kept current through `limits.changed`; empty until the first answer. */
export function useLimits(): LimitsView {
  const [state, setState] = useState<LimitsView>(emptyLimitsView)
  useEffect(() => {
    let active = true
    let changed = false
    let unsubscribe = (): void => undefined
    try {
      unsubscribe = subscribeOn(null, 'limits.changed', (next) => {
        changed = true
        setState(next)
      })
    } catch (error) {
      // No bridge (the preload did not run): show what limits.open answers rather than taking
      // the whole window down, as the other views do.
      console.error('limits.changed: cannot subscribe', error)
    }
    void invokeOn(null, 'limits.open').then((result) => {
      // A change that arrived first is newer than this snapshot.
      if (!active || changed) return
      if (result.ok) setState(result.value)
      else console.error('limits.open failed:', result.error)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])
  return state
}

/** The current time, refreshed every minute. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), REDRAW_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}
