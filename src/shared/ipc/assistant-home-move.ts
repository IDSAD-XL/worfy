// The `assistantHome` channels by which two Linked machines come to share one Assistant, move it from one to the other and
// part again (worfy-assistant-home ticket 05; ADR-0129). Main of one Machine calls them on the other, never a window: a
// click goes through `assistant.pairChange` of its own main. `join`, `yield` and `separate` are `write`, so Full access is
// the consent of the Machine that is called; `set`, `stuck` and `settings` are `read`. Handled in src/main/ipc/assistant-home-move.ts:
// all but `join` answer the other Machine of the pair alone, and `join` refuses while this Machine shares with a third one.
import { z } from 'zod'
import { homeChoiceSchema, assistantSettingsViewSchema } from '../assistant/settings-view'
import { invokeChannel } from './channels'

/** The `version` of a record of the pair. */
const version = z.number().int().min(1)

/** The longest reason of `assistantHome.stuck`. */
export const STUCK_REASON_MAX = 500

/**
 * The caller becomes the home of a new pair with this Machine, which puts its own Assistant's data aside, writes the
 * record and turns its Assistant off before it answers. `on`: whether the caller's Assistant is on. Refused with the
 * version of the record here while that is not lower.
 */
export const assistantHomeJoin = invokeChannel(
  'assistantHome.join',
  z.strictObject({ version, on: z.boolean() }),
  z.discriminatedUnion('ok', [z.object({ ok: z.literal(true) }), z.object({ ok: z.literal(false), version })]),
  'project',
  'write',
)

/**
 * The home gives the Assistant away to the caller. `version` is that of the caller's record: a lower one than here speaks
 * of a move already made, and nothing is done. Answers the version of the record in force here.
 */
export const assistantHomeYield = invokeChannel('assistantHome.yield', z.strictObject({ version }), z.object({ version }), 'project', 'write')

/** The pair ends here; the caller ends it on its side after the answer. */
export const assistantHomeSeparate = invokeChannel('assistantHome.separate', z.void(), z.object({}), 'project', 'write')

/**
 * What moves with the Assistant, for the home the record under `version` names; the Assistant has stopped here. `set` is a
 * MovedSet of src/main/assistant/home/set.ts, typed loosely: main there parses it, and says what it does not know.
 */
export const assistantHomeSet = invokeChannel('assistantHome.set', z.strictObject({ version }), z.object({ version, set: z.unknown() }), 'project', 'read')

/**
 * The new home could not take what moves, under the `version` of the record: `reason` is for the person, the same words on
 * both Machines. Nothing here changes but what is shown of the move until it is done, so it is `read`, as `set` is.
 */
export const assistantHomeStuck = invokeChannel('assistantHome.stuck', z.strictObject({ version, reason: z.string().min(1).max(STUCK_REASON_MAX) }), z.object({}), 'project', 'read')

/** Settings → Assistant of this Machine for the other one of the pair, its Projects and duties by their names on the way out. */
export const assistantHomeSettings = invokeChannel(
  'assistantHome.settings',
  z.void(),
  // `staying`: how many cards would stay here, on no screen, if the Assistant left now; absent in an answer of a worfy from before it.
  assistantSettingsViewSchema.omit({ home: true }).extend({ choice: homeChoiceSchema, staying: z.number().int().nonnegative().optional() }),
  'project',
  'read',
)
export type HomeSettings = z.output<typeof assistantHomeSettings.output>

declare module './channels' {
  interface IpcContract {
    'assistantHome.join': typeof assistantHomeJoin
    'assistantHome.yield': typeof assistantHomeYield
    'assistantHome.separate': typeof assistantHomeSeparate
    'assistantHome.set': typeof assistantHomeSet
    'assistantHome.stuck': typeof assistantHomeStuck
    'assistantHome.settings': typeof assistantHomeSettings
  }
}
