// What waits for the person over all computers (src/data/queue.ts): every kind of Ask has its row and its page, the order holds
// over two computers, and going through them one after another never moves the one that is being read.
import { describe, expect, it } from 'vitest'
import { ASK_KINDS, ASK_VERB_OF, type Ask, type AskKind } from '../../src/shared/asks/asks'
import type { HomeAsk, HomeProjectShown } from '../../src/shared/home/read'
import type { ComputerHome } from '../src/data/home'
import { needIn, withReplies } from '../src/data/need-words'
import { askPlace, keyOf, PAGES, type Replies, waitsOn } from '../src/data/needs'
import { chatsPage, rowLabel, standsOf, waitWords } from '../src/data/projects'
import { queueOf, quietWords, roundOf, standing } from '../src/data/queue'
import type { ComputerView } from '../src/link/computers'

const computer = (id: string, name: string, over: Partial<ComputerView> = {}): ComputerView => ({ id, name, state: 'on', slow: false, justLost: false, why: '', access: 'all', sleeping: false, lastSeen: 1, address: '', build: '1', nearby: false, epoch: 1, ...over })
const project = (name: string, asks: HomeAsk[], over: Partial<HomeProjectShown> = {}): HomeProjectShown => ({ id: name, name, path: `/home/user/${name}`, paused: false, at: 5, asks, asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: asks.length }, run: null, orchestrator: null, live: [], finished: [], results: [], next: [], ...over })
const home = (...projects: HomeProjectShown[]): ComputerHome => ({ projects, fresh: true, at: null, problem: '' })
const STUDIO = computer('s', 'Studio Mac')
const ATTIC = computer('a', 'Attic PC')

/** What each kind leads to, as src/shared/asks/asks.ts makes it. */
const TARGETS: Readonly<Record<AskKind, Ask['target']>> = {
  'session-question': { kind: 'session', sessionId: 'live-1', requestId: 'r1' },
  permission: { kind: 'session', sessionId: 'live-1', requestId: 'r1' },
  'run-cut-off': { kind: 'run', runId: 'run-1', epic: 'returns' },
  'run-failed': { kind: 'run', runId: 'run-1', epic: 'returns' },
  'session-error': { kind: 'session', sessionId: 'live-1' },
  'session-cut-off': { kind: 'session', sessionId: 'live-1' },
  'side-effects': { kind: 'ticket', epic: 'returns', num: 19 },
  'schedule-paused': { kind: 'view', view: 'schedules', scheduleId: 'night' },
  ticket: { kind: 'ticket', epic: 'returns', num: 19 },
  'product-session': { kind: 'session', sessionId: 'live-1' },
  'pull-requests': { kind: 'view', view: 'pull-requests' },
  'schedule-accept': { kind: 'view', view: 'schedules', scheduleId: 'night' },
  checks: { kind: 'view', view: 'acceptance' },
}
const ask = (kind: AskKind, id: string, over: Partial<Ask> = {}): HomeAsk => ({ known: true, id, verb: ASK_VERB_OF[kind], kind, title: `The ${kind}`, text: 'Which plan?', since: 3, target: TARGETS[kind], answerHere: true, sent: null, ...over })
const STRANGE: HomeAsk = { known: false, id: 'x', title: 'Signs the build', text: 'Of a newer worfy', since: 4 }

