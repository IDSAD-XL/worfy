// Handlers of the `trash` domain (src/shared/ipc/trash.ts): the Nodes the user deleted, kept in
// each Project's data folder (src/main/layout/trash.ts). When the app starts, entries older than
// three days are deleted from the trash of every Project in the list, and a deletion a crash cut is undone. The name of a Session goes to a Linked machine
// masked, as it does on the Canvas (worfy-polish ticket 418).
import { SESSION_NODE_KIND } from '../../shared/ipc/sessions'
import { trashChanged, trashList, trashPut, trashRestore, type TrashEntry } from '../../shared/ipc/trash'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { linkedAnswer } from '../agent/client-events'
import { cutMasked } from '../agent/session/masking'
import { toEveryWindow } from '../broadcast'
import { cardDataStore } from '../cards/data'
import { cardStore } from '../cards/store'
import { layoutStore, savedNodes } from '../layout/store'
import { TITLE_LENGTH_LIMIT, TrashStore, type TrashedNode } from '../layout/trash'
import { isRemoteCall } from '../link/caller'
import { projectStore } from '../projects/store'
import { defineHandler, emit, type HandlerModule } from './index'

const dataDirOf = (projectId: string): string => {
  const projects = projectStore()
  return projects.dataDir(projects.get(projectId).id)
}

const store = new TrashStore({
  dataDirOf,
  // The Card's files where the Card stores keep them: the trash does not lay them out itself.
  cardPaths: (projectId, cardId) => ({ folder: cardStore().cardDir(projectId, cardId), data: cardDataStore().file(projectId, cardId) }),
  layout: layoutStore(),
  nodes: (projectId) => savedNodes(projectId, dataDirOf(projectId)),
  // A Session worfy runs on the Node: it is closed first, as the Node's own Remove button asks.
  busy: (projectId, node) => {
    if (node.kind !== SESSION_NODE_KIND) return null
    const view = sharedNodeSessions()
      .list(projectId)
      .find((each) => each.nodeId === node.id)
    return view !== undefined && view.state !== 'closed' ? `Node ${node.id} has a running Session; close it before deleting the Node` : null
  },
})

/**
 * A name of the full length was cut, maybe inside a value, which no Masking finds in part: its last word goes. So does
 * that of a name one shorter that ends in «…»: the lists cut it before an emoji (as in src/main/layout/linked.ts).
 */
const withoutCutWord = (title: string): string =>
  title.length >= TITLE_LENGTH_LIMIT || (title.length === TITLE_LENGTH_LIMIT - 1 && title.endsWith('…')) ? title.replace(/\S*$/u, '…') : title

/**
 * `entries` as the caller reads them: for a Linked machine the name of a Session masked by its table and the Project's
 * detectors, as its title on the Canvas is (claudeHome.sessions). A Note's text and a Card's title go as the Canvas gives them.
 */
function shownTo(event: { readonly sender?: unknown }, projectId: string, entries: readonly TrashedNode[]): TrashEntry[] {
  if (!isRemoteCall(event)) return [...entries]
  const cwd = projectStore().get(projectId).path
  return linkedAnswer(sharedRegistry(), (textsOf) =>
    entries.map((entry) => {
      const { sessionId: id, title } = entry
      if (id === undefined || title === null) return entry
      return { ...entry, title: cutMasked(textsOf({ id, cwd })((mask) => mask(withoutCutWord(title))), TITLE_LENGTH_LIMIT) }
    }),
  )
}

function changed(projectId: string): void {
  toEveryWindow((client) => emit(client, trashChanged, { projectId }))
}

// Start-up cleanup. Deferred, so loading the handlers never waits on the disk; one Project that
// cannot be cleaned does not keep the others from it, and one entry that cannot be removed does
// not keep the other entries of its Project (worfy-windows ticket 44): it stays in the trash, is
// named here, and is tried again at the next start.
setTimeout(() => {
  for (const { id } of projectStore().list()) {
    try {
      const { removed, putBack, refused } = store.purge(id)
      if (putBack.length > 0) console.warn(`[trash] a crash cut the deletion or the restore of ${putBack.length} Node(s) of ${id}; they are on the Canvas with their files`)
      for (const { label, error } of refused) console.error(`[trash] could not delete entry ${label} from the trash of ${id}; it is left there`, error)
      if (removed.length + putBack.length > 0) changed(id)
    } catch (error) {
      console.error(`[trash] could not clean the trash of ${id}`, error)
    }
  }
}, 0)

export default [
  // `screen`: the screen whose recorded gesture or undo this is; the Layout change carries it in
  // `layout.changed` (worfy-link ticket 07).
  defineHandler(trashPut, async ({ projectId, nodeId, screen, keep, title }, { event }) => {
    // The pages of a Session's Browsers are asked for unsaved changes first (src/main/layout/store.ts).
    await layoutStore().askBrowsersFirst(projectId, { op: 'remove', id: nodeId })
    const entry = store.put(projectId, nodeId, screen ?? null, keep, title)
    changed(projectId)
    return shownTo(event, projectId, [entry])[0]!
  }),
  defineHandler(trashRestore, ({ projectId, label, screen }, { event }) => {
    try {
      return shownTo(event, projectId, [store.restore(projectId, label, screen ?? null)])[0]!
    } finally {
      // Also when it is refused: an entry of a Node restored already is gone from the trash.
      changed(projectId)
    }
  }),
  defineHandler(trashList, ({ projectId }, { event }) => ({ entries: shownTo(event, projectId, store.list(projectId)) })),
] satisfies HandlerModule
