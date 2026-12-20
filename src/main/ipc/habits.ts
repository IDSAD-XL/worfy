// Handlers of the `habits` domain (src/shared/ipc/habits.ts; worfy-habits tickets 02 and 07): the owner's Habits, written
// only from worfy's window. These are the only callers of the store's writes (src/main/habits/store.ts). habits.propose
// writes nothing: it drafts a Habit from a question of the agent (src/main/habits/propose.ts).
import { MAX_ENABLED } from '../../shared/habits'
import { habitsAdd, habitsList, habitsPropose, habitsRemove, habitsUpdate } from '../../shared/ipc/habits'
import { proposeHabit, type HabitDraft, type ProposeInput } from '../habits/propose'
import { appHabitStore, type HabitStore } from '../habits/store'
import { dataRoot } from '../storage/paths'
import { assistDir } from '../terminal-ai/options'
import { HAIKU_MODEL_ID } from '../vendors/claude/terminal-ai'
import { defineHandler, type HandlerModule } from './index'

export interface HabitsDeps {
  store: Pick<HabitStore, 'list' | 'addHabit' | 'updateHabit' | 'removeHabit'>
  /** The draft of a Habit from a question; never throws (it falls back to the question). */
  propose: (input: ProposeInput) => Promise<HabitDraft>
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
})