describe('every kind of Ask', () => {
  // `counts` tells of the three that are looked at on the computer: main sends no such Ask (src/main/home/project.ts).
  const ROWS: Partial<Record<AskKind, [counts: { review: number; accept: number }, word: string]>> = {
    'pull-requests': [{ review: 3, accept: 0 }, '3 to review'],
    'schedule-accept': [{ review: 1, accept: 0 }, '1 to review'],
    checks: [{ review: 0, accept: 2 }, '2 to accept'],
  }
  it.each(ASK_KINDS)('%s has a row, and a page or the words where it is', (kind) => {
    const counted = ROWS[kind]
    if (counted !== undefined) {
      const [counts, word] = counted
      expect(PAGES[kind]).toBe('row')
      const { rows, there } = queueOf(new Map([['s', home(project('kite', [], { counts: { ...counts, waits: 1 } }))]]), [STUDIO])
      expect([rows, there.map((row) => [row.title, row.word, row.line, row.ask])]).toEqual([[], [['kite', word, 'Open on the computer', null]]])
      return
    }
    const one = ask(kind, 'a1')
    const shop = project('kite', [one])
    const { rows, there } = queueOf(new Map([['s', home(shop)]]), [STUDIO])
    expect([rows.length, there]).toEqual([1, []])
    expect(rows[0]).toMatchObject({ title: `The ${kind}`, line: 'Which plan?', computer: 's', project: 'kite', ask: 'a1', open: true })
    expect(rows[0]!.word).toMatch(/^[A-Z].*, kite$/)
    const waits = { answer: 'request', ticket: 'ticket', resume: 'resume', chat: 'poll', computer: 'other' } as const
    expect(PAGES[kind]).not.toBe('row')
    expect(needIn(shop, 'a1')?.waits.kind).toBe(waits[PAGES[kind] as keyof typeof waits])
  })

  it('a question of a Session without a request is a poll, and one of a newer worfy is opened on the computer', () => {
    expect(waitsOn(ask('session-question', 'p', { target: { kind: 'session', sessionId: 'live-1' } }))).toEqual({ kind: 'poll' })
    expect(waitsOn(STRANGE)).toEqual({ kind: 'other' })
    expect(queueOf(new Map([['s', home(project('kite', [STRANGE]))]]), [STUDIO]).rows).toMatchObject([{ title: 'Signs the build', word: 'Waits for you, kite', line: 'Of a newer worfy' }])
  })
})

