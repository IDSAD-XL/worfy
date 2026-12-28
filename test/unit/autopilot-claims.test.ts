// Whose a Ticket is (worfy-polish ticket 511, src/shared/autopilot/claims.ts): every chain of statuses a run can read of a
// Ticket once its work on it is over — the branch unread, open, the run's claim, a new claim, blocked, done — as the live
// run follows it, and as the lines of its journal say it to a restart, a Stop cut off by a crash and the next run. The
// same rule in the runs themselves: autopilot-boundary-wait.test.ts.
import { describe, expect, it } from 'vitest'
import { resumableAfter, runCheckpoint } from '../../src/shared/autopilot/checkpoint'
import { Claims, statusKey, type TicketStatusRead } from '../../src/shared/autopilot/claims'
import type { JournalEvent } from '../../src/shared/autopilot/journal'

const OURS: TicketStatusRead = { state: 'claimed', statusAt: '2026-11-05T10:00Z' }
const ANEW: TicketStatusRead = { state: 'claimed', statusAt: '2026-11-05T10:30Z' }
const STATUSES = { unread: { state: 'open' }, open: { state: 'open' }, ours: OURS, anew: ANEW, blocked: { state: 'blocked', reason: 'by hand', waits: 'owner' }, done: { state: 'done' } } as const satisfies Record<string, TicketStatusRead>
type Status = keyof typeof STATUSES

/** Whether the Ticket is the run's after the chain; `lines`: in the journal, where a Ticket opened again reads as unread, when that differs. */
const CHAINS: readonly [chain: Status[], ours: boolean, lines?: boolean][] = [
  [[], true],
  [['unread'], true],
  [['unread', 'ours'], true],
  [['unread', 'ours', 'unread'], true],
  [['unread', 'ours', 'unread', 'ours'], true],
  [['ours'], true],
  [['anew'], false],
  [['unread', 'anew'], false],
  [['ours', 'unread', 'anew'], false],
  [['anew', 'unread'], false],
  [['unread', 'ours', 'anew', 'unread'], false],
  [['anew', 'unread', 'anew'], false],
  [['anew', 'open'], false],
  [['open'], true],
  [['open', 'unread'], true],
  [['open', 'anew'], false],
  // Opened again, nobody has it: a claim after that is somebody's, whatever its time.
  [['open', 'ours'], false, true],
  [['open', 'unread', 'anew'], false],
  [['blocked'], false],
  [['blocked', 'unread'], false],
  [['blocked', 'ours'], true],
  [['blocked', 'anew'], false],
  [['blocked', 'done'], false],
  [['unread', 'ours', 'blocked', 'ours'], true],
  [['done'], false],
  [['unread', 'done'], false],
  [['done', 'unread'], false],
  [['done', 'ours'], false],
  [['done', 'anew'], false],
  [['done', 'blocked', 'ours'], false],
  [['anew', 'blocked', 'ours'], false],
]

/**
 * The same where a claim of the run's own Session may be in no read: its Wave was cut off (a crash, a Force stop, a quit that
 * could not read), or its last read said nothing. When in doubt the Ticket is the run's: the first claim read is its own.
 */
const IN_DOUBT: readonly [chain: Status[], ours: boolean, lines?: boolean][] = [
  [[], true],
  [['ours'], true],
  [['anew'], true],
  [['unread', 'anew'], true],
  [['anew', 'unread', 'anew'], true],
  [['blocked', 'anew'], true],
  // From the first claim read on it is as above.
  [['anew', 'ours'], false],
  [['anew', 'blocked', 'anew'], true],
  [['anew', 'blocked', 'ours'], false],
  // It was open or done for all to see: whoever claims it then is somebody.
  [['open'], true],
  [['open', 'anew'], false, true],
  [['blocked'], false],
  [['done'], false],
  [['done', 'anew'], false],
]

const RUN = '2026-11-05T10-00-00-000Z-a1b2c3'
let second = 0
const line = (fields: object): JournalEvent => ({ at: new Date(Date.UTC(2026, 10, 5, 10, 0, (second += 1))).toISOString(), run: RUN, project: 'demo-000000a4', epic: 'demo', ...fields }) as JournalEvent
const status = (read: TicketStatusRead, ticket = '01', epic = 'demo'): JournalEvent => line({ kind: 'ticket-status', epic, ticket, ...read })
const statuses = (chain: readonly Status[]): JournalEvent[] => chain.map((each) => status(STATUSES[each]))

