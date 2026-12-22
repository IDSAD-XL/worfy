// Handlers of the `asks` domain (src/shared/ipc/asks.ts, worfy-project-panel ticket 04): the Asks of a Project from the
// app's one hub (src/main/asks/hub.ts) over its sources (src/main/asks/sources.ts, app.ts). A window subscribes with its first
// `asks.get` and stays subscribed until it is gone; a Linked machine's client the same way, as `projectPulse.get`
// (src/main/ipc/project-pulse.ts).
//
// The list is read with the right of the Project (ADR-0119; spec, implementation decisions, the rights): a Linked machine reads it while its access is on,
// read-only access too, and sees no Project kept on this Machine only (`localOnly`) — `asks.get` refuses it as a Project
// that does not exist, and no `asks.changed` of it is sent to that client. The link adapter refuses such a call and
// drops such an event by its `projectId` as well (src/main/link/ipc-adapter.ts, localProjectIn); the check here does not
// lean on it.
//
// A Linked machine's list has the agent's words masked, the window's has them as they are (src/main/asks/linked.ts,
// worfy-polish ticket 272).
import { asksAnswerSent, asksChanged, asksDismissRun, asksGet } from '../../shared/ipc/asks'
import type { AsksHub } from '../asks/hub'
import { appAsksHub } from '../asks/app'
import { linkedWords } from '../asks/linked'
import { sharedRegistry } from '../agent/app-registry'
import type { MaskedSessions } from '../agent/client-events'
import { isRemoteCall } from '../link/caller'
import { ClientHolders, clientOf } from '../clients'
import { projectStore } from '../projects/store'
import { defineHandler, emit, type HandlerModule } from './index'

/** The ids of the Projects kept on this Machine only. */
function appLocalOnly(): ReadonlySet<string> {
  return new Set(projectStore().list().filter((project) => project.localOnly === true).map((project) => project.id))
}

/** The handlers over a hub; tests pass their own hub, list of local-only Projects and Sessions, whose Masking a Linked machine's list goes by. */
export function asksHandlers(hub: () => Pick<AsksHub, 'subscribe' | 'unsubscribe' | 'list' | 'markSent' | 'dismissRun'>, localOnly: () => ReadonlySet<string> = appLocalOnly, sessions: () => MaskedSessions = sharedRegistry): HandlerModule {
  /** The client holding each id leaves the hub when it is destroyed or another client takes its id. */
  const holders = new ClientHolders((id) => void hub().unsubscribe(id))
  return [
    defineHandler(asksGet, async ({ projectId }, { event }) => {
      const client = clientOf(event)
      if (client === undefined) throw new Error('asks.get: the call came from no client')
      const remote = isRemoteCall(event)
      const words = remote ? linkedWords(sessions) : undefined
      // Read at every call and event: a Project may be made local-only while the client is subscribed.
      if (remote && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      if (!holders.hold(client)) throw new Error('asks.get: the client is gone')
      hub().subscribe(client.id, (list) => {
        if (client.isDestroyed() || (remote && localOnly().has(list.projectId))) return
        emit(client, asksChanged, list)
      }, words)
      return hub().list(projectId, words)
    }),
    // The hub's record «Sent» of an answer to a Ticket (worfy-project-panel ticket 07). A write: the link adapter refuses
    // it on read-only access; a Project kept on this Machine only does not exist for a Linked machine, as above.
    defineHandler(asksAnswerSent, async ({ projectId, epic, num }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      await hub().markSent(projectId, { epic, num })
    }),
    // The hub's record of the Dismiss of a failed Run (worfy-project-panel ticket 08), a write as the one above.
    defineHandler(asksDismissRun, async ({ projectId, runId }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      hub().dismissRun(projectId, runId)
    }),
  ]
}

export default asksHandlers(appAsksHub) satisfies HandlerModule
