// The toast «Fixed: …» (worfy-insights ticket 11): which errors this person had are fixed in the running build. Main chooses
// them (src/main/insights/fixed/) and gives them to one window; they come after the start, under the toast of the Update, or
// as soon as the server has answered.
//
// - It waits for the end of the last restart to be told (toasts.ts, restartTold), and does not come while that end is a
//   roll back or an Update that failed: main keeps it until the next one.
// - It stays until it is closed: three lines take longer to read than a `success` toast stands.
// - Main hears that they were shown once the toast stood in a window in front for NOTICE_SEEN_MS, or was closed by the person.
//   Until then they are the person's to see: a window closed at once loses nothing, and they come at the next start.
// - The switch «Send daily reports» turned off takes it away.
import type { FixedLines } from '../../shared/ipc/insights'
import { followInsights, useInsights, watchSeen } from '../insights/store'
import { hasPreloadBridge, invoke, subscribe } from '../ipc'
import { dismissToast, isToastShown, MAX_SHOWN, showToast, shownToasts, toasts } from '../toast/toasts'
import { RESTART_RESULT_KEY, restartTold } from './toasts'

export const FIXED_KEY = 'update-fixed'

/** Whether the toast may stand now. */
function allowedNow(): boolean {
  const { last } = restartTold.getState()
  return useInsights.getState().state?.on === true && (last === null || (last?.ok === true && last.action !== 'rollback'))
}

let installed = false

/** Follows main and draws the toast; once per window load (main.tsx). */
export function installFixedToast(): void {
  if (installed || !hasPreloadBridge()) return
  installed = true
  let allowed = false
  /** What main gave this window: on screen, or waiting for a place there. */
  let offer: FixedLines | null = null
  let drawn = false
  /** Main has written down that the person saw `offer`. */
  let told = false
  /** What the person closed in this window: it does not come back when main could not write that down. */
  const closed = new Set<string>()
  let asked = 0
  let unwatch: (() => void) | undefined

  const tell = async (id: string): Promise<void> => {
    if (told) return
    const result = await invoke('insights.fixedShown', id)
    if (!result.ok) console.error('insights.fixedShown failed:', result.error)
    else if (offer?.id === id) {
      told = true
      unwatch?.()
    }
  }

  const forget = (): void => {
    unwatch?.()
    unwatch = undefined
    offer = null
    drawn = false
    told = false
  }

  const draw = (): void => {
    if (offer === null) return
    const shown = shownToasts(toasts.getState())
    // One more would push the toast of the Update off the screen: that one goes by itself in a moment.
    if (shown.length >= MAX_SHOWN && shown.some(({ id }) => id === RESTART_RESULT_KEY)) return
    drawn = true
    const { lines } = offer
    showToast({ kind: 'action', key: FIXED_KEY, testId: FIXED_KEY, text: lines.join(' '), ...(lines.length > 1 && { lines }), actions: [{ label: 'Got it', run: () => undefined }] })
  }

  const put = (next: FixedLines | null): void => {
    const stood = drawn
    forget()
    offer = next
    if (next !== null) draw()
    else if (stood) dismissToast(FIXED_KEY)
  }

  const ask = (): void => {
    // The person may still read those that were told already: the next ones wait until they are closed.
    if (!allowed || told) return
    const mine = (asked += 1)
    void invoke('insights.fixed').then((result) => {
      if (mine !== asked || !allowed || told) return
      if (!result.ok) {
        console.error('insights.fixed failed:', result.error)
        return
      }
      const next = result.value !== null && closed.has(result.value.id) ? null : result.value
      if (next?.id !== offer?.id) put(next)
    })
  }

  const follow = (): void => {
    if (allowed === allowedNow()) return
    allowed = !allowed
    if (allowed) ask()
    else put(null)
  }

  toasts.subscribe((state) => {
    if (offer === null) return
    if (!drawn) draw()
    else if (!isToastShown(FIXED_KEY)) {
      const { id } = offer
      closed.add(id)
      const done = tell(id)
      forget()
      void done.then(ask)
    } else if (unwatch === undefined && shownToasts(state).some((toast) => toast.id === FIXED_KEY)) {
      const { id } = offer
      unwatch = watchSeen(() => void tell(id))
    }
  })
  try {
    subscribe('insights.fixedChanged', ask)
  } catch (error) {
    console.error('insights.fixedChanged: cannot subscribe', error)
  }
  useInsights.subscribe(follow)
  restartTold.subscribe(follow)
  followInsights()
  follow()
}
