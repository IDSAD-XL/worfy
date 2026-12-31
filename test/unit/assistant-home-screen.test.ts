// The names on the Assistant's screen and on a click there (src/main/assistant/home/screen.ts, ids.ts; worfy-assistant-home
// ticket 03): the home sends no raw id of an item, the other Machine finds each of its own again, and a click it makes names
// at the home what the home has. Which worfy to update is by the versions of both (forward.ts). The whole way between two
// Machines is in test/contract/assistant-home-view.test.ts.
import { describe, expect, it } from 'vitest'
import { accessOfMachine, shownAccess } from '../../src/main/assistant/home/access'
import { olderOf } from '../../src/main/assistant/home/forward'
import { digestOf, idOn, journalIdWith, outward, turn, type Names } from '../../src/main/assistant/home/ids'
import { turnInput, turnScreen, withoutPaths } from '../../src/main/assistant/home/screen'
import type { WindowItem } from '../../src/shared/assistant/window'
import { HOME_OPS, homeScreenSchema, type HomeScreen } from '../../src/shared/ipc/assistant-home-view'
import { ms } from '../time-scale'

const [MAC, PC] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
/** Both Machines have a Project of this id. */
const SAME = 'shop-0a1b2c3d'
const T = 1_700_000_000_000
const [ON_MAC, ON_PC] = [`${SAME}|message|a text of Slack|message|${T}`, `${SAME}|session|sess-1|question|${T}`]
/** The PC's item as the home has it, and the home's as the PC has it. */
const [FAR, NEAR] = [idOn(PC, digestOf(ON_PC)), idOn(MAC, digestOf(ON_MAC))]

/** As the two Machines name what crosses: the home out and in, the PC out and in. */
const home = { out: outward(MAC), in: turn({ from: PC, to: MAC, items: [{ id: ON_MAC, revision: 'r' }] }) }
const pc = { out: outward(PC), in: turn({ from: MAC, to: PC, items: [{ id: ON_PC, revision: 'r' }] }) }
const cross = <T>(value: T, run: (value: T, names: Names) => T, from: Names, to: Names): T => run(JSON.parse(JSON.stringify(run(value, from))) as T, to)

const item = (id: string, projectId: string): WindowItem => ({
  id,
  title: 'A line',
  why: null,
  source: 'session',
  sourceLabel: 'Session',
  subject: { kind: 'session', id: 'sess-1', label: 'one' },
  kind: 'question',
  projectId,
  projectName: 'shop',
  duty: { id: `rule:${projectId}/land`, title: 'After a land' },
  urgent: false,
  state: 'new',
  startedAt: T,
  lastAt: T,
  outside: null,
  proposalId: null,
  prepare: { projectId, projectName: 'shop', text: 'go', by: 'worfy' },
  open: { kind: 'project', projectId },
  rating: null,
})
const row = (id: string, itemId: string): HomeScreen['journal'][number] => ({ id, at: T, by: 'worfy', text: 'woke', outcome: 'done', cause: { itemId, text: 'A line', open: true }, duty: null, rating: null })
const line = (itemId: string): string => `${T}|wake-orchestrator|main|${itemId}`

const screen = (): HomeScreen => ({
  on: true,
  projects: 2,
  items: [item(ON_MAC, SAME), item(FAR, idOn(PC, SAME))],
  snoozed: [item(FAR, idOn(PC, SAME))],
  hidden: [{ item: item(ON_MAC, SAME), rule: { id: 'r-1', text: 'none of these' } }],
  proposals: [{ id: 'p-1', title: 'Do', why: 'so', prepare: { projectId: SAME, projectName: 'shop', text: 'go', by: 'assistant' }, change: null, createdAt: T, rating: null }],
  journal: [row(line(ON_MAC), ON_MAC), row(line(FAR), FAR), row(line('proposal:p-1'), 'proposal:p-1')],
  summary: { since: T, came: 2, done: 0, stopped: 0, waiting: 2, projects: [{ projectId: SAME, name: 'shop', came: 1, waiting: 1, urgent: 0 }, { projectId: null, name: 'This machine', came: 0, waiting: 0, urgent: 0 }], first: [ON_MAC, FAR], text: { shown: null, writing: false, problem: null, rating: null } },
  usage: { today: 0, week: 0, fiveHour: null, sevenDay: null, estimate: true },
  workHours: true,
})

