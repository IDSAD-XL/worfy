// Handlers of the `orchestrator` domain (src/shared/ipc/orchestrator.ts). The Orchestrators
// themselves, and main's own opening of them, live in src/main/agent/app-orchestrators.ts. A Linked machine gets the error
// and the status block of a view masked (orchestratorViewForLinked).
import type { IpcMainInvokeEvent } from 'electron'
import { orchestratorNewConversation, orchestratorOpen, orchestratorView, type OrchestratorView } from '../../shared/ipc/orchestrator'
import { orchestratorViewForLinked, sharedOrchestrators } from '../agent/app-orchestrators'
import type { Orchestrators } from '../agent/orchestrator'
import { isRemoteCall } from '../link/caller'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a set of Orchestrators, and what a Linked machine gets of a view; tests pass their own. */
export function orchestratorHandlers(orchestrators: () => Pick<Orchestrators, 'open' | 'view' | 'newConversation'>, forLinked: (view: OrchestratorView) => OrchestratorView = orchestratorViewForLinked): HandlerModule {
  const shown = (event: IpcMainInvokeEvent, view: OrchestratorView): OrchestratorView => (isRemoteCall(event) ? forLinked(view) : view)
  return [
    defineHandler(orchestratorOpen, async ({ projectId }, { event }) => shown(event, await orchestrators().open(projectId))),
    defineHandler(orchestratorView, ({ nodeId }, { event }) => {
      const view = orchestrators().view(nodeId)
      return { view: view === null ? null : shown(event, view) }
    }),
    defineHandler(orchestratorNewConversation, async ({ projectId, endTasks }, { event }) => shown(event, await orchestrators().newConversation(projectId, endTasks))),
  ]
}

export default orchestratorHandlers(sharedOrchestrators) satisfies HandlerModule