describe('what waits over two computers', () => {
  const homes = new Map([
    ['s', home(project('returns-shop', [ask('permission', 'new', { since: 90 }), ask('ticket', 'old', { since: 10 }), ask('run-failed', 'nobody-knows', { since: null })]), project('lantern', [ask('ticket', 'sent', { since: 1, sent: { at: 5, state: 'sent' } })], { counts: { review: 2, accept: 1, waits: 2 }, asksMore: 3 }))],
    ['a', home(project('returns-shop', [ask('ticket', 'middle', { since: 50 }), ask('ticket', 'again', { since: 60, sent: { at: 5, state: 'not-recorded' } })]))],
  ])

  it('stands in one order, the one that waits longest first; what is sent already stands last, and the computers have their names', () => {
    const { rows, there, waits } = queueOf(homes, [STUDIO, ATTIC])
    expect(rows.map(({ ask: id, word, open }) => [id, word, open])).toEqual([
      ['old', 'Question, returns-shop on Studio Mac', true],
      ['middle', 'Question, returns-shop on Attic PC', true],
      ['again', 'Sent, not recorded yet, returns-shop on Attic PC', true],
      ['new', 'Permission, returns-shop on Studio Mac', true],
      ['nobody-knows', 'Stopped, returns-shop on Studio Mac', true],
      ['sent', 'Sent, lantern on Studio Mac', false],
    ])
    expect(rows.map(({ tone }) => tone)).toEqual(['waits', 'waits', 'waits', 'waits', 'stopped', 'quiet'])
    expect(there.map(({ title, word, count }) => [title, word, count])).toEqual([
      ['lantern on Studio Mac', '3 more to answer', 3],
      ['lantern on Studio Mac', '2 to review', 2],
      ['lantern on Studio Mac', '1 to accept', 1],
    ])
    // The number of the tab is that of worfy.
    expect(waits).toBe(3 + 2 + 2)
    expect(new Set([...rows, ...there].map(({ key }) => key)).size).toBe(9)
  })

  it('a computer that is away counts with its last list, and its rows say so', () => {
    const { rows, waits } = queueOf(homes, [STUDIO, { ...ATTIC, state: 'away' }])
    expect(waits).toBe(7)
    expect(rows[1]).toMatchObject({ word: 'Question, returns-shop, Attic PC is not connected', pale: true })
    expect(rows[0]).toMatchObject({ pale: false })
    const old = new Map(homes).set('a', { ...homes.get('a')!, fresh: false, problem: 'Attic PC does not give its list' })
    expect(queueOf(old, [STUDIO, ATTIC]).rows[1]).toMatchObject({ word: 'Question, returns-shop, an old list of Attic PC', pale: true })
  })

  it('one that was answered on this phone says so on its row, and waits no more', () => {
    const [shop] = homes.get('s')!.projects!
    const replies = new Map([
      [keyOf({ computer: 's', session: 'live-1', request: 'r1' }), { state: 'sent', words: 'Allow' }],
      [keyOf(askPlace('s', 'returns-shop', shop!.asks[1]!)), { state: 'failed', words: 'Yes', problem: 'Not sent' }],
    ]) as Replies
    const { rows } = queueOf(homes, [STUDIO, ATTIC], replies)
    expect(rows.map(({ ask: id, word, open }) => [id, word.split(', ')[0], open]).filter(([id]) => id === 'new' || id === 'old')).toEqual([['old', 'Not sent', true], ['new', 'Answered', false]])
    // And so does the page of its Project.
    expect(withReplies(chatsPage(shop!, null), shop!, 's', replies).needs.map(({ word }) => word)).toEqual(['Answered', 'Not sent', 'Stopped'])
  })

  it('one whose answer nobody knows of still waits for the person, and so does one the computer took and still shows', () => {
    const shop = project('kite', [ask('ticket', 'a'), ask('ticket', 'b', { since: 4 }), ask('ticket', 'c', { since: 5 })])
    const said = (state: string) => ({ state, words: 'Yes', problem: 'Look there' })
    const replies = new Map(['unknown', 'taken', 'held'].map((state, n) => [keyOf(askPlace('s', 'kite', shop.asks[n]!)), said(state)])) as unknown as Replies
    const { rows } = queueOf(new Map([['s', home(shop)]]), [STUDIO], replies)
    expect(rows.map(({ word, open }) => [word.split(', ')[0], open])).toEqual([['Not known if your answer arrived', true], ['Not done yet', true], ['Sending', false]])
    expect(standing(roundOf([], rows, rows[1]!.key), rows, rows[1]!.key)).toMatchObject({ title: '2 of 2', left: 1 })
  })

  it('a thing is gone only by the newest list that was read and has all of them', () => {
    const shop = project('kite', [])
    expect(standsOf(shop, true, true)).toBe('waits')
    expect(standsOf(shop, false, false)).toBe('gone')
    expect(standsOf(shop, false, true)).toBe('unsure')
    expect(standsOf({ ...shop, asksRead: false }, false, false)).toBe('unsure')
    expect(standsOf({ ...shop, asksMore: 1 }, false, false)).toBe('unsure')
  })

  it('VoiceOver hears how many wait, once', () => {
    const { there } = queueOf(homes, [STUDIO, ATTIC])
    expect(rowLabel(there[1]!, '')).toBe('lantern on Studio Mac, 2 to review, Open on the computer')
    const row = { key: 'k', title: 'kite', tone: 'waits', word: 'Waits', line: '', at: 1, count: 1, pale: false } as const
    expect(rowLabel(row, '5m')).toBe('kite, Waits, 1 waits for you, 5m')
    expect(rowLabel({ ...row, count: 12 }, '')).toBe('kite, Waits, 12 wait for you')
    expect([0, 1, 2].map(waitWords)).toEqual(['', '1 waits for you', '2 wait for you'])
  })

  it('says when nothing waits, and when the phone does not know it', () => {
    const none = home(project('kite', []))
    expect(quietWords(new Map([['s', none]]), [STUDIO])).toBe('Nothing waits for you.')
    expect(quietWords(new Map(), [STUDIO])).toBe('Reading the Projects\u2026')
    expect(quietWords(new Map([['s', none]]), [{ ...STUDIO, state: 'away' }])).toBe('Nothing waited for you when the phone last heard Studio Mac.')
    expect(quietWords(new Map([['s', none]]), [STUDIO, { ...ATTIC, state: 'away' }])).toBe('Nothing waits for you on Studio Mac.')
  })

  it('does not say that nothing waits when the rest is on the computer, or when the list was not read', () => {
    const counts = { review: 3, accept: 2, waits: 2 }
    const there = home(project('kite', [], { counts }))
    expect(quietWords(new Map([['s', there]]), [STUDIO])).toBe('Nothing to answer here. What waits is on the computer.')
    expect(quietWords(new Map([['s', there]]), [{ ...STUDIO, state: 'away' }])).toBe('Nothing to answer here. What waited when the phone last heard Studio Mac is on the computer.')
    const unread = home(project('lantern', []), project('kite', [], { asksRead: false }))
    expect(queueOf(new Map([['s', unread]]), [STUDIO]).unsure).toEqual(['s kite '])
    expect(quietWords(new Map([['s', home(project('lantern', [], { counts: { review: 1, accept: 0, waits: 1 } }), project('kite', [], { asksRead: false }))]]), [STUDIO])).toBe('The list has nothing to answer now. What waits is on the computer.')
    expect(quietWords(new Map([['s', unread]]), [STUDIO])).toBe('The list of Studio Mac has nothing for you now.')
    expect(quietWords(new Map([['s', home()], ['a', unread]]), [STUDIO, ATTIC])).toBe('The lists of Studio Mac and Attic PC have nothing for you now.')
  })
})

