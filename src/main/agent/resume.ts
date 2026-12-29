// The rules of a Session worfy continues or closes (ticket 18).
//
// Resume is only for a finished Session. A Session that has a live Claude Code process in the
// registry under ~/.claude (a terminal, Claude desktop), or that worfy runs itself, is not
// continued: two processes would write one transcript. A Session goes on in the cwd its transcript
// records, not in the Project root: Claude Code keeps transcripts by cwd, so a Session started in a
// worktree is found only from that worktree — and when that folder is gone, it is found nowhere.
//
// A Session goes on only under the Vendor account it was started under (worfy-accounts ticket 06, ADR-0125): before
// every resume the account of its record — its Node's data, else the account whose folder holds its transcript, else
// the first account of its Vendor — is checked against the account its Project uses now (sameSessionAccount). Another
// one is refused: the Session stays readable, and a New session starts the conversation over under the Project's.
import { RESUME_LABELS, type ResumeRefusal, type ResumeVerdict } from '../../shared/ipc/sessions'
import type { LiveSession } from '../../shared/ipc/claude-home'
import { tasksWouldEnd } from '../../shared/agent/background-tasks'
import { sameSessionAccount, type SessionAccount } from '../../shared/vendors/account'
import type { VendorId } from '../../shared/vendors/vendor'
import type { Session } from './session'

/**
 * The check of the account (worfy-accounts ticket 06): the Session's Vendor, the account its Node records (null: none,
 * then the transcript's folder decides) and the account the Project uses now.
 */
export interface AccountCheck {
  vendor: VendorId
  session: SessionAccount | null
  project: SessionAccount
}

export interface ResumeInput {
  /** The SDK session to continue. */
  sessionId: string
  projectRoot: string
  /** Live Claude Code processes of the Project, from the registry under the Claude home. */
  live: readonly Pick<LiveSession, 'sessionId' | 'entrypoint'>[]
  /** Ids of the Sessions worfy runs now: temporary and SDK ids alike. */
  running: Iterable<string>
  /**
   * What the Project's transcript of the Session records, and the Vendor account whose folder holds it (absent: the
   * first account's); undefined when there is no transcript.
   */
  recorded: { cwd?: string | undefined; account?: string | undefined } | undefined
  /** Where the transcript may be when there is none, for the person (olderCodexThreads); absent: nothing to say. */
  elsewhere?: string | undefined
  /** Whether a folder exists; a failing check counts as no. */
  isDirectory(path: string): Promise<boolean>
  /** The check of the account; absent: not checked. */
  account?: AccountCheck | undefined
}

const refuse = (reason: ResumeRefusal, more?: string): ResumeVerdict => ({ resumable: false, reason, label: more === undefined ? RESUME_LABELS[reason] : `${RESUME_LABELS[reason]}. ${more}` })

export async function resumeVerdict(input: ResumeInput): Promise<ResumeVerdict> {
  const { sessionId } = input
  if (new Set(input.running).has(sessionId)) return refuse('open')
  const process = input.live.find((live) => live.sessionId === sessionId)
  if (process !== undefined) return refuse(process.entrypoint === 'claude-desktop' ? 'desktop' : 'running')
  if (input.recorded === undefined) return refuse('unknown', input.elsewhere)
  if (input.account !== undefined && !sameSessionAccount(sessionAccountOfRecord(input.account.session, input.recorded), input.account.project, input.account.vendor)) {
    return refuse('account')
  }
  // A transcript whose first records name no cwd: Claude Code found it under the root's folder.
  const cwd = input.recorded.cwd ?? input.projectRoot
  const exists = await input.isDirectory(cwd).catch(() => false)
  return exists ? { resumable: true, cwd } : refuse('folder-missing')
}

/** The account a Session was started under: its Node's record, else the account whose folder holds its transcript. */
function sessionAccountOfRecord(node: SessionAccount | null, transcript: { account?: string | undefined }): SessionAccount | null {
  if (node !== null) return node
  return transcript.account === undefined ? null : { account: transcript.account, signInFingerprint: null }
}

/**
 * Why a person's action that ends the Session's process — Close, "New Orchestrator Session" (`what`) — may not go on now,
 * or null when it may (worfy-polish ticket 539). A turn that works is interrupted first; one that only waits for the
 * person's answer is not in the way. Live background tasks end with the process (ADR-0029), so the person says yes to
 * them: `endTasks` is how many they agreed to end, and more than that ask again. worfy's own closes (Autopilot, a scheduled
 * run, a Project removed or moved to another account, the quit) decide for themselves and do not come here.
 */
export function closeRefusal(session: Pick<Session, 'turnWorks' | 'backgroundTasks'>, what: string, endTasks = 0): string | null {
  if (session.turnWorks) return 'The Session is in a turn: Interrupt it before closing'
  const count = session.backgroundTasks().length
  return count > endTasks ? tasksWouldEnd(count, what) : null
}

/** Why a Session with messages of a person in its queue may not close when nobody takes them back; null when none wait (worfy-polish ticket 568). */
export function queueRefusal({ personsWaiting }: Pick<Session, 'personsWaiting'>): string | null {
  if (personsWaiting === 0) return null
  return personsWaiting === 1 ? '1 message waits in the queue: send or remove it before closing the Session' : `${personsWaiting} messages wait in the queue: send or remove them before closing the Session`
}
