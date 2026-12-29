// The record of where the Assistant works (worfy-assistant-home ticket 01; ADR-0129): two Linked machines that share one
// Assistant, a pair, each keep it. Here are its schema and its pure rules; agreement.ts keeps the record and exchanges it
// over the link, app.ts is the running app's.
//
// A new record is written only by the Machine the record before it names as `home`, with `version` one higher. So a
// record of the other Machine can be old, but never lets this one work without the `home` of it having stopped first.
// Two records that contradict each other come only from a data folder put back from a copy: answerTo() then picks the
// same one on both Machines, in whatever order the two arrive.
import { z } from 'zod'
import { leftSchema } from './left'

const machineId = z.string().min(1).max(200)

export const homeRecordSchema = z.object({
  /** The other Machine of the pair, seen from the one that keeps the record. */
  partner: machineId,
  /** The Machine where the Assistant works: `partner`, or the one that keeps the record. */
  home: machineId,
  /** Whether the person turned the Assistant on, wherever it works. */
  on: z.boolean(),
  /** One higher in each new record. */
  version: z.number().int().min(1),
})

/** The record as a Machine keeps it. */
export const keptRecordSchema = homeRecordSchema.extend({
  /** The Assistant went to the other Machine, which has not said yet that it took the record. It never leaves this one. */
  moving: z.literal(true).optional(),
  /** This Machine agreed to the pair, and the other one, its home, has not said yet that it wrote the record. As `moving`, it stays here. */
  unconfirmed: z.literal(true).optional(),
  /** Beside `unconfirmed`: the Assistant of this Machine was on until it agreed. It stays here too. */
  wasOn: z.literal(true).optional(),
  /**
   * What this Machine kept of its own when the Assistant went to the other one, for its return (left.ts; worfy-polish ticket
   * 591). It stays here. Absent in a file of a worfy from before it; one this worfy cannot read counts as absent.
   */
  left: leftSchema.optional().catch(undefined),
})
export type HomeRecord = z.output<typeof keptRecordSchema>

/**
 * What stands in the file in place of a record when the pair this Machine agreed to was not made, and its own Assistant was
 * on until then: the Machine it was turned off for. It goes when the person turns the Assistant on here, or with a new pair.
 */
export const notMadeSchema = z.object({ offFor: machineId })
export type NotMade = z.output<typeof notMadeSchema>
export const homeFileSchema = z.union([keptRecordSchema, notMadeSchema])

/** Whether `record` names the Machine that keeps it as the one where the Assistant works. */
export const isHomeHere = (record: HomeRecord): boolean => record.home !== record.partner

/** What a Machine does with a record that came. */
export type HomeAnswer =
  | { do: 'nothing' }
  /** Its own record is the one in force, or that there is none: the sender gets it. */
  | { do: 'reply' }
  /** The sender has no pair with this Machine: the own record goes. */
  | { do: 'end' }
  /** The one that came is in force: `record` is it as this Machine keeps it. */
  | { do: 'take'; record: HomeRecord }
  /** The home says the same as the own record, which waited for it: it took over what this Machine gave away, or the pair is made. */
  | { do: 'settled' }

const NOTHING: HomeAnswer = Object.freeze({ do: 'nothing' })

/**
 * Whether `came`, sent by `from`, is in force over `own`, both as this Machine keeps them; null when they say the same.
 * Asked on the other Machine with the two swapped, it picks the same record.
 */
function prevails(own: HomeRecord, came: HomeRecord, from: string): boolean | null {
  if (came.version !== own.version) return came.version > own.version
  if (came.home !== own.home) {
    // Each Machine wrote its own version: a data folder was put back. One that is on wins, so that an old file never
    // turns off the Assistant that works; else the greater id, which both Machines see alike.
    if (came.on !== own.on) return came.on
    return came.home > own.home
  }
  if (came.on === own.on) return null
  // The home alone writes: its word counts.
  return came.home === from
}

/** What Machine `self` with the record `own` does with `came`, sent by Machine `from`; `came` null: the sender has none for it. */
export function answerTo(own: HomeRecord | null, came: HomeRecord | null, { from, self }: { from: string; self: string }): HomeAnswer {
  // Only `join` makes a pair (ticket 05). A sender that keeps a record of one with this Machine, which knows of none, hears
  // so: a `join` that came through after this one gave it up would leave it without an Assistant.
  if (own === null) return came?.partner === self ? { do: 'reply' } : NOTHING
  // Only the other Machine of the pair is heard.
  if (own.partner !== from) return NOTHING
  if (came === null) return { do: 'end' }
  // A record of the sender's pair with a third Machine is none of this one's.
  if (came.partner !== self || (came.home !== self && came.home !== from)) return NOTHING
  const { home, on, version } = came
  const record: HomeRecord = { partner: from, home, on, version }
  const wins = prevails(own, record, from)
  if (wins === null) return (own.moving === true || own.unconfirmed === true) && record.home === from ? { do: 'settled' } : NOTHING
  return wins ? { do: 'take', record } : { do: 'reply' }
}
