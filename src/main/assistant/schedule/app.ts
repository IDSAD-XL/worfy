// The scheduler of the Assistant's checks in the running app (worfy-assistant ticket 04): one for the
// Machine, over main's clock (src/main/clock.ts), the app settings of this Machine
// (src/main/settings/store.ts) and the marks of the checks in assistant-check-marks.json of worfy's data
// folder (ADR-0005). startCheckScheduler() starts it once the app is ready and follows the system's sleep
// and the changes of the settings and of the Limits, which a paid check asks first; the checks of sources register on
// checkScheduler() by their kind.
import { join } from 'node:path'
import { limitsOfModel } from '../../../shared/agent/limits'
import { assistantOn } from '../../../shared/assistant/settings'
import { appLimits } from '../../agent/limits'
import { limitsCheck } from '../../agent/limits-gate'
import { appNow } from '../../clock'
import { appSettingsStore } from '../../settings/store'
import { readJsonFile, writeJsonFile } from '../../storage/json-file'
import { dataRoot } from '../../storage/paths'
import { CONNECTOR_CHECK_MODEL } from '../../vendors/claude/connector-check'
import { appAssistantHome } from '../home/app'
import { CHECK_MARKS_FILE, CheckScheduler, checkMarksSchema, followPower, type CheckMarksStore, type PowerEvents } from './scheduler'

export { CHECK_MARKS_FILE }

/**
 * Marks in `file`: no file, or an unreadable one (set aside by readJsonFile), reads as no marks — every
 * kind then goes once at start, as a kind that never ran.
 */
export function fileCheckMarks(file: string): CheckMarksStore {
  return {
    read: () => {
      try {
        return readJsonFile(file, checkMarksSchema) ?? {}
      } catch (error) {
        console.warn(`[assistant] ${file} could not be read, the checks start without marks: ${error instanceof Error ? error.message : String(error)}`)
        return {}
      }
    },
    write: (marks) => writeJsonFile(file, checkMarksSchema, marks),
  }
}

let shared: CheckScheduler | undefined

/** The scheduler of the running app; creating it reads no disk. */
export function checkScheduler(): CheckScheduler {
  shared ??= new CheckScheduler({ now: appNow, settings: () => appSettingsStore().get(), marks: fileCheckMarks(join(dataRoot(), CHECK_MARKS_FILE)),
    // Turned off in Settings, the Assistant checks no source (ticket 15); the change reschedules below. While it works on
    // the other Machine of the pair, the CI of this one's Projects is read here (worfy-assistant-home ticket 01).
    active: (kind) => assistantOn(appSettingsStore().get()) || (kind === 'main-ci' && appAssistantHome().servesPair()),
    // Every paid check, of Slack and of Jira, asks this one model (worfy-polish ticket 615).
    limits: (call) => {
      const verdict = limitsCheck(limitsOfModel(appLimits().snapshot(), CONNECTOR_CHECK_MODEL), call, appNow())
      return verdict.ok ? null : verdict.until
    },
  })
  return shared
}

/** Starts the scheduler, follows `power`, the settings, where the Assistant works and the Limits; answers a function that stops all of it. */
export function startCheckScheduler(power: PowerEvents): () => void {
  const scheduler = checkScheduler()
  const reschedule = (): void => scheduler.reschedule()
  appSettingsStore().on('changed', reschedule)
  const stopHome = appAssistantHome().onChange(reschedule)
  const stopLimits = appLimits().subscribe(reschedule)
  const stopPower = followPower(scheduler, power)
  scheduler.start()
  return () => {
    scheduler.stop()
    stopPower()
    stopLimits()
    stopHome()
    appSettingsStore().off('changed', reschedule)
  }
}
