// What tells the push scheduler (scheduler.ts) that the answers read from Sessions' files changed: the transcript index's
// watch (src/main/usage/transcript-index/changes.ts), with the files of Subagents, and the watchers of the registry
// (ClaudeHomeSubscriptions of src/main/ipc/claude-home.ts).
import { stat } from 'node:fs/promises'
import type { RegistryRoot } from '../claude-home/registry'
import { onTranscriptChange, refreshTranscript, type TranscriptChange } from '../usage/transcript-index/changes'
import { SAFETY_MS, type PushScheduler } from './scheduler'

/** The topic of the live Sessions of every Project: one folder of the Claude home holds them all. */
export const LIVE_TOPIC = 'live'
/** The topic of the checks of every repository (src/main/ipc/checks.ts). */
export const CHECKS_TOPIC = 'checks'
const ANY_SESSION = 'session'
const sessionTopic = (sessionId: string): string => `${ANY_SESSION}:${sessionId}`

/**
 * A change of a transcript may be a gate line or a commit an agent made: the checks are read for it as often as the
 * windows asked for them before they were pushed. Each read starts git.
 */
export const CHECKS_OF_TRANSCRIPTS_MS = 10_000
/** An index whose worker stops again and again is not asked more often than this for it. */
const ANY_SESSION_MS = 5_000

/** The topics of an answer read from a Session's files. */
export const transcriptTopics = (sessionId: string): string[] => [ANY_SESSION, sessionTopic(sessionId)]

/** Session `sessionId` changed, its process or its files. */
export function touchSession(push: PushScheduler, sessionId: string, lagMs = 0): void {
  push.touch(sessionTopic(sessionId), { lagMs })
}

function touchTranscripts(push: PushScheduler, { sessions, at }: TranscriptChange): void {
  const lagMs = Date.now() - at
  if (sessions === null) push.touch(ANY_SESSION, { lagMs, gapMs: ANY_SESSION_MS })
  else for (const sessionId of sessions) touchSession(push, sessionId, lagMs)
  push.touch(CHECKS_TOPIC, { gapMs: CHECKS_OF_TRANSCRIPTS_MS })
}

/** Has `push` hear of the changes the app's transcript index tells of; returns the unsubscribe. */
export function followTranscripts(push: PushScheduler): () => void {
  return onTranscriptChange((change) => touchTranscripts(push, change))
}

/** A Session whose transcript was not written for this long is at rest: an event of it is not expected, so not missed. */
const AT_REST_MS = 10 * 60_000
/** The safety tick of a Session at rest: a Canvas shows many of them, and each tick looks at every file of one. */
export const REST_SAFETY_MS = 5 * 60_000

/** A Session whose transcript so many searches did not find is at rest too: the event of the file it begins tells of it. */
const EMPTY_SEARCHES = 3

/** The transcript of one Session, for the source of its pushes. */
export interface PushedTranscript {
  /**
   * Where it is, found by `find` and kept while the file is there: an answer is read again at every change of it. A fresh
   * read finds it anew, and has the transcript index look at its files anew. So does a read of a Machine with `several`
   * Claude Code folders when the file kept was not written since its last look: the change may be of a copy of it in
   * another folder, which is the newest then (ADR-0124, point 3).
   */
  path(root: RegistryRoot, fresh: boolean): Promise<string | null>
  /** Its safety tick, by when it was last written. */
  safetyMs(): number
}

export function pushedTranscript(find: (root: RegistryRoot) => Promise<string | null>, several: () => Promise<boolean>): PushedTranscript {
  let known: string | null = null
  /** When it was last written, by its last look; null — there is none. */
  let writtenAt: number | null = null
  /** The searches at a safety tick that found none, in a row. */
  let empty = 0
  return {
    async path(root, fresh) {
      const before = writtenAt
      if (known !== null) writtenAt = await fileTime(known)
      if (fresh || writtenAt === null || (writtenAt === before && (await several()))) {
        known = await find(root)
        writtenAt = known === null ? null : await fileTime(known)
      }
      if (writtenAt !== null) empty = 0
      else if (fresh) empty += 1
      if (fresh && known !== null) refreshTranscript(known)
      return known
    },
    safetyMs: () => ((writtenAt === null ? empty >= EMPTY_SEARCHES : Date.now() - writtenAt > AT_REST_MS) ? REST_SAFETY_MS : SAFETY_MS),
  }
}

/** When a file was last written, ms; null — no such file. */
async function fileTime(path: string): Promise<number | null> {
  try {
    const stats = await stat(path)
    return stats.isFile() ? stats.mtimeMs : null
  } catch {
    return null
  }
}
