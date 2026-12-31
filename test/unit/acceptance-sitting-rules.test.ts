// The pure side of a Sitting (worfy-guided-acceptance ticket 03, src/shared/acceptance/sitting.ts): the order of the checks
// worfy opens, and the words main and the window say of one.
import { describe, expect, it } from 'vitest'
import { afterSending, heldTexts, placeText, reasonText, refText, rowsWith, shownText } from '../../src/shared/acceptance/sitting'
import type { AcceptanceItemRow, AcceptanceReady, AcceptanceState } from '../../src/shared/ipc/acceptance'

const shared = { state: 'ready' as const, file: 'f', commit: null, writtenFor: 'abcdef1', title: 't', look: [], prepared: [], notReal: null }
const text = (open: Extract<AcceptanceReady, { place: 'text' }>['open'] = { from: 'spec', section: '## Decision' }): AcceptanceReady => ({ ...shared, place: 'text', open })
const pictures = (...files: string[]): AcceptanceReady => ({ ...shared, place: 'pictures', pictures: files.map((file) => ({ file, theme: 'light' })) })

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
  it('goes by Project as listed, by Epic, text before pictures, and the line that the owner accepted the Epic last', () => {
    const queue = state(
      row('beta', 'a', 1, 1, text()),
      row('alpha', 'b', 1, 2, pictures('b/evidence/x.png')),
      row('alpha', 'b', 1, 1, text(), '(manual) The owner accepted the Epic'),
      row('alpha', 'b', 9, 1, text()),
      row('alpha', 'b', 2, 1, text({ from: 'epic' })),
      row('alpha', 'a', 3, 1, text()),
      row('alpha', 'a', 4, 1, { state: 'cannot', title: null, reason: 'time', why: 'x' }),
      row('alpha', 'a', 5, 1, undefined),
    )
    expect(names(rowsWith(queue, 'ready', ['alpha', 'beta']))).toEqual(['alpha a 3.1', 'alpha b 9.1', 'alpha b 1.2', 'alpha b 1.1', 'alpha b 2.1', 'beta a 1.1'])
    expect(names(rowsWith(queue, 'cannot', ['alpha', 'beta']))).toEqual(['alpha a 4.1'])
    expect(rowsWith(null, 'ready', [])).toEqual([])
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
  })

  it('names why a check needs more than a screen', () => {
    expect([reasonText('machine', 'windows'), reasonText('machine', 'mac'), reasonText('machine', undefined)]).toEqual(['Needs the PC', 'Needs the Mac', 'Needs another machine'])
    expect([reasonText('account', undefined), reasonText('time', undefined), reasonText('system', 'mac'), reasonText('live', undefined)]).toEqual(['Needs your sign-in', 'Needs a week', 'Needs macOS itself', 'Needs a real Session'])
  })

  it('says what the answers do once they are sent, and what is held', () => {
    expect(afterSending(4, 1, 1)).toBe('4 checks are closed, 1 rework Ticket is made from your words, 1 check stays in the list')
    expect(afterSending(1, 2, 0)).toBe('1 check is closed, 2 rework Tickets are made from your words')
    expect(afterSending(0, 0, 3)).toBe('3 checks stay in the list')
    const held = [{ projectId: 'a', projectName: 'Shop' }, { projectId: 'b', projectName: 'Notes' }, { projectId: 'a', projectName: 'Shop' }]
    expect(heldTexts(held)).toEqual(['2 answers of Shop go when Autopilot stops', '1 answer of Notes goes when Autopilot stops'])
  })
})
