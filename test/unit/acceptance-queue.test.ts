// The Acceptance queue rule (worfy-acceptance ticket 01): which manual items of which Tickets wait for the owner,
// and in which group the owner sees each, over the workflow models of every Project of the Machine. A manual
// item waits while it has no `[x]` and is not verified; a Ticket waits by itself when it is `blocked` with
// `Waits: owner` (the same rule as Autopilot's Epic queue, `ownersOwn`). The groups come in the spec's order,
// and inside a group the rows go by Project, Epic, Ticket number and item number.
import { describe, expect, it } from 'vitest'
import { acceptanceQueue, canBeChecked, itemWaitsForOwner, OLDER_AFTER_DAYS, whyNotChecked, type QueueProject } from '../../src/shared/acceptance/queue'
import { ACCEPTANCE_GROUPS, type AcceptanceGroup, type AcceptanceRecipe, type AcceptanceRow, type AcceptanceStable } from '../../src/shared/ipc/acceptance'
import type { EvidenceItem, EvidenceLine, Ticket } from '../../src/shared/workflow/types'

const NOW = Date.parse('2026-11-23T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000

const line = (kind: string, verdict: 'pass' | 'fail', n = 1): EvidenceLine => ({
  kind,
  verdict,
  ref: '2026-11-22: ok',
  platform: 'mac',
  copy: 'stable',
  sha: 'abc1234',
  scrub: null,
  line: 10 + n,
})

const item = (index: number, extra: Partial<EvidenceItem> = {}): EvidenceItem => ({
  index,
  text: `item ${index}`,
  checked: false,
  manual: true,
  needs: null,
  evidence: [],
  errors: [],
  line: index,
  state: 'not-verified',
  reason: 'no evidence',
  ...extra,
})

const ticket = (epic: string, num: number, state: Ticket['state'], evidence: EvidenceItem[], extra: Partial<Ticket> = {}): Ticket => ({
  epic,
  num,
  slug: `t${num}`,
  title: `${epic} ticket ${num}`,
  statusRaw: state,
  state,
  statusAt: '2026-11-22T10:00Z',
  waits: null,
  blockedReason: null,
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  evidence,
  ...extra,
})

const project = (projectId: string, tickets: Ticket[]): QueueProject => ({ projectId, name: projectId, model: { tickets } })

/** Each group with its rows as `<project> <epic> NN[.item]`. */
function shape(groups: AcceptanceGroup[]): Record<string, string[]> {
  const name = (row: AcceptanceRow) => `${row.ticket.projectId} ${row.ticket.epic} ${String(row.ticket.num).padStart(2, '0')}${row.kind === 'item' ? `.${row.item.index}` : ''}`
  return Object.fromEntries(groups.map((group) => [group.group, group.rows.map(name)]))
}

const queue = (projects: QueueProject[], options: Partial<Parameters<typeof acceptanceQueue>[1]> = {}) => acceptanceQueue(projects, { now: NOW, ...options })

describe('itemWaitsForOwner', () => {
  it('a manual item without [x] and not verified waits; [x], verified or not manual does not', () => {
    expect(itemWaitsForOwner(item(1))).toBe(true)
    expect(itemWaitsForOwner(item(1, { state: 'failed', reason: null, evidence: [line('owner-check', 'fail')] }))).toBe(true)
    expect(itemWaitsForOwner(item(1, { checked: true }))).toBe(false)
    expect(itemWaitsForOwner(item(1, { state: 'verified', reason: null, evidence: [line('owner-check', 'pass')] }))).toBe(false)
    expect(itemWaitsForOwner(item(1, { manual: false }))).toBe(false)
  })
})

describe('acceptanceQueue', () => {
  it('gives every group, in the order of the spec, even an empty one', () => {
    expect(ACCEPTANCE_GROUPS).toEqual(['ready', 'update', 'waits', 'failed', 'work', 'older'])
    expect(queue([]).map((group) => group.group)).toEqual(ACCEPTANCE_GROUPS)
    expect(queue([]).every((group) => group.rows.length === 0)).toBe(true)
  })

  it('takes only the manual items that wait: not a [x] one, a verified one or one that is not manual', () => {
    const groups = queue([
      project('p', [
        ticket('e', 1, 'done', [
          item(1),
          item(2, { checked: true }),
          item(3, { state: 'verified', reason: null, evidence: [line('owner-check', 'pass')] }),
          item(4, { manual: false }),
          item(5, { text: 'second manual' }),
        ]),
      ]),
    ])
    expect(shape(groups).ready).toEqual(['p e 01.1', 'p e 01.5'])
    expect(groups.flatMap((group) => group.rows)).toHaveLength(2)
  })

  it('a done Ticket is Ready to check; done only in its branch, open, in work or blocked for another is In work', () => {
    const groups = queue([
      project('p', [
        ticket('e', 1, 'done', [item(1)]),
        ticket('e', 2, 'done', [item(1)], { fromBranch: 'e/02' }),
        ticket('e', 3, 'open', [item(1)]),
        ticket('e', 4, 'work', [item(1)]),
        ticket('e', 5, 'blocked', [item(1)], { waits: 'team' }),
      ]),
    ])
    expect(shape(groups).ready).toEqual(['p e 01.1'])
    expect(shape(groups).work).toEqual(['p e 02.1', 'p e 03.1', 'p e 04.1', 'p e 05.1'])
  })

  it('a Ticket blocked with Waits: owner shows its waiting items as Ready to check, and without them is one row of Waits for you', () => {
    const groups = queue([
      project('p', [
        ticket('e', 1, 'blocked', [item(1), item(2, { manual: false })], { waits: 'owner' }),
        ticket('e', 2, 'blocked', [item(1, { checked: true })], { waits: 'Owner ', blockedReason: 'choose a name' }),
        ticket('e', 3, 'blocked', [], { waits: 'owner' }),
        ticket('e', 4, 'blocked', [], { waits: 'agent' }),
      ]),
    ])
    expect(shape(groups).ready).toEqual(['p e 01.1'])
    expect(shape(groups).waits).toEqual(['p e 02', 'p e 03'])
    const row = groups.find((group) => group.group === 'waits')!.rows[0]!
    expect(row).toMatchObject({ kind: 'ticket', ticket: { blockedReason: 'choose a name' } })
  })

  it('a Ticket that waits for the owner with a Question: and a check gives both: its row in Waits for you and the check in its group (worfy-polish ticket 565)', () => {
    const question = 'Which name?'
    const both = (num: number, extra: Partial<Ticket> = {}): Ticket => ticket('e', num, 'blocked', [item(1), item(2, { manual: false }), item(3, { state: 'failed', reason: null, evidence: [line('owner-check', 'fail')] })], { waits: 'owner', question, options: ['A', 'B'], ...extra })
    const groups = queue([project('p', [both(1)])])
    expect(shape(groups)).toEqual({ ready: ['p e 01.1'], update: [], waits: ['p e 01'], failed: ['p e 01.3'], work: [], older: [] })
    expect(groups.find((group) => group.group === 'waits')!.rows[0]).toMatchObject({ kind: 'ticket', question })

    // A Pass takes its check alone; the question goes with the wait, and the checks stay.
    const passed = both(1, { evidence: [item(1, { checked: true }), item(3)] })
    expect(shape(queue([project('p', [passed])]))).toMatchObject({ ready: ['p e 01.3'], waits: ['p e 01'] })
    const answered = both(1, { state: 'open', statusRaw: 'open', waits: null, question: null, options: [] })
    expect(shape(queue([project('p', [answered])]))).toEqual({ ready: [], update: [], waits: [], failed: ['p e 01.3'], work: ['p e 01.1'], older: [] })
    // Of a Ticket that waits for nobody or for another person, a question left in the header is not the owner's.
    expect(shape(queue([project('p', [both(1, { waits: null }), both(2, { waits: 'team' })])])).waits).toEqual([])
  })

  it('an Action: or a bare Blocked reason: beside a check is the check itself, and gives no row of its own (worfy-polish ticket 565)', () => {
    const groups = queue([
      project('p', [
        ticket('e', 1, 'blocked', [item(1)], { waits: 'owner', action: 'Open the Acceptance view and pass item 1' }),
        ticket('e', 2, 'blocked', [item(1)], { waits: 'owner', blockedReason: 'the checks wait for the owner', question: ' ' }),
        ticket('e', 3, 'blocked', [], { waits: 'owner', action: 'Create the key' }),
      ]),
    ])
    expect(shape(groups)).toMatchObject({ ready: ['p e 01.1', 'p e 02.1'], waits: ['p e 03'] })
    expect(groups.find((group) => group.group === 'waits')!.rows[0]).not.toHaveProperty('question')
  })

  it('a Waiting Ticket — blocked without Waits:, for a release or a date (worfy-polish ticket 220) — is not Waits for you, with a question or without', () => {
    const groups = queue([
      project('p', [
        ticket('e', 1, 'blocked', [], { waits: null, blockedReason: 'waits for the 0.5 release' }),
        ticket('e', 2, 'blocked', [item(1)], { waits: null, blockedReason: 'postponed by the owner' }),
        ticket('e', 3, 'blocked', [], { waits: 'owner', question: 'Which name?', options: ['A (recommended)', 'B'] }),
      ]),
    ])
    expect(shape(groups).waits).toEqual(['p e 03'])
    expect(shape(groups).work).toEqual(['p e 02.1'])
  })

  it('a Ticket with no status is not Waits for you: its waiting item is In work, and without one it is not shown', () => {
    const groups = queue([project('p', [ticket('e', 1, 'none', [item(1)], { statusRaw: null }), ticket('e', 2, 'none', [], { statusRaw: null, waits: 'owner' })])])
    expect(shape(groups).work).toEqual(['p e 01.1'])
    expect(shape(groups).waits).toEqual([])
    expect(shape(groups).ready).toEqual([])
  })

  it('an item whose last Evidence line is fail is Failed, whatever its Ticket', () => {
    const failed = { state: 'failed' as const, reason: null, evidence: [line('owner-check', 'pass', 1), line('owner-check', 'fail', 2)] }
    const groups = queue([
      project('p', [
        ticket('e', 1, 'done', [item(1, failed)], { statusAt: '2026-09-01T10:00Z' }),
        ticket('e', 2, 'work', [item(1, failed)]),
        ticket('e', 3, 'done', [item(1, { evidence: [line('owner-check', 'fail', 1), line('owner-check', 'pass', 2)], state: 'verified', reason: null })]),
      ]),
    ])
    expect(shape(groups).failed).toEqual(['p e 01.1', 'p e 02.1'])
    expect(groups.flatMap((group) => group.rows)).toHaveLength(2)
  })

  it(`a Ticket closed more than ${OLDER_AFTER_DAYS} days ago is Older; at the threshold or with no time it is not`, () => {
    const at = (days: number) => new Date(NOW - days * DAY).toISOString().slice(0, 16) + 'Z'
    const groups = queue([
      project('p', [
        ticket('e', 1, 'done', [item(1)], { statusAt: at(OLDER_AFTER_DAYS + 1) }),
        ticket('e', 2, 'done', [item(1)], { statusAt: '2026-10-07' }),
        // 15 days before NOW: Older with a threshold of 14, not with a longer one.
        ticket('e', 6, 'done', [item(1)], { statusAt: '2026-11-08T12:00Z' }),
        ticket('e', 3, 'done', [item(1)], { statusAt: at(OLDER_AFTER_DAYS) }),
        ticket('e', 4, 'done', [item(1)], { statusAt: null }),
        // Blocked for the owner long ago: not closed, so not Older.
        ticket('e', 5, 'blocked', [item(1)], { waits: 'owner', statusAt: at(60) }),
      ]),
    ])
    expect(OLDER_AFTER_DAYS).toBe(14)
    expect(shape(groups).older).toEqual(['p e 01.1', 'p e 02.1', 'p e 06.1'])
    expect(shape(groups).ready).toEqual(['p e 03.1', 'p e 04.1', 'p e 05.1'])
  })

  it('Update first takes the items whose change is not in the Stable copy yet; any other answer leaves them Ready to check', () => {
    const asked: string[] = []
    const lines: Record<number, AcceptanceStable | null> = {
      1: { state: 'out', text: 'Not in your Stable copy yet: it runs 0.4.2, the change is in 0.4.3', update: 'waits-ci' },
      2: { state: 'in', text: 'In your Stable copy 0.4.3 — the change is there since 0.4.3', update: null },
      3: null,
      5: { state: 'not-checked', text: 'Stable copy not checked: no Stable copy found', update: null },
    }
    const groups = queue(
      [
        project('p', [
          ticket('e', 1, 'done', [item(1), item(2)]),
          ticket('e', 2, 'done', [item(1)]),
          ticket('e', 3, 'done', [item(1)]),
          ticket('e', 4, 'work', [item(1)]),
          ticket('e', 5, 'done', [item(1)]),
          ticket('e', 6, 'done', [item(1, { evidence: [line('owner-check', 'fail')], state: 'failed' })]),
        ]),
      ],
      {
        stable: (projectId, t) => {
          asked.push(`${projectId} ${t.num}`)
          return lines[t.num] ?? null
        },
      },
    )
    expect(shape(groups).update).toEqual(['p e 01.1', 'p e 01.2'])
    expect(shape(groups).ready).toEqual(['p e 02.1', 'p e 03.1', 'p e 05.1'])
    // Each row of Ready to check and Update first carries its Ticket's line.
    const lineOf = (group: number, at: number) => {
      const row = groups[group]!.rows[at]!
      return row.kind === 'item' ? row.stable : undefined
    }
    expect(lineOf(1, 0)).toEqual(lines[1])
    expect(lineOf(0, 0)).toEqual(lines[2])
    expect(lineOf(0, 1)).toBeNull()
    // Only the groups Ready to check and Update first ask, once per Ticket: not a Ticket in work, not a failed item.
    expect(asked).toEqual(['p 1', 'p 2', 'p 3', 'p 5'])
    const failed = groups.find((group) => group.group === 'failed')!.rows[0]!
    expect(failed.kind === 'item' && failed.stable).toBeNull()
  })

  it('orders a group by Project (in the order of the list), Epic, Ticket number and item number', () => {
    const groups = queue([
      project('zeta', [ticket('b', 2, 'done', [item(3), item(1)]), ticket('a', 10, 'done', [item(1)]), ticket('a', 9, 'done', [item(2)])]),
      project('alpha', [ticket('a', 1, 'done', [item(1)])]),
    ])
    expect(shape(groups).ready).toEqual(['zeta a 09.2', 'zeta a 10.1', 'zeta b 02.1', 'zeta b 02.3', 'alpha a 01.1'])
  })

  it('a row carries its item with its Evidence lines, the Ticket\'s items that are not manual, and the Sent mark it is given', () => {
    const proof = item(2, { manual: false, state: 'verified', reason: null, evidence: [line('test-run', 'pass')] })
    const shot = item(1, { evidence: [line('screenshot', 'pass')], state: 'verified', reason: null, manual: true })
    const waiting = item(3, { evidence: [line('review', 'pass')], reason: 'review only' })
    const groups = queue([project('p', [ticket('e', 7, 'done', [shot, proof, waiting], { pr: 42 })])], {
      sent: (projectId, t, i) => (projectId === 'p' && t.num === 7 && i.index === 3 ? { verdict: 'pass', at: '2026-11-23T11:00:00.000Z', state: 'sent' } : null),
    })
    const row = groups[0]!.rows[0]!
    expect(row.kind).toBe('item')
    if (row.kind !== 'item') return
    expect(row.item).toEqual(waiting)
    expect(row.prepared).toEqual([proof])
    expect(row.sent).toEqual({ verdict: 'pass', at: '2026-11-23T11:00:00.000Z', state: 'sent' })
    expect(row.stable).toBeNull()
    expect(row.ticket).toMatchObject({ projectId: 'p', projectName: 'p', epic: 'e', num: 7, title: 'e ticket 7', state: 'done', pr: 42 })
  })

  it('reads a Ticket from an older worfy, without Evidence items, as having none', () => {
    const old = ticket('e', 1, 'done', [])
    delete old.evidence
    expect(queue([project('p', [old])]).flatMap((group) => group.rows)).toEqual([])
  })
})

// worfy-guided-acceptance ticket 03: whether what a Ticket made can be looked at now.
describe('canBeChecked', () => {
  const own = item(1, { check: '../checks/09-1.json' })
  const accept = (extra: Partial<Ticket> = {}, evidence = [own]): Ticket => ticket('e', 9, 'open', evidence, { blockedNums: [1, 2], ...extra })
  const built = [ticket('e', 1, 'done', []), ticket('e', 2, 'done', [])]
  const can = (each: Ticket, others = built): boolean => canBeChecked(each, [...others, each])

  it('a merged Ticket can; one done only in its branch cannot', () => {
    expect(can(ticket('e', 3, 'done', [own]))).toBe(true)
    expect(can(ticket('e', 3, 'done', [own], { fromBranch: 'e/03' }))).toBe(false)
  })

  it('a Ticket blocked on the owner can; one blocked on somebody else cannot', () => {
    expect(can(ticket('e', 3, 'blocked', [own], { waits: 'owner' }))).toBe(true)
    expect(can(ticket('e', 3, 'blocked', [own], { waits: 'team' }))).toBe(false)
  })

  it('an acceptance Ticket that is open can once its blockers are done and only checks of the owner are left', () => {
    expect(can(accept())).toBe(true)
    expect(can(accept({}, [own, item(2, { manual: false, checked: true })]))).toBe(true)
    expect(can(accept({}, [own, item(2, { manual: false })]))).toBe(false)
  })

  it('not while a blocker is open, is done only in its branch, is not there, or could not be read', () => {
    expect(can(accept(), [built[0]!, ticket('e', 2, 'work', [])])).toBe(false)
    expect(can(accept(), [built[0]!, ticket('e', 2, 'done', [], { fromBranch: 'e/02' })])).toBe(false)
    expect(can(accept(), [built[0]!])).toBe(false)
    // The same number in another Epic is another Ticket.
    expect(can(accept(), [built[0]!, ticket('f', 2, 'done', [])])).toBe(false)
    expect(can(accept({ blockedParsed: false, blockedNums: [] }))).toBe(false)
  })

  it('not while somebody works on it', () => {
    expect(can(accept({ state: 'work' }))).toBe(false)
    expect(can(accept({ state: 'work', fromBranch: 'e/09' }))).toBe(false)
  })

  it('leaves the groups as they are: an open acceptance Ticket stays in In work, with its recipe', () => {
    const recipe: AcceptanceRecipe = { state: 'cannot', title: 'A week of use', reason: 'time', why: 'Seven days' }
    const projects = [project('p', [...built, accept(), ticket('e', 3, 'done', [own]), ticket('e', 4, 'open', [own], { blockedNums: [9] })])]
    const without = queue(projects)
    const withRecipes = queue(projects, { recipe: () => recipe })
    expect(shape(withRecipes)).toEqual(shape(without))
    expect(shape(without)).toMatchObject({ ready: ['p e 03.1'], work: ['p e 04.1', 'p e 09.1'] })
    expect(without.flatMap((group) => group.rows).every((row) => !('recipe' in row))).toBe(true)
    // The one that waits for a Ticket says so in place of its recipe, which is not asked for.
    expect(withRecipes.flatMap((group) => group.rows).flatMap((row) => (row.kind === 'item' ? [[row.ticket.num, row.recipe]] : []))).toEqual([[3, recipe], [4, { state: 'later', why: 'Ticket 04 waits for other Tickets' }], [9, recipe]])
  })

  it('says why an item cannot be looked at now', () => {
    const why = (each: Ticket, others = built): string | null => whyNotChecked(each, [...others, each])
    expect(why(accept())).toBeNull()
    expect(why(accept({ state: 'work' }))).toBe('Ticket 09 is in work')
    expect(why(ticket('e', 3, 'blocked', [own], { waits: 'team' }))).toBe('Ticket 03 is not done yet')
    expect(why(accept(), [built[0]!])).toBe('Ticket 09 waits for other Tickets')
    expect(why(accept({}, [own, item(2, { manual: false })]))).toBe('Ticket 09 has an item of the agents that is not ticked yet')
  })

  it('asks for no recipe of an item without one, a failed one, or one whose decision is on its way', () => {
    const asked: string[] = []
    const items = [own, item(2), item(3, { check: '../checks/03-3.json', state: 'failed', evidence: [line('owner-check', 'fail')] }), item(4, { check: '../checks/03-4.json' }), item(5, { check: '../checks/03-5.json' })]
    queue([project('p', [ticket('e', 3, 'done', items)])], {
      recipe: (_projectId, _ticket, each) => void asked.push(String(each.index)) as undefined,
      sent: (_projectId, _ticket, each) => (each.index === 4 ? { verdict: 'pass', at: '2026-11-23T11:00:00.000Z', state: 'sent' } : each.index === 5 ? { verdict: 'pass', at: '2026-11-20T11:00:00.000Z', state: 'not-recorded' } : null),
    })
    expect(asked).toEqual(['1', '5'])
  })

  it('a screen of worfy waits for the Update that brings its change: the build that runs would show the old one; a text does not', () => {
    const shared = { state: 'ready' as const, file: 'f', commit: null, writtenFor: 'abcdef1', title: 't', look: [], prepared: [], notReal: null }
    const app: AcceptanceRecipe = { ...shared, place: 'app', open: { view: 'canvas' }, data: null }
    const text: AcceptanceRecipe = { ...shared, place: 'text', open: { from: 'epic' } }
    const out: AcceptanceStable = { state: 'out', text: 'Not in your Stable copy yet', update: null }
    const groups = queue([project('p', [ticket('e', 1, 'done', [own, item(2, { check: '../checks/01-2.json' })]), ticket('e', 2, 'done', [own])])], { recipe: (_projectId, _ticket, each) => (each.index === 1 ? app : text), stable: (_projectId, t) => (t.num === 1 ? out : null) })
    expect(shape(groups)).toMatchObject({ update: ['p e 01.1', 'p e 01.2'], ready: ['p e 02.1'] })
    const recipes = groups.flatMap((group) => group.rows).flatMap((row) => (row.kind === 'item' ? [[row.ticket.num, row.item.index, row.recipe]] : []))
    expect(recipes).toEqual([[2, 1, app], [1, 1, { state: 'later', why: 'your Stable copy does not have the change yet: update worfy first' }], [1, 2, text]])
  })

  it('a screen of worfy asks for the build in every group: of a Ticket that waits for the owner without a merge, and of one done long ago', () => {
    const app: AcceptanceRecipe = { state: 'ready', file: 'f', commit: null, writtenFor: 'abcdef1', title: 't', look: [], prepared: [], notReal: null, place: 'app', open: { view: 'canvas' }, data: null }
    const out: AcceptanceStable = { state: 'out', text: 'Not in your Stable copy yet', update: null }
    const later = { state: 'later', why: 'your Stable copy does not have the change yet: update worfy first' }
    const tickets = [ticket('e', 1, 'done', [own], { statusAt: '2026-10-01' }), ticket('e', 2, 'blocked', [own], { waits: 'owner' }), ticket('e', 3, 'open', [own])]
    const groups = queue([project('p', tickets)], { recipe: () => app, stable: () => out })
    expect(shape(groups)).toMatchObject({ older: ['p e 01.1'], work: ['p e 03.1'] })
    expect(groups.flatMap((group) => group.rows).flatMap((row) => (row.kind === 'item' ? [row.recipe] : []))).toEqual([later, later, later])
  })

  it('an item without a recipe says "later" too while its Ticket is not ready, and nothing once it is', () => {
    const bare = item(1)
    const rows = queue([project('p', [...built, ticket('e', 3, 'done', [bare]), ticket('e', 4, 'work', [bare])])], { recipe: () => undefined }).flatMap((group) => group.rows)
    expect(rows.flatMap((row) => (row.kind === 'item' ? [[row.ticket.num, row.recipe]] : []))).toEqual([[3, undefined], [4, { state: 'later', why: 'Ticket 04 is in work' }]])
  })
})
