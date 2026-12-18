// The status block worfy builds for the Orchestrator Node (worfy-adaptive-rules ticket 14): inside the app the
// block is made from what the app knows — the Project's Epics and Tickets and the Session's own events — rather
// than read from the model's answer. Outside the app (a Session in a terminal, an old transcript) the model still
// writes the block, and status-block.ts reads it.
//
// The text has the form the model writes, so the Node shows it as before; findStatusBlock reads a four-line block back,
// not a three-line one (it looks for four lines), which only the Node shows:
//
//   — Stage: <the epic-status line of the Session's Epic; with no Epic in play, the stage in words>
//   — Now: <the Subagents and background tasks at work by name, else since when the Session works or idles>
//   — Next: <only when the next step is known: the next Ticket of the Wave plan, or the first free Ticket>
//   — Waiting: <an open question or permission request, else a Ticket that waits for the owner, else "nothing">
//
// Without a known next step the block has three lines: the app does not guess one.
import type { StatusBlock } from './status-block'

/** What the app knows about the Project of the Orchestrator (OrchestratorDeps.statusFacts). */
export interface ProjectStatusFacts {
  /** The `epic-status` line of the Session's Epic: its Wave's, else the current branch's; null with no Epic in play. */
  epicLine: string | null
  /** The Stage of the Session's Ticket in words, shown when no Epic is in play; null when none is known. */
  ticketStage: string | null
  /** The open question or permission request of this Session, as worded for the owner; null when none is open. */
  ask: string | null
  /** A Ticket of the Epic whose `Waits:` names the owner, as "<NN> <title>"; null when none waits. */
  ownerTicket: string | null
  /** The next step when it is known: the next Ticket of the Wave plan, else the first free Ticket of the Epic. */
  next: string | null
}

/**
 * What the Session works on when no Subagent or background task runs. An idle `since` of null: the Session idled
 * before this process started (a restart or a relaunch), and since when is not known.
 */
export type SessionActivity =
  | { kind: 'working'; since: number }
  | { kind: 'idle'; since: number | null }
  | { kind: 'starting' | 'error' | 'closed' }

/** What the Orchestrator's own events say about it now (the hub keeps it, orchestrator.ts). */
export interface SessionStatusFacts {
  /** The Subagents at work, by name. */
  subagents: readonly string[]
  /** The background tasks at work that are not Subagents, by name. */
  tasks: readonly string[]
  activity: SessionActivity
}

export type StatusFacts = ProjectStatusFacts & SessionStatusFacts

/** A Project the app knows nothing about yet: no Epic, nothing asked, no next step. */
export const NO_PROJECT_FACTS: ProjectStatusFacts = { epicLine: null, ticketStage: null, ask: null, ownerTicket: null, next: null }

/** The Stage with no Epic in play. */
export const NO_EPIC = 'no epic in play'

/** The Waiting value when nothing is needed from the owner. */
export const NOTHING = 'nothing'

/** HH:MM of the local day. */
export function timeOfDay(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * The value on one line, without spaces at either end: a line break inside a value would cut the block, and the
 * parser would read a forged label after it as a line of its own.
 */
function oneLine(value: string | null): string {
  return (value ?? '').replace(/[\r\n\p{Zl}\p{Zp}]+/gu, ' ').trim()
}

function stageOf(facts: StatusFacts): string {
  const epic = oneLine(facts.epicLine)
  if (epic !== '') return epic
  const ticket = oneLine(facts.ticketStage)
  return ticket === '' ? NO_EPIC : `${NO_EPIC} · ${ticket}`
}

function nowOf(facts: StatusFacts): string {
  const parts: string[] = []
  const subagents = facts.subagents.map(oneLine).filter((name) => name !== '')
  const tasks = facts.tasks.map(oneLine).filter((name) => name !== '')
  if (subagents.length > 0) parts.push(`subagents: ${subagents.join(', ')}`)
  if (tasks.length > 0) parts.push(`background: ${tasks.join(', ')}`)
  if (parts.length > 0) return parts.join('; ')
  const activity = facts.activity
  switch (activity.kind) {
    case 'working':
      return `working since ${timeOfDay(activity.since)}`
    case 'idle':
      return activity.since === null ? 'idle' : `idle since ${timeOfDay(activity.since)}`
    case 'starting':
      return 'starting'
    case 'error':
      return 'stopped on an error'
    case 'closed':
      return 'closed'
  }
}

function waitingOf(facts: StatusFacts): string {
  const ask = oneLine(facts.ask)
  if (ask !== '') return ask
  const ticket = oneLine(facts.ownerTicket)
  return ticket === '' ? NOTHING : `owner: Ticket ${ticket}`
}

/** The block of the facts: three or four lines with the labels the model writes (status-block.ts). */
export function buildStatusBlock(facts: StatusFacts): StatusBlock {
  const stage = stageOf(facts)
  const now = nowOf(facts)
  const next = oneLine(facts.next)
  const waiting = waitingOf(facts)
  const lines = [`— Stage: ${stage}`, `— Now: ${now}`, ...(next === '' ? [] : [`— Next: ${next}`]), `— Waiting: ${waiting}`]
  return { text: lines.join('\n'), stage, now, next, waiting }
}
