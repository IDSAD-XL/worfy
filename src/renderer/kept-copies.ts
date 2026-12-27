// What the window keeps of a Project it leaves (worfy-polish ticket 506). The window's copy of what main reads for a
// Project — its workflow model, its Pipeline, its Sessions, its Results, its conversation — is shared by the views
// that show it: the first one opens it in main, the last one to leave closes it there. The copy itself stays, so a
// Project the window comes back to is on screen in the first frame, and a new read follows behind it.
//
// The one rule, for every such store:
// - a copy stays while its Project is in the window's list (listProjects, called by projects/useProjects.ts) and goes
//   with it; before the list is known nothing stays;
// - each time a copy is opened is a visit of its own: an answer main gives to an earlier visit is dropped;
// - a kept copy is an old answer: its store marks it (`unconfirmed`) until the read of this visit has answered, and an
//   action that starts or writes something waits for that.

/** The ids and the folders of the Projects in the window's list; null before it is known. */
let listed: ReadonlySet<string> | null = null
const sweeps = new Set<() => void>()

/** Takes the window's list of Projects: what is kept of a Project that is no longer in it goes. */
export function listProjects(projects: readonly { id: string; path: string }[]): void {
  listed = new Set(projects.flatMap((project) => [project.id, project.path]))
  for (const sweep of sweeps) sweep()
}

/** Whether the Project with this id or folder is in the window's list. */
export const isListed = (project: string): boolean => listed?.has(project) ?? false

/** Calls `sweep` after each list of the Projects: it drops what it keeps of the ones not in it (isListed). */
export function onListed(sweep: () => void): void {
  sweeps.add(sweep)
}

interface CopyRule {
  /** The first view came: ask main. `visiting` says whether the visit this call began still goes on. */
  open: (key: string, visiting: () => boolean) => void
  /** The last view left: close what `open` opened. */
  close: (key: string) => void
  /** The copy stays: mark it as old. False when there is nothing in it worth keeping. */
  keep: (key: string) => boolean
  /** The copy goes. */
  drop: (key: string) => void
  /** The id or the folder of the Project a key belongs to: the key itself by default. */
  projectOf?: (key: string) => string
  /** Of each Project only the copy left last stays. */
  one?: boolean
}

export interface KeptCopies {
  /** A view needs the copy of `key`; answers the function by which it leaves. */
  hold: (key: string) => () => void
  /** The visit of `key` that goes on now; undefined while no view needs it. */
  visit: (key: string) => number | undefined
}

export function keepCopies({ open, close, keep, drop, projectOf = (key) => key, one = false }: CopyRule): KeptCopies {
  const visits = new Map<string, { id: number; users: number }>()
  const kept = new Set<string>()
  let lastVisit = 0
  const dropWhere = (gone: (key: string) => boolean): void => {
    for (const key of [...kept]) {
      if (!gone(key)) continue
      kept.delete(key)
      drop(key)
    }
  }
  onListed(() => dropWhere((key) => !isListed(projectOf(key))))

  const leave = (key: string): void => {
    const visit = visits.get(key)
    if (visit === undefined) return
    visit.users -= 1
    if (visit.users > 0) return
    visits.delete(key)
    close(key)
    if (!isListed(projectOf(key)) || !keep(key)) return drop(key)
    if (one) dropWhere((other) => projectOf(other) === projectOf(key))
    kept.add(key)
  }

  return {
    hold(key) {
      const known = visits.get(key)
      if (known !== undefined) known.users += 1
      else {
        const id = (lastVisit += 1)
        visits.set(key, { id, users: 1 })
        kept.delete(key)
        open(key, () => visits.get(key)?.id === id)
      }
      return () => leave(key)
    },
    visit: (key) => visits.get(key)?.id,
  }
}