describe('whose a Ticket is, as the run reads it', () => {
  const after = (chain: readonly Status[], begin: (claims: Claims) => void): Claims => {
    const claims = new Claims()
    begin(claims)
    // Each change of any Ticket reads them all: the same status comes again and again.
    for (const each of chain) for (let times = 0; times < 2; times += 1) claims.read(1, STATUSES[each], each === 'unread')
    return claims
  }

  it.each(CHAINS)('%j after the work of its Wave is over: the run has it still: %s', (chain, ours) => {
    const worked = after(chain, (claims) => {
      claims.work([1])
      claims.read(1, OURS, false)
      claims.leave([1])
    })
    expect(worked.ours(1)).toBe(ours)
    // The same after a restart of worfy, and for what the run before left: the journals know the claim.
    expect(after(chain, (claims) => claims.know(1, statusKey(OURS))).ours(1)).toBe(ours)
  })

  it.each([
    [['ours'], true],
    [['unread', 'ours'], true],
    [['ours', 'anew'], false],
    [['open'], true],
    // It was open for all to see: whoever claims it then is somebody.
    [['open', 'anew'], false],
    [['open', 'unread', 'anew'], false],
    // A blocked one may have had its claim all along.
    [['blocked', 'anew'], true],
    [['blocked', 'unread', 'anew'], true],
    [['blocked', 'ours', 'anew'], false],
    [['done', 'anew'], false],
  ] as [Status[], boolean][])('%j with no claim known, since its branch was never read: the first claim is the run\'s: %s', (chain, ours) => {
    expect(after(chain, () => undefined).ours(1)).toBe(ours)
  })

  it.each(IN_DOUBT)('%j after a Wave whose own claim may be in no read: the run has it still: %s', (chain, ours) => {
    // Claimed by the Wave as read, or known from the run before it; then cut off.
    for (const read of [true, false]) {
      const cut = after(chain, (claims) => {
        claims.know(1, statusKey(OURS))
        claims.work([1])
        if (read) claims.read(1, OURS, false)
        claims.cutOff()
      })
      expect(cut.ours(1)).toBe(ours)
    }
    // Its turn is over, and the read at its end could not read the branch, or the status.
    for (const [status, unread] of [[STATUSES.unread, true], [{ state: null }, false]] as const) {
      const blind = after(chain, (claims) => {
        claims.work([1])
        claims.read(1, OURS, false)
        claims.read(1, status, unread)
        claims.leave([1])
      })
      expect(blind.ours(1)).toBe(ours)
    }
  })

  it('the claims a run hands on: none of a Ticket a Wave still works on, nor of one whose Wave was cut off', () => {
    const claims = new Claims()
    claims.know(2, statusKey(ANEW))
    claims.work([1])
    claims.read(1, OURS, false)
    expect([1, 2].map((num) => claims.claimOf(num))).toEqual([undefined, statusKey(ANEW)])
    claims.leave([1])
    expect(claims.claimOf(1)).toBe(statusKey(OURS))
    claims.work([1])
    claims.cutOff()
    expect([1, 2].map((num) => claims.claimOf(num))).toEqual([undefined, statusKey(ANEW)])
  })

  it('a Ticket somebody closed or claimed is over for the run; a blocked one comes back', () => {
    const known = (claims: Claims): void => claims.know(1, statusKey(OURS))
    expect((['anew', 'done', 'blocked', 'open', 'ours'] as const).map((each) => after([each], known).gone(1))).toEqual([true, true, false, false, false])
  })

  it('while a Wave works on the Ticket each claim is its own, also one made while its branch could not be read', () => {
    const claims = new Claims()
    claims.know(1, statusKey(OURS))
    claims.work([1])
    claims.read(1, ANEW, false)
    claims.leave([1])
    claims.read(1, ANEW, false)
    expect(claims.ours(1)).toBe(true)
    claims.read(1, OURS, false)
    expect(claims.ours(1)).toBe(false)

  })

  it('a done or blocked Ticket of a Wave at work is not out of the run; a Wave takes one that was', () => {
    for (const each of ['done', 'blocked'] as const) {
      const claims = new Claims()
      claims.work([1])
      claims.read(1, STATUSES[each], false)
      expect(claims.ours(1)).toBe(true)
    }
    const again = after(['anew'], (claims) => claims.know(1, statusKey(OURS)))
    again.work([1])
    expect(again.ours(1)).toBe(true)
  })

  it('a person gives a Ticket to the run by its last claim, whosever that was; a later one is somebody\'s', () => {
    const claims = after(['anew'], (each) => each.know(1, statusKey(OURS)))
    claims.give(1)
    expect(claims.ours(1)).toBe(true)
    claims.read(1, ANEW, false)
    expect(claims.ours(1)).toBe(true)
    claims.read(1, OURS, false)
    expect(claims.ours(1)).toBe(false)
    // Given back while its branch could not be read: the claim read next is the one the person had.
    const unread = after(['unread'], (each) => each.know(1, statusKey(OURS)))
    unread.give(1)
    unread.read(1, ANEW, false)
    expect(unread.ours(1)).toBe(true)
  })

  it('a status that does not read says nothing', () => {
    expect(after([], (claims) => {
      claims.know(1, statusKey(OURS))
      claims.read(1, { state: null }, false)
      claims.read(1, OURS, false)
    }).ours(1)).toBe(true)
  })
})

