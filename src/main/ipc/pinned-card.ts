// Handlers of the `pinnedCard` domain (src/shared/ipc/pinned-card.ts, worfy-results ticket 09; ADR-0120, points 6 and 7):
// the Pinned Card of a Project, kept in its data folder (src/main/projects/pinned-card.ts).
//
// Pin and Unpin come only from a window of this Machine. A call that came over the Link (isRemoteCall) is refused with
// PIN_ON_OWN_MACHINE at any access, Full access too: the link adapter would let a write through there, so the check is
// here and does not lean on it. Reading is with the Project's right; a Project kept on this Machine only does not exist
// for a Linked machine, as for the Asks (src/main/ipc/asks.ts).
import { PIN_ON_OWN_MACHINE, pinnedCardGet, pinnedCardSet } from '../../shared/ipc/pinned-card'
import { isRemoteCall } from '../link/caller'
import { readPinnedCard, writePinnedCard } from '../projects/pinned-card'
import { projectStore } from '../projects/store'
import { defineHandler, type HandlerModule } from './index'

/** The data folder of a Project in the list; throws for any other. */
function appDataDirOf(projectId: string): string {
  const projects = projectStore()
  return projects.dataDir(projects.get(projectId).id)
}

/** The ids of the Projects kept on this Machine only. */
function appLocalOnly(): ReadonlySet<string> {
  return new Set(
    projectStore()
      .list()
      .filter((project) => project.localOnly === true)
      .map((project) => project.id),
  )
}

/** The handlers over the data folders of the Projects; tests pass their own. */
export function pinnedCardHandlers(dataDirOf: (projectId: string) => string = appDataDirOf, localOnly: () => ReadonlySet<string> = appLocalOnly): HandlerModule {
  return [
    defineHandler(pinnedCardGet, ({ projectId }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      return { projectId, cardId: readPinnedCard(dataDirOf(projectId)) }
    }),
    defineHandler(pinnedCardSet, ({ projectId, cardId }, { event }) => {
      if (isRemoteCall(event)) throw new Error(PIN_ON_OWN_MACHINE)
      const dataDir = dataDirOf(projectId)
      writePinnedCard(dataDir, cardId)
      return { projectId, cardId: readPinnedCard(dataDir) }
    }),
  ]
}

export default pinnedCardHandlers() satisfies HandlerModule
