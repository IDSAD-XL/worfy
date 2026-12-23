// The Epic queue rule (worfy-autopilot-queue ticket 12): a Run over a queue of Epics runs one Epic's
// cycle at a time. When that cycle stops, the reason and the Epic's Tickets decide whether the Run
// goes on to the next Epic or stops as a whole. Pure functions: no Node, no DOM.
//
// - `done`: the Epic's cycle found nothing ready and every Ticket of the Epic is done (waves.ts, isDone:
//   in the checkout, or merged with its done mark in the docs queue of `land`; one done only in its
//   unmerged branch is not), or a one-Epic Run over named Tickets ended with `tickets-done`: its usual end.
// - `no-tickets`: nothing ready, and the Epic has no Ticket at all: its folder was renamed or removed since
//   the start of the Run (worfy-polish ticket 317). The Run goes on, but the Epic is not `done`. When the read cannot
//   show that (no Ticket of any Epic in the model, or one read from the working folder in place of the main branch),
//   the Run stops.
// - `waits-owner`: nothing ready (`blocked-tickets`, `no-ready-wave`) and every Ticket not done
//   waits for the owner: `blocked` with `Waits: owner` (acceptance), `blocked` with no `Waits:` line (a Waiting
//   Ticket: a release, a date, the owner's later word; worfy-polish ticket 220), status-less (`none`, which
//   `readyWave` never takes into a Wave: not in Autopilot), or blocked only by such Tickets.
// - anything else stops the Run: `limits-timeout`, `no-progress` and `wave-unfinished` (red CI on
//   main: the Harness hands out no Tickets), errors, Stop, `window-too-short`.
import type { Ticket, WorkflowModel } from '../workflow/types'
import { isDone } from '../workflow/waves'
import type { AutopilotStopReason } from './cycle'

/** The most Epics one Run's queue holds. */
export const MAX_QUEUE_EPICS = 10

/** How an Epic of the queue ended: the `outcome` of its `epic-finished` journal line. */
export type EpicFinish = 'done' | 'waits-owner' | 'elsewhere' | 'no-tickets' | 'removed'

/** What a person reads of an Epic that ended with `no-tickets`: the queue in the line's tooltip, its chip, Run history. */
export const NO_TICKETS_WORDS = 'no Tickets found: was the Epic renamed or removed?'

/** What the Run does once an Epic's cycle stopped. */
export type EpicOutcome =
  | { kind: 'next'; outcome: 'done' | 'no-tickets' }
  /** `tickets`: the Tickets of the Epic left for the owner, in number order. */
  | { kind: 'next'; outcome: 'waits-owner'; tickets: number[] }
  | { kind: 'stop' }

type QueueTicket = Pick<Ticket, 'epic' | 'num' | 'state' | 'blockedNums' | 'blockedParsed'> & Partial<Pick<Ticket, 'waits' | 'fromBranch' | 'donePending'>>

/** What the rule reads of the workflow model: its Tickets, and whether they were read where they are (`source.notice`). */
type QueueModel = { tickets: readonly QueueTicket[] } & Pick<WorkflowModel, 'source'>

/** The reasons a cycle stops when nothing of the Epic is left for Autopilot (`nothingReady`, cycle.ts). */
const EPIC_ENDS: ReadonlySet<AutopilotStopReason> = new Set<AutopilotStopReason>(['tickets-done', 'blocked-tickets', 'no-ready-wave'])

/**
 * Waits for the owner by itself: `Waits: owner` on a blocked Ticket, or no status Autopilot can take. The one rule of
 * a Ticket that waits for the owner: the Acceptance queue (src/shared/acceptance/queue.ts) takes it too.
 */
export const ownersOwn = (ticket: Pick<Ticket, 'state'> & Partial<Pick<Ticket, 'waits'>>): boolean =>
  ticket.state === 'none' || (ticket.state === 'blocked' && ticket.waits?.trim().toLowerCase() === 'owner')

