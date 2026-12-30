// How often the errors of worfy came on this computer (worfy-insights ticket 11): `insights/fixed.json`, which never leaves it.
// The server says which errors are fixed (answers.json); the toast «Fixed: …» is only about those this person had, and says
// how often (./pick.ts).
//
// - The count grows as a day is closed (../collect.ts), whether or not its Report is ever sent. The ids of the days that were
//   counted are kept: a close that was cut off and is done again counts nothing twice.
// - An error goes 90 days after its last case, as the server forgets then who had it; and there are at most 500, the old go first.
// - The file has fingerprints and numbers, no text. Each call reads it and writes it in one go: nothing is kept in memory.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { fingerprintSchema, type ErrorGroup } from '../../../shared/insights/schema'
import { readJsonFile } from '../../storage/json-file'
import { DAY_MS, dayOf, OUTBOX_FILES, writePrivate } from '../outbox'

export const FIXED_FILE = 'fixed.json'
export const CASES_MAX = 500
const KEEP_DAYS = 90

const caseSchema = z.object({
  fingerprint: fingerprintSchema,
  count: z.int().positive(),
  /** The highest build it came in; null while no case had a build number. */
  lastBuild: z.int().positive().nullable(),
  lastDay: z.iso.date(),
  /** The build of the fix the person was told of, or was not to be told of any more. */
  shown: z.int().positive().nullable(),
})
export type Case = z.infer<typeof caseSchema>
const fixedSchema = z.object({
  v: z.literal(1),
  /** The ids of the last days that were counted. */
  days: z.array(z.uuid()),
  errors: z.array(caseSchema),
})

const read = (folder: string): z.infer<typeof fixedSchema> => readJsonFile(join(folder, FIXED_FILE), fixedSchema) ?? { v: 1, days: [], errors: [] }

/** The errors this computer had. Throws when the system refuses the file. */
export const readCases = (folder: string): readonly Case[] => read(folder).errors

/** The highest of `builds`; null when none has a number. */
function highest(builds: readonly (number | null)[]): number | null {
  const known = builds.filter((build) => build !== null)
  return known.length === 0 ? null : Math.max(...known)
}

/** Adds the errors of a day that is over, once for each `id`. Throws when the disk refuses it. */
export function countCases(folder: string, { id, day, groups }: { id: string; day: string; groups: readonly Pick<ErrorGroup, 'fingerprint' | 'count' | 'firstBuild' | 'lastBuild'>[] }, now: number): void {
  const { days, errors } = read(folder)
  if (groups.length === 0 || days.includes(id)) return
  const cases = new Map(errors.map((each) => [each.fingerprint, each]))
  for (const { fingerprint, count, firstBuild, lastBuild } of groups) {
    const before = cases.get(fingerprint)
    cases.set(fingerprint, {
      fingerprint,
      count: (before?.count ?? 0) + count,
      lastBuild: highest([before?.lastBuild ?? null, firstBuild, lastBuild]),
      lastDay: before !== undefined && before.lastDay > day ? before.lastDay : day,
      shown: before?.shown ?? null,
    })
  }
  const oldest = dayOf(now - KEEP_DAYS * DAY_MS)
  const kept = [...cases.values()].filter(({ lastDay }) => lastDay >= oldest).sort((a, b) => b.lastDay.localeCompare(a.lastDay) || b.count - a.count)
  writePrivate(folder, FIXED_FILE, fixedSchema, { v: 1, days: [...days, id].slice(-OUTBOX_FILES), errors: kept.slice(0, CASES_MAX) })
}

/** Marks the fixes the person was told of. Throws when the disk refuses it. */
export function markShown(folder: string, fixes: readonly { fingerprint: string; fixedIn: number }[]): void {
  // The switch may have been turned off meanwhile, which deletes the file.
  if (!existsSync(join(folder, FIXED_FILE))) return
  const { days, errors } = read(folder)
  const builds = new Map(fixes.map(({ fingerprint, fixedIn }) => [fingerprint, fixedIn]))
  writePrivate(folder, FIXED_FILE, fixedSchema, { v: 1, days, errors: errors.map((each) => ({ ...each, shown: builds.get(each.fingerprint) ?? each.shown })) })
}
