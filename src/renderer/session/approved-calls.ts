// The calls of a live Session that Auto-approval All let through (worfy-polish ticket 497), for the marks on their rows in
// the transcript. They come as `auto_approval` events (src/shared/agent/events.ts), one for each call that asked, so the
// store (store.ts, SessionLog.approved) keeps them here, beside the events: in the list of the main thread they would halve
// the history it keeps, and a wave of Subagents would push the first messages of the chat out of it. fold.ts puts them on
// the rows, whichever came first: the approval, its call or its Subagent.
import type { AgentEvent } from '../../shared/agent/events'

/** The ids of approved calls of the main thread a Session keeps at most: as many as the events it keeps (store.ts, KEEP_EVENTS), so no row in sight loses its mark. */
export const KEEP_APPROVED_CALLS = 5000
/** The ids kept of each Subagent's: as many as the steps kept of it (store.ts, KEEP_SUBAGENT_EVENTS). */
export const KEEP_SUBAGENT_APPROVED_CALLS = 100
/** Subagents whose approved calls a Session keeps at most: the one approved longest ago goes first. */
export const KEEP_APPROVED_SUBAGENTS = 500

/** The approved calls of one Subagent. */
export interface SubagentApprovals {
  /** How many calls in all. */
  count: number
  /** The ids of the latest of them, for the marks on its steps. */
  calls: readonly string[]
}

export interface ApprovedCalls {
  /** The ids of the main thread's calls. */
  calls: ReadonlySet<string>
  /** Each Subagent's, by its task id (a Codex Subagent: its thread). */
  subagents: Readonly<Record<string, SubagentApprovals>>
}

/** No approved call: a Session without one, and a transcript read from a file. */
export const NO_APPROVALS: ApprovedCalls = { calls: new Set(), subagents: {} }

/** The latest `most` of `list`. */
const latest = <T>(list: readonly T[], most: number): readonly T[] => (list.length > most ? list.slice(list.length - most) : list)

/** `approved` with the call `event` says All let through; as it was for any other decision, and for one that names no call. */
export function withApproval(approved: ApprovedCalls | undefined, event: Extract<AgentEvent, { type: 'auto_approval' }>): ApprovedCalls | undefined {
  const { mode, outcome, toolUseId, agent } = event
  if (mode !== 'all' || outcome !== 'allow' || toolUseId === undefined) return approved
  const { calls, subagents } = approved ?? NO_APPROVALS
  if (agent === undefined) return calls.has(toolUseId) ? approved : { calls: new Set(latest([...calls, toolUseId], KEEP_APPROVED_CALLS)), subagents }
  const own = subagents[agent] ?? { count: 0, calls: [] }
  // A call may be asked about twice (a Codex command, then the host it calls): it is one call.
  if (own.calls.includes(toolUseId)) return approved
  const others = Object.entries(subagents).filter(([id]) => id !== agent)
  const next: SubagentApprovals = { count: own.count + 1, calls: latest([...own.calls, toolUseId], KEEP_SUBAGENT_APPROVED_CALLS) }
  return { calls, subagents: Object.fromEntries([...latest(others, KEEP_APPROVED_SUBAGENTS - 1), [agent, next]]) }
}

/** The approved calls of two logs of one Session, joined by `renamed`; each Subagent worked under one of them. */
export function joinedApprovals(older: ApprovedCalls | undefined, newer: ApprovedCalls | undefined): ApprovedCalls | undefined {
  if (older === undefined || newer === undefined) return newer ?? older
  return { calls: new Set(latest([...older.calls, ...newer.calls], KEEP_APPROVED_CALLS)), subagents: { ...older.subagents, ...newer.subagents } }
}
