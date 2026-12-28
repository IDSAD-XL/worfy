// What Settings → Assistant shows of the pair of Machines that shares one Assistant, and of the Linked machines it could be
// shared with (worfy-assistant-home ticket 05; ADR-0129). Main makes it (src/main/assistant/home/move.ts) with the reason a
// button is inactive, and holds the click to the same reasons; the row is src/renderer/settings/AssistantHomeRow.tsx.
import { z } from 'zod'

const id = z.string().min(1).max(200)

/** Null: the button works. */
const held = z.string().nullable()

export const pairViewSchema = z.object({
  /** What the texts call this computer: «this Mac». */
  self: z.enum(['Mac', 'PC']),
  pair: z
    .object({
      machine: z.object({ id, name: z.string() }),
      /** Whether the Assistant works on this Machine. */
      here: z.boolean(),
      /** Where the Assistant is on its way to; null: it is not. */
      moving: z.enum(['here', 'there']).nullable(),
      /** Why it cannot move now. */
      move: held,
      /** Why the pair cannot end now. */
      separate: held,
    })
    .nullable(),
  /** The other Linked machines; `join`: why this one's Assistant cannot be shared with it now. */
  machines: z.array(z.object({ id, name: z.string(), join: held })),
})
export type PairView = z.output<typeof pairViewSchema>

/** A click of the row, after its dialog. */
export const pairChangeSchema = z.discriminatedUnion('op', [z.object({ op: z.literal('join'), machineId: id }), z.object({ op: z.literal('move') }), z.object({ op: z.literal('separate') })])
export type PairChange = z.output<typeof pairChangeSchema>
