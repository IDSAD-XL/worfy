// The pure side of a Sitting (worfy-guided-acceptance ticket 03, src/shared/acceptance/sitting.ts): the order of the checks
// worfy opens, and the words main and the window say of one.
import { describe, expect, it } from 'vitest'
import { CHECK_CHANGED, CHECK_DECIDED, CHECK_GONE, afterSending, changedRowOf, heldTexts, openOthers, openOthersText, placeGone, placeText, problemOf, reasonText, refText, rowOf, rowsWith, shownText, twinsOf, whyStays } from '../../src/shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceReady, AcceptanceState, SittingCheck } from '../../src/shared/ipc/acceptance'

const shared = { state: 'ready' as const, file: 'f', commit: null, writtenFor: 'abcdef1', title: 't', look: [], prepared: [], notReal: null }
const text = (open: Extract<AcceptanceReady, { place: 'text' }>['open'] = { from: 'spec', section: '## Decision' }): AcceptanceReady => ({ ...shared, place: 'text', open })
const pictures = (...files: string[]): AcceptanceReady => ({ ...shared, place: 'pictures', pictures: files.map((file) => ({ file, theme: 'light' })) })
const app = (data: string | null): AcceptanceReady => ({ ...shared, place: 'app', open: { view: 'canvas' }, data })

const row = (projectId: string, epic: string, num: number, item: number, recipe: AcceptanceItemRow['recipe'], words = '(manual) x'): AcceptanceItemRow => ({
  kind: 'item',
  ticket: { projectId, projectName: projectId, epic, num, title: 't', state: 'done', pr: null, blockedReason: null },
  item: { index: item, text: words, checked: false, manual: true, needs: null, evidence: [], errors: [], line: 1, state: 'not-verified', reason: null },
  prepared: [],
  sent: null,
  stable: null,
  ...(recipe === undefined ? {} : { recipe }),
})
const state = (...rows: AcceptanceItemRow[]): AcceptanceState => ({ groups: [{ group: 'ready', rows: rows.slice(0, 2) }, { group: 'work', rows: rows.slice(2) }] })
const names = (rows: readonly AcceptanceItemRow[]): string[] => rows.map(({ ticket, item }) => `${ticket.projectId} ${ticket.epic} ${ticket.num}.${item.index}`)

describe('the order of a Sitting', () => {
  it('goes by Project as listed, by Epic, text before pictures before screens, and the line that the owner accepted the Epic last', () => {
    const queue = state(
      row('beta', 'a', 1, 1, text()),
      row('alpha', 'b', 1, 3, app(null)),
      row('alpha', 'b', 1, 2, pictures('b/evidence/x.png')),
      row('alpha', 'b', 1, 1, text(), '(manual) The owner accepted the Epic'),
      row('alpha', 'b', 9, 1, text()),
      row('alpha', 'b', 2, 1, text({ from: 'epic' })),
      row('alpha', 'a', 3, 1, text()),
      row('alpha', 'a', 4, 1, { state: 'cannot', title: null, reason: 'time', why: 'x' }),
      row('alpha', 'a', 5, 1, undefined),
    )
    expect(names(rowsWith(queue, 'ready', ['alpha', 'beta']))).toEqual(['alpha a 3.1', 'alpha b 9.1', 'alpha b 1.2', 'alpha b 1.3', 'alpha b 2.1', 'alpha b 1.1', 'beta a 1.1'])
    expect(names(rowsWith(queue, 'cannot', ['alpha', 'beta']))).toEqual(['alpha a 4.1'])
    expect(rowsWith(null, 'ready', [])).toEqual([])
  })
})

const WHOLE = '(manual) The owner accepted the Epic'
const check = (num: number, item: number, words: string, answer: SittingCheck['answer'] = null, over: Partial<SittingCheck> = {}): SittingCheck => ({ id: `${num}.${item} ${words}`, projectId: 'p', projectName: 'p', epic: 'e', num, item, text: words, answer, words: '', step: null, shown: '', commit: null, problem: null, ...over })

