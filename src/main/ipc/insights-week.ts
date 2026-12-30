// Handlers of the weekly analytics (src/shared/ipc/insights-week.ts; worfy-insights ticket 12) over the key and the weeks of this
// computer (src/main/insights/week/weeks.ts). Every window hears when there is a key and when there is none any more.
import { join } from 'node:path'
import { insightsWeekChanged, insightsWeekHas, insightsWeekRead, insightsWeekSetKey } from '../../shared/ipc/insights-week'
import { toEveryWindow } from '../broadcast'
import { addressHere, versionHere } from '../insights'
import { OwnerWeeks } from '../insights/week/weeks'
import { dataRoot } from '../storage/paths'
import { defineHandler, emit, type HandlerModule } from './index'

export function insightsWeekHandlers(weeks: () => OwnerWeeks, tell: (has: boolean) => void): HandlerModule {
  return [
    defineHandler(insightsWeekHas, () => weeks().hasKey()),
    defineHandler(insightsWeekSetKey, (key) => {
      try {
        if (key === null) weeks().removeKey()
        else weeks().setKey(key)
      } finally {
        tell(weeks().hasKey())
      }
    }),
    defineHandler(insightsWeekRead, (week) => weeks().read(week)),
  ]
}

let shared: OwnerWeeks | undefined
/** Those of the running app; made at the first call, which reads the data folder. */
const appWeeks = (): OwnerWeeks => (shared ??= new OwnerWeeks({ folder: join(dataRoot(), 'insights', 'week'), address: addressHere, version: versionHere }))

export default insightsWeekHandlers(appWeeks, (has) => toEveryWindow((client) => emit(client, insightsWeekChanged, has)))
