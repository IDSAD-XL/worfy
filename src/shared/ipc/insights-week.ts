// The weekly analytics (worfy-insights ticket 12): the numbers of a week, which the server gives the developer of worfy for a
// key of their own. Without that key nothing of this is on the screen. Handled in src/main/ipc/insights-week.ts over
// src/main/insights/week/; the window is src/renderer/insights/week/.
//
// The key goes one way, from the field into main: no channel answers it, only whether there is one. Every channel is `local`,
// so no Linked machine asks for it, and the Assistant runs none of them (src/main/assistant/calls/closed.ts).
import { z } from 'zod'
import { weekSchema } from '../insights/week'
import { eventChannel, invokeChannel } from './channels'

/** Why the numbers are not those the server has now. */
export const weekProblemSchema = z.discriminatedUnion('kind', [
  /** This worfy has no address to ask. */
  z.object({ kind: z.literal('no-server') }),
  /** No answer came. */
  z.object({ kind: z.literal('offline') }),
  /** The server does not take the key. */
  z.object({ kind: z.literal('refused') }),
  /** The server has no numbers for this week. */
  z.object({ kind: z.literal('no-week') }),
  /** Another answer: its status, or null for one that is not the numbers of a week. */
  z.object({ kind: z.literal('answer'), status: z.int().nullable() }),
])
export type WeekProblem = z.infer<typeof weekProblemSchema>

export const weekReadSchema = z.object({
  /** Null: the numbers are fresh from the server. */
  problem: weekProblemSchema.nullable(),
  /** With a problem: those this computer read last; null when it never read this week. */
  numbers: weekSchema.nullable(),
  /** When the server gave them. */
  read: z.iso.datetime().nullable(),
})
export type WeekRead = z.infer<typeof weekReadSchema>

/** Whether this computer has a key. */
export const insightsWeekHas = invokeChannel('insights.week.has', z.void(), z.boolean(), 'local')

/** Keeps the key; null removes it, with every number that was read by it. Fails when it is no key or could not be kept. */
export const insightsWeekSetKey = invokeChannel('insights.week.setKey', z.string().max(1_000).nullable(), z.void(), 'local')

/** The numbers of a week, `2027-W07`; null asks for the last one that has ended. */
export const insightsWeekRead = invokeChannel('insights.week.read', z.string().max(8).nullable(), weekReadSchema, 'local')

/** Whether there is a key, after it was kept, replaced or removed. */
export const insightsWeekChanged = eventChannel('insights.week.changed', z.boolean(), 'local')

declare module './channels' {
  interface IpcContract {
    'insights.week.has': typeof insightsWeekHas
    'insights.week.setKey': typeof insightsWeekSetKey
    'insights.week.read': typeof insightsWeekRead
    'insights.week.changed': typeof insightsWeekChanged
  }
}
