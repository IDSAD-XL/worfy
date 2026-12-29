// The `assistantHome` channels by which the Assistant acts in the Projects of the other Machine of its pair
// (worfy-assistant-home ticket 04; ADR-0129, point 7), and by which it reads them (ticket 06). The first two are `write`:
// only a Machine with Full access here calls them; `assistantHome.read` is `read`, so Read only is enough for it.
// `assistantHome.serve` gives this Machine the duties, so that its own main goes on with the closed list of actions, also
// while the home sleeps; `assistantHome.act` asks for one action of that list. No text of the caller goes to a Session:
// main here writes it. `assistantHome.read` answers what the same tool of worfy-app answers here, masked. Handled in src/main/ipc/assistant-home-acts.ts, for the home of the pair alone.
import { z } from 'zod'
import { appReadAnswers } from '../assistant/app-reads'
import { appToolShapes } from '../assistant/app-tools'
import { ACTION_REFUSALS, actionJournalLineSchema, closedActionSchema } from '../assistant/actions'
import { dutyMemorySchema } from '../assistant/duty-memory'
import { assistantScheduleChoiceSchema } from '../assistant/schedule/settings'
import { invokeChannel } from './channels'

/** The `version` of the caller's record of the pair: a call under another one than this Machine keeps is refused. */
const version = z.number().int().min(1)

const serveInputSchema = z.object({
  version,
  /** The duties, their counters and the rules from dislikes, as the home names its Projects and items (src/main/assistant/home/ids.ts). */
  duties: dutyMemorySchema,
  /** The work hours and the checks in force at the home, each field given: they take the place of the ones here. */
  assistantSchedule: assistantScheduleChoiceSchema,
})
export type ServeInput = z.input<typeof serveInputSchema>

/** The duties and the checks of the home, to go by here; sent anew after each change of them. */
export const assistantHomeServe = invokeChannel('assistantHome.serve', serveInputSchema, z.object({ version }), 'project', 'write')

/**
 * Done, or refused with the reason, and the line of the journal here. The item's id in it is its digest, and its text is
 * left out: that comes with the journal of `assistantHome.items`, its hidden values masked.
 */
export const partnerActionSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), line: actionJournalLineSchema }),
  z.object({ ok: z.literal(false), reason: z.enum(ACTION_REFUSALS), line: actionJournalLineSchema }),
])

/** One action of the closed list on an item of `assistantHome.items`, asked for by the Assistant. */
export const assistantHomeAct = invokeChannel(
  'assistantHome.act',
  z.strictObject({ version, action: closedActionSchema, itemId: z.string().min(1).max(100) }),
  partnerActionSchema,
  'project',
  'write',
)

/** `args`: those of the tool, a Project by its id on the Machine that reads. Any other tool is refused. */
const readInputSchema = z.discriminatedUnion('tool', [
  z.strictObject({ tool: z.literal('workflow_read'), args: z.strictObject(appToolShapes.workflow_read) }),
  z.strictObject({ tool: z.literal('pr_threads_read'), args: z.strictObject(appToolShapes.pr_threads_read) }),
  z.strictObject({ tool: z.literal('session_tail_read'), args: z.strictObject(appToolShapes.session_tail_read) }),
  z.strictObject({ tool: z.literal('autopilot_runs_read'), args: z.strictObject(appToolShapes.autopilot_runs_read) }),
])
export type HomeReadInput = z.output<typeof readInputSchema>

/** What the tool answers, or why it did not; the texts of others in both are masked by the Machine that reads. */
const readAnswerSchema = z.union([
  z.object({ ok: z.literal(false), reason: z.string() }),
  z.object({ ok: z.literal(true), tool: z.literal('workflow_read'), answer: appReadAnswers.workflow_read }),
  z.object({ ok: z.literal(true), tool: z.literal('pr_threads_read'), answer: appReadAnswers.pr_threads_read }),
  z.object({ ok: z.literal(true), tool: z.literal('session_tail_read'), answer: appReadAnswers.session_tail_read }),
  z.object({ ok: z.literal(true), tool: z.literal('autopilot_runs_read'), answer: appReadAnswers.autopilot_runs_read }),
])
export type HomeReadAnswer = z.output<typeof readAnswerSchema>

/** One reading tool of worfy-app in a Project of the called Machine, for the Assistant that works at the caller. */
export const assistantHomeRead = invokeChannel('assistantHome.read', readInputSchema, readAnswerSchema, 'project', 'read')

declare module './channels' {
  interface IpcContract {
    'assistantHome.serve': typeof assistantHomeServe
    'assistantHome.act': typeof assistantHomeAct
    'assistantHome.read': typeof assistantHomeRead
  }
}