describe('which item a check is', () => {
  const rows = [row('p', 'e', 1, 1, text(), 'new'), row('p', 'e', 1, 2, text(), 'first'), row('p', 'e', 1, 3, text(), 'twice'), row('p', 'e', 1, 4, text(), 'twice'), row('p', 'f', 1, 1, text(), 'gone')]

  it('is the one with its text wherever it stands now, and of two with one text the one at its number', () => {
    expect(rowOf(rows, check(1, 1, 'first'))).toBe(rows[1])
    expect(rowOf(rows, check(1, 4, 'twice'))).toBe(rows[3])
    // The same words in another Ticket or Epic are another item.
    expect(rowOf(rows, check(2, 1, 'first'))).toBeUndefined()
    expect(rowOf(rows, check(1, 1, 'gone'))).toBeUndefined()
  })

  it('of two with one text is neither once one of them has another number, or is there no more', () => {
    const second = check(1, 4, 'twice', 'yes', { twins: [3, 4] })
    expect(rowOf(rows, second)).toBe(rows[3])
    expect([twinsOf(rows, second), twinsOf(rows, check(1, 1, 'new'))]).toEqual([[3, 4], undefined])
    // It had the number 3 when the other had 2: both moved, and the other one has 3 now.
    expect(rowOf(rows, { ...second, item: 3, twins: [2, 3] })).toBeUndefined()
    expect(rowOf(rows.slice(0, 3), { ...second, item: 3 })).toBeUndefined()
    expect(rowOf(rows, check(1, 9, 'twice'))).toBeUndefined()
    const changed = whyStays(state(...rows), { checks: [], held: [] }, { ...second, item: 9, twins: [8, 9] })
    expect(changed).toBe(CHECK_CHANGED)
    // Nor is the one at its number offered as the check with other words: the words are the same.
    expect(changedRowOf(rows, { ...second, item: 3, twins: [2, 3] }, [])).toBeUndefined()
  })

  it('with other words at its number has changed, unless they are the item of another check that moved there', () => {
    const old = check(1, 1, 'old')
    expect(changedRowOf(rows, old, [old])).toBe(rows[0])
    const moved = check(1, 1, 'old')
    expect(changedRowOf(rows, { ...moved, item: 2 }, [moved, check(1, 1, 'first')])).toBeUndefined()
    expect(changedRowOf(rows, check(1, 9, 'old'), [])).toBeUndefined()
  })
})

describe('the Epic as a whole', () => {
  const whole = row('p', 'e', 9, 1, text({ from: 'epic' }), WHOLE)
  const others = [row('p', 'e', 1, 1, text(), 'first'), row('p', 'e', 1, 2, undefined, 'second'), row('p', 'f', 1, 1, text(), 'elsewhere')]
  const queue = state(whole, ...others)

  it('waits for every other check of its Epic that has neither a Yes here nor a Pass on its way', () => {
    expect(names(openOthers([whole, ...others], whole))).toEqual(['p e 1.1', 'p e 1.2'])
    const pass = (verdict: 'pass' | 'fail'): AcceptanceItemRow => ({ ...others[1]!, sent: { verdict, at: '2026-12-31T08:00:00.000Z', state: 'sent' } })
    expect(names(openOthers([whole, others[0]!, pass('pass')], whole))).toEqual(['p e 1.1'])
    expect(names(openOthers([whole, others[0]!, pass('fail')], whole, [check(1, 1, 'first')]))).toEqual(['p e 1.2'])
    // Another line of this kind keeps nothing open; a place that shows the Epic does, but only for the line.
    const second = row('p', 'e', 8, 1, text({ from: 'epic' }), WHOLE)
    const place = row('p', 'e', 7, 1, text({ from: 'epic' }), 'look at the Epic')
    expect(openOthers([whole, second], whole)).toEqual([])
    expect(names(openOthers([whole, place], whole))).toEqual(['p e 7.1'])
    expect(openOthers([whole, place], place)).toEqual([])
    expect([openOthersText(1), openOthersText(3)]).toEqual(['1 other check of this Epic is still open', '3 other checks of this Epic are still open'])
  })

  it('says why an answer would stay: the Epic is open, the item changed or is gone', () => {
    const yes = check(9, 1, WHOLE, 'yes')
    const first = check(1, 1, 'first', 'yes')
    expect(whyStays(queue, { checks: [first, yes], held: [] }, yes)).toBe('1 other check of this Epic is still open')
    expect(whyStays(queue, { checks: [first, yes], held: [check(1, 2, 'second', 'yes')] }, yes)).toBeNull()
    expect(whyStays(queue, { checks: [first, { ...yes, answer: 'wrong' }], held: [] }, { ...yes, answer: 'wrong' })).toBeNull()
    expect(whyStays(queue, { checks: [], held: [] }, check(1, 1, 'other words', 'yes'))).toBe(CHECK_CHANGED)
    expect(whyStays(queue, { checks: [], held: [] }, check(5, 1, 'x', 'wrong'))).toBe(CHECK_GONE)
    // Passed or failed in the panes meanwhile: that decision counts.
    const decided = (over: Partial<AcceptanceItemRow>): AcceptanceState => state({ ...others[0]!, ...over })
    expect(whyStays(decided({ sent: { verdict: 'fail', at: '2026-12-31T08:00:00.000Z', state: 'sent' } }), { checks: [], held: [] }, first)).toBe(CHECK_DECIDED)
    expect(whyStays(decided({ item: { ...others[0]!.item, state: 'failed' } }), { checks: [], held: [] }, first)).toBe(CHECK_DECIDED)
    // Not answered, not known, or not read now: nothing to say.
    expect(whyStays(queue, { checks: [], held: [] }, check(5, 1, 'x', 'skip'))).toBeNull()
    expect(whyStays(null, { checks: [], held: [] }, check(5, 1, 'x', 'yes'))).toBeNull()
    expect(whyStays({ ...queue, unread: [{ projectId: 'p', projectName: 'p', reason: 'r' }] }, { checks: [], held: [] }, check(5, 1, 'x', 'yes'))).toBeNull()
  })

  it('a fault of a place is said only until the place opens again', () => {
    const [broken, ready] = [row('p', 'e', 1, 1, { state: 'broken', title: null, file: 'f', step: 's', error: 'gone' }), others[0]!]
    const kept = check(1, 1, 'first', 'yes', { problem: placeGone('gone') })
    expect([problemOf(kept, broken), problemOf(kept, ready)]).toEqual(['Its place does not open any more: gone', null])
    expect([problemOf({ ...kept, answer: 'broken', problem: 'gone' }, broken), problemOf({ ...kept, answer: 'broken', problem: 'gone' }, ready)]).toEqual(['gone', null])
    expect(problemOf({ ...kept, problem: 'the Session is closed' }, ready)).toBe('the Session is closed')
  })
})

