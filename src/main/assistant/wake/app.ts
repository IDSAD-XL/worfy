// The decision to wake the Assistant in the running app (worfy-assistant ticket 06): the planner (planner.ts) over
// the app's attention core with the items of the other Machine of the pair, duties, Limits, usage ledger and work hours,
// run by the loop (loop.ts).
//
// Nothing starts it yet: the Assistant is off until the user turns it on (ADR-0114, decision 10), and its Session is
// ticket 10. That ticket calls startAssistantWake() with the function that starts a Session on each wake; the closed
// list of actions (ticket 08) calls escalate() of the answer, the conversation (ticket 14) userMessage().
import { join } from 'node:path'
import { limitsOfModel } from '../../../shared/agent/limits'
import { workHoursOf } from '../../../shared/assistant/schedule/settings'
import { dailyWakeLimitOf } from '../../../shared/assistant/settings'
import { appLimits } from '../../agent/limits'
import { appNow } from '../../clock'
import { appSettingsStore } from '../../settings/store'
import { dataRoot } from '../../storage/paths'
import { ASSISTANT_SESSION_MODEL } from '../../vendors/claude/assistant-session'
import { appAssistantUsage } from '../budget/ledger'
import { appDuties } from '../duties/app'
import { appJoinedAway, appJoinedCore, appJoinedItems, appJoinedUnread } from '../home/joined-app'
import type { PowerEvents } from '../schedule/scheduler'
import { fileWakeStore, onResume, onSettingsChange, runWakeLoop, WAKE_FILE, type WakeLoop, type WakeLoopOptions } from './loop'
import { WakePlanner } from './planner'

/**
 * Starts the decision to wake over the app's attention core and follows the system's wake (`power`: Electron's
 * powerMonitor); null while the core is not running.
 */
export function startAssistantWake(onWake: WakeLoopOptions['onWake'], power: PowerEvents): WakeLoop | null {
  const core = appJoinedCore()
  if (core === null) return null
  const limits = appLimits()
  const duties = appDuties()
  const planner = new WakePlanner({
    now: appNow,
    items: () => appJoinedItems(core),
    visible: (items) => duties.visible(items),
    away: (id) => appJoinedAway(core, id),
    workHours: () => workHoursOf(appSettingsStore().get()),
    limits: () => limitsOfModel(limits.snapshot(), ASSISTANT_SESSION_MODEL),
    ledger: appAssistantUsage(),
    store: fileWakeStore(join(dataRoot(), WAKE_FILE)),
    dailyWakeLimit: () => dailyWakeLimitOf(appSettingsStore().get()),
  })
  return runWakeLoop({ planner, now: appNow, onWake, unread: appJoinedUnread, changes: [(listener) => core.subscribe(listener), (listener) => limits.subscribe(listener), (listener) => duties.onChange(listener), onResume(power), onSettingsChange(appSettingsStore())] })
}
