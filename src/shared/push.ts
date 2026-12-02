// What a subscription of main's push scheduler carries (src/main/push/scheduler.ts, worfy-perf ticket 05), in the answer
// of its `watch…` channel and in its event: the version and the answer, or the reason there is none. A higher version is
// newer, so an event that overtakes the answer of the call is not undone by it. The event also carries the input of
// the call, which names the subscription; the `unwatch…` channel takes the same input.
import { z } from 'zod'

/** The fields of a push of an answer of `value`. */
export const pushFields = <T extends z.ZodType>(value: T) => ({
  version: z.number().int(),
  result: z.discriminatedUnion('ok', [z.object({ ok: z.literal(true), value }), z.object({ ok: z.literal(false), error: z.string() })]),
})

/** What an `unwatch…` channel answers: `closed` is false when the window had no such subscription. */
export const pushClosedSchema = z.object({ closed: z.boolean() })