describe('the words of a check', () => {
  it('says what was shown, with nothing that parts the fields of an Evidence line', () => {
    expect(shownText(text())).toBe('spec.md, "Decision"')
    expect(shownText(text({ from: 'ticket', ticket: 5, section: '### What to build' }))).toBe('Ticket 05, "What to build"')
    expect(shownText(text({ from: 'adr', adr: 127, section: '# Rules' }))).toBe('ADR-0127, "Rules"')
    expect(shownText(text({ from: 'epic' }))).toBe('the other checks of the Epic')
    expect(shownText(pictures('e/evidence/a.png', 'e/evidence/deep/b.png'))).toBe('a.png, b.png')
    expect(refText({ projectId: 'p', epic: 'shop', num: 3, item: 2 })).toBe('shop 03 · 2')
  })

  it('names the place in the list', () => {
    expect([placeText(text()), placeText(text({ from: 'epic' })), placeText(pictures('a')), placeText(pictures('a', 'b'))]).toEqual(['Text to read', 'The whole Epic', 'A picture', '2 pictures'])
    expect([placeText(app('data/long-talk')), shownText(app('data/long-talk')), shownText(app(null))]).toEqual(['A screen of worfy', 'long-talk', 'an empty Project'])
  })

  it('names why a check needs more than a screen', () => {
    expect([reasonText('machine', 'windows'), reasonText('machine', 'mac'), reasonText('machine', undefined)]).toEqual(['Needs the PC', 'Needs the Mac', 'Needs another machine'])
    expect([reasonText('machine', 'mac', 'mac'), reasonText('machine', 'windows', 'mac'), reasonText('system', 'mac', 'mac')], 'the machine the person sits at is not what is missing').toEqual(['Needs another machine', 'Needs the PC', 'Needs macOS itself'])
    expect([reasonText('account', undefined), reasonText('time', undefined), reasonText('system', 'mac'), reasonText('live', undefined)]).toEqual(['Needs your sign-in', 'Needs time', 'Needs macOS itself', 'Needs a real Session'])
  })

  it('says what the answers do once they are sent, and what is held', () => {
    expect(afterSending(4, 1, 1)).toBe('4 checks are closed, 1 rework Ticket is made from your words, 1 check stays in the list')
    expect(afterSending(1, 2, 0)).toBe('1 check is closed, 2 rework Tickets are made from your words')
    expect(afterSending(0, 0, 3)).toBe('3 checks stay in the list')
    const held = [{ projectId: 'a', projectName: 'Shop' }, { projectId: 'b', projectName: 'Notes' }, { projectId: 'a', projectName: 'Shop' }]
    expect(heldTexts(held)).toEqual(['2 answers of Shop go when Autopilot stops', '1 answer of Notes goes when Autopilot stops'])
  })
})
