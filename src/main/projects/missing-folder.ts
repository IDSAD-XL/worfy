// The Profile of a Project whose folder is not there (worfy-polish ticket 313): moved, deleted, or on a disk that is not
// connected. `bin/profile` answers only for a folder it can open, so "Remove project…" (remove.ts) finds the Profile of
// such a folder here, by its path in the gate registry and by the rules bin/profile has for a folder that is there. The
// answer decides what is deleted: whatever is not certain is no match.
import { readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isInsidePath } from '../claude-home/project-dir'
import { realpathOnDisk } from './real-path'

/** An entry of the gate registry: a path and the Profile it belongs to. */
export interface GateEntry {
  readonly match: string
  readonly profile?: unknown
}

/** Whether nothing is at `path`. A folder that is there and cannot be read (no permission, a disk error) is not missing. */
export function folderMissing(path: string): boolean {
  try {
    statSync(path)
    return false
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR'
  }
}

const otherCase = (name: string): string => (name === name.toLowerCase() ? name.toUpperCase() : name.toLowerCase())

/** Whether `folder` ignores letter case: a name in it opens in the other case too. False when no name in it can tell. */
function ignoresCase(folder: string): boolean {
  try {
    const names = readdirSync(folder)
    const probe = names.find((name) => !names.includes(otherCase(name)))
    return probe !== undefined && !folderMissing(join(folder, otherCase(probe)))
  } catch {
    return false
  }
}

/**
 * One spelling for every path that leads to the same folder, also when the folder is not there: the part that exists as
 * the disk has it (links followed, letter case of the disk), then the rest as given. The first name that is missing is in
 * lower case where the folder that held it ignores letter case; the names below it may be of another disk, so they stay.
 * For comparing only: it is not the name of the folder.
 */
export function placeOf(path: string): string {
  const full = resolve(path)
  const missing: string[] = []
  for (let at = full; ; at = dirname(at)) {
    try {
      const real = realpathOnDisk(at)
      const [first, ...below] = missing
      if (first === undefined) return real
      return join(real, ignoresCase(real) ? first.toLowerCase() : first, ...below)
    } catch {
      if (dirname(at) === at) return full
      missing.unshift(basename(at))
    }
  }
}

/**
 * The Profiles the gate registry gives the folder `path`; the caller goes on only with exactly one. As bin/profile does:
 * the entry nearest to the folder, of the folder itself or above it; without one, the Profile over several repositories
 * whose common folder this is. A lone repository inside the folder is a Project of its own, not this one. An entry that
 * names no Profile counts too, as null: the nearest one leaves the folder without a Profile, and one inside the folder
 * keeps it from being the common folder of the others.
 */
export function profilesOfPath(entries: readonly GateEntry[], path: string): (string | null)[] {
  const root = placeOf(path).normalize('NFC')
  const owned = entries.map(({ match, profile }) => ({ at: placeOf(match).normalize('NFC'), profile: typeof profile === 'string' && profile !== '' ? profile : null }))
  const names = (some: typeof owned): (string | null)[] => [...new Set(some.map(({ profile }) => profile))]

  const covering = owned.filter(({ at }) => isInsidePath(root, at))
  if (covering.length > 0) {
    const nearest = Math.max(...covering.map(({ at }) => at.length))
    return names(covering.filter(({ at }) => at.length === nearest))
  }

  const inside = names(owned.filter(({ at }) => isInsidePath(at, root)))
  // Repositories of several Profiles in it, or of none: no Profile has the folder itself.
  if (inside.length !== 1 || inside[0] === null) return []
  const places = owned.filter(({ profile }) => profile === inside[0]).map(({ at }) => at)
  if (places.some((at) => !isInsidePath(at, root))) return []
  const common = places.reduce((folder, at) => {
    let shared = folder
    while (!isInsidePath(at, shared)) shared = dirname(shared)
    return shared
  })
  return isInsidePath(root, common) ? inside : []
}