// worfy-mobile ticket 07: what a phone reads of a failure names no folder of the computer, and with it the person.
describe('an error for a phone', () => {
  it.each([
    ["EACCES: permission denied, open '/Users/user/Library/Application Support/worfy/window.json'", 'EACCES: permission denied, open [path]'],
    ["ENOENT: no such file or directory, rename '/Users/user/Ann's notes/a.json' -> '/Users/user/b.json'", 'ENOENT: no such file or directory, rename [path]'],
    ["EPERM: operation not permitted, open 'C:\\Users\\user\\App Data\\worfy\\window.json'", 'EPERM: operation not permitted, open [path]'],
    ['"\\\\files\\ann\\notes.json" cannot be read', '[path] cannot be read'],
    ['Could not read /Users/user/Application Support/home.json: it is broken', 'Could not read [path]: it is broken'],
    ['Looked in ~/work/shop, then in D:/work/shop\nand gave up', 'Looked in [path], then in [path]\nand gave up'],
    ['See file:///Users/user/a.html', 'See [path]'],
    ['(/private/tmp/x.sock) is taken', '([path]'],
  ])('%s', (said, heard) => {
    expect(withoutPaths(said)).toBe(heard)
  })

  it.each(['Answer this on Mac', 'https://files.example.com/a/b: 404', 'Pick yes/no/later, or /clear', 'src/main/index.ts:12 and ../shared/a.ts', 'The Assistant is moving to PC. Last try: Update worfy on PC'])('%s: stays', (said) => {
    expect(withoutPaths(said)).toBe(said)
  })

  it('a very long one costs a pass over it', () => {
    const started = performance.now()
    withoutPaths(`'/a/${'/b '.repeat(50_000)}`)
    withoutPaths('/a/b: '.repeat(30_000))
    withoutPaths("'/a/b ".repeat(5_000))
    expect(performance.now() - started).toBeLessThan(ms(2_000))
  })
})

describe('the access of the other Machine', () => {
  it.each([
    ['full', 'all', { online: true, sharing: 'yes', readOnly: false }],
    ['read-only', 'read', { online: true, sharing: 'yes', readOnly: true }],
    ['off', 'off', { online: true, sharing: 'no', readOnly: false }],
    // It has not said it yet: what goes there by itself waits, and a click asks.
    ['unknown', 'all', { online: true, sharing: 'unknown', readOnly: false }],
    // As it last said.
    ['offline', 'read', { online: false, sharing: 'yes', readOnly: true }],
    ['offline', 'off', { online: false, sharing: 'no', readOnly: false }],
    ['offline', 'all', undefined],
  ] as const)('%s, and the section shows %s', (access, shown, machine) => {
    expect([accessOfMachine(machine), shownAccess(machine)]).toEqual([access, shown])
  })
})

describe('the names on the screen', () => {
  it('each Machine finds its own items and Projects again, one under the same id on both stays two, and no text of a source goes in an id', () => {
    const sent = turnScreen(screen(), home.out)
    expect(JSON.stringify(sent)).not.toContain('a text of Slack')
    expect(() => homeScreenSchema.parse(sent)).not.toThrow()
    const seen = cross(screen(), turnScreen, home.out, pc.in)
    const [near, own] = [idOn(MAC, SAME), SAME]
    expect(seen.items.map((each) => [each.id, each.projectId, each.prepare?.projectId, each.open, each.duty?.id])).toEqual([
      [NEAR, near, near, { kind: 'project', projectId: near }, `rule:${near}/land`],
      [ON_PC, own, own, { kind: 'project', projectId: own }, `rule:${own}/land`],
    ])
    expect([seen.snoozed.map((each) => each.id), seen.hidden.map((each) => each.item.id), seen.summary.first]).toEqual([[ON_PC], [NEAR], [NEAR, ON_PC]])
    expect([seen.proposals[0]!.prepare!.projectId, seen.summary.projects.map((project) => project.projectId)]).toEqual([near, [near, null]])
    expect(seen.journal.map((each) => [each.id, each.cause.itemId])).toEqual([[line(NEAR), NEAR], [line(ON_PC), ON_PC], [line('proposal:p-1'), 'proposal:p-1']])
  })

  it('the id the Assistant names a task by is the same on both, and so is what is told of one that is gone (worfy-live-blocks 08)', () => {
    const [ref, past] = ['item-0123456789abcdef', [{ ref: 'item-fedcba9876543210', title: 'A line' }]]
    const from = screen()
    const seen = homeScreenSchema.parse(cross({ ...from, items: from.items.map((each) => ({ ...each, ref })), past }, turnScreen, home.out, pc.in))
    expect(seen.items.map((each) => each.ref)).toEqual([ref, ref])
    expect(seen.past).toEqual(past)
  })

  it('an item of the other Machine that is gone there leaves the lists; its line of the journal stays', () => {
    const without = turn({ from: MAC, to: PC, items: [] })
    const seen = cross(screen(), turnScreen, home.out, without)
    expect([seen.items.map((each) => each.id), seen.snoozed, seen.summary.first]).toEqual([[NEAR], [], [NEAR]])
    expect(seen.journal.map((each) => each.cause.itemId)).toEqual([NEAR, FAR, 'proposal:p-1'])
  })
})

