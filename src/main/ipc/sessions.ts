// Handlers of the `sessions` domain (src/shared/ipc/sessions.ts): Sessions worfy runs on Session
// Nodes. The Sessions themselves live in src/main/agent/node-sessions.ts, the app's instance in
// src/main/agent/app-node-sessions.ts. A Linked machine gets the error on a view masked (nodeViewForLinked).
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { imageFileName, type Attachment } from '../../shared/agent/attachments'
import { sessionsClose, sessionsFork, sessionsNew, sessionsResumable, sessionsResume, sessionsStart, sessionsVendors, sessionsViews, type ReturnedMessage, type SessionNodeView } from '../../shared/ipc/sessions'
import { nodeViewForLinked, sharedNodeSessions } from '../agent/app-node-sessions'
import { sharedRegistry } from '../agent/app-registry'
import { attachmentImagesDir, imageRef } from '../agent/attachments'
import { returnedForLinked } from '../agent/client-events'
import type { NodeSessions } from '../agent/node-sessions'
import type { QueueEntry } from '../agent/queue'
import type { Session } from '../agent/session'
import { dataRoot } from '../storage/paths'
import { isRemoteCall } from '../link/caller'
import { defineHandler, type HandlerModule } from './index'

/** What gives the messages of a closed Session's queue back; tests pass their own. */
export interface ReturnedQueue {
  /** As a Linked machine gets them (returnedForLinked). */
  forLinked(session: Session, messages: readonly ReturnedMessage[]): ReturnedMessage[]
  /** Where the copies of sent images are (attachmentImagesDir). */
  imagesDir(): string
}

const appQueue: ReturnedQueue = {
  forLinked: (session, messages) => returnedForLinked(sharedRegistry(), session, messages),
  imagesDir: () => attachmentImagesDir(dataRoot()),
}

/** An image whose copy main keeps goes by the hash of the copy; any other attachment as it is. */
async function byRef(attachment: Attachment, imagesDir: string): Promise<ReturnedMessage['attachments'][number]> {
  if (attachment.kind !== 'image') return { attachment }
  const ref = imageRef(attachment.data)
  const kept = await stat(join(imagesDir, imageFileName(ref, attachment.mediaType))).then((info) => info.isFile(), () => false)
  return kept ? { attachment: { ...attachment, data: '' }, ref } : { attachment }
}

/** The handlers over a set of Node Sessions, and what a Linked machine gets of a view and of a queue; tests pass their own. */
export function sessionsHandlers(sessions: () => Pick<NodeSessions, 'open' | 'vendors' | 'start' | 'resume' | 'fork' | 'resumable' | 'list' | 'close'>, forLinked: (view: SessionNodeView) => SessionNodeView = nodeViewForLinked, queue: ReturnedQueue = appQueue): HandlerModule {
  const shown = (event: IpcMainInvokeEvent, view: SessionNodeView): SessionNodeView => (isRemoteCall(event) ? forLinked(view) : view)
  return [
    defineHandler(sessionsNew, async ({ projectId, vendor, kind }, { event }) => shown(event, await sessions().open(projectId, vendor, kind))),
    defineHandler(sessionsVendors, ({ projectId }) => sessions().vendors(projectId)),
    defineHandler(sessionsStart, async ({ projectId, nodeId }, { event }) => shown(event, await sessions().start(projectId, nodeId))),
    defineHandler(sessionsResume, async ({ projectId, sessionId }, { event }) => shown(event, await sessions().resume(projectId, sessionId))),
    defineHandler(sessionsFork, async ({ projectId, sessionId, messageId }, { event }) => shown(event, await sessions().fork(projectId, sessionId, messageId))),
    // A window's call is local; a Linked machine's is judged strictly (src/main/claude-home/registry.ts, RegistryRoot).
    defineHandler(sessionsResumable, async ({ projectId, sessionIds }, { event }) => ({ verdicts: await sessions().resumable(projectId, sessionIds, !isRemoteCall(event)) })),
    defineHandler(sessionsViews, ({ projectId }, { event }) => ({ views: sessions().list(projectId).map((view) => shown(event, view)) })),
    defineHandler(sessionsClose, async ({ nodeId, endTasks, takeQueue }, { event }) => {
      const take = (session: Session, waiting: readonly QueueEntry[]): ReturnedMessage[] => {
        const messages = waiting.map(({ text, attachments }) => ({ text, attachments: attachments.map((attachment) => ({ attachment })) }))
        return isRemoteCall(event) ? queue.forLinked(session, messages) : messages
      }
      const returned = sessions().close(nodeId, endTasks, takeQueue === true ? take : undefined)
      return { messages: await Promise.all(returned.map(async ({ text, attachments }) => ({ text, attachments: await Promise.all(attachments.map(({ attachment }) => byRef(attachment, queue.imagesDir()))) }))) }
    }),
  ]
}

export default sessionsHandlers(sharedNodeSessions) satisfies HandlerModule
