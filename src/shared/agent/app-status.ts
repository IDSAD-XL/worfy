// The status block worfy builds for the Orchestrator Node (worfy-adaptive-rules ticket 14): inside the app the
// block is made from what the app knows — the Project's Epics and Tickets and the Session's own events — rather
// than read from the model's answer. Outside the app (a Session in a terminal, an old transcript) the model still
// writes the block, and status-block.ts reads it.
//
// The text has the form the model writes, so the Node shows it as before; findStatusBlock reads a four-line block back,
// not a three-line one (it looks for four lines), which only the Node shows:
//
//   — Stage: <the epic-status line of the Session's Epic; with no Epic in play, «no epic in play»>
//   — Now: <the Subagents and background tasks at work by name, else since when the Session works or idles>
//   — Next: <only when the next step is known: the next Ticket of the Wave plan, or the first free Ticket>
//   — Waiting: <an open question or permission request, else a Ticket that waits for the owner, else "nothing">
//
// Without a known next step the block has three lines: the app does not guess one.
//
// A Linked machine gets the block built again with each value masked (`mask` of buildStatusBlock, worfy-polish ticket
// 272): a table or a value over two lines cannot be told once its lines are joined, so the block as text is too late.
import type { StatusBlock } from './status-block'

/** What a reader's texts go through: as they are for a window of this Machine, masked for a Linked machine. */
export type Mask = (text: string) => string

/** What the app knows about the Project of the Orchestrator (OrchestratorDeps.statusFacts). */
export interface ProjectStatusFacts {
  /** The `epic-status` line of the Session's Epic: its Wave's, else the current branch's; null with no Epic in play. */
  epicLine: string | null
  /**
   * The open question or permission request of this Session, as worded for the owner; null when none is open. What the
   * agent wrote in it goes through `mask` alone, without worfy's own words before it: a table is known by its first line.
   */
  ask: ((mask: Mask) => string) | null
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
export const NO_PROJECT_FACTS: ProjectStatusFacts = { epicLine: null, ask: null, ownerTicket: null, next: null }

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

/** The value masked whole, then put on one line. */
const shown = (value: string | null, mask: Mask): string => oneLine(value === null ? null : mask(value))

function stageOf(facts: StatusFacts, mask: Mask): string {
  const epic = shown(facts.epicLine, mask)
  return epic === '' ? NO_EPIC : epic
}

function nowOf(facts: StatusFacts, mask: Mask): string {
  const parts: string[] = []
  const subagents = facts.subagents.map((name) => shown(name, mask)).filter((name) => name !== '')
  const tasks = facts.tasks.map((name) => shown(name, mask)).filter((name) => name !== '')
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

function waitingOf(facts: StatusFacts, mask: Mask): string {
  const ask = oneLine(facts.ask === null ? null : facts.ask(mask))
  if (ask !== '') return ask
  const ticket = shown(facts.ownerTicket, mask)
  return ticket === '' ? NOTHING : `owner: Ticket ${ticket}`
}

/**
 * The block of the facts: three or four lines with the labels the model writes (status-block.ts), each value but worfy's
 * own words through `mask`; without one, as they are.
 */
export function buildStatusBlock(facts: StatusFacts, mask: Mask = (text) => text): StatusBlock {
  const stage = stageOf(facts, mask)
  const now = nowOf(facts, mask)
  const next = shown(facts.next, mask)
  const waiting = waitingOf(facts, mask)
  const lines = [`— Stage: ${stage}`, `— Now: ${now}`, ...(next === '' ? [] : [`— Next: ${next}`]), `— Waiting: ${waiting}`]
  return { text: lines.join('\n'), stage, now, next, waiting }
}
