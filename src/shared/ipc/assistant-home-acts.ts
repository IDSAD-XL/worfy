// The `assistantHome` channels by which the Assistant acts in the Projects of the other Machine of its pair
// (worfy-assistant-home ticket 04; ADR-0129, point 7). Both are `write`: only a Machine with Full access here calls them.
// `assistantHome.serve` gives this Machine the duties, so that its own main goes on with the closed list of actions, also
// while the home sleeps; `assistantHome.act` asks for one action of that list. No text of the caller goes to a Session:
// main here writes it. Handled in src/main/ipc/assistant-home-acts.ts, for the home of the pair alone.
import { z } from 'zod'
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

declare module './channels' {
  interface IpcContract {
    'assistantHome.serve': typeof assistantHomeServe
    'assistantHome.act': typeof assistantHomeAct
  }
}
