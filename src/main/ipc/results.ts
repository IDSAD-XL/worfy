// Handlers of the `results` domain (src/shared/ipc/results.ts, worfy-results ticket 03): the list of a Project's Results
// from the app's one hub (src/main/results/hub.ts) over the app's sources (src/main/results/sources.ts) — its Card store,
// its Canvas, its workflow hub and git. A window subscribes to a Project's list with `results.get` and stays subscribed
// until `results.close` or until it is gone; a Linked machine's client the same way. A call through a Link gets the
// list with a placeholder for every picture, in the answer and in every event after it (ADR-0120, point 6); the
// pictures stay on their own Machine.
import { resultsChanged, resultsClose, resultsGet } from '../../shared/ipc/results'
import type { Result } from '../../shared/results/result'
import { withoutImages } from '../../shared/results/rules'
import { cardStore } from '../cards/store'
import { ClientHolders, clientOf } from '../clients'
import { layoutStore } from '../layout/store'
import { isRemoteCall } from '../link/caller'
import { projectStore } from '../projects/store'
import { ResultsHub } from '../results/hub'
import { ResultSources } from '../results/sources'
import { projectLayouts } from '../workflow/folder'
import { workflowHub } from './workflow'
import { defineHandler, emit, type HandlerModule } from './index'

/** The handlers over a hub; tests pass their own. */
export function resultsHandlers(hub: () => Pick<ResultsHub, 'subscribe' | 'unsubscribe' | 'drop'>): HandlerModule {
  /** The client holding each id leaves every list when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => hub().drop(id))
  return [
    defineHandler(resultsGet, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('results.get: the call came from no client')
      if (!holders.hold(client)) throw new Error('results.get: the client is gone')
      const shown = isRemoteCall(event) ? withoutImages : (results: Result[]) => results
      const results = await hub().subscribe(projectId, client.id, (next) => {
        if (!client.isDestroyed()) emit(client, resultsChanged, { projectId, results: shown(next) })
      })
      return { projectId, results: shown(results) }
    }),
    defineHandler(resultsClose, ({ projectId }, { event }) => {
      const client = clientOf(event)
      return { closed: client === undefined ? false : hub().unsubscribe(projectId, client.id) }
    }),
  ]
}

let shared: ResultsHub | undefined

/** The app's one hub, made at the first call. */
export function appResults(): ResultsHub {
  shared ??= new ResultsHub(
    new ResultSources({
      project: (id) => {
        const project = projectStore().get(id)
        return { id: project.id, root: project.path, dataDir: projectStore().dataDir(project.id) }
      },
      layout: (root) => projectLayouts().get(root),
      cards: cardStore(),
      nodes: (projectId) => layoutStore().get(projectId).layout.nodes,
      workflow: workflowHub,
    }),
  )
  return shared
}

export default resultsHandlers(appResults) satisfies HandlerModule
