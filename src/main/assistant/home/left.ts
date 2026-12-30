// What a Machine of a pair kept of its own when the Assistant went to the other one (worfy-polish ticket 591; ADR-0129), by
// the names it has here. It is noted with the record of the pair (record.ts) at the moment the set goes out, so that exactly
// this is put beside what comes back: the list of Projects may be another one by then, and what the person deleted on the
// other Machine must not come back from the old files here.
import { z } from 'zod'

const ids = z.array(z.string())

export const leftSchema = z.object({
  rules: ids,
  cards: ids,
  /** The items of the Snoozes. */
  snoozes: ids,
  /** The duties that stay whole: the rules of a Project. */
  duties: ids,
  /**
   * Of a duty chosen for some Projects, those that did not go along, and whether the person had turned it on or off
   * (`enabled`). `alone`: it was chosen for no other, so it went turned off (portion.ts).
   */
  chosen: z.record(z.string(), z.object({ projects: ids, alone: z.literal(true).optional(), enabled: z.boolean().optional() })),
  /** The items something else is kept of: that they were counted, or told of. */
  items: ids,
  /** By their keys (WindowState.ratings). */
  ratings: ids,
  /** By startKey (portion.ts). */
  starts: ids,
})
export type Left = z.output<typeof leftSchema>
