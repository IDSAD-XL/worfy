// Whose a Ticket is (worfy-polish ticket 511): the one rule by which a run, its next Wave, its Stop and the checkpoint of
// its journal tell a Ticket the run may take on from one that is somebody else's.
//
// When in doubt the Ticket stays the run's: one of its own that no Wave takes any more is lost without a word, and that is
// worse than a Wave that takes one somebody has claimed meanwhile.
//
// - A Ticket is the run's by the claim read once the run's work on it was over (a Wave's turn has ended, or the quit of worfy has
//   stopped its Session). The same claim read again changes nothing.
// - Another claim after that is somebody's, and stays so: no Wave takes the Ticket, no Stop leaves it to the next run, also
//   when a later read fails or shows no claim. A done one is over in the same way. A blocked one is out until its claim is back.
// - While a Wave works on the Ticket each claim is the run's own, also one that no read saw: a Wave that goes on with a Ticket
//   claims it anew. So where the work was cut off with no read after it (a crash, a Force stop, a quit whose read failed), and
//   where the last read of the work said nothing of the claim, the claim is not known, whatever was read before.
// - The first claim read of a Ticket whose claim is not known is the run's: its own that no read saw, or one in a branch that
//   could not be read. Not so once a read showed the Ticket open or done. A blocked one may have had the claim all along.
// - A read that says nothing of the claim changes nothing: the worktree branch could not be read, so the Ticket looks open.
//   The journal does not tell that from a Ticket opened again, so each `open` line is read so there (checkpoint.ts). A run,
//   which can tell, knows that a Ticket opened again has no claim: any later one is somebody's.
//
// Pure. The same calls in the same order come from the live run (src/main/autopilot/run.ts) and from its lines.
import type { TicketStatusState } from './journal'

/** The status of a Ticket, as a `ticket-status` line has it; `state` null: it could not be read. */
export interface TicketStatusRead {
  state: TicketStatusState | null
  statusAt?: string | undefined
  reason?: string | undefined
  waits?: string | undefined
  /** `done` only in a branch that is not merged (waves.ts, isDone); no part of statusKey, as the Status line is the same. */
  inBranch?: true | undefined
}

/** A status as one text to compare: the state with the header facts beside it. */
export const statusKey = ({ state, statusAt, reason, waits }: TicketStatusRead): string =>
  JSON.stringify([state, { ...(statusAt ? { statusAt } : {}), ...(reason ? { reason } : {}), ...(waits ? { waits } : {}) }])

interface Entry {
  /** The claim the run has the Ticket by (statusKey); null: it had none; undefined: not known. */
  claim: string | null | undefined
  /** The last claim read, whosever. */
  last: string | undefined
  /** The last read said nothing of the claim. */
  blind: boolean
  /** A Wave of the run works on it: each claim is its own. */
  working: boolean
  out: 'gone' | 'blocked' | null
}

export class Claims {
  private readonly entries = new Map<number, Entry>()

  private entry(num: number): Entry {
    let entry = this.entries.get(num)
    if (entry === undefined) this.entries.set(num, (entry = { claim: undefined, last: undefined, blind: false, working: false, out: null }))
    return entry
  }

  /** What the journals before this run, or this one before a restart, know: the claim the Ticket is the run's by. */
  know(num: number, claim: string): void {
    const entry = this.entry(num)
    entry.claim = claim
    entry.last = claim
  }

  /** The status of `num` was read; `unread`: its worktree branch was not, so the status says nothing of a claim. */
  read(num: number, status: TicketStatusRead, unread: boolean): void {
    const entry = this.entry(num)
    entry.blind = unread || status.state === null
    if (entry.blind) return
    if (status.state === 'claimed') {
      const claim = statusKey(status)
      entry.last = claim
      if (entry.working || entry.claim === undefined) entry.claim = claim
      if (entry.claim !== claim) entry.out = 'gone'
      else if (entry.out === 'blocked') entry.out = null
      return
    }
    if (status.state === 'open') entry.claim = null
    if (status.state === 'open' || entry.working) return
    if (status.state === 'done') entry.out = 'gone'
    else entry.out ??= 'blocked'
  }

  /** A Wave of the run works on `nums` from now on. */
  work(nums: readonly number[]): void {
    for (const num of nums) Object.assign(this.entry(num), { working: true, out: null })
  }

  /**
   * Nobody of the run works on `nums` any more, and the statuses were read since: the claim read last is the run's. Not
   * where that read said nothing of it.
   */
  leave(nums: readonly number[] = [...this.entries.keys()]): void {
    for (const num of nums) {
      const entry = this.entry(num)
      if (entry.working && entry.blind) entry.claim = undefined
      entry.working = false
    }
  }

  /** The work of the run on every Ticket was cut off with no read after it: a claim it made may not have been read. */
  cutOff(): void {
    for (const entry of this.entries.values()) {
      if (entry.working) entry.claim = undefined
      entry.working = false
    }
  }

  /** A person gave `num` to the run as it is now (Checked, include): by its last claim, whosever that was; not known when the last read said nothing of it. */
  give(num: number): void {
    const entry = this.entry(num)
    entry.claim = entry.blind ? undefined : entry.last
    entry.out = null
  }

  /** Whether `num` is the run's still: neither done, nor blocked, nor claimed by somebody else. */
  ours(num: number): boolean {
    return (this.entries.get(num)?.out ?? null) === null
  }

  /** Whether `num` is over for the run: done, or claimed by somebody else. Unlike a blocked one it does not come back. */
  gone(num: number): boolean {
    return this.entries.get(num)?.out === 'gone'
  }

  /** The claim `num` is the run's by, when one is known; none of a Ticket a Wave still works on, which may claim it anew. */
  claimOf(num: number): string | undefined {
    const entry = this.entries.get(num)
    return entry === undefined || entry.working ? undefined : (entry.claim ?? undefined)
  }
}
