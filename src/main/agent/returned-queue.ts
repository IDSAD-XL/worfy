// The messages of a person that wait in the queue of a Session about to close, on their way back to the field of its Node:
// Close of a Session Node (src/main/ipc/sessions.ts, worfy-polish ticket 568) and the change of a Project's Vendor account,
// which stops its Sessions (src/main/ipc/project-accounts.ts, ticket 581).
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { imageFileName, type Attachment } from '../../shared/agent/attachments'
import type { ReturnedMessage } from '../../shared/ipc/sessions'
import { imageRef } from './attachments'
import { personsOf, type QueueEntry } from './queue'
import type { Session } from './session'

/** What gives the messages of a closed Session's queue back; tests pass their own. */
export interface ReturnedQueue {
  /** As a Linked machine gets them (returnedForLinked). */
  forLinked(session: Session, messages: readonly ReturnedMessage[]): ReturnedMessage[]
  /** Where the copies of sent images are (attachmentImagesDir). */
  imagesDir(): string
}

/** What the caller of a close gets of the messages that wait in `session`; throws when it cannot be shown them. */
export type TakeQueue = (session: Session, waiting: readonly QueueEntry[]) => ReturnedMessage[]

/** The same for a window of this Machine, or (`remote`) for a Linked machine. */
export const takeFor =
  (queue: ReturnedQueue, remote: boolean): TakeQueue =>
  (session, waiting) => {
    const messages = waiting.map(({ text, attachments }) => ({ text, attachments: attachments.map((attachment) => ({ attachment })) }))
    return remote ? queue.forLinked(session, messages) : messages
  }

/** Takes a person's messages out of the queue of each of `sessions`, all or none: when `take` throws, every queue is as it was. */
export function takeQueues(sessions: readonly Session[], take: TakeQueue): ReturnedMessage[][] {
  const taken = sessions.map((session) => ({ session, queue: session.handOverQueue() }))
  try {
    return taken.map(({ session, queue }) => take(session, personsOf(queue.items)))
  } catch (error) {
    for (const { session, queue } of taken) session.adoptQueue(queue)
    throw error
  }
}

/** An image whose copy main keeps goes by the hash of the copy; any other attachment as it is. */
async function byRef(attachment: Attachment, imagesDir: string): Promise<ReturnedMessage['attachments'][number]> {
  if (attachment.kind !== 'image') return { attachment }
  const ref = imageRef(attachment.data)
  const kept = await stat(join(imagesDir, imageFileName(ref, attachment.mediaType))).then((info) => info.isFile(), () => false)
  return kept ? { attachment: { ...attachment, data: '' }, ref } : { attachment }
}

/** `messages` as the answer carries them: ten images do not fit in one. */
export const withRefs = (messages: readonly ReturnedMessage[], imagesDir: string): Promise<ReturnedMessage[]> =>
  Promise.all(messages.map(async ({ text, attachments }) => ({ text, attachments: await Promise.all(attachments.map(({ attachment }) => byRef(attachment, imagesDir))) })))
