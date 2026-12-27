// Whose a Ticket is (worfy-polish ticket 511): the one rule by which a run, its next Wave, its Stop and the checkpoint of
// its journal tell a Ticket the run may take on from one that is somebody else's.
//
// - A Ticket is the run's by the claim it had when the run's work on it ended (a Wave's turn is over, worfy restarted, the
//   run before stopped). The same claim read again changes nothing.
// - Another claim after that is somebody's, and stays so: no Wave takes the Ticket, no Stop leaves it to the next run, also
//   when a later read fails or shows no claim. A done one is over in the same way. A blocked one is out until its claim is back.
// - A read that says nothing of the claim changes nothing: the worktree branch could not be read, so the Ticket looks open.
//   The journal does not tell that from a Ticket opened again, so each `open` line is read so there (checkpoint.ts). A run,
//   which can tell, knows that a Ticket opened again has no claim: any later one is somebody's.
// - The first claim read of a Ticket whose claim is not known is the run's: its branch may have been unread all along. Not so
//   once a read showed the Ticket without one: open, blocked or done.
// - While a Wave works on the Ticket each claim is the run's own.
//
// Pure. The same calls in the same order come from the live run (src/main/autopilot/run.ts) and from its lines.
import type { TicketStatusState } from './journal'

/** The status of a Ticket, as a `ticket-status` line has it; `state` null: it could not be read. */
export interface TicketStatusRead {
  state: TicketStatusState | null
  statusAt?: string | undefined
  reason?: string | undefined
  waits?: string | undefined
}

/** A status as one text to compare: the state with the header facts beside it. */
export const statusKey = ({ state, statusAt, reason, waits }: TicketStatusRead): string =>
  JSON.stringify([state, { ...(statusAt ? { statusAt } : {}), ...(reason ? { reason } : {}), ...(waits ? { waits } : {}) }])

interface Entry {
  /** The claim the run has the Ticket by (statusKey); null: it had none; undefined: not known. */
  claim: string | null | undefined
  /** The last claim read, whosever. */
  last: string | undefined
  /** A Wave of the run works on it: each claim is its own. */
  working: boolean
  /** `claim` is from before that Wave, which may have made another one since. */
  before: boolean
  out: 'gone' | 'blocked' | null
}

export class Claims {
  private readonly entries = new Map<number, Entry>()

  private entry(num: number): Entry {
    let entry = this.entries.get(num)
    if (entry === undefined) this.entries.set(num, (entry = { claim: undefined, last: undefined, working: false, before: false, out: null }))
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
    if (unread || status.state === null) {
      if (entry.before) entry.claim = undefined
      return
    }
    if (status.state === 'claimed') {
      const claim = statusKey(status)
      entry.last = claim
      entry.before = false
      if (entry.working || entry.claim === undefined) entry.claim = claim
      else if (entry.claim !== claim) entry.out = 'gone'
      else if (entry.out === 'blocked') entry.out = null
      return
    }
    if (status.state === 'open') entry.claim = null
    if (status.state === 'open' || entry.working) return
    // Read, and with no claim: one that comes now is not the run's.
    entry.claim ??= null
    if (status.state === 'done') entry.out = 'gone'
    else entry.out ??= 'blocked'
  }

  /** A Wave of the run works on `nums` from now on. */
  work(nums: readonly number[]): void {
    for (const num of nums) Object.assign(this.entry(num), { working: true, before: true, out: null })
  }

  /** Nobody of the run works on `nums` any more; without them, on none of its Tickets. */
  leave(nums: readonly number[] = [...this.entries.keys()]): void {
    for (const num of nums) this.entry(num).working = false
  }

  /** A person gave `num` to the run as it is now (Checked, include): by its last claim, whosever that was. */
  give(num: number): void {
    const entry = this.entry(num)
    entry.claim = entry.last
    entry.out = null
  }

  /** Whether `num` is the run's still: neither done, nor blocked, nor claimed by somebody else. */
  ours(num: number): boolean {
    return (this.entries.get(num)?.out ?? null) === null
  }

  /** The claim `num` is the run's by, when one is known. */
  claimOf(num: number): string | undefined {
    return this.entries.get(num)?.claim ?? undefined
  }
}
