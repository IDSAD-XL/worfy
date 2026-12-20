// Handlers of the `habits` domain (src/shared/ipc/habits.ts; worfy-habits ticket 02): the owner's Habits, written only
// from worfy's window. These are the only callers of the store's writes (src/main/habits/store.ts).
import { MAX_ENABLED } from '../../shared/habits'
import { habitsAdd, habitsList, habitsRemove, habitsUpdate } from '../../shared/ipc/habits'
import { appHabitStore, type HabitStore } from '../habits/store'
import { defineHandler, type HandlerModule } from './index'

export interface HabitsDeps {
  store: Pick<HabitStore, 'list' | 'addHabit' | 'updateHabit' | 'removeHabit'>
}

export function habitsHandlers(deps: HabitsDeps): HandlerModule {
  return [
    defineHandler(habitsList, ({ projectId }) => ({ habits: deps.store.list(projectId), maxEnabled: MAX_ENABLED })),
    defineHandler(habitsAdd, ({ projectId, ...habit }) => ({ habit: deps.store.addHabit(projectId, habit) })),
    defineHandler(habitsUpdate, ({ projectId, id, ...change }) => ({ habit: deps.store.updateHabit(projectId, id, change) })),
    defineHandler(habitsRemove, ({ projectId, id }) => {
      deps.store.removeHabit(projectId, id)
      return {}
    }),
  ] satisfies HandlerModule
}

/** The handlers over the app's store; loading this module reads nothing. */
export default habitsHandlers({
  get store() {
    return appHabitStore()
  },
})
