import type { AgentEvent } from '../../shared/agent/events'
import { agentStatusLines, agentStatusOf, type AgentStatus, type AgentStatusLine } from '../../shared/chat/agent-status'

// The status line of a Product Session's chat (worfy-product-session ticket 29, owner 2026-11-09): the chat
// hides tool calls, thinking and Subagents (product-session.ts, shownInProductChat), so while a turn runs one
// line says what the advisor is doing right now — «Reading map.md», «Searching the docs», «Thinking…». It is the
// main thread's line of the agent status module (agent-status.ts, worfy-agent-activity ticket 02), made from the
// Session's events only; the model is not asked for it.

export { toolStatus } from '../../shared/chat/agent-status'

/** What the advisor does now: the line, the step it belongs to, and when that step began (ms, null when unknown). */
export type AdvisorStatusLine = AgentStatusLine

/** The chat shows the line only while a turn runs: with no step to name, the advisor is thinking. */
const NO_STEP: AdvisorStatusLine = { key: 'thinking', text: 'Thinking…', since: null }

/** The advisor's line from the status of the Session's agents: the main thread's; a Subagent's work does not change it. */
export function advisorLine(status: AgentStatus): AdvisorStatusLine {
  return agentStatusLines(status).main ?? NO_STEP
}

/**
 * The status line from the latest events of a turn. A tool call that has not answered names the step (of calls
 * made together, the latest that still runs); after its answer the advisor is «Thinking…» from that answer until
 * the next event. Thinking is «Thinking…» from the message or the answer it follows; the answer as it comes is
 * «Writing the answer». The events of a Subagent and the Session's housekeeping do not change the line.
 */
export function advisorStatus(events: readonly AgentEvent[]): AdvisorStatusLine {
  return advisorLine(agentStatusOf(events))
}
