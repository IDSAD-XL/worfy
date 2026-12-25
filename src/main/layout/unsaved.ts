// The Canvases that could not be written to the disk, by the names of their Projects (worfy-polish tickets 464 and 472):
// the toast of a window, the restart that waits for a quiet (src/main/update/idle.ts) and the question before a quit
// (src/main/quit-grace.ts) ask here. A Project that left the list has no name any more and is not told of.
import type { LayoutUnsaved } from '../../shared/ipc/layout'
import { projectStore } from '../projects/store'
import { layoutStore } from './store'

const named = (unsaved: readonly { projectId: string; reason: string }[]): LayoutUnsaved[] =>
  unsaved.flatMap(({ projectId, reason }) => {
    const name = projectStore().find(projectId)?.name
    return name === undefined ? [] : [{ projectId, name, reason }]
  })

/** The Canvases whose last write failed; a look in memory. */
export function unsavedCanvases(): LayoutUnsaved[] {
  return named(layoutStore().unsaved())
}

/** Writes every Canvas with changes now and answers those it could not. */
export function saveCanvases(): LayoutUnsaved[] {
  return named(layoutStore().saveAll())
}
