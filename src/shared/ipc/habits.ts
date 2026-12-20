// The `habits` domain (worfy-habits ticket 02): the owner's Habits of a Project and of every Project (src/shared/habits.ts),
// listed, added, changed and removed from worfy's window. Handled in src/main/ipc/habits.ts over src/main/habits/store.ts.
//
// These four channels are the only way to write a Habit: no agent tool, Card API operation, MCP server or canvas tool
// has one (test/contract/habits-store.test.ts). All four are `local`: a Linked machine reaches none, so a Habit is
// written only at the screen of the Machine whose Sessions append it. The text is checked in the store, which answers
// a refusal with its reason; the schemas here only bound the input.
import { z } from 'zod'
import { HABIT_SCOPES, HABIT_SOURCES, habitSchema } from '../habits'
import { invokeChannel } from './channels'

const projectId = z.string().min(1)
const habitId = z.string().min(1).max(200)
/** Far above HABIT_TEXT_MAX: the store says why a long text is refused, the schema only keeps a huge one out. */
const text = z.string().max(4096)

/** The Habits a Session of the Project gets, every Project's first, and the most of them a Session takes enabled. */
export const habitsList = invokeChannel('habits.list', z.object({ projectId }), z.object({ habits: z.array(habitSchema), maxEnabled: z.number().int().positive() }), 'local')

/** Adds a Habit of the Project or of every Project; refused with the reason for a bad text or one enabled too many. */
export const habitsAdd = invokeChannel(
  'habits.add',
  z.object({ projectId, text, scope: z.enum(HABIT_SCOPES), source: z.enum(HABIT_SOURCES), enabled: z.boolean().optional() }),
  z.object({ habit: habitSchema }),
  'local',
)

/** Changes the text, the switch or the scope of a Habit the Project sees; refused as habits.add is. */
export const habitsUpdate = invokeChannel(
  'habits.update',
  z.object({ projectId, id: habitId, text: text.optional(), enabled: z.boolean().optional(), scope: z.enum(HABIT_SCOPES).optional() }),
  z.object({ habit: habitSchema }),
  'local',
)

/** Removes a Habit the Project sees. */
export const habitsRemove = invokeChannel('habits.remove', z.object({ projectId, id: habitId }), z.object({}), 'local')

declare module './channels' {
  interface IpcContract {
    'habits.list': typeof habitsList
    'habits.add': typeof habitsAdd
    'habits.update': typeof habitsUpdate
    'habits.remove': typeof habitsRemove
  }
}