describe('whose a Ticket is, by the lines of the journal', () => {
  const started = (): JournalEvent[] => [line({ kind: 'run-started' }), line({ kind: 'wave-started', wave: 1, tickets: ['01', '02'] }), status(OURS), status(OURS, '02')]
  const asked = () => line({ kind: 'ticket-continued', ticket: '01', attempt: 1, of: 2, cause: 'wave-unfinished' })
  /** `read`: the statuses were read once the Session had stopped. */
  const suspended = (read = true) => line({ kind: 'run-suspended', cause: 'quit', wave: 1, tickets: [], wait: null, ...(read ? { read } : {}) })
  const continued = () => line({ kind: 'run-continued', after: 'quit' })
  const stopping = (more: object) => line({ kind: 'run-stopping', reason: 'user-stop', wave: 1, tickets: [], inWork: [], ...more })
  const stopped = (reason: string, more: object = {}) => line({ kind: 'run-stopped', reason, ...more })
  const has = (tickets: readonly string[] | null | undefined): boolean => tickets?.includes('01') === true

  it.each(CHAINS)('%j: a restart, a Stop cut off by a crash, a held Ticket and the next run have it: %s (where a line says less: %s)', (chain, live, lines = live) => {
    const read = (...events: JournalEvent[]) => runCheckpoint([...started(), ...events])!
    // Read in the wait of a run that went on after a restart, or whose continuation waits; then worfy restarts again.
    expect(has(read(suspended(), continued(), ...statuses(chain), suspended()).inWork)).toBe(lines)
    expect(has(read(asked(), ...statuses(chain), suspended()).inWork)).toBe(lines)
    // Read after the line of a Stop, in the last reads of its end.
    expect(has(read(asked(), stopping({ left: ['01'] }), ...statuses(chain)).stoppingLeft)).toBe(lines)
    // Held for a live task since the Wave after.
    const held = read(asked(), line({ kind: 'wave-started', wave: 2, tickets: ['02'], held: ['01'] }), ...statuses(chain))
    expect(has(held.held)).toBe(lines)
    // The next run, which waits before its first Wave: what the one before left, and the claims it knew.
    const before = resumableAfter([[...started(), asked(), stopped('user-force-stop', { tickets: ['01', '02'] })]])!
    expect(before.resumable).toEqual(['01', '02'])
    const next = (...events: JournalEvent[]) => runCheckpoint([line({ kind: 'run-started' }), ...events], { before })!
    expect(has(next(...statuses(chain)).given)).toBe(lines)
    expect(has(next(...statuses(chain), stopped('start-cancelled')).resumable)).toBe(lines)
    // And one over named Tickets, which carries it.
    const named = runCheckpoint([line({ kind: 'run-started', tickets: ['02'] }), ...statuses(chain)], { before })!
    expect(has(named.carried)).toBe(lines)
  })

  it.each(IN_DOUBT)('%j after a Wave that was cut off with no read since: a restart and the next run have the Ticket: %s (where a line says less: %s)', (chain, live, lines = live) => {
    const cut = { crash: [], 'a quit that did not read, or a journal from before that line': [suspended(false)] }
    for (const end of Object.values(cut)) {
      const read = runCheckpoint([...started(), ...end, continued(), ...statuses(chain), suspended()])!
      expect(has(read.inWork)).toBe(lines)
      // Until a line gives it, the claim is not known: the run that goes on takes the first one it reads.
      expect(runCheckpoint([...started(), ...end])!.claims).toEqual([])
      expect(runCheckpoint([...started(), ...end, continued()])!.claims).toEqual([])
    }
    // The run after a Force stop, or after a Discard of the run cut off.
    for (const reason of ['user-force-stop', 'discarded', 'session-error']) {
      const before = resumableAfter([[...started(), stopped(reason, { tickets: ['01', '02'] })]])!
      expect(before).not.toHaveProperty('claims')
      expect(has(runCheckpoint([line({ kind: 'run-started' }), ...statuses(chain)], { before })!.given)).toBe(lines)
    }
  })

  it('a quit that read the statuses once the Session had stopped: a claim made while worfy is closed is somebody\'s, the one of the Wave is the run\'s', () => {
    // The Wave claimed its Ticket anew in the grace; the read says it.
    const lines = [...started(), status(ANEW), suspended()]
    expect(runCheckpoint(lines)!.claims).toContainEqual({ ticket: '01', claim: statusKey(ANEW) })
    expect(has(runCheckpoint([...lines, continued(), status(OURS)])!.inWork)).toBe(false)
    // The branch could not be read then: not known.
    expect(runCheckpoint([...started(), status(STATUSES.unread), suspended()])!.claims.map((each) => each.ticket)).toEqual(['02'])
  })

  it.each([
    ['nothing', []],
    ['open: its branch could not be read', [status({ state: 'open' })]],
  ])('the claim of its Wave was never read (%s before the Stop), and the last reads give it: the Stop leaves the Ticket', (_what, lines) => {
    const run = [line({ kind: 'run-started' }), line({ kind: 'wave-started', wave: 1, tickets: ['01'] }), ...lines, asked(), stopping({ left: ['01'] }), status(OURS)]
    expect(runCheckpoint(run)!.stoppingLeft).toEqual(['01'])
  })

  it('the claims the next run gets: the one the Ticket is the run\'s by, not somebody\'s after it, and none of another Epic', () => {
    const claims = (...events: JournalEvent[]) => resumableAfter([[...started(), asked(), ...events, stopped('user-stop')]])?.claims?.find((each) => each.ticket === '01')?.claim
    expect(claims()).toBe(statusKey(OURS))
    expect(claims(status(ANEW))).toBe(statusKey(OURS))
    expect(claims(line({ kind: 'epic-started', epic: 'other', index: 2, of: 2 }))).toBeUndefined()
    const other = runCheckpoint([line({ kind: 'run-started', epic: 'other' })], { before: resumableAfter([[...started(), stopped('user-force-stop', { tickets: ['01'] })]]) })!
    expect(other.claims).toEqual([])
  })

  it('a Ticket of a later Epic of the queue is not somebody\'s for that of the first with its number', () => {
    const lines = [...started(), asked(), status(ANEW), line({ kind: 'epic-started', epic: 'other', index: 2, of: 2 }), line({ kind: 'wave-started', epic: 'other', wave: 1, tickets: ['01'] })]
    expect(runCheckpoint(lines)!.inWork).toEqual(['01'])
  })

  it('a Ticket marked for unknown side effects and claimed anew by the person, then given back: it is the run\'s by that claim', () => {
    const lines = [...started(), suspended(), continued(), line({ kind: 'unknown-side-effects', ticket: '01', actions: ['git push'] }), status(ANEW), line({ kind: 'side-effects-checked', ticket: '01' })]
    expect(runCheckpoint(lines)!.included).toEqual([{ epic: 'demo', ticket: '01' }])
    expect(runCheckpoint([...lines, status(OURS)])!.included).toEqual([])
  })

  it('a Stop while the Wave waited in the Session\'s queue: nobody worked on its Ticket, so a claim after the line of the Stop is somebody\'s', () => {
    const lines = [...started(), stopping({ left: ['01'] })]
    expect(runCheckpoint(lines)!.stoppingLeft).toEqual(['01'])
    expect(runCheckpoint([...lines, status(ANEW)])!.stoppingLeft).toEqual([])
  })

  it('a stop that names a Ticket somebody claimed anew in the wait leaves it to nobody', () => {
    const lines = [...started(), suspended(), continued(), status(ANEW), stopped('user-force-stop', { tickets: ['01', '02'] })]
    expect(runCheckpoint(lines)!.resumable).toEqual(['02'])
  })

  it('a Ticket of the first Epic given back once the queue is on the next one: its claim is not that of the Ticket with its number there, nor the other way round', () => {
    const other = (fields: object) => line({ epic: 'other', ...fields })
    const lines = [
      ...started(),
      line({ kind: 'unknown-side-effects', ticket: '01', actions: ['git push'] }),
      other({ kind: 'epic-started', index: 2, of: 2 }),
      other({ kind: 'wave-started', wave: 1, tickets: ['01'] }),
      status(OURS, '01', 'other'),
      other({ kind: 'ticket-continued', ticket: '01', attempt: 1, of: 2, cause: 'wave-unfinished' }),
      status(ANEW, '01', 'other'),
      line({ kind: 'side-effects-checked', ticket: '01' }),
    ]
    const read = runCheckpoint(lines)!
    expect(read.included).toEqual([{ epic: 'demo', ticket: '01' }])
    expect(read.inWork).toEqual([])
  })
})
