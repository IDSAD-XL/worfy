// Who a Ticket waits for (worfy-project-panel ticket 02; ADR-0119, item 3, «One rule of who a Ticket waits for»): the
// owner, a Machine, the team, an agent, or no one. The one rule every place reads: the Project card in the sidebar and
// the dot of the Pipeline (src/shared/ipc/project-pulse.ts, waitsForPerson), the notifications and the attention core
// (src/main/workflow/waits-notify.ts, waitsForPerson), Acceptance (src/shared/acceptance/queue.ts), the stuck
// threshold of the Pipeline (src/shared/workflow/pipeline.ts, stuckAfterMs) and, from ticket 07, Needs you of the
// Project panel. Each place keeps its own meaning: Needs you and Acceptance take only `owner`, the notifications a
// person (`owner` or `machine`), the Pipeline's dot everyone but `agent`. Pure: no Node, no DOM.

/** Who a Ticket can wait for. */
export const WAITERS = ['owner', 'machine', 'team', 'agent'] as const
export type Waiter = (typeof WAITERS)[number]

/** What of a Ticket the rule reads; each place passes what it has. */
export interface WaitFacts {
  /**
   * The kind of the Stage it stands on, when the Pipeline gave one (src/shared/workflow/pipeline.ts): on Queued and
   * Done a Ticket is not in work and waits for no one. Absent: the place reads the Ticket file alone.
   */
  kind?: string | null
  /** Status `blocked`: the agents do not take it, so it waits for a person even without a `Waits:` line. */
  blocked?: boolean
  /**
   * Its `Waits:` line — `owner`, `team`, `agent` or a Machine name (harness/bin/ticket, `block --waits`) — or, on a
   * Stage, the Stage's own answer when the line is absent (`team` on the Stages of people, else `agent`).
   */
  waits?: string | null
}

/**
 * Who `Waits:` names: the three words of the Harness without regard to case or the spaces around them (as Autopilot's
 * Epic queue reads `owner`), any other text a Machine; null without a line, or an empty one.
 */
function named(waits: string | null | undefined): Waiter | null {
  const word = waits?.trim() ?? ''
  if (word === '') return null
  const lower = word.toLowerCase()
  return lower === 'owner' || lower === 'team' || lower === 'agent' ? lower : 'machine'
}

/**
 * Who the Ticket waits for. Not in work (Queued, Done): no one. Blocked: the person its `Waits:` names (the owner or
 * a Machine), else the team — a blocked Ticket is not the agents' to move. Otherwise: whom `Waits:` names; no one
 * without the line.
 */
export function whoWaits(facts: WaitFacts): Waiter | null {
  if (facts.kind === 'queued' || facts.kind === 'done') return null
  const who = named(facts.waits)
  if (facts.blocked === true) return who === 'owner' || who === 'machine' ? who : 'team'
  return who
}

/** A person: the owner or a Machine — whom a notification is for. */
export const isPerson = (who: Waiter | null): who is 'owner' | 'machine' => who === 'owner' || who === 'machine'
