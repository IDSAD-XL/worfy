// Handlers of the `sessions` domain (src/shared/ipc/sessions.ts): Sessions worfy runs on Session
// Nodes. The Sessions themselves live in src/main/agent/node-sessions.ts, the app's instance in
// src/main/agent/app-node-sessions.ts. A Linked machine gets the error on a view masked (nodeViewForLinked).
import type { IpcMainInvokeEvent } from 'electron'
import { sessionsClose, sessionsFork, sessionsModels, sessionsNew, sessionsResumable, sessionsResume, sessionsStart, sessionsVendors, sessionsViews, type SessionNodeView } from '../../shared/ipc/sessions'
import { nodeViewForLinked, sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { attachmentImagesDir } from '../agent/attachments'
import { returnedForLinked } from '../agent/client-events'
import type { NodeSessions } from '../agent/node-sessions'
import { takeFor, withRefs, type ReturnedQueue } from '../agent/returned-queue'
import { dataRoot } from '../storage/paths'
import { isRemoteCall } from '../link/caller'
import { defineHandler, type HandlerModule } from './index'

export type { ReturnedQueue }

/** The app's, for the change of a Project's account too (project-accounts.ts). */
export const appReturnedQueue: ReturnedQueue = {
  forLinked: (session, messages) => returnedForLinked(sharedRegistry(), session, messages),
  imagesDir: () => attachmentImagesDir(dataRoot()),
}

/** The handlers over a set of Node Sessions, and what a Linked machine gets of a view and of a queue; tests pass their own. */
export function sessionsHandlers(sessions: () => Pick<NodeSessions, 'open' | 'vendors' | 'models' | 'start' | 'resume' | 'fork' | 'resumable' | 'list' | 'close'>, forLinked: (view: SessionNodeView) => SessionNodeView = nodeViewForLinked, queue: ReturnedQueue = appReturnedQueue): HandlerModule {
  const shown = (event: IpcMainInvokeEvent, view: SessionNodeView): SessionNodeView => (isRemoteCall(event) ? forLinked(view) : view)
  return [
    defineHandler(sessionsNew, async ({ projectId, vendor, kind }, { event }) => shown(event, await sessions().open(projectId, vendor, kind))),
    defineHandler(sessionsVendors, ({ projectId }) => sessions().vendors(projectId)),
    defineHandler(sessionsModels, ({ projectId }) => sessions().models(projectId)),
    defineHandler(sessionsStart, async ({ projectId, nodeId }, { event }) => shown(event, await sessions().start(projectId, nodeId))),
    defineHandler(sessionsResume, async ({ projectId, sessionId }, { event }) => shown(event, await sessions().resume(projectId, sessionId))),
    defineHandler(sessionsFork, async ({ projectId, sessionId, messageId }, { event }) => shown(event, await sessions().fork(projectId, sessionId, messageId))),
    // A window's call is local; a Linked machine's is judged strictly (src/main/claude-home/registry.ts, RegistryRoot).
    defineHandler(sessionsResumable, async ({ projectId, sessionIds }, { event }) => ({ verdicts: await sessions().resumable(projectId, sessionIds, !isRemoteCall(event)) })),
    defineHandler(sessionsViews, ({ projectId }, { event }) => ({ views: sessions().list(projectId).map((view) => shown(event, view)) })),
    defineHandler(sessionsClose, async ({ nodeId, endTasks, takeQueue }, { event }) => {
      const returned = sessions().close(nodeId, endTasks, takeQueue === true ? takeFor(queue, isRemoteCall(event)) : undefined)
      return { messages: await withRefs(returned, queue.imagesDir()) }
    }),
  ]
}

export default sessionsHandlers(sharedNodeSessions) satisfies HandlerModule
