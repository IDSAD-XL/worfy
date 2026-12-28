// The duties' part of the Assistant's memory file (worfy-assistant ticket 07): what the user chose of each duty, its
// counters and pause, the rules drawn from dislikes and the items the counters took. src/main/assistant/duties/memory.ts
// keeps it in memory.json; the home of a pair gives it to the other Machine (`assistantHome.serve`, worfy-assistant-home
// ticket 04), so it is declared here.
import { z } from 'zod'
import { DUTY_ACTIONS, dutyActionModeAllowed, dutyActionModeSchema, dutyCountersSchema, memoryRuleSchema, type DutyAction, type DutyActionMode } from './duties'

/**
 * The modes the user chose, by action. A mode its action may not have (DUTY_ACTION_ALLOWED_MODES: `self` or
 * `pre-approved` of `pr-follow`, written by hand or chosen in an older build) reads as not chosen — the duty's default
 * holds — with a line in the log; the rest of the file reads as written, and the next write of the duties leaves that
 * mode out (tickets 24 and 26).
 */
const dutyModesSchema = z.partialRecord(z.enum(DUTY_ACTIONS), dutyActionModeSchema).transform((modes) => {
  const kept: Partial<Record<DutyAction, DutyActionMode>> = {}
  for (const [action, mode] of Object.entries(modes) as [DutyAction, DutyActionMode][]) {
    if (dutyActionModeAllowed(action, mode)) kept[action] = mode
    else console.warn(`[assistant] the memory file holds ${action}: ${mode}, a mode ${action} may not have; the duty's default holds`)
  }
  return kept
})

export const dutyStateSchema = z.object({
  /** The modes the user chose, by action; an action not chosen keeps the duty's default. */
  modes: dutyModesSchema.optional(),
  /** The Projects the duty covers; absent — all. */
  projects: z.array(z.string()).optional(),
  thresholdMinutes: z.number().int().min(1).max(7 * 24 * 60).optional(),
  enabled: z.boolean().optional(),
  counters: dutyCountersSchema,
  /** Ignored proposals and dislikes in a row; a like or a reaction ends the run. */
  streak: z.number().int().nonnegative(),
  /**
   * The number of the current run: one more each time the run ends (worfy-assistant ticket 14), so taking back a
   * dislike steps back only the run it was in. Absent in a file written before it, which reads as 0.
   */
  run: z.number().int().nonnegative().optional(),
  paused: z.object({ at: z.number(), by: z.enum(['ignored', 'disliked']) }).optional(),
})
export type DutyState = z.infer<typeof dutyStateSchema>

/** What the counters took of one item: when it was first shown, and what became of it. */
export const countedItemSchema = z.object({
  duty: z.string(),
  shownAt: z.number(),
  outcome: z.enum(['accepted', 'declined', 'ignored']).optional(),
})

export const dutyMemorySchema = z.object({
  /** How many ignored proposals or dislikes in a row pause a duty; DEFAULT_PAUSE_AFTER when absent. */
  pauseAfter: z.number().int().min(1).max(100).optional(),
  duties: z.record(z.string(), dutyStateSchema),
  rules: z.array(memoryRuleSchema),
  items: z.record(z.string(), countedItemSchema),
})
export type DutyMemory = z.infer<typeof dutyMemorySchema>