/**
 * Left aside by itself: the owner's own (ownersOwn), or a Waiting Ticket — `blocked` with no `Waits:` line, which waits
 * for a release, a date or the owner's later word and needs nothing from anyone now (worfy-polish ticket 220). Either
 * ends its Epic. Not ownersOwn itself: Acceptance takes only the owner's own into Waits for you.
 */
const leftAside = (ticket: QueueTicket): boolean => ownersOwn(ticket) || (ticket.state === 'blocked' && (ticket.waits ?? '').trim() === '')

/**
 * The Tickets of the Epic left aside for the owner: their own, Waiting ones, and those whose every blocker not done
 * is one of them, repeated until nothing new joins (so a chain behind an acceptance Ticket counts,
 * a cycle among other Tickets does not).
 */
function waitingForOwner(tickets: ReadonlyMap<number, QueueTicket>): Set<number> {
  const owner = new Set<number>()
  for (const ticket of tickets.values()) if (leftAside(ticket)) owner.add(ticket.num)
  for (let grew = true; grew; ) {
    grew = false
    for (const ticket of tickets.values()) {
      if (owner.has(ticket.num) || !behindOwnerOnly(ticket, tickets, owner)) continue
      owner.add(ticket.num)
      grew = true
    }
  }
  return owner
}

/** Open, blocked or status-less, its blockers read, and every one not done waits for the owner (at least one). */
function behindOwnerOnly(ticket: QueueTicket, tickets: ReadonlyMap<number, QueueTicket>, owner: ReadonlySet<number>): boolean {
  if (ticket.state !== 'open' && ticket.state !== 'blocked' && ticket.state !== 'none') return false
  if (!ticket.blockedParsed) return false
  const pending = ticket.blockedNums.filter((num) => {
    const blocker = tickets.get(num)
    return blocker === undefined || !isDone(blocker)
  })
  return pending.length > 0 && pending.every((num) => owner.has(num))
}

/**
 * Whether the model can say that an Epic is gone: it was read where the Tickets are (its source has no notice, as after a
 * read of the working folder in place of the main branch), and it holds Tickets. epic-status answers a folder that is
 * missing or cannot be read with an empty list, and every Epic of the queue would be passed over.
 */
const showsWhatIsGone = (model: QueueModel): boolean => model.tickets.length > 0 && model.source?.notice == null

/** What the Run does after the cycle of `epic` stopped with `reason`, given the workflow model. */
export function epicOutcome(reason: AutopilotStopReason, model: QueueModel, epic: string): EpicOutcome {
  if (!EPIC_ENDS.has(reason)) return { kind: 'stop' }
  // Named Tickets are given only to a one-Epic Run; when they are done, so is its Epic.
  if (reason === 'tickets-done') return { kind: 'next', outcome: 'done' }
  const own = new Map(model.tickets.filter((ticket) => ticket.epic === epic).map((ticket) => [ticket.num, ticket]))
  if (own.size === 0) return showsWhatIsGone(model) ? { kind: 'next', outcome: 'no-tickets' } : { kind: 'stop' }
  const left = [...own.values()].filter((ticket) => !isDone(ticket))
  if (left.length === 0) return { kind: 'next', outcome: 'done' }
  const owner = waitingForOwner(own)
  if (!left.every((ticket) => owner.has(ticket.num))) return { kind: 'stop' }
  return { kind: 'next', outcome: 'waits-owner', tickets: left.map((ticket) => ticket.num).sort((a, b) => a - b) }
}

/**
 * The next Epic of the queue the Run has not started: the first after `index` (-1 before the first)
 * that has no outcome yet, or null when none is left. An Epic named twice runs once.
 */
export function nextEpic(queue: readonly string[], index: number, outcomes: ReadonlyMap<string, EpicFinish>): { index: number; epic: string } | null {
  for (let next = index + 1; next < queue.length; next += 1) {
    const epic = queue[next]
    if (epic !== undefined && !outcomes.has(epic)) return { index: next, epic }
  }
  return null
}