describe('the names in a click', () => {
  const clicks = (own: string, far: string, ownProject: string, farProject: string): Record<(typeof HOME_OPS)[number], unknown[]> => ({
    item: [own, far].map((itemId) => ({ itemId, op: 'dismiss' })),
    snooze: [own, far].map((itemId) => ({ itemId, choice: 'hour' })),
    rate: [own, far].flatMap((id) => [{ target: { kind: 'item', id }, rating: 'like' }, { target: { kind: 'journal', id: line(id) }, rating: 'like' }]).concat({ target: { kind: 'message', id: 'm-1' }, rating: 'like' }),
    forgetRule: [{ ruleId: 'r-1' }],
    dismissProposal: [{ proposalId: 'p-1' }],
    start: [{ projectId: ownProject, text: 'go', itemId: own, proposalId: null }, { projectId: farProject, text: 'go', itemId: far, proposalId: null }, { projectId: farProject, text: 'go', itemId: null, proposalId: 'p-1' }],
    send: [{ text: own }],
    newChat: [undefined],
    stop: [{ messageId: 'm-1' }],
    unsend: [{ messageId: 'm-1' }],
    shown: [{ itemIds: [own, far] }],
    cardClosed: [{ items: [{ id: own, events: 2 }, { id: far }] }],
    apply: [{ proposalId: 'p-1' }],
    undo: [{ proposalId: 'p-1' }],
    summary: [{ op: 'open' }],
  })

  it('every operation of the PC names at the home what the home has', () => {
    const [made, wanted] = [clicks(ON_PC, NEAR, SAME, idOn(MAC, SAME)), clicks(FAR, ON_MAC, idOn(PC, SAME), SAME)]
    for (const op of HOME_OPS) {
      const came = made[op].map((input) => (input === undefined ? input : cross<unknown>(input, (value, names) => turnInput(op, value, names), pc.out, home.in)))
      // What the user wrote is a text, not a name.
      expect(came, op).toEqual(op === 'send' ? made.send : wanted[op])
    }
  })

  it('an item the home has no more keeps the name that came, and what is no input of the channel stays for its schema', () => {
    const gone = idOn(MAC, 'f'.repeat(24))
    expect(turnInput('item', { itemId: gone, op: 'dismiss' }, home.in)).toEqual({ itemId: gone, op: 'dismiss' })
    for (const op of HOME_OPS) for (const input of [null, 7, 'text', { itemId: 7, itemIds: 'x', items: {}, target: 3, projectId: [] }]) expect(turnInput(op, input, home.in), op).toEqual(input)
  })

  it('a line of the journal with a very long id costs a pass over it', () => {
    const started = performance.now()
    for (const id of ['|'.repeat(200_000), `${'1'.repeat(200_000)}|`, `1|${'main|'.repeat(50_000)}`]) journalIdWith(id, (each) => each)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

it.each([
  ['0.4.0+a', '0.5.0+b', ['Mac']],
  ['0.10.0+a', '0.9.3+b', ['PC']],
  ['1.0.0', '0.99.99', ['PC']],
  ['0.4.0+a', '0.4.0+b', ['Mac', 'PC']],
  [undefined, '0.4.0', ['Mac', 'PC']],
  ['dev', '0.4.0', ['Mac', 'PC']],
])('the older worfy of %s and %s', (there, here, older) => {
  expect(olderOf({ name: 'Mac', build: there }, { name: 'PC', build: here })).toEqual(older)
})
