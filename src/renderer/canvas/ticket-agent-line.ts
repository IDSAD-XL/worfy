// The status line on a Ticket's card (worfy-agent-activity ticket 06): what the agent working on the Ticket does now,
// in any mode — an Autopilot run, a wave run by hand, a Session the user bound by hand. The agent comes from its
// Binding, which the Canvas already resolves for its lines (sources/workflow-bindings.ts publishes, per Ticket, the
// agents bound to it: setTicketAgents); there is no other link between an agent and a Ticket. The line is the one the
// agent status module (src/shared/chat/agent-status.ts) gives that agent elsewhere: a Session's main thread, as on its Session
// Node (ticket 03), or a Subagent's, as on its Node (ticket 04, claude-home/subagents.ts).
//
// An agent works now when it has a line: a Session worfy runs whose turn runs or waits for the user's answer, a
// running Subagent of a Session whose events worfy has. A Session worfy does not run sends no events, so it gives no
// line, as on its own Node. Of two working agents the card shows the line whose step began later, and «+1»; with none
// the card has no line and looks as before. ticket-card.ts gives the line its room (AGENT_LINE) on the cards
// useTicketsWithAgentLine names, so the layout and the card read the same answer.
import { useEffect, useMemo, useRef } from 'react'
import { create } from 'zustand'
import { EMPTY_AGENT_STATUS, statusTracker, type AgentStatus, type AgentStatusLine } from '../../shared/chat/agent-status'
import type { SessionLog } from '../../shared/chat/session-log'
import type { SessionNodeView } from '../../shared/ipc/sessions'
import { subagentLinesOf } from '../claude-home/subagents'
import { advisorLine } from '../session/advisor-status'
import { ensureProject, useSessionNodeViews } from '../session/node-sessions'
import { useSessionLogs, useSessions, type SessionLogs } from '../session/store'

/** An agent bound to a Ticket: a Session (`agentId` null) or one of its Subagents. */
export interface BoundAgent {
  /** The Session's id as its transcript names it (the id Bindings are kept by). */
  sessionId: string
  /** The Subagent's id; null for the Session itself. */
  agentId: string | null
  /** The id a Subagent's steps name it by (subagentLineKey of claude-home/subagents.ts); null for a Session. */
  lineKey: string | null
}

/** The line a card shows: the newest working agent's, and how many more agents work on the Ticket now. */
export interface TicketAgentLine {
  line: AgentStatusLine
  more: number
}

/** `<epic>/<num>`, as the card contexts of epic-layout.ts key Tickets. */
export const ticketKey = (epic: string, num: number): string => `${epic}/${num}`

type TicketAgents = Readonly<Record<string, readonly BoundAgent[]>>

const useTicketAgentsStore = create<{ byProject: Readonly<Record<string, TicketAgents>> }>(() => ({ byProject: {} }))

const NO_TICKETS: TicketAgents = {}
const NO_AGENTS: readonly BoundAgent[] = []

/** The agents bound to each Ticket of the Project, by ticketKey; the same record keeps the store as it is. */
export function setTicketAgents(projectId: string, agents: TicketAgents): void {
  const before = useTicketAgentsStore.getState().byProject[projectId] ?? NO_TICKETS
  if (JSON.stringify(before) === JSON.stringify(agents)) return
  useTicketAgentsStore.setState(({ byProject }) => ({ byProject: { ...byProject, [projectId]: agents } }))
}

// ── which agent works now, and its line ─────────────────────────────────────

/** The line of a Session that waits for an answer to a request this window has no event of (as its Session Node says). */
export const UNSEEN_WAIT = 'Waiting for your permission'

/** Whether a view runs `sessionId`, by the id `agent.*` takes or by its SDK session (node-sessions.ts). */
const runs = (view: SessionNodeView, sessionId: string): boolean => view.sessionId === sessionId || view.sdkSessionId === sessionId

/** The view of the Session worfy runs as `sessionId` while its turn runs or waits for the user's answer; else undefined. */
export function turnView(views: Readonly<Record<string, SessionNodeView>>, sessionId: string): SessionNodeView | undefined {
  return Object.values(views).find((view) => runs(view, sessionId) && (view.state === 'busy' || view.state === 'needs_permission'))
}

/**
 * The main thread's status of each Session read so far, by the id of its log: its tracker takes in only the events
 * that came since. A Session the window has no log of reads as one with no events, as its Session Node reads it: a
 * window opened or reloaded while the turn waits or runs one long step gets only the events that come after; its tracker
 * goes.
 */
const mainTrackers = new Map<string, (events: SessionLog['events'], first?: number) => AgentStatus>()

useSessionLogs.subscribe(({ logs }) => {
  for (const logId of mainTrackers.keys()) if (logs[logId] === undefined) mainTrackers.delete(logId)
})

