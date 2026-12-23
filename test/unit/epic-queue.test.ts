// The Epic queue rule (worfy-autopilot-queue ticket 12): from the reason an Epic's cycle stopped and
// the Epic's Tickets, a Run over a queue of Epics goes on to the next Epic (all done, or only the
// owner's Tickets left) or stops as a whole. A wrong skip ends the Run early; a wrong stop leaves it
// standing all night, so every case of the rule has a row here.
import { describe, expect, it } from 'vitest'
import { AUTOPILOT_STOP_REASONS, initialCycle, step, type AutopilotStopReason } from '../../src/shared/autopilot/cycle'
import { epicOutcome, MAX_QUEUE_EPICS, nextEpic, ownersOwn, type EpicFinish } from '../../src/shared/autopilot/epic-queue'
import type { Ticket, WorkflowSourceView } from '../../src/shared/workflow/types'
import { readyWave } from '../../src/shared/workflow/waves'

const EPIC = 'demo'

interface Extra {
  waits?: string | null
  fromBranch?: string | null
  epic?: string
  blockedParsed?: boolean
  donePending?: number | null
}

const t = (num: number, state: Ticket['state'], blockedNums: number[] = [], extra: Extra = {}): Ticket => ({
  epic: extra.epic ?? EPIC,
  num,
  slug: `slug-${num}`,
  title: `T${num}`,
  statusRaw: state,
  state,
  waits: extra.waits ?? null,
  blockedRaw: blockedNums.length ? blockedNums.join(', ') : '—',
  blockedNums,
  blockedParsed: extra.blockedParsed ?? true,
  files: [`src/f${num}.ts`],
  filesListed: true,
  fromBranch: extra.fromBranch ?? null,
  ...(extra.donePending === undefined ? {} : { donePending: extra.donePending }),
})

const owner = { waits: 'owner' }
const NEXT_DONE = { kind: 'next', outcome: 'done' }
const STOP = { kind: 'stop' }
const NO_TICKETS = { kind: 'next', outcome: 'no-tickets' }
const pending = { donePending: 41 }
const waitsOwner = (tickets: number[]) => ({ kind: 'next', outcome: 'waits-owner', tickets })

