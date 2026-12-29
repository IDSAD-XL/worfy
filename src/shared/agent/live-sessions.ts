// The format of `live-sessions.json` (worfy-continuity ticket 03): the Sessions of a Project that have a turn
// running or messages in their queue, as main last saw them. The file lies in the Project's data folder, next to
// `bindings.json` (ADR-0005: never in the Project's repository, never in ~/.claude); src/main/agent/live-sessions.ts
// writes it. After a restart of worfy it tells which Sessions were cut off in a turn and what waited in their queues
// (ticket 05 reads it).
//
// A record is keyed by its Node: the Orchestrator's Node or a Session Node. The id of a live Session is not kept as
// the key, as a resumed one runs under a temporary `pending-…` id until its first init. The Binding of a Session is
// not copied here: it is read again from the transcripts at start (ADR-0002).
//
// What a person wrote in the Session of a scheduled run that is under way stands apart, in `runs` (worfy-polish ticket
// 478): the run goes on with it after a restart, never continuity.ts, which takes `sessions` for a person's own. A build
// that does not know the field leaves it out as it reads.
//
// A build older than the one that wrote the file may read it (after a rollback to the previous copy): the file
// carries `version`, and a reader that does not know it sets the file aside, for the newer build to be found there.
import { z } from 'zod'
import { runIdSchema } from '../ipc/runs'
import { signInFingerprintSchema } from '../vendors/account'
import { vendorIdSchema } from '../vendors/vendor'
import { sessionState } from './events'

export const LIVE_SESSIONS_FILE = 'live-sessions.json'

/** The version this build writes and reads. */
export const LIVE_SESSIONS_VERSION = 1

/** A message waiting in the queue: the text the person typed, and the attachments by their paths and names. */
export const liveQueuedMessageSchema = z.object({
  text: z.string(),
  /** The absolute paths of the attached files (the user's own, or worfy's copies). */
  files: z.array(z.string()),
  /** The names of the attached images; their bytes are not kept. */
  images: z.array(z.string()),
  /** The Epic whose Wave of "Run wave" it is (worfy-polish ticket 568); absent for any other message and from an older build. */
  wave: z.string().min(1).optional(),
  /** It is the text of "Process gate queue" (worfy-polish ticket 581); absent as `wave` is. */
  gateQueue: z.literal(true).optional(),
})
export type LiveQueuedMessage = z.output<typeof liveQueuedMessageSchema>

export const liveSessionSchema = z.object({
  /** The Node the Session runs on: the Project's Orchestrator Node or a Session Node. */
  nodeId: z.string().min(1),
  kind: z.enum(['orchestrator', 'session-node']),
  vendor: vendorIdSchema,
  /**
   * The Vendor account the Session runs under, and the fingerprint of its sign-in when known (worfy-accounts ticket 06,
   * sessionAccountFields). Absent in a record of an app that records none: the first account of the Vendor.
   */
  account: z.string().min(1).max(64).optional(),
  signInFingerprint: signInFingerprintSchema.optional(),
  /** The Vendor's own session: Claude Code's session id, Codex's thread id; null before the agent named it. */
  vendorSessionId: z.string().min(1).nullable(),
  /** `busy` or `needs_permission` while a turn runs; any other state while only the queue keeps the record. */
  state: sessionState.exclude(['closed']),
  /** The queue, oldest first; `held` until "Send queued", `interrupted` when an Interrupt held it (absent from an older build, which did not say). */
  queue: z.object({ items: z.array(liveQueuedMessageSchema), held: z.boolean(), interrupted: z.literal(true).optional() }),
  /** The Autopilot Run that owns the Session (its Journal's id); null when a person does. */
  runId: runIdSchema.nullable(),
  /** When main last saw the Session do something, in milliseconds since the epoch. */
  lastEventAt: z.number().int().nonnegative(),
  /** When worfy continued the Session by itself within the last hour, in milliseconds since the epoch. */
  continuedAt: z.array(z.number().int().nonnegative()),
  /**
   * A start found the Session cut off within the hour and held it, as its Project was paused (worfy-polish ticket 183):
   * the next start does not count the time of the pause as its age. Absent otherwise.
   */
  paused: z.literal(true).optional(),
  /**
   * The calls whose permission request was open, by their `toolUseId` (worfy-polish ticket 504): they had not started, so
   * after a restart they are none of those that may or may not have run. A call leaves the file before its agent gets the
   * "yes". Absent when there is none, and from a build that does not know the field: each call without a result counts then.
   */
  waitingCalls: z.array(z.string().min(1)).optional(),
})
export type LiveSession = z.output<typeof liveSessionSchema>

export const liveSessionsFileSchema = z.object({
  version: z.literal(LIVE_SESSIONS_VERSION),
  sessions: z.array(liveSessionSchema),
  /** The Sessions of scheduled runs with a person's message in their queue; absent when there is none. */
  runs: z.array(liveSessionSchema).optional(),
})
export type LiveSessionsFile = z.output<typeof liveSessionsFileSchema>

/** What a build has to know of the file to read it: its version, and where the records stand. Each record is read by itself (liveSessionsIn). */
export const liveSessionsListsSchema = z.object({
  version: z.literal(LIVE_SESSIONS_VERSION),
  sessions: z.array(z.unknown()),
  runs: z.array(z.unknown()).optional(),
})

/**
 * The records of a file, each read by itself: one this build does not know (a newer build's after Roll back, a damaged one)
 * costs none of the others. `refused` says of each such record why, without its text.
 */
export function liveSessionsIn(file: z.output<typeof liveSessionsListsSchema>): { sessions: LiveSession[]; runs: LiveSession[]; refused: string[] } {
  const refused: string[] = []
  const read = (records: readonly unknown[]): LiveSession[] =>
    records.flatMap((record) => {
      const parsed = liveSessionSchema.safeParse(record)
      if (parsed.success) return [parsed.data]
      refused.push(z.prettifyError(parsed.error).replace(/\s*\n\s*/gu, ' '))
      return []
    })
  return { sessions: read(file.sessions), runs: read(file.runs ?? []), refused }
}