describe('one after another', () => {
  const at = (...ids: string[]) => queueOf(new Map([['s', home(project('kite', ids.map((id, since) => ask('ticket', id, { since }))))]]), [STUDIO]).rows
  const key = (id: string): string => at(id)[0]!.key
  const told = (round: readonly string[], rows: ReturnType<typeof at>, here: string) => {
    const { title, next, left } = standing(round, rows, key(here))
    return [title, next?.ask ?? null, left]
  }

  it('begins where the person came in, and goes round', () => {
    const rows = at('a', 'b', 'c')
    const round = roundOf([], rows, key('b'))
    expect(told(round, rows, 'b')).toEqual(['2 of 3', 'c', 2])
    expect(told(round, rows, 'c')).toEqual(['3 of 3', 'a', 2])
  })

  it('what comes meanwhile goes to the end, and never pushes the one that is read away', () => {
    const before = roundOf([], at('b', 'c'), key('b'))
    // Older than both, so the list has it first.
    const rows = at('a', 'b', 'c')
    const round = roundOf(before, rows, key('b'))
    expect(told(round, rows, 'b')).toEqual(['1 of 3', 'c', 2])
    expect(told(round, rows, 'c')).toEqual(['2 of 3', 'a', 2])
  })

  it('the one that is read stays when it waits no more, and the next one is the one after it', () => {
    const before = roundOf([], at('a', 'b', 'c'), key('b'))
    const rows = at('a', 'c')
    const round = roundOf(before, rows, key('b'))
    expect(told(round, rows, 'b')).toEqual(['', 'c', 2])
    // Once it is left it is gone.
    expect(told(roundOf(round, rows, key('c')), rows, 'c')).toEqual(['2 of 2', 'a', 1])
    expect(told(roundOf(round, at(), key('b')), at(), 'b')).toEqual(['', null, 0])
  })

  it('a list that was not read takes nobody out of the round: worfy started again at the computer, say', () => {
    const before = roundOf([], at('a', 'b', 'c', 'd'), key('b'))
    const unread = roundOf(before, at(), key('c'), ['s kite '])
    expect(told(unread, at(), 'c')).toEqual(['', null, 0])
    const rows = at('a', 'b', 'c', 'd')
    expect(told(roundOf(unread, rows, key('c')), rows, 'c')).toEqual(['3 of 4', 'd', 3])
  })
})
