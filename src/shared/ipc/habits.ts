// The `habits` domain (worfy-habits ticket 02): the owner's Habits of a Project and of every Project (src/shared/habits.ts),
// listed, added, changed and removed from worfy's window. Handled in src/main/ipc/habits.ts over src/main/habits/store.ts.
//
// habits.add, habits.update and habits.remove are the only way to write a Habit: no agent tool, Card API operation, MCP
// server or canvas tool has one (test/contract/habits-store.test.ts). habits.propose (ticket 07) writes nothing: it
// drafts the text of a Habit from a question of the agent, for the field of the chip's popover. habits.changed
// (worfy-polish 254) is an event main sends after each write: it carries no Habit and nothing answers it, so it writes
// nothing either. All six are `local`: a Linked machine reaches none, so a Habit is
// written only at the screen of the Machine whose Sessions append it. The text is checked in the store, which answers
// a refusal with its reason; the schemas here only bound the input.
import { z } from 'zod'
import { HABIT_SCOPES, HABIT_SOURCES, habitSchema, PROPOSE_CONTEXT_MAX } from '../habits'
import { eventChannel, invokeChannel } from './channels'

const projectId = z.string().min(1)
const habitId = z.string().min(1).max(200)
/** Far above HABIT_TEXT_MAX: the store says why a long text is refused, the schema only keeps a huge one out. */
const text = z.string().max(4096)

/** The Habits a Session of the Project gets, every Project's first; the most of them a Session takes enabled is MAX_ENABLED. */
export const habitsList = invokeChannel('habits.list', z.object({ projectId }), z.object({ habits: z.array(habitSchema) }), 'local')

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

/**
 * The draft of a Habit from a question of the agent (src/main/habits/propose.ts): the model's phrase, or the question
 * itself when the model gives none that fits; only its text, as nobody reads where it came from. Saves nothing: the
 * draft only fills the chip's field. The context is the end of the agent's message, cut by the renderer
 * (DontAskAgain.tsx) to PROPOSE_CONTEXT_MAX.
 */
export const habitsPropose = invokeChannel(
  'habits.propose',
  z.object({ question: z.string().min(1).max(20_000), answer: z.string().max(20_000).nullable(), context: z.string().max(PROPOSE_CONTEXT_MAX).nullable().optional() }),
  z.object({ text: z.string() }),
  'local',
)

/**
 * A write of the store went through, to every window of this Machine: the chips whose list may have changed read it
 * again (HabitsChip.tsx). `scope` names the file written: `all` (every Project's, a change of scope included) for every
 * chip, `project` for the chips of Project `projectId`.
 */
export const habitsChanged = eventChannel('habits.changed', z.object({ projectId, scope: z.enum(HABIT_SCOPES) }), 'local')

declare module './channels' {
  interface IpcContract {
    'habits.changed': typeof habitsChanged
    'habits.list': typeof habitsList
    'habits.add': typeof habitsAdd
    'habits.update': typeof habitsUpdate
    'habits.remove': typeof habitsRemove
    'habits.propose': typeof habitsPropose
  }
}
