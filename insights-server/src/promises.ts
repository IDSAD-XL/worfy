// What an Epic promised to change (worfy-insights ticket 08): the form of promises.json, its reading, and what the numbers speak for.
// The file is read from the main branch of the public repository, so a new promise needs no deploy.
import { z } from 'zod'
import { FEATURE_IDS, fingerprintSchema } from '../../src/shared/insights/schema'
import type { PromiseRow } from '../../src/shared/insights/week'
import { UPDATE_REPO } from '../../src/shared/ipc/update'
import { keepPromises, promisesNotRead, type Database } from './store'

const TIMEOUT_MS = 30_000

/** The days of a promise: from the release, and of an installation from its first Report of the build. */
export const WINDOW_DAYS = 14
/** Reports on so many of them make an installation active. */
export const ACTIVE_DAYS = 7
/** With fewer active installations the numbers say nothing. */
export const ACTIVE_MIN = 8
/** A promise without enough data is looked at again until so many days after the release: by then the last window has ended. */
export const REPEAT_DAYS = 28

const common = {
  /** `Promise: <id>` in the spec of the Epic. */
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'an id is lower case letters, digits and -'),
  /** The day of the first build with it. */
  released: z.iso.date(),
  build: z.int().positive(),
}
/** Strict: a word written wrong, or one of a newer server, is a file that cannot be read, and the owner is told so. */
const promiseSchema = z.discriminatedUnion('measure', [
  z.strictObject({ ...common, measure: z.literal('feature'), feature: z.enum(FEATURE_IDS), target: z.int().positive() }),
  z.strictObject({ ...common, measure: z.literal('error'), fingerprint: fingerprintSchema, atMost: z.int().nonnegative() }),
])
export type Promised = z.infer<typeof promiseSchema>

export const promisesSchema = z
  .array(promiseSchema)
  .max(100)
  .refine((all) => new Set(all.map(({ id }) => id)).size === all.length, 'two promises have the same id')

/** The promises in the text of the file, or why there are none. */
function readFrom(text: string): Promised[] | string {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return 'it is not JSON'
  }
  const { data, error } = promisesSchema.safeParse(value)
  if (data) return data
  const [issue] = error.issues
  return [issue?.path.join('.'), issue?.message].filter(Boolean).join(': ').slice(0, 200)
}

/** Takes over the file of today. When it does not come, or is wrong, the last good one stays and the Digest says why. */
export async function readPromises(db: Database): Promise<void> {
  let read: Promised[] | string
  try {
    const response = await fetch(`https://raw.githubusercontent.com/${UPDATE_REPO}/main/insights-server/promises.json`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    read = response.ok ? readFrom(await response.text()) : `GitHub answered ${response.status}`
  } catch {
    read = 'GitHub did not answer'
  }
  await (typeof read === 'string' ? promisesNotRead(db, read) : keepPromises(db, JSON.stringify(read)))
}

/** What the numbers of a promise speak for, once its days are over. */
export function proposalOf(promise: Promised, { active, got }: Pick<PromiseRow, 'active' | 'got'>): NonNullable<PromiseRow['proposal']> {
  if (active < ACTIVE_MIN) return 'NOT ENOUGH DATA'
  const [kept, half] = promise.measure === 'feature' ? [got >= promise.target, 2 * got >= promise.target] : [got <= promise.atMost, got <= 2 * promise.atMost]
  return kept ? 'KEEP' : half ? 'REWORK' : 'REMOVE'
}
