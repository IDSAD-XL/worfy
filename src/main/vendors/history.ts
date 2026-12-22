// The history part of a Vendor driver (ADR-0094 item 2): the Vendor's past Sessions of a folder and
// their transcripts, as worfy's transcript entries.
import type { TranscriptEntry } from '../../shared/transcript/parse'

/** A past Session of the Vendor. */
export interface HistorySession {
  id: string
  /** Where it ran; null when the Vendor does not say. */
  cwd: string | null
  /** The Vendor's name for it; null when it has none. */
  title: string | null
  /** When it last changed, in epoch milliseconds; null when the Vendor does not say. */
  updatedAt: number | null
  /**
   * Where it was started: in worfy, outside it (a terminal, another app: Resume asks first, spec
   * decision 9), or null when the Vendor does not tell.
   */
  origin: 'worfy' | 'external' | null
}

/** Token counts of a past Session as the Vendor gives them; null is unknown, never zero. */
export interface HistoryTokens {
  /** Tokens sent uncached. */
  input: number | null
  output: number | null
  /** Tokens read from the prompt cache. */
  cacheRead: number | null
}

/** The tokens of a past Session: the sums of the whole Session and per model (worfy-limits-ledger ticket 06). */
export interface HistoryUsage {
  total: HistoryTokens
  /** In the order the Vendor first names each model; `model` null for counts the Vendor names no model of. */
  models: (HistoryTokens & { model: string | null })[]
}

export interface HistoryPart {
  /** The Sessions of the folder `cwd`. */
  list(cwd: string): Promise<HistorySession[]>
  /**
   * The transcript of the Session `id` of the folder `cwd` (a Vendor that finds it by id alone
   * ignores `cwd`); rejects when there is none.
   */
  read(id: string, cwd: string): Promise<TranscriptEntry[]>
  /**
   * The tokens of the Session `id`; null when the Vendor gives none for it; rejects when there is no such
   * Session. A Vendor without it keeps no token history of its past Sessions.
   */
  usage?(id: string): Promise<HistoryUsage | null>
  /**
   * Copies the conversation of the Session `id` of the folder `cwd` into a new Session, up to the message of the
   * record `messageUuid`, that message included («Fork from here», worfy-polish ticket 180); answers the new
   * Session's id. The source stays as it is and no agent is started. Rejects in words of FORK_REFUSALS
   * (src/shared/ipc/sessions.ts), with nothing written, when there is no such transcript or no message to fork
   * from. A Vendor without it cannot fork.
   *
   * `keep` is told the new Session's id once its transcript is whole, before the fork is answered: what belongs to the
   * copy is made there (worfy-polish ticket 304). When it throws, the driver removes the transcript it just made, and
   * the fork rejects with that error.
   */
  fork?(id: string, cwd: string, messageUuid: string, keep: (copyId: string) => void): Promise<string>
}
