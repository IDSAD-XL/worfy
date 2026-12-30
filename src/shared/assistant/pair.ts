// What Settings → Assistant shows of the pair of Machines that shares one Assistant, and of the Linked machines it could be
// shared with (worfy-assistant-home ticket 05; ADR-0129). Main makes it (src/main/assistant/home/move.ts) with the reason a
// button is inactive, and holds the click to the same reasons; the row is src/renderer/settings/AssistantHomeRow.tsx.
import { z } from 'zod'

const id = z.string().min(1).max(200)

/** Null: the button works. */
const held = z.string().nullable()

/** The `version` of a record of the pair. */
const version = z.number().int().min(1)

export const pairViewSchema = z.object({
  /** What the texts call this computer: «this Mac». */
  self: z.enum(['Mac', 'PC']),
  /** Whether the Assistant works on this Machine now. */
  on: z.boolean(),
  pair: z
    .object({
      machine: z.object({ id, name: z.string() }),
      /** Whether the Assistant is that of this Machine, on or off. */
      here: z.boolean(),
      version,
      /** Whether the other Machine is connected. */
      online: z.boolean(),
      /** Where the Assistant is on its way to; null: it is not. */
      moving: z.enum(['here', 'there']).nullable(),
      /** Why the last try of that move failed, with the Machine where something has to be done; null: none did yet. */
      problem: held,
      /** Why it cannot move now. */
      move: held,
      /** Why the pair cannot end now. */
      separate: held,
    })
    .nullable(),
  /** The other Linked machines; `join`: why this one's Assistant cannot be shared with it now. */
  machines: z.array(z.object({ id, name: z.string(), join: held })),
  /**
   * Without a pair: the Machine the Assistant of this one was turned off for, though the pair was not made (worfy-polish
   * ticket 591). Absent: none, or the person has turned the Assistant on here since.
   */
  offFor: z.string().optional(),
})
export type PairView = z.output<typeof pairViewSchema>

/** The pair as the dialog of a click told of it: whose it is, where the Assistant was, and by which record. */
const pairSeen = z.object({ machineId: id, here: z.boolean(), version })
export type PairSeen = z.output<typeof pairSeen>
export const pairSeenOf = ({ machine, here, version }: NonNullable<PairView['pair']>): PairSeen => ({ machineId: machine.id, here, version })

/** A click of the row, after its dialog. Main refuses one about a pair (`seen`) that is another one by now. */
export const pairChangeSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('join'), machineId: id }),
  z.object({ op: z.literal('move'), seen: pairSeen }),
  z.object({ op: z.literal('separate'), seen: pairSeen }),
])
export type PairChange = z.output<typeof pairChangeSchema>

/** What Settings and the section of the Assistant say where it was turned off for a pair with Machine `name` that was not made. */
export const offForNote = (name: string): string => `${name} was to share its Assistant, so this one was turned off, but the two were not joined. It stays off until you turn it on or try again`

/** What is said of a move under way, beside where to. Settings and the section of the Assistant say the same. */
export function movingNote({ name, online, problem }: { name: string; online: boolean; problem: string | null }): string {
  const last = problem === null ? null : `Last try: ${problem}`
  if (!online) return [`It continues when ${name} is connected`, last].filter((part) => part !== null).join('. ')
  return last === null ? 'It takes a moment' : `${last}. worfy tries again by itself`
}