describe('epicOutcome', () => {
  // A Ticket of another Epic is always in the model but in the rows of `whole`: one without any proves nothing gone.
  const other = t(1, 'done', [], { epic: 'another' })
  const cases: { name: string; reason: AutopilotStopReason; tickets: Ticket[]; expected: unknown }[] = [
    { name: 'every Ticket done in the checkout', reason: 'no-ready-wave', tickets: [t(1, 'done'), t(2, 'done', [1])], expected: NEXT_DONE },
    {
      name: 'the named Tickets of a one-Epic Run are done (tickets-done)',
      reason: 'tickets-done',
      tickets: [t(1, 'done'), t(2, 'open', [1])],
      expected: NEXT_DONE,
    },
    {
      name: 'a Ticket done only in its unmerged branch is not done',
      reason: 'no-ready-wave',
      tickets: [t(1, 'done'), t(2, 'done', [], { fromBranch: 'demo/02' })],
      expected: STOP,
    },
    { name: 'one blocked Ticket waits for the owner', reason: 'blocked-tickets', tickets: [t(1, 'done'), t(2, 'blocked', [1], owner)], expected: waitsOwner([2]) },
    {
      name: 'a blocked Ticket waits for the owner and an open one waits for it',
      reason: 'blocked-tickets',
      tickets: [t(1, 'done'), t(2, 'blocked', [1], owner), t(3, 'open', [2])],
      expected: waitsOwner([2, 3]),
    },
    {
      name: 'a chain behind the owner Ticket waits for the owner too',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'open', [1]), t(3, 'open', [1, 2]), t(4, 'done')],
      expected: waitsOwner([1, 2, 3]),
    },
    { name: 'the owner is matched without case and spaces', reason: 'blocked-tickets', tickets: [t(1, 'blocked', [], { waits: ' Owner ' })], expected: waitsOwner([1]) },
    { name: 'a blocked Ticket that waits for an agent stops the Run', reason: 'blocked-tickets', tickets: [t(1, 'done'), t(2, 'blocked', [1], { waits: 'agent' })], expected: STOP },
    // A Waiting Ticket (worfy-polish ticket 220): blocked with no Waits: line — a release, a date, the owner's later word.
    // It needs nothing from anyone now, so it ends its Epic like an owner Ticket and the Run goes on.
    { name: 'a Waiting Ticket (blocked, no Waits: line) ends the Epic', reason: 'blocked-tickets', tickets: [t(1, 'done'), t(2, 'blocked', [1])], expected: waitsOwner([2]) },
    { name: 'a blank Waits: line reads as none', reason: 'blocked-tickets', tickets: [t(1, 'blocked', [], { waits: '  ' })], expected: waitsOwner([1]) },
    {
      name: 'a chain behind a Waiting Ticket, beside an owner Ticket, ends the Epic too',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked'), t(2, 'open', [1]), t(3, 'blocked', [], owner), t(4, 'done')],
      expected: waitsOwner([1, 2, 3]),
    },
    { name: 'a blocked Ticket that waits for the team stops the Run', reason: 'blocked-tickets', tickets: [t(1, 'blocked', [], { waits: 'team' })], expected: STOP },
    { name: 'a blocked Ticket that waits for a Machine stops the Run', reason: 'blocked-tickets', tickets: [t(1, 'done'), t(2, 'blocked', [1], { waits: 'Mac mini' })], expected: STOP },
    {
      name: 'one owner Ticket beside one that waits for an agent stops the Run',
      reason: 'blocked-tickets',
      tickets: [t(1, 'blocked', [], owner), t(2, 'blocked', [], { waits: 'agent' })],
      expected: STOP,
    },
    {
      name: 'an open Ticket whose blockers are the owner Ticket and an unmerged one stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'done', [], { fromBranch: 'demo/02' }), t(3, 'open', [1, 2])],
      expected: STOP,
    },
    { name: 'a status-less Ticket is not in Autopilot (skipped by readyWave)', reason: 'blocked-tickets', tickets: [t(1, 'done'), t(2, 'none', [1])], expected: waitsOwner([2]) },
    {
      name: 'an open Ticket behind an unparsed Blocked by line stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'open', [], { blockedParsed: false })],
      expected: STOP,
    },
    // The numbers read from an unparsed line are not its real blockers, so pointing only at the owner Ticket proves nothing.
    {
      name: 'an open Ticket with an unparsed Blocked by line that names only the owner Ticket stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'blocked', [], owner), t(2, 'open', [1], { blockedParsed: false })],
      expected: STOP,
    },
    { name: 'an open Ticket behind a missing blocker stops the Run', reason: 'no-ready-wave', tickets: [t(1, 'blocked', [], owner), t(2, 'open', [9])], expected: STOP },
    { name: 'a Ticket still in work stops the Run', reason: 'no-ready-wave', tickets: [t(1, 'blocked', [], owner), t(2, 'work')], expected: STOP },
    {
      name: 'an open cycle with no owner Ticket in it stops the Run',
      reason: 'no-ready-wave',
      tickets: [t(1, 'open', [2]), t(2, 'open', [1])],
      expected: STOP,
    },
    {
      name: 'Tickets of other Epics do not count',
      reason: 'no-ready-wave',
      tickets: [t(1, 'done'), t(2, 'open', [], { epic: 'other' }), t(3, 'blocked', [], { epic: 'other', waits: 'agent' })],
      expected: NEXT_DONE,
    },
    // Its folder renamed or removed while another Epic ran (worfy-polish ticket 317).
    { name: 'an Epic with no Ticket in the model is not done', reason: 'no-ready-wave', tickets: [], expected: NO_TICKETS },
    { name: 'nor is one whose Tickets are all of another Epic now', reason: 'no-ready-wave', tickets: [t(1, 'done', [], { epic: 'renamed' })], expected: NO_TICKETS },
    { name: 'an Epic with no Ticket stops the Run on any other reason', reason: 'session-error', tickets: [], expected: STOP },
    // Merged by land, the done mark still in its docs queue (worfy-polish ticket 317): done, as for the ready Wave.
    { name: 'every Ticket merged, the done marks in the docs queue', reason: 'no-ready-wave', tickets: [t(1, 'work', [], pending), t(2, 'work', [1], pending)], expected: NEXT_DONE },
    { name: 'a merged Ticket whose worktree branch still holds the claim', reason: 'no-ready-wave', tickets: [t(1, 'done'), t(2, 'work', [], { ...pending, fromBranch: 'demo/02' })], expected: NEXT_DONE },
    {
      name: 'an owner Ticket beside a merged one: only the owner Ticket is left',
      reason: 'blocked-tickets',
      tickets: [t(1, 'work', [], pending), t(2, 'blocked', [1], owner), t(3, 'open', [1, 2])],
      expected: waitsOwner([2, 3]),
    },
    { name: 'a claimed Ticket without a merged PR still stops the Run', reason: 'no-ready-wave', tickets: [t(1, 'work', [], pending), t(2, 'work', [], { donePending: null })], expected: STOP },
    { name: 'red CI on main: the Wave makes no progress', reason: 'no-progress', tickets: [t(1, 'done'), t(2, 'blocked', [1], owner)], expected: STOP },
    { name: 'red CI on main: the Wave is left unfinished', reason: 'wave-unfinished', tickets: [t(1, 'open')], expected: STOP },
    { name: 'limits-timeout stops the Run', reason: 'limits-timeout', tickets: [t(1, 'done')], expected: STOP },
    { name: 'a Stop ends the whole Run even with every Ticket done', reason: 'user-stop', tickets: [t(1, 'done')], expected: STOP },
    { name: 'window-too-short stops the Run', reason: 'window-too-short', tickets: [t(1, 'blocked', [], owner)], expected: STOP },
  ]

  it.each(cases)('$name', ({ reason, tickets, expected }) => {
    expect(epicOutcome(reason, { tickets: [...tickets, other] }, EPIC)).toEqual(expected)
  })

  // epic-status answers a tickets folder that is missing or cannot be read with an empty list and exit code 0.
  it('stops the Run when the model cannot show that the Epic is gone', () => {
    const main = { ref: 'refs/remotes/origin/main', sha: 'a'.repeat(40), updatedAt: null, notice: null }
    const folder = { ref: null, sha: null, updatedAt: null, notice: 'origin/main did not resolve' }
    const outcome = (tickets: Ticket[], source?: WorkflowSourceView | null) => epicOutcome('no-ready-wave', { tickets, source }, EPIC)
    expect(outcome([])).toEqual(STOP)
    expect(outcome([], main)).toEqual(STOP)
    expect(outcome([other], folder)).toEqual(STOP)
    // The working tree is where the Tickets are (null, or a model without it), or the main branch was read.
    for (const source of [undefined, null, main]) expect(outcome([other], source)).toEqual(NO_TICKETS)
    // An Epic whose Tickets are in the model is judged by them, wherever they were read.
    expect(outcome([t(1, 'done')], folder)).toEqual(NEXT_DONE)
  })

  // One rule of a done Ticket (waves.ts, isDone): a dependant is ready, a run over named Tickets ends, the queue goes on.
  it('takes a Ticket for done exactly when the ready Wave and a run over named Tickets do', () => {
    const answers: string[] = []
    for (const state of ['open', 'work', 'blocked', 'done', 'none'] as const) {
      for (const fromBranch of [null, 'demo/01']) {
        for (const donePending of [null, 41]) {
          const ticket = t(1, state, [], { waits: 'agent', fromBranch, donePending })
          const queue = epicOutcome('no-ready-wave', { tickets: [ticket] }, EPIC).kind === 'next' && state !== 'none'
          const closed = !readyWave([ticket, t(2, 'open', [1])], EPIC).waiting.some(({ num }) => num === 2)
          const named = step({ ...initialCycle(EPIC, [1]), phase: 'turn', wave: 1, tickets: [1] }, { type: 'turn-ended', isError: false, interrupted: false, message: null, tickets: [ticket], tasks: 0, idle: true })
          const ended = named.state.reason === 'tickets-done'
          const name = `${state} ${fromBranch ?? 'checkout'} ${donePending ?? 'no mark'}`
          // A status-less Ticket is left aside by the queue whether it is done or not.
          if (state !== 'none') expect(queue, name).toBe(closed)
          // An open Ticket is ready itself: a Wave of it is what comes next.
          if (state !== 'open') expect(ended, name).toBe(closed)
          if (closed) answers.push(name)
        }
      }
    }
    expect(answers.filter((name) => !name.endsWith('41'))).toEqual(['done checkout no mark'])
    expect(answers.filter((name) => name.endsWith('41'))).toHaveLength(10)
  })

  it('stops the Run on every reason except the three ends of an Epic', () => {
    const ends = new Set<AutopilotStopReason>(['no-ready-wave', 'tickets-done', 'blocked-tickets'])
    for (const reason of AUTOPILOT_STOP_REASONS) {
      if (ends.has(reason)) continue
      expect(epicOutcome(reason, { tickets: [t(1, 'done')] }, EPIC), reason).toEqual(STOP)
    }
  })
})

