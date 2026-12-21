// Handlers of the `habits` domain (src/shared/ipc/habits.ts; worfy-habits tickets 02 and 07): the owner's Habits, written
// only from worfy's window. These are the only callers of the store's writes (src/main/habits/store.ts). habits.propose
// writes nothing: it drafts a Habit from a question of the agent (src/main/habits/propose.ts). After each write that went
// through, every window hears habits.changed (worfy-polish 254), so a chip of the Project elsewhere reads its list again.
import { toEveryWindow } from '../broadcast'
import { MAX_ENABLED, type HabitScope } from '../../shared/habits'
import { habitsAdd, habitsChanged, habitsList, habitsPropose, habitsRemove, habitsUpdate } from '../../shared/ipc/habits'
import { proposeHabit, type HabitDraft, type ProposeInput } from '../habits/propose'
import { appHabitStore, type HabitStore } from '../habits/store'
import { dataRoot } from '../storage/paths'
import { assistDir } from '../terminal-ai/options'
import { HAIKU_MODEL_ID } from '../vendors/claude/terminal-ai'
import { defineHandler, emit, type HandlerModule } from './index'

/** Which file of the store a write changed: every Project's (`all`) or the one of Project `projectId`. */
export interface HabitsChange {
  projectId: string
  scope: HabitScope
}

export interface HabitsDeps {
  store: Pick<HabitStore, 'list' | 'addHabit' | 'updateHabit' | 'removeHabit'>
  /** The draft of a Habit from a question; never throws (it falls back to the question). */
  propose: (input: ProposeInput) => Promise<HabitDraft>
  /** Tells every window a write went through; not called for a refused one, which wrote nothing. */
  changed: (change: HabitsChange) => void
}

export function habitsHandlers(deps: HabitsDeps): HandlerModule {
  return [
    defineHandler(habitsList, ({ projectId }) => ({ habits: deps.store.list(projectId), maxEnabled: MAX_ENABLED })),
    defineHandler(habitsAdd, ({ projectId, ...habit }) => {
      const added = deps.store.addHabit(projectId, habit)
      deps.changed({ projectId, scope: added.scope })
      return { habit: added }
    }),
    defineHandler(habitsUpdate, ({ projectId, id, ...change }) => {
      const updated = deps.store.updateHabit(projectId, id, change)
      // A change of scope moves the Habit between this Project's file and every Project's: either way, every chip reads.
      deps.changed({ projectId, scope: change.scope === undefined ? updated.scope : 'all' })
      return { habit: updated }
    }),
    defineHandler(habitsRemove, ({ projectId, id }) => {
      const removed = deps.store.removeHabit(projectId, id)
      deps.changed({ projectId, scope: removed.scope })
      return {}
    }),
    defineHandler(habitsPropose, (input) => deps.propose(input)),
  ] satisfies HandlerModule
}

/**
 * The draft on Claude Code's one-shot, whatever the Vendor of the Session: a Habit is a phrase of the owner, not of a
 * Vendor, and Codex runs no one-shot (src/main/vendors/codex/one-shot.ts). Under the fake agent (WORFY_AGENT=fake, the
 * e2e runs) no request runs at all, and the draft is the question.
 */
async function appPropose(input: ProposeInput): Promise<HabitDraft> {
  // The drivers load at the first draft, not with the handlers.
  const oneShot = process.env.WORFY_AGENT === 'fake' ? null : (await import('../vendors/registry')).vendorDriver('claude').oneShot
  return proposeHabit(input, {
    oneShot,
    runDir: () => assistDir(dataRoot()),
    model: HAIKU_MODEL_ID,
    log: (line) => console.warn(`worfy: ${line}`),
  })
}

/** The handlers over the app's store; loading this module reads nothing. */
export default habitsHandlers({
  get store() {
    return appHabitStore()
  },
  propose: appPropose,
  changed: (change) => toEveryWindow((client) => emit(client, habitsChanged, change)),
})
