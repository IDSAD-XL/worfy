// One process of a Session's agent (session.ts) and how a settings change reaches it.
import type { SessionSettings } from '../../../shared/agent/settings'
import type { SessionHandle, SessionMessage } from '../../vendors/session'
import type { MessageMarks } from '../queue'
import type { CarriedMasking, MessageMasking } from './masking'

export const STDERR_KEEP = 20

/**
 * A message masked as the queue keeps it, with the person's Masking choice for it (worfy-prompt-privacy ticket 06):
 * the values of Send as is are opened only in what the driver gets.
 */
export interface MaskedOutgoing extends SessionMessage, MessageMarks {
  masking?: CarriedMasking | undefined
}

/** What Session.send takes beside the message: the Masking choice, and whose message it is. */
export interface SendOptions extends MessageMasking {
  /**
   * worfy's own message about the work the Session has already (its "continue" after a restart, Auto-continue, an Update
   * at a Wave boundary, what an Autopilot run sends), not a person's: one whose turn never began is not kept for the person to send; the record of
   * live Sessions says the turn was cut off, and the next start decides on it (ADR-0108).
   */
  own?: boolean
  /**
   * The id of the Autopilot run that sends it, beside `own`: while the message waits in the queue it is that run's, which
   * takes it out when it stops, and no Session after this one gets it (worfy-polish ticket 298).
   */
  run?: string
  /**
   * worfy asks it for a person, beside the work the Session has (to save docs/product): it is kept as a person's message is,
   * unlike `own`, but does not take the place of a Wave that waits (worfy-polish ticket 462).
   */
  beside?: boolean
  /** Beside `own`: the version of the Update it is the word of, which Masking may change in the text (worfy-polish ticket 462). */
  update?: string
  /**
   * The Epic of a Wave a person sent with "Run wave": the mark stays with the message in the queue, in the next Session and
   * over a restart, so the conversation its turn begins in gets the Binding (src/main/actions/sent-waves.ts, worfy-polish 568).
   */
  wave?: string
  /** It is the text a person sent with "Process gate queue": the mark stays with the message as `wave` does, so a second one is refused after a restart too (worfy-polish ticket 581). */
  gateQueue?: true
  /** Hears the text as the queue and the `prompt` event have it, masked: what a sender finds its message by (worfy-polish ticket 359). */
  onText?: (text: string) => void
}

/** One process of the agent and what belongs to it; replaced when a crashed Session is resumed. */
export interface Run {
  /** The agent's handle, once its driver has started it; null while the start runs. */
  handle: SessionHandle | null
  /** Messages sent while the start runs: they go to the handle as soon as it is there. */
  waiting: MaskedOutgoing[]
  /**
   * Messages given to the handle whose turn has not begun (no `init`, no `result` since): should the process die now,
   * nobody can tell whether the agent took them.
   */
  given: MaskedOutgoing[]
  stderr: string[]
  /** The settings this process runs with: those it started with, then each change that succeeded. */
  applied: SessionSettings
  /**
   * The permission mode the agent last reported (`init`, `status`) since worfy set one: it may have left the one of
   * `applied` by itself, as at a plan, and a pick of that one goes to it again (worfy-polish ticket 559). Absent: none.
   */
  reportedMode?: string
  /** A background task was seen live in this process: the end of one may start a turn at any time (Session.stopWork). */
  hadTasks: boolean
  /** The process started with the variables of an unattended run (SessionLaunch.unattended): they stay in its environment for good. */
  unattended: boolean
  /** The chat was told that this process still answers a person with those variables (Session.outlivesItsRun). */
  limitsTold: boolean
  /** Background tasks ended and the turns the agent starts with their reports have not all begun; null: no report is due. */
  report: DueReport | null
}

/** The reports of ended background tasks, which a person's message waits for before their process replaces this one (Session.awaitsReport). */
export interface DueReport {
  /** How many: one turn each. */
  due: number
  /** When the last task ended, or the turn after it. */
  since: number
  /** Looks at the queue again when the wait is over; null: nothing waits. */
  timer: ReturnType<typeof setTimeout> | null
  /** The chat was told that a message waits. */
  told: boolean
}

/**
 * Brings a live process to `to`, one call per changed setting, model first, effort last. `run.applied`
 * keeps the Session's own settings: a `null` model or effort goes to the driver as it is, and the
 * driver turns it into the Vendor's default (Claude: the user's own).
 */
export async function pushSettings(run: Run, handle: SessionHandle, to: SessionSettings): Promise<void> {
  if (run.applied.model !== to.model) {
    await handle.setModel(to.model)
    run.applied = { ...run.applied, model: to.model }
  }
  if (run.applied.permissionMode !== to.permissionMode) {
    await handle.setPermissionPreset(to.permissionMode)
    run.applied = { ...run.applied, permissionMode: to.permissionMode }
    delete run.reportedMode
  }
  if (run.applied.effort !== to.effort) {
    await handle.setEffort(to.effort)
    run.applied = { ...run.applied, effort: to.effort }
  }
}
