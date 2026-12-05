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

/**
 * The fields of a push that a window is sent instead of the answer of `version` when it has the one of `since`: `patch`
 * makes that one into this one (worfy-polish ticket 216). A window that has another version asks for the answer whole.
 */
export const pushPatchFields = <P extends z.ZodType>(patch: P) => ({
  version: z.number().int(),
  since: z.number().int(),
  patch,
})

/** A push of what changed since the answer of `since`. */
export interface PushPatch<P> {
  version: number
  since: number
  patch: P
}

/**
 * An array as it is now, against the receiver's copy of it: each item, or the index of the same item in that copy. An
 * unchanged item is sent as a number, not a copy.
 */
export type ArrayPatch<T> = (T | number)[]

/** The schema of an ArrayPatch of items of `item`. */
export const arrayPatchSchema = <T extends z.ZodType>(item: T) => z.array(z.union([z.number().int().nonnegative(), item]))

/** `after` against `before`: each item of `after`, or its index in `before` when the same object is there. */
export function patchOf<T extends object>(before: readonly T[], after: readonly T[]): ArrayPatch<T> {
  const at = new Map<T, number>()
  before.forEach((item, n) => at.set(item, n))
  return after.map((item) => at.get(item) ?? item)
}

/** The array `patch` makes of `before`: each index replaced by that item of `before`; null when an index is not one of it. */
export function patched<T>(before: readonly T[], patch: ArrayPatch<T>): T[] | null {
  const out: T[] = []
  for (const item of patch) {
    if (typeof item !== 'number') out.push(item)
    else if (Number.isInteger(item) && item >= 0 && item < before.length) out.push(before[item]!)
    else return null
  }
  return out
}
