// Which builds of the Stable copy the owner used, and on which days (worfy-guided-acceptance ticket 08):
// `<WORFY_DATA_DIR>/stable-builds.json`, in worfy's own data folder (ADR-0005). worfy knew only the commit it runs now;
// "Accept by use" asks how long an Epic has been in the copy, so the history is kept from here on. It is never filled in
// backwards.
//
// A day counts once a person was at worfy on it (followUse): a window got the focus, or took a key or a click. A night of
// Autopilot with nobody at the screen is no use, and neither is worfy started again by itself, whose window takes the focus. Only
// the packaged Stable copy writes, and only when it knows its commit. The entries go in the order of time: a copy rolled
// back to an earlier build begins a new entry with that commit, so a run of builds is never joined over the gap.
import { join } from 'node:path'
import { z } from 'zod'
import { addDays, dayOf } from '../../shared/acceptance/by-use'
import { readJsonFile, writeJsonFile } from '../storage/json-file'

export const STABLE_BUILDS_FILE = 'stable-builds.json'

/** Days older than this are dropped. */
export const KEEP_DAYS = 90
/** Only when the last day of use is this near: a clock that is wrong once drops nothing. */
export const NEAR_DAYS = 30

const buildSchema = z.object({
  /** The commit the copy ran. */
  commit: z.string().regex(/^[0-9a-f]{7,40}$/u),
  /** The local days it was used on, `YYYY-MM-DD`, in the order they were written: a wrong clock leaves one out of its place. */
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
 * Keeps that the build `commit` was used at `now`; answers whether anything was written: once a day per build. Whether the
 * clock is right now or was then is not known, so days later than today stay (countedBuilds passes over them), and old
 * days go only when the last day of use is near.
 */
export function recordUse(dataDir: string, commit: string, now: number): boolean {
  const today = dayOf(now)
  const read = readStableBuilds(dataDir)
  const last = read.at(-1)
  if (last?.commit === commit && last.days.includes(today)) return false
  const near = read.some((build) => build.days.some((day) => day <= today && day >= addDays(today, -NEAR_DAYS)))
  const from = addDays(today, -KEEP_DAYS)
  const cut = near ? read.map((build) => ({ ...build, days: build.days.filter((day) => day >= from) })) : read
  // A build left without a day between two others stays: the copy did run it, and it may be the one that lacks the Epic.
  const first = cut.findIndex((build) => build.days.length > 0)
  const kept = first < 0 ? [] : cut.slice(first)
  const open = kept.at(-1)
  if (open?.commit === commit) open.days.push(today)
  else kept.push({ commit, days: [today] })
  writeJsonFile(stableBuildsPath(dataDir), fileSchema, { builds: kept })
  return true
}

/**
 * The builds with the days that count today: none later than today, and of the others the longest row that never steps
 * back. A day outside it comes from a clock that was wrong, ahead or behind: it would make a build look older, or, once
 * its date has come, hide the right days written after it. A build left without a day stays: the copy did run it.
 */
export function countedBuilds(builds: readonly StableBuild[], today: string): StableBuild[] {
  const days = builds.flatMap((build, at) => build.days.filter((day) => day <= today).map((day) => ({ at, day })))
  /** Per day the longest row that ends with it: its length, its first day, and the day before in it. */
  const rows: { length: number; first: string; before: number }[] = []
  /** Of two rows as long the one that begins later: it makes no build look older. */
  const better = (one: number, other: number): boolean => {
    const [a, b] = [rows[one]!, rows[other]]
    return b === undefined || a.length > b.length || (a.length === b.length && a.first > b.first)
  }
  let end = -1
  for (const [index, { day }] of days.entries()) {
    let before = -1
    for (let each = 0; each < index; each++) if (days[each]!.day <= day && better(each, before)) before = each
    rows.push({ length: (rows[before]?.length ?? 0) + 1, first: rows[before]?.first ?? day, before })
    if (better(index, end)) end = index
  }
  const counted = new Set<number>()
  for (let each = end; each >= 0; each = rows[each]!.before) counted.add(each)
  return builds.map((build, at) => ({ ...build, days: days.filter((day, index) => day.at === at && counted.has(index)).map(({ day }) => day) }))
}

export interface UseRecorder {
  /** This run is the packaged Stable copy (runsFromStableCopy). */
  stable: () => boolean
  /** The commit of this run; null when it names none. Asked once: the file next to the copy may name the next build before the restart. */
  commit: () => Promise<string | null>
  dataDir: () => string
  now: () => number
}

/** What followUse listens to; Electron's `app` in the app. */
export interface UseWindows {
  on(event: 'browser-window-focus', listener: () => void): unknown
  on(event: 'browser-window-created', listener: (event: unknown, window: { webContents: { on(event: 'input-event', listener: (event: unknown, input: { type: string }) => void): unknown } }) => void): unknown
}

/** What a person does in a window; a mouse that moves may be a desk that shakes. */
const BY_HAND: ReadonlySet<string> = new Set(['mouseDown', 'mouseWheel', 'gestureScrollBegin', 'gestureTap', 'touchStart', 'pointerDown', 'rawKeyDown', 'keyDown'])

/**
 * Calls `use` when a person is at worfy (worfy-polish ticket 602): at the first key, click or scroll of a day, and whenever a
 * window gets the focus, but for the first time in this run. That one is the start's own: the window it shows takes the
 * focus, also after an Update at night. When it was the person's after all, what they do next counts. Called
 * before the first window is made.
 */
export function followUse(windows: UseWindows, use: () => void, now: () => number = Date.now): void {
  let started = false
  windows.on('browser-window-focus', () => {
    if (started) use()
    started = true
  })
  let handled: string | null = null
  windows.on('browser-window-created', (_event, window) => {
    window.webContents.on('input-event', (_input, { type }) => {
      if (!BY_HAND.has(type)) return
      const today = dayOf(now())
      if (today === handled) return
      handled = today
      use()
    })
  })
}

/**
 * What followUse calls when a person is at worfy; null in any run that is not the Stable copy, which writes nothing.
 * Never throws: worfy goes on without the day.
 */
export function useRecorder(parts: UseRecorder): (() => Promise<void>) | null {
  if (!parts.stable()) return null
  const commit = parts.commit().catch((error: unknown) => {
    console.warn('[acceptance] the commit of the Stable copy is not known: its days are not counted', error)
    return null
  })
  return async () => {
    // The time of the call, not of the answer.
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
