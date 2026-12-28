// What a person wrote in the Session of a scheduled run, over a restart of worfy (worfy-polish ticket 478). While the run
// goes on, a message of theirs waits in the queue of its Session for the end of the turn, and live-sessions.json keeps it
// apart from the records of persons' Sessions (src/main/agent/live-sessions.ts). After the start each of them has one of
// two ends:
//
// - the run goes on (ScheduledRuns.afterRestart): its Session has the queue as it was before anything else can happen in
//   it (give), so the run ends as "you wrote in its Session", and the message goes once, after the Session became theirs;
// - the run does not go on, or is over: the Session's Node keeps the message as it does for any Session a restart cut off
//   (NodeSessions.interrupted): the chip «Interrupted by restart», and Continue gives the queue back, held (hold). A
//   Session a person opened there by hand meanwhile gets it at once, held too.
//
// Until one of the two the file keeps the message, over any number of restarts. Nothing here sends a message, and none is
// in two places: the file lets it go in the same step in which a Session has it.
import { projectOfRun, type Schedule, type ScheduledRun } from '../../shared/schedules/schedule'
import type { LiveSessions } from '../agent/live-sessions'
import { lostImagesLine, NodeGoneError, queueEntries, sendable } from '../agent/continuity'
import type { NodeSessions } from '../agent/node-sessions'
import type { Session } from '../agent/session'
import type { ScheduleStore } from './store'

/** Why the Node of the run keeps the message: the tooltip of its chip, and the line in the chat after Continue. */
export const RUN_NOT_CONTINUED = 'its scheduled run did not go on after the restart; your message waits in its queue'

export interface RunQueues {
  /** Whether a message a person wrote before the restart waits for the Session of the Node; yes while that cannot be read. */
  waits(projectId: string, nodeId: string): boolean
  /** The Session of a run that goes on, whose message of worfy's went just now, gets the queue as it was. Throws when it refuses it. */
  give(projectId: string, nodeId: string, session: Pick<Session, 'adoptQueue' | 'notice'>): void
  /** No run goes on there: the Node keeps the queue for its person, held. Nothing without one. Never throws. */
  hold(projectId: string, nodeId: string): void
}

export interface RunQueuesDeps {
  live: Pick<LiveSessions, 'notRead' | 'runQueue' | 'releaseRun'>
  nodes: Pick<NodeSessions, 'interrupted'>
  now(): number
  log?(message: string, error?: unknown): void
}

export function runQueues({ live, nodes, now, log = (message, error) => console.warn(message, error) }: RunQueuesDeps): RunQueues {
  return {
    waits: (projectId, nodeId) => live.notRead(projectId) || live.runQueue(projectId, nodeId) !== null,
    give: (projectId, nodeId, session) => {
      const record = live.runQueue(projectId, nodeId)
      if (record === null) return
      const queue = queueEntries(record.queue)
      const items = sendable(queue.items)
      if (items.length > 0) session.adoptQueue({ ...queue, items })
      // At once, before the file is written with the same queue twice.
      live.releaseRun(projectId, nodeId)
      if (queue.lostImages > 0) session.notice(lostImagesLine(queue.lostImages))
    },
    hold: (projectId, nodeId) => {
      try {
        const record = live.runQueue(projectId, nodeId)
        if (record === null) return
        const queue = { ...queueEntries(record.queue), paused: true }
        nodes.interrupted(projectId, nodeId, { at: now(), reason: RUN_NOT_CONTINUED, sessionId: record.vendorSessionId, run: true, delivery: { text: null, queue, before: [`worfy: not continued: ${RUN_NOT_CONTINUED}`], after: [] } })
      } catch (error) {
        // Removed from the Canvas: nobody can open the Session there. Any other failure leaves the message to the next start.
        if (error instanceof NodeGoneError) live.releaseRun(projectId, nodeId)
        log(`[schedules] the message of before the restart at ${nodeId} ${error instanceof NodeGoneError ? 'goes with its Node' : 'waits for the next start'}`, error)
      }
    },
  }
}

/**
 * At the start of main: what a run left (`left`) that no line of the history will go on with or put away — the start before
 * ended it already, its Schedule was deleted, or its history cannot be read — waits at its Node again.
 */
export function holdOverRuns(queues: Pick<RunQueues, 'hold'>, left: readonly { projectId: string; nodeId: string }[], store: Pick<ScheduleStore, 'list' | 'history'>): void {
  if (left.length === 0) return
  const historyOf = (schedule: Schedule): ScheduledRun[] => {
    try {
      return store.history(schedule.id)
    } catch {
      // The scheduler leaves the runs of such a Schedule alone, and says so.
      return []
    }
  }
  const underWay = new Set(store.list().flatMap((schedule) => historyOf(schedule).flatMap((line) => (line.outcome === null && line.nodeId !== null ? [`${projectOfRun(schedule, line)} ${line.nodeId}`] : []))))
  for (const { projectId, nodeId } of left) if (!underWay.has(`${projectId} ${nodeId}`)) queues.hold(projectId, nodeId)
}
