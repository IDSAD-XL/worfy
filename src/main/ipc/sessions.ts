// Handlers of the `sessions` domain (src/shared/ipc/sessions.ts): Sessions worfy runs on Session
// Nodes. The Sessions themselves live in src/main/agent/node-sessions.ts, the app's instance in
// src/main/agent/app-node-sessions.ts.
import { sessionsClose, sessionsFork, sessionsNew, sessionsResumable, sessionsResume, sessionsStart, sessionsVendors, sessionsViews } from '../../shared/ipc/sessions'
import { sharedNodeSessions } from '../agent/app-node-sessions'
import type { NodeSessions } from '../agent/node-sessions'
import { isRemoteCall } from '../link/caller'
import { defineHandler, type HandlerModule } from './index'

/** The handlers over a set of Node Sessions; tests pass their own. */
export function sessionsHandlers(sessions: () => Pick<NodeSessions, 'open' | 'vendors' | 'start' | 'resume' | 'fork' | 'resumable' | 'list' | 'close'>): HandlerModule {
  return [
    defineHandler(sessionsNew, ({ projectId, vendor, kind }) => sessions().open(projectId, vendor, kind)),
    defineHandler(sessionsVendors, ({ projectId }) => sessions().vendors(projectId)),
    defineHandler(sessionsStart, ({ projectId, nodeId }) => sessions().start(projectId, nodeId)),
    defineHandler(sessionsResume, ({ projectId, sessionId }) => sessions().resume(projectId, sessionId)),
    defineHandler(sessionsFork, ({ projectId, sessionId, messageId }) => sessions().fork(projectId, sessionId, messageId)),
    // A window's call is local; a Linked machine's is judged strictly (src/main/claude-home/registry.ts, RegistryRoot).
    defineHandler(sessionsResumable, async ({ projectId, sessionIds }, { event }) => ({ verdicts: await sessions().resumable(projectId, sessionIds, !isRemoteCall(event)) })),
    defineHandler(sessionsViews, ({ projectId }) => ({ views: sessions().list(projectId) })),
    defineHandler(sessionsClose, ({ nodeId }) => {
      sessions().close(nodeId)
    }),
  ]
}

export default sessionsHandlers(sharedNodeSessions) satisfies HandlerModule