/** How many Sessions keep a tracker of their main thread now; for tests. */
export const trackedMainSessions = (): number => mainTrackers.size

function mainStatus(logId: string, log: SessionLog | undefined): AgentStatus {
  if (log === undefined) {
    mainTrackers.delete(logId)
    return EMPTY_AGENT_STATUS
  }
  let track = mainTrackers.get(logId)
  if (track === undefined) {
    track = statusTracker()
    mainTrackers.set(logId, track)
  }
  return track(log.events, log.first)
}

/** The line of one agent bound to a Ticket, or null when it does not work now. */
function agentLine(agent: BoundAgent, views: Readonly<Record<string, SessionNodeView>>, logs: SessionLogs): AgentStatusLine | null {
  if (agent.agentId !== null) return agent.lineKey === null ? null : (subagentLinesOf(agent.sessionId, logs[agent.sessionId]).get(agent.lineKey) ?? null)
  const view = turnView(views, agent.sessionId)
  if (view === undefined) return null
  const status = mainStatus(view.sessionId, logs[view.sessionId])
  // A window opened during the wait has no event of the open request: main's state says the Session waits. With no
  // event at all, a running turn reads «Thinking…» (advisorLine).
  if (view.state === 'needs_permission' && status.waiting.length === 0) return { key: 'unseen-wait', text: UNSEEN_WAIT, since: null }
  return advisorLine(status)
}

/**
 * The line a Ticket's card shows for the agents bound to it: the line of the working agent whose step began later (a
 * step of unknown start counts as the oldest), and how many more work now; null when none works.
 */
export function ticketAgentLine(agents: readonly BoundAgent[], views: Readonly<Record<string, SessionNodeView>>, logs: SessionLogs): TicketAgentLine | null {
  const lines = agents.map((agent) => agentLine(agent, views, logs)).filter((line): line is AgentStatusLine => line !== null)
  if (lines.length === 0) return null
  const newest = lines.reduce((best, line) => ((line.since ?? -Infinity) > (best.since ?? -Infinity) ? line : best))
  return { line: newest, more: lines.length - 1 }
}

/** The ids of the logs the lines of `agents` read: a Subagent's Session's, a Session's by its view. */
function logIds(agents: readonly BoundAgent[], views: Readonly<Record<string, SessionNodeView>>): string[] {
  const ids = new Set<string>()
  for (const agent of agents) {
    if (agent.agentId !== null) ids.add(agent.sessionId)
    else {
      const view = turnView(views, agent.sessionId)
      if (view !== undefined) ids.add(view.sessionId)
    }
  }
  return [...ids].sort()
}

const sameLine = (a: TicketAgentLine | null, b: TicketAgentLine | null): boolean =>
  a === b || (a !== null && b !== null && a.more === b.more && a.line.key === b.line.key && a.line.text === b.line.text && a.line.since === b.line.since)

/** The line the card of Ticket `epic`/`num` of the Project shows now; null while no agent bound to it works. */
export function useTicketAgentLine(projectId: string, epic: string, num: number): TicketAgentLine | null {
  // main's views of the Project's Sessions are asked for once, by useTicketsWithAgentLine of the Canvas, not per card.
  const agents = useTicketAgentsStore((state) => state.byProject[projectId]?.[ticketKey(epic, num)] ?? NO_AGENTS)
  const views = useSessionNodeViews()
  const ids = useMemo(() => (agents.length === 0 ? [] : logIds(agents, views)), [agents, views])
  // The same answer while the line did not change: the card draws again only for a new step or a new count.
  const last = useRef<TicketAgentLine | null>(null)
  return useSessions(ids, (logs) => {
    const next = agents.length === 0 ? null : ticketAgentLine(agents, views, logs)
    if (!sameLine(last.current, next)) last.current = next
    return last.current
  })
}

/**
 * The Tickets of the Project whose card shows a line now, as the JSON of a record `{ "<epic>/<num>": true }` (the
 * CardContext of epic-layout.ts): a string, so the layout runs again only when a line comes or goes.
 */
export function useTicketsWithAgentLine(projectId: string): string {
  // Whether a Session's turn runs is main's view of it: asked for once per Project, then followed.
  useEffect(() => {
    ensureProject(projectId)
  }, [projectId])
  const byTicket = useTicketAgentsStore((state) => state.byProject[projectId] ?? NO_TICKETS)
  const views = useSessionNodeViews()
  const ids = useMemo(() => logIds(Object.values(byTicket).flat(), views), [byTicket, views])
  return useSessions(ids, (logs) => {
    const shown: Record<string, true> = {}
    for (const key of Object.keys(byTicket).sort()) if (ticketAgentLine(byTicket[key]!, views, logs) !== null) shown[key] = true
    return JSON.stringify(shown)
  })
}
