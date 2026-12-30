// Why a Claude Code of the Assistant gave no answer, where worfy can tell (worfy-polish ticket 371): the user reads it in
// the Chat in worfy's own words (window/no-answer.ts), never the error text, which may hold anything the service sent.
//
// It is read as the other Sessions' failed turns are: the Limits by the refusal told during the turn or the error text
// (isLimitsRefusalText: a passing 429 of the API is none) and their reset by resumeAt, a passing failure by
// turnFailureKind. For the account those Sessions show the error as it came; here it is told by the code the Agent SDK
// gives with it (SDKAssistantMessageError; SDKStartupFailureReason of a start that was refused).
import type { LimitsState } from '../../../shared/agent/limits'
import { turnFailureKind, type TransientError } from '../../../shared/agent/turn-failure'
import { isLimitsRefusalText, resumeAt } from '../../../shared/autopilot/resume-at'
import type { Played, PlayEnd } from './lane'

export type Trouble =
  /** The Limits refused; `until`: when they reset, ms, null when worfy does not know. */
  | { kind: 'limits'; until: number | null }
  /**
   * `connection`: no way to the service; `service`: it failed by itself, or is busy; `sign-in`: Claude Code is not signed
   * in, or its sign-in is over; `account`: the account was refused; `not-started`: Claude Code ended before it took the
   * message.
   */
  | { kind: 'connection' | 'service' | 'sign-in' | 'account' | 'not-started' }

const BY_CODE: Readonly<Record<string, Exclude<Trouble['kind'], 'limits'>>> = {
  authentication_failed: 'sign-in',
  gateway_signin_required: 'sign-in',
  org_signin_ended: 'sign-in',
  oauth_org_not_allowed: 'account',
  account_on_hold: 'account',
  verification_required: 'account',
  billing_error: 'account',
  overloaded: 'service',
  // A 429 that names no Limits: too many requests at once.
  rate_limit: 'service',
  server_error: 'service',
}

/**
 * What Claude Code calls a service it could not reach, in `api_error` of the result: the SDK does not declare the field,
 * and names every such failure `server_error` (test/contract/assistant-session-claude.test.ts).
 */
const NOT_REACHED = 'connection_failed'
/** The same by its words, for a Claude Code without the field; turnFailureKind leaves out those that do not pass by themselves. */
const NOT_REACHED_TEXT = /^API Error: (?:Unable to connect to API|Connection refused|Connection to the API was lost)\b/u

/** The passing failures that are the way to the service; the others are the service itself. */
const ON_THE_WAY: ReadonlySet<TransientError> = new Set<TransientError>(['connection', 'timeout', 'stream'])

/** The ends Claude Code came to by itself: not by a stop, nor by the time limit. */
export const ENDED_BY_ITSELF: ReadonlySet<PlayEnd> = new Set<PlayEnd>(['result', 'no-result', 'broke', 'not-started'])

/** Why Claude Code says it did not start, by its own code for it; null when it gave none. */
export const startupReasonOf = ({ result }: Pick<Played, 'result'>): string | null => (typeof result?.raw.startup_failure_reason === 'string' ? result.raw.startup_failure_reason : null)

/** What went wrong with `played`, whose Claude Code took the message or not (`began`); null when it answered, or worfy cannot tell. */
export function troubleOf(played: Played, began: boolean, limits: LimitsState, now: number): Trouble | null {
  const end = played.result?.event
  if (end?.isError === true) {
    const hit = played.refusal ?? (isLimitsRefusalText(end.error) ? { window: null, resetsAt: null } : null)
    if (hit !== null) {
      const plan = resumeAt({ hit, limits, model: played.model, now, since: now, farReset: 'wait' })
      return { kind: 'limits', until: plan.kind === 'at' ? plan.resetsAt : null }
    }
    if (played.result?.raw.api_error === NOT_REACHED || NOT_REACHED_TEXT.test(end.error ?? '')) return { kind: 'connection' }
    const failure = turnFailureKind({ ...end, vendor: 'claude' })
    if (failure.kind === 'transient') return { kind: ON_THE_WAY.has(failure.error) ? 'connection' : 'service' }
    const known = BY_CODE[played.errorCode ?? startupReasonOf(played) ?? '']
    if (known !== undefined) return { kind: known }
  }
  return !began && ENDED_BY_ITSELF.has(played.end) ? { kind: 'not-started' } : null
}
