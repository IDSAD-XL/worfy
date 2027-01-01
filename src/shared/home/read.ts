// How the phone reads `home.watch` and `home.pushed` (worfy-mobile ticket 17). The app on a phone and the worfy of a computer
// are updated apart, so the answer may be of a newer worfy. The channel's own schema (src/shared/ipc/home.ts) refuses a whole
// answer for one word it does not know: right for main, which must not send what it did not mean, and wrong for the reader.
// Here each list is read item by item, and a field that does not read is as if there were none.
//
// An Ask that does not read is kept with the words that do (`known: false`): something waits for the person, and the phone
// says where: "Open on the computer". Any other item that does not read is left out. A Project that has not even an id, a
// name and a folder is refused with the answer: a patch names Projects by their place, so none may be left out unsaid.
import { z } from 'zod'
import { sessionState } from '../agent/events'
import { askSchema, type Ask } from '../asks/asks'
import { homeChatSchema, homeFinishedSchema, homeNextSchema, homeProjectSchema, homePushed, homeResultSchema, homeRunSchema, homeWatch, homeWaveTicketSchema } from '../ipc/home'
import { arrayPatchSchema, pushFields, pushPatchFields } from '../push'

/** An Ask this app knows, or what of one of a newer worfy can be shown. */
export type HomeAsk = (Ask & { known: true }) | { known: false; id: string; title: string; text: string; since: number | null }

const strange = z.object({ id: z.string().min(1).catch('unknown'), title: z.string().catch(''), text: z.string().catch(''), since: z.number().nullable().catch(null) })

/** Each of `items`, one that does not read left out; [] for what is no list. */
const items = <T extends z.ZodType>(item: T) =>
  z.array(z.unknown()).catch([]).transform((all): z.output<T>[] => all.flatMap((each) => {
    const read = item.safeParse(each)
    return read.success ? [read.data] : []
  }))

const asks = z.array(z.unknown()).catch([]).transform((all): HomeAsk[] => all.flatMap((each): HomeAsk[] => {
  const known = askSchema.safeParse(each)
  if (known.success) return [{ ...known.data, known: true }]
  const shown = strange.safeParse(each)
  return shown.success ? [{ ...shown.data, known: false }] : []
}))

const count = z.number().int().nonnegative().catch(0)
const time = z.number().nullable().catch(null)

/** A state of a newer worfy is one nobody has to act on here. */
const chat = homeChatSchema.extend({ kind: homeChatSchema.shape.kind.catch('session'), state: sessionState.catch('idle'), now: z.string().nullable().catch(null), at: time, tasks: count })
const run = homeRunSchema.extend({ waitingFor: z.string().nullable().catch(null), resumesAt: time, wave: time, waves: time, endsBy: time, done: count, total: count, tickets: items(homeWaveTicketSchema) })

export const homeProjectShown = homeProjectSchema.extend({
  paused: z.boolean().catch(false),
  at: time,
  asks,
  asksMore: count,
  // A worfy of before this field does not say it, so nobody knows.
  asksRead: z.boolean().catch(false),
  counts: z.object({ review: count, accept: count, waits: count }).catch({ review: 0, accept: 0, waits: 0 }),
  run: run.nullable().catch(null),
  orchestrator: chat.nullable().catch(null),
  live: items(chat),
  finished: items(homeFinishedSchema),
  results: items(homeResultSchema),
  next: items(homeNextSchema),
})
/** A Project as the phone has it. */
export type HomeProjectShown = z.output<typeof homeProjectShown>
export type HomeFinished = z.output<typeof homeFinishedSchema>
export type HomeResultShown = z.output<typeof homeResultSchema>

/** Reads the answer, and also what the phone has written down of one: an app that was updated reads that of the app before it. */
export const homeShown = z.object({ projects: z.array(homeProjectShown) })
/** The answer as the phone has it. */
export type HomeShown = z.output<typeof homeShown>

/** `home.watch` and `home.pushed` for the phone's own calls: the same channels, read as above. patchedHome joins an event to the answer. */
export const homeWatchShown = { ...homeWatch, output: z.object(pushFields(homeShown)) }
export const homePushedShown = { ...homePushed, payload: z.union([z.object(pushFields(homeShown)), z.object(pushPatchFields(z.object({ projects: arrayPatchSchema(homeProjectShown) })))]) }