describe('nextEpic', () => {
  const queue = ['a', 'b', 'c']

  it('gives the first Epic before the Run has started one', () => {
    expect(nextEpic(queue, -1, new Map())).toEqual({ index: 0, epic: 'a' })
  })

  it('gives the Epic after the current one', () => {
    expect(nextEpic(queue, 0, new Map<string, EpicFinish>([['a', 'done']]))).toEqual({ index: 1, epic: 'b' })
  })

  it('passes over an Epic that already has an outcome', () => {
    const outcomes = new Map<string, EpicFinish>([
      ['a', 'waits-owner'],
      ['b', 'removed'],
    ])
    expect(nextEpic(queue, 0, outcomes)).toEqual({ index: 2, epic: 'c' })
  })

  it('passes over an Epic named twice once it has run', () => {
    expect(nextEpic(['a', 'a', 'b'], 0, new Map<string, EpicFinish>([['a', 'done']]))).toEqual({ index: 2, epic: 'b' })
  })

  it('is null after the last Epic, as for a one-Epic Run', () => {
    expect(nextEpic(queue, 2, new Map<string, EpicFinish>([['c', 'done']]))).toBeNull()
    expect(nextEpic(['a'], 0, new Map<string, EpicFinish>([['a', 'done']]))).toBeNull()
  })

  it('is null when every Epic left has an outcome', () => {
    expect(nextEpic(queue, 0, new Map<string, EpicFinish>([['b', 'elsewhere'], ['c', 'removed']]))).toBeNull()
  })
})

describe('ownersOwn', () => {
  // The one rule of a Ticket that waits for the owner by itself, shared with the Acceptance queue (worfy-acceptance ticket 01).
  it('is a blocked Ticket with Waits: owner (any case, spaces around), or one with no status', () => {
    expect(ownersOwn(t(1, 'blocked', [], owner))).toBe(true)
    expect(ownersOwn(t(1, 'blocked', [], { waits: ' Owner ' }))).toBe(true)
    expect(ownersOwn(t(1, 'none'))).toBe(true)
    expect(ownersOwn(t(1, 'blocked', [], { waits: 'team' }))).toBe(false)
    expect(ownersOwn(t(1, 'blocked'))).toBe(false)
    expect(ownersOwn(t(1, 'open', [], owner))).toBe(false)
    expect(ownersOwn(t(1, 'done', [], owner))).toBe(false)
  })
})

describe('MAX_QUEUE_EPICS', () => {
  it('is 10', () => {
    expect(MAX_QUEUE_EPICS).toBe(10)
  })
})
