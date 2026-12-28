// Which builds of the Stable copy the owner used, and on which days (worfy-guided-acceptance ticket 08):
// `<WORFY_DATA_DIR>/stable-builds.json`, in worfy's own data folder (ADR-0005). worfy knew only the commit it runs now;
// "Accept by use" asks how long an Epic has been in the copy, so the history is kept from here on. It is never filled in
// backwards.
//
// A day counts once a window of worfy got the focus on it: a night of Autopilot with nobody at the screen is no use. Only
// the packaged Stable copy writes, and only when it knows its commit. The entries go in the order of time: a copy rolled
// back to an earlier build begins a new entry with that commit, so a run of builds is never joined over the gap.
import { join } from 'node:path'
import { z } from 'zod'
import { addDays, dayOf } from '../../shared/acceptance/by-use'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export const STABLE_BUILDS_FILE = 'stable-builds.json'

/** Days older than this are dropped. */
export const KEEP_DAYS = 90

const buildSchema = z.object({
  /** The commit the copy ran. */
  commit: z.string().regex(/^[0-9a-f]{7,40}$/u),
  /** The local days it was used on, `YYYY-MM-DD`, in order. */
  days: z.array(z.iso.date()),
})
export type StableBuild = z.infer<typeof buildSchema>

const fileSchema = z.object({ builds: z.array(buildSchema) })

export const stableBuildsPath = (dataDir: string): string => join(dataDir, STABLE_BUILDS_FILE)

/** The builds used, the earliest first; none without a file (an unreadable one is set aside by readJsonFile, and the count starts again). */
export function readStableBuilds(dataDir: string): StableBuild[] {
  return readJsonFile(stableBuildsPath(dataDir), fileSchema)?.builds ?? []
}

/**
 * Keeps that the build `commit` was used at `now`; answers whether anything was written: once a day per build. A clock set
 * back before the last day kept writes nothing, so a wrong date never makes a run of builds look older.
 */
export function recordUse(dataDir: string, commit: string, now: number): boolean {
  const today = dayOf(now)
  const builds = readStableBuilds(dataDir)
  const last = builds.at(-1)
  const lastDay = last?.days.at(-1)
  if (lastDay !== undefined && today < lastDay) return false
  if (last?.commit === commit) {
    if (lastDay === today) return false
    last.days.push(today)
  } else builds.push({ commit, days: [today] })
  const from = addDays(today, -KEEP_DAYS)
  const kept = builds.map((build) => ({ ...build, days: build.days.filter((day) => day >= from) })).filter((build) => build.days.length > 0)
  writeJsonFile(stableBuildsPath(dataDir), fileSchema, { builds: kept })
  return true
}

export interface UseRecorder {
  /** This run is the packaged Stable copy (runsFromStableCopy). */
  stable: () => boolean
  /** The commit of this run; null when it names none. Asked once: the file next to the copy may name the next build before the restart. */
  commit: () => Promise<string | null>
  dataDir: () => string
  now: () => number
}

/**
 * What a window of worfy that gets the focus calls; null in any run that is not the Stable copy, which writes nothing.
 * Never throws: worfy goes on without the day.
 */
export function useRecorder(parts: UseRecorder): (() => Promise<void>) | null {
  if (!parts.stable()) return null
  const commit = parts.commit().catch((error: unknown) => {
    console.warn('[acceptance] the commit of the Stable copy is not known: its days are not counted', error)
    return null
  })
  return async () => {
    // The time of the focus, not of the answer.
    const now = parts.now()
    const running = await commit
    if (running === null || running === '') return
    try {
      recordUse(parts.dataDir(), running, now)
    } catch (error) {
      console.warn('[acceptance] the day of the Stable copy was not kept', error)
    }
  }
}
