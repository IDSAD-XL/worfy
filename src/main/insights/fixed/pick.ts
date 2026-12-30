// Which fixed errors the toast «Fixed: …» names, and in which words (worfy-insights ticket 11). Nothing here reads a file.
import type { Answer } from '../../../shared/insights/schema'
import type { Case } from './store'

/** The most lines of one toast. */
export const LINES_MAX = 3
/** As `tellUsers` of the answer (src/shared/insights/schema.ts). */
const TELL_USERS_MAX = 120
/** What the server takes for a link too (insights-server/src/issues.ts). */
const LINK = /:\/\/|\bwww\.|\]\(/iu
/** Control and format characters, and the separators of lines. */
const NOT_ONE_LINE = /[\p{C}\p{Zl}\p{Zp}]/u

export interface PickInput {
  groups: Answer['groups']
  cases: readonly Case[]
  /** The number of the running build; null for one without. */
  build: number | null
  /** The highest build of each error of the days that are not closed yet, so not in `cases`. */
  open: ReadonlyMap<string, number>
}

export interface FixedBatch {
  /** The same for the same fixes. */
  id: string
  lines: string[]
  /** Every fix that would do, also those without a line: all of them count as shown with it. */
  groups: { fingerprint: string; fixedIn: number }[]
}

/** The words of the server as one sentence; null for words that are not to be shown. */
function sentence(tellUsers: string | undefined): string | null {
  if (tellUsers === undefined || tellUsers.length > TELL_USERS_MAX || LINK.test(tellUsers) || NOT_ONE_LINE.test(tellUsers)) return null
  const text = tellUsers.trim()
  if (text === '') return null
  return /[.!?\u2026]$/u.test(text) ? text : `${text}.`
}

/** The fixes to tell the person of: of errors this computer had, in builds before the fix alone; null when there is none. */
export function pickFixed({ groups, cases, build, open }: PickInput): FixedBatch | null {
  if (build === null) return null
  const own = new Map(cases.map((each) => [each.fingerprint, each]))
  const found = groups.flatMap(({ fingerprint, state, fixedIn, tellUsers }) => {
    const had = own.get(fingerprint)
    const text = sentence(tellUsers)
    if (state !== 'fixed' || fixedIn === undefined || text === null || had === undefined) return []
    if (build < fixedIn || had.shown === fixedIn) return []
    // It came again in the build of the fix or a later one: it is not fixed. Of a build without a number nobody knows.
    if (had.lastBuild === null || had.lastBuild >= fixedIn || (open.get(fingerprint) ?? 0) >= fixedIn) return []
    return [{ fingerprint, fixedIn, count: had.count, line: `Fixed: ${text} You hit this ${had.count === 1 ? 'once' : `${had.count} times`}.` }]
  })
  if (found.length === 0) return null
  found.sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint))
  return {
    id: found.map(({ fingerprint, fixedIn }) => `${fingerprint}:${fixedIn}`).join(' '),
    lines: found.slice(0, LINES_MAX).map(({ line }) => line),
    groups: found.map(({ fingerprint, fixedIn }) => ({ fingerprint, fixedIn })),
  }
}
