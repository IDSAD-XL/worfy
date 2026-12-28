// The comments of a Session (worfy-polish ticket 102, src/renderer/session/quote-store.ts): kept in
// memory at once and in the window's localStorage after a delay, with no image bytes; read again after
// a restart; a sent round leaves the tray and waits for its prompt, then stays as sent quotes numbered
// in its order with its text kept once, or goes back to the tray; a deleted comment comes back by
// Undo; a Node keeps the sent comments of its three Sessions changed last, and every one not sent; a Node that leaves the Layout or
// is archived takes its comments along; a write the storage refuses is told to its listeners, and an
// entry that does not read as one reads as none. Comments on lines of code (worfy-changes-view ticket
// 04) are kept in schema `v: 3`; an entry of `v: 2` reads as it is and is written as `v: 3` next time.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'
import type { CodeComment, CommentImage, MessageComment, PendingRound, QuoteComment } from '../../src/renderer/session/quote-comments'

const STORED = 'worfy.quotes:'

/** A window's localStorage, as far as the store uses it; `full` makes every write fail as a full quota does. */
class Storage {
  items = new Map<string, string>()
  full = false
  /** The one entry whose write fails, as the larger of two does near the quota. */
  refuses: string | null = null
  get length() {
    return this.items.size
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
  getItem(name: string) {
    return this.items.get(name) ?? null
  }
  setItem(name: string, value: string) {
    if (this.full || name === this.refuses) throw new Error('QuotaExceededError')
    this.items.set(name, value)
  }
  removeItem(name: string) {
    this.items.delete(name)
  }
}

let storage: Storage

const node = (id: string, archived = false): LayoutNode => ({
  id,
  kind: 'session',
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  hidden: false,
  locked: false,
  pinned: false,
  tags: [],
  data: {},
  ...(archived ? { archived: { at: 1, rule: 'idle' as const, batch: 'b1' } } : {}),
})
const layout = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })

const comment = (id: string, fields: Partial<MessageComment> = {}): MessageComment => ({
  id,
  anchor: 'msg_1#0',
  start: 4,
  end: 12,
  quote: 'the step',
  text: `comment ${id}`,
  images: [],
  messageAt: 1_000,
  at: 2_000,
  ...fields,
})

const REF = 'a'.repeat(64)
const shot: CommentImage = { kind: 'image', name: 'shot.png', mediaType: 'image/png', size: 3, ref: REF }
const round = (id: string, comments: QuoteComment[], message = 'the message text', at = 5_000): PendingRound => ({ id, message, at, comments })

const stored = (): Record<string, unknown> => Object.fromEntries([...storage.items].filter(([name]) => name.startsWith(STORED)).map(([name, value]) => [name.slice(STORED.length), JSON.parse(value)]))

beforeEach(() => {
  vi.resetModules()
  storage = new Storage()
  vi.stubGlobal('localStorage', storage)
})

afterEach(async () => {
  ;(await import('../../src/renderer/session/quote-store')).flushQuotes()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the comments of a Session', () => {
  it('are kept per Project, Node and SDK session: in memory at once, in the storage after the delay', async () => {
    vi.useFakeTimers({ now: 7_000 })
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    expect(key).toBe('p1/n1/s1')
    quotes.addDraft(key, comment('a'))
    expect(quotes.readQuotes(key).drafts.map((each) => each.id)).toEqual(['a'])
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(quotes.WRITE_DELAY_MS - 1)
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(1)
    expect(stored()).toEqual({ 'p1/n1/s1': { v: 3, at: 7_000, drafts: [comment('a')], pending: [], rounds: [], sent: [] } })
    expect(quotes.readQuotes(quotes.quoteKey('p1', 'n1', 'other'))).toBe(quotes.EMPTY_QUOTES)
  })

  it('survive a restart: the next window reads them from the storage, an image by its ref and with no bytes', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    const withImage = comment('a', { images: [shot] })
    quotes.addDraft(key, withImage)
    quotes.keepImageData(REF, 'QUJD')
    expect(quotes.imageDataOf(REF)).toBe('QUJD')
    quotes.flushQuotes()
    expect(JSON.stringify(stored())).not.toContain('QUJD')
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key).drafts).toEqual([withImage])
    // The bytes were this window's alone: the next one reads them back from main.
    expect(quotes.imageDataOf(REF)).toBeUndefined()
  })

  it('an image with bytes in place of a ref does not read as one', async () => {
    storage.setItem(`${STORED}p1/n1/s1`, JSON.stringify({ v: 2, at: 1, drafts: [comment('a', { images: [{ ...shot, ref: undefined, data: 'QUJD' } as unknown as CommentImage] })], pending: [], rounds: [], sent: [] }))
    const quotes = await import('../../src/renderer/session/quote-store')
    expect(quotes.readQuotes('p1/n1/s1')).toBe(quotes.EMPTY_QUOTES)
  })

  it('an edit changes the text and the images; a deletion answers what it deleted, and adding it back is Undo', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    quotes.addDraft(key, comment('a'))
    quotes.addDraft(key, comment('b', { start: 20, end: 24 }))
    quotes.editDraft(key, 'a', { text: 'changed', images: [] })
    expect(quotes.readQuotes(key).drafts.find((each) => each.id === 'a')?.text).toBe('changed')
    const gone = quotes.removeDrafts(key, ['a'])
    expect(gone.map((each) => each.id)).toEqual(['a'])
    expect(quotes.readQuotes(key).drafts.map((each) => each.id)).toEqual(['b'])
    for (const each of gone) quotes.addDraft(key, each)
    expect(quotes.readQuotes(key).drafts.map((each) => each.id).sort()).toEqual(['a', 'b'])
    expect(quotes.removeDrafts(key, ['none'])).toEqual([])
  })
})

describe('a sent round', () => {
  it('leaves the tray and waits; once its prompt came it stays as sent quotes, numbered in its order, its text kept once', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    const first = comment('a', { images: [shot] })
    const second = comment('b', { start: 30, end: 40, quote: 'later' })
    const kept = comment('c', { anchor: 'msg_2#0' })
    for (const each of [first, second, kept]) quotes.addDraft(key, each)
    quotes.markPending(key, round('r1', [first, second]))
    let state = quotes.readQuotes(key)
    expect(state.drafts.map((each) => each.id)).toEqual(['c'])
    expect(state.pending).toEqual([round('r1', [first, second])])
    expect(state.sent).toEqual([])
    expect(quotes.settlePending(key, 'r1', 'sent')).toEqual(round('r1', [first, second]))
    state = quotes.readQuotes(key)
    expect(state.pending).toEqual([])
    expect(state.rounds).toEqual([{ id: 'r1', message: 'the message text', at: 5_000 }])
    expect(state.sent).toEqual([
      { id: 'a', round: 'r1', anchor: 'msg_1#0', start: 4, end: 12, quote: 'the step', text: 'comment a', images: 1, number: 1 },
      { id: 'b', round: 'r1', anchor: 'msg_1#0', start: 30, end: 40, quote: 'later', text: 'comment b', images: 0, number: 2 },
    ])
    quotes.flushQuotes()
    expect(JSON.stringify(stored()).split('the message text')).toHaveLength(2)
  })

  it('goes back to the tray as it was when its message left the queue unsent; settling it twice does nothing', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    const first = comment('a', { images: [shot] })
    quotes.addDraft(key, first)
    quotes.addDraft(key, comment('b', { start: 30, end: 40 }))
    quotes.markPending(key, round('r1', [first]))
    expect(quotes.settlePending(key, 'r1', 'back')).not.toBeNull()
    const state = quotes.readQuotes(key)
    expect(state.pending).toEqual([])
    expect(state.sent).toEqual([])
    expect(state.drafts.map((each) => each.id).sort()).toEqual(['a', 'b'])
    expect(state.drafts.find((each) => each.id === 'a')).toEqual(first)
    expect(quotes.settlePending(key, 'r1', 'back')).toBeNull()
    expect(quotes.settlePending(key, 'r1', 'sent')).toBeNull()
    expect(quotes.readQuotes(key).drafts).toHaveLength(2)
  })

  it('waits across a restart', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    quotes.markPending(key, round('r1', [comment('a')]))
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key).pending.map((each) => each.id)).toEqual(['r1'])
  })

  it('keeps the newest SENT_KEPT sent quotes of a Session, and the text of a round only while a quote of it is kept', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    quotes.markPending(key, round('old', [comment('o1'), comment('o2')], 'old text'))
    quotes.settlePending(key, 'old', 'sent')
    const many = Array.from({ length: quotes.SENT_KEPT - 1 }, (_, index) => comment(`q${index}`))
    quotes.markPending(key, round('new', many, 'new text'))
    quotes.settlePending(key, 'new', 'sent')
    let state = quotes.readQuotes(key)
    expect(state.sent).toHaveLength(quotes.SENT_KEPT)
    expect(state.sent[0]?.id).toBe('o2')
    expect(state.rounds.map((each) => each.id)).toEqual(['old', 'new'])
    quotes.markPending(key, round('last', [comment('z')], 'last text'))
    quotes.settlePending(key, 'last', 'sent')
    state = quotes.readQuotes(key)
    expect(state.sent).toHaveLength(quotes.SENT_KEPT)
    expect(state.sent[0]?.id).toBe('q0')
    expect(state.rounds.map((each) => each.id)).toEqual(['new', 'last'])
  })
})

const onCode = (id: string, fields: Partial<CodeComment> = {}): CodeComment => ({
  kind: 'code',
  id,
  path: 'src/main/changes/git.ts',
  repository: '/repo',
  side: 'new',
  startLine: 11,
  endLine: 12,
  code: 'const a = 1\nconst b = 2',
  commit: '9f8e7d6c5b4a',
  subject: { kind: 'ticket', epic: 'worfy-changes-view', number: '03' },
  worktree: '.claude/worktrees/03',
  branch: 'worfy-changes-view/03',
  text: `code comment ${id}`,
  images: [shot],
  at: 3_000,
  ...fields,
})

describe('comments on lines of code (worfy-changes-view ticket 04)', () => {
  it('an entry of schema v: 2, kept before comments on code, reads as it is; its next write is v: 3 and keeps it whole', async () => {
    vi.useFakeTimers({ now: 9_000 })
    const old = comment('old', { images: [shot] })
    const waiting = comment('waiting', { start: 30, end: 40 })
    const state = { at: 4_000, drafts: [old], pending: [round('r0', [waiting])], rounds: [{ id: 'r9', message: 'went', at: 3_000 }], sent: [{ id: 's', round: 'r9', anchor: 'msg_1#0', start: 0, end: 3, quote: 'the', text: '', images: 0, number: 1 }] }
    storage.setItem(`${STORED}p1/n1/s1`, JSON.stringify({ v: 2, ...state }))
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    expect(quotes.readQuotes(key)).toEqual(state)
    quotes.addDraft(key, onCode('k'))
    quotes.flushQuotes()
    expect(stored()[key]).toEqual({ ...state, v: 3, at: 9_000, drafts: [old, onCode('k')] })
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key)).toEqual({ ...state, at: 9_000, drafts: [old, onCode('k')] })
  })

  it('a comment on code survives a restart in the tray and in a waiting round; once sent it leaves no dim quote, and the quotes keep their numbers', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    const quote = comment('a')
    const code = onCode('k', { commit: null, side: 'old', startLine: 3, endLine: 3, code: 'x', images: [] })
    const later = onCode('l')
    for (const each of [quote, code, later]) quotes.addDraft(key, each)
    quotes.markPending(key, round('r1', [quote, code]))
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key).drafts).toEqual([later])
    expect(quotes.readQuotes(key).pending).toEqual([round('r1', [quote, code])])
    quotes.settlePending(key, 'r1', 'sent')
    expect(quotes.readQuotes(key).sent).toEqual([{ id: 'a', round: 'r1', anchor: 'msg_1#0', start: 4, end: 12, quote: 'the step', text: 'comment a', images: 0, number: 1 }])
  })

  it('a comment on code of a wrong shape is dropped alone: the other comments of the tray and of a waiting round read, and the next write keeps them', async () => {
    vi.useFakeTimers({ now: 9_000 })
    const entry = (drafts: unknown[], pending: unknown[] = []) => JSON.stringify({ v: 3, at: 1, drafts, pending, rounds: [], sent: [] })
    const quote = comment('a')
    const waiting = comment('w', { start: 30, end: 40 })
    storage.setItem(
      `${STORED}p1/n1/mixed`,
      entry([quote, onCode('bad-commit', { commit: 'HEAD' }), onCode('k'), onCode('no-file', { path: '' })], [round('r1', [onCode('backwards', { startLine: 5, endLine: 4 }), waiting, onCode('k2')])]),
    )
    storage.setItem(`${STORED}p1/n1/only-bad`, entry([onCode('k', { commit: 'HEAD' })]))
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = 'p1/n1/mixed'
    expect(quotes.readQuotes(key).drafts).toEqual([quote, onCode('k')])
    expect(quotes.readQuotes(key).pending).toEqual([round('r1', [waiting, onCode('k2')])])
    // An entry whose comments are all dropped reads as none.
    expect(quotes.readQuotes('p1/n1/only-bad')).toBe(quotes.EMPTY_QUOTES)
    quotes.addDraft(key, comment('b', { start: 50, end: 60 }))
    quotes.flushQuotes()
    expect(stored()[key]).toEqual({ v: 3, at: 9_000, drafts: [quote, onCode('k'), comment('b', { start: 50, end: 60 })], pending: [round('r1', [waiting, onCode('k2')])], rounds: [], sent: [] })
  })

  it('addDraft puts the lines of a comment on code selected from the bottom up in order, and takes none that would not read back', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const key = quotes.quoteKey('p1', 'n1', 's1')
    expect(quotes.addDraft(key, onCode('up', { startLine: 20, endLine: 17 }))).toBe(true)
    expect(quotes.addDraft(key, onCode('head', { commit: 'HEAD' }))).toBe(false)
    expect(quotes.addDraft(key, onCode('no-file', { path: '' }))).toBe(false)
    expect(error).toHaveBeenCalledTimes(2)
    expect(quotes.readQuotes(key).drafts).toEqual([onCode('up', { startLine: 17, endLine: 20 })])
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key).drafts).toEqual([onCode('up', { startLine: 17, endLine: 20 })])
  })

  it('a waiting round whose message left the queue unsent puts its comments on code back in the tray too', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = quotes.quoteKey('p1', 'n1', 's1')
    const quote = comment('a')
    const code = onCode('k')
    quotes.addDraft(key, quote)
    quotes.addDraft(key, code)
    quotes.markPending(key, round('r1', [quote, code]))
    expect(quotes.readQuotes(key).drafts).toEqual([])
    quotes.settlePending(key, 'r1', 'back')
    expect(quotes.readQuotes(key).drafts).toEqual([quote, code])
    expect(quotes.readQuotes(key).pending).toEqual([])
    expect(quotes.readQuotes(key).sent).toEqual([])
  })
})

describe('the Sessions of a Node', () => {
  /** One sent comment, and nothing left to send. */
  const sentIn = (session: string) => ({ rounds: [{ id: session, message: 'went', at: 1 }], sent: [{ id: session, round: session, anchor: 'msg_1#0', start: 4, end: 12, quote: 'the step', text: 'went', images: 0, number: 1 }] })

  it('keeps the sent comments of its SESSIONS_KEPT Sessions changed last; another Node’s stay', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    expect(quotes.SESSIONS_KEPT).toBe(3)
    quotes.changeQuotes(quotes.quoteKey('p1', 'n2', 'other'), (state) => ({ ...state, ...sentIn('x') }), 1)
    for (const [index, session] of ['s1', 's2', 's3'].entries()) quotes.changeQuotes(quotes.quoteKey('p1', 'n1', session), (state) => ({ ...state, ...sentIn(session) }), 10 + index)
    // s1 changes again: s2 is now the one changed longest ago.
    quotes.changeQuotes(quotes.quoteKey('p1', 'n1', 's1'), (state) => ({ ...state, drafts: [comment('again')] }), 20)
    quotes.changeQuotes(quotes.quoteKey('p1', 'n1', 's4'), (state) => ({ ...state, ...sentIn('s4') }), 30)
    quotes.flushQuotes()
    expect(Object.keys(stored()).sort()).toEqual(['p1/n1/s1', 'p1/n1/s3', 'p1/n1/s4', 'p1/n2/other'])
    expect(quotes.readQuotes(quotes.quoteKey('p1', 'n1', 's2'))).toBe(quotes.EMPTY_QUOTES)
  })

  // worfy-polish ticket 368: they went without a word with the fourth Session of the Node.
  it('a Session with comments not sent yet, or with a message that waits, keeps them however many came after it', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const key = (session: string) => quotes.quoteKey('p1', 'n1', session)
    quotes.changeQuotes(key('written'), (state) => ({ ...state, drafts: [comment('not sent')] }), 1)
    quotes.changeQuotes(key('waiting'), (state) => ({ ...state, pending: [round('r1', [comment('on its way')])] }), 2)
    for (const [index, session] of ['s1', 's2', 's3', 's4'].entries()) quotes.changeQuotes(key(session), (state) => ({ ...state, ...sentIn(session) }), 10 + index)
    quotes.flushQuotes()
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(key('written')).drafts.map((each) => each.id)).toEqual(['not sent'])
    expect(quotes.readQuotes(key('waiting')).pending.map((each) => each.id)).toEqual(['r1'])
  })
})

// worfy-polish ticket 359: another Session takes the place of one on its Node.
describe('comments on code and the Sessions of a Node', () => {
  it('go to the Session the Node runs now, each once; the ones on messages, the rounds sent and another Node’s stay', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const old = quotes.quoteKey('p1', 'n1', 's1')
    const now = quotes.quoteKey('p1', 'n1', 's2')
    const other = quotes.quoteKey('p1', 'n2', 's1')
    for (const each of [comment('a'), onCode('k1'), onCode('k2')]) quotes.addDraft(old, each)
    quotes.addDraft(other, onCode('k3'))
    quotes.markPending(old, round('r1', [onCode('k2')]))
    quotes.bringCode(now)
    quotes.bringCode(now)
    expect(quotes.readQuotes(now).drafts.map((each) => each.id)).toEqual(['k1'])
    expect([quotes.readQuotes(old).drafts, quotes.readQuotes(old).pending[0]?.comments].map((list) => list?.map((each) => each.id))).toEqual([['a'], ['k2']])
    expect(quotes.readQuotes(other).drafts.map((each) => each.id)).toEqual(['k3'])
  })

  // The entry they come from changed first, so it would be written first.
  it.each([
    ['another Session on the Node', false],
    ['the real id of the Session', true],
  ])('%s: the storage loses none when it refuses the entry they go to, and is right once it takes it', async (_name, renamed) => {
    const quotes = await import('../../src/renderer/session/quote-store')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const [old, now] = ['s1', 's2'].map((id) => quotes.quoteKey('p1', 'n1', id)) as [string, string]
    quotes.addDraft(old, onCode('k'))
    quotes.flushQuotes()
    quotes.addDraft(old, comment('a'))
    if (renamed) quotes.quotesRenamed('s1', 's2', true)
    else quotes.bringCode(now)
    storage.refuses = STORED + now
    quotes.flushQuotes()
    quotes.flushQuotes()
    expect(quotes.readQuotes(now).drafts.map((each) => each.id)).toContain('k')
    expect(stored()).toMatchObject({ [old]: { drafts: [{ id: 'k' }] } })
    expect(stored()[now]).toBeUndefined()
    storage.refuses = null
    quotes.flushQuotes()
    const kept = Object.fromEntries(Object.entries(stored()).map(([key, value]) => [key, (value as { drafts: { id: string }[] }).drafts.map((each) => each.id)]))
    expect(kept).toEqual(renamed ? { [now]: ['k', 'a'] } : { [old]: ['a'], [now]: ['k'] })
  })

  it('comments that came back to the Session they were taken from are written there', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const [old, now] = ['s1', 's2'].map((id) => quotes.quoteKey('p1', 'n1', id)) as [string, string]
    quotes.addDraft(old, onCode('k'))
    quotes.bringCode(now)
    quotes.bringCode(old)
    quotes.flushQuotes()
    expect(Object.keys(stored())).toEqual([old])
  })

  it('one that went in a message leaves every Session of the Node, in the storage at once: a crash brings none back to send again', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const old = quotes.quoteKey('p1', 'n1', 's1')
    const now = quotes.quoteKey('p1', 'n1', 's2')
    quotes.addDraft(old, onCode('k'))
    quotes.addDraft(old, comment('a'))
    quotes.flushQuotes()
    quotes.markPending(now, round('r1', [onCode('k')]))
    expect(stored()).toMatchObject({ 'p1/n1/s1': { drafts: [{ id: 'a' }] }, 'p1/n1/s2': { drafts: [], pending: [{ id: 'r1' }] } })
  })
})

// worfy-polish ticket 568: the queue goes to another Session of the Node, and the prompt of the round comes there.
describe('«New Orchestrator Session» takes the queue along', () => {
  it('the rounds whose message is in it go to the new Session; the others, and those of another Node, stay', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const [old, now, other] = [quotes.quoteKey('p1', 'n1', 's1'), quotes.quoteKey('p1', 'n1', 's2'), quotes.quoteKey('p1', 'n2', 's1')]
    quotes.markPending(old, round('queued', [comment('a')], 'in the queue'))
    quotes.markPending(old, round('gone', [comment('b')], 'gone already'))
    quotes.markPending(other, round('elsewhere', [comment('c')], 'in the queue'))
    for (let turn = 0; turn < 2; turn += 1) quotes.bringWaiting(now, ['in the queue', 'typed by hand'])
    const waits = (key: string) => quotes.readQuotes(key).pending.map((each) => each.id)
    expect([waits(old), waits(now), waits(other)]).toEqual([['gone'], ['queued'], ['elsewhere']])
  })
})

// worfy-polish ticket 368: a removed message had its comments under the id of the conversation before it, and none came back.
describe('/clear while a message with comments waits in the queue', () => {
  it('its round goes on with the queue under the new id; a round of another message, and what is not sent, stay', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const [before, after] = [quotes.quoteKey('p1', 'n1', 'old'), quotes.quoteKey('p1', 'n1', 'new')]
    quotes.changeQuotes(before, (state) => ({ ...state, drafts: [comment('tray')], pending: [round('queued', [comment('a')], 'in the queue'), round('gone', [comment('b')], 'gone already')] }))
    quotes.quotesRenamed('old', 'new', false, ['in the queue'])
    quotes.flushQuotes()
    quotes.forgetQuotesInMemory()
    expect(quotes.readQuotes(after).pending.map((each) => each.id)).toEqual(['queued'])
    expect(quotes.readQuotes(after).drafts).toEqual([])
    expect(quotes.readQuotes(before).pending.map((each) => each.id)).toEqual(['gone'])
    expect(quotes.readQuotes(before).drafts.map((each) => each.id)).toEqual(['tray'])
    quotes.settlePending(after, 'queued', 'back')
    expect(quotes.readQuotes(after).drafts.map((each) => each.id)).toEqual(['a'])
  })

  it('no round of the queue: the new Session has nothing', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    quotes.markPending(quotes.quoteKey('p1', 'n1', 'old'), round('gone', [comment('b')], 'gone already'))
    quotes.quotesRenamed('old', 'new', false, ['another one'])
    expect(quotes.readQuotes(quotes.quoteKey('p1', 'n1', 'new'))).toBe(quotes.EMPTY_QUOTES)
  })
})

describe('a Node that goes', () => {
  it('takes its comments along when it leaves the Layout or is archived; another Project and a Node absent from both stay', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    quotes.addDraft(quotes.quoteKey('p1', 'gone', 's1'), comment('a'))
    quotes.addDraft(quotes.quoteKey('p1', 'archived', 's1'), comment('b'))
    quotes.addDraft(quotes.quoteKey('p1', 'kept', 's1'), comment('c'))
    quotes.addDraft(quotes.quoteKey('p1', 'elsewhere', 's1'), comment('d'))
    quotes.addDraft(quotes.quoteKey('p2', 'gone', 's1'), comment('e'))
    quotes.flushQuotes()
    quotes.dropGoneQuotes('p1', layout(node('gone'), node('archived'), node('kept')), layout(node('archived', true), node('kept')))
    expect(Object.keys(stored()).sort()).toEqual(['p1/elsewhere/s1', 'p1/kept/s1', 'p2/gone/s1'])
    expect(quotes.readQuotes(quotes.quoteKey('p1', 'gone', 's1'))).toBe(quotes.EMPTY_QUOTES)
  })

  it('takes the popover open in its Session along, a first comment not saved yet too (worfy-polish ticket 359)', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const open = { opened: 'o1', id: null, anchor: 'm1#0', start: 0, end: 4, quote: 'quot', messageAt: null, text: 'Keep it.', images: [], reading: 0, error: null, was: { text: '', images: 0 } }
    const [archived, kept] = ['archived', 'kept'].map((id) => quotes.quoteKey('p1', id, 's1')) as [string, string]
    quotes.putQuotePopover(archived, open)
    quotes.putQuotePopover(kept, { ...open, opened: 'o2' })
    quotes.dropGoneQuotes('p1', layout(node('archived'), node('kept')), layout(node('archived', true), node('kept')))
    expect([quotes.quotePopover(archived), quotes.quotePopover(kept)?.opened]).toEqual([null, 'o2'])
  })
})

describe('a storage that fails', () => {
  it('a write past the quota keeps the comments in this window, goes to the console and to every listener', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const heard: unknown[] = []
    const stop = quotes.onQuoteStoreError((each) => heard.push(each))
    storage.full = true
    const key = quotes.quoteKey('p1', 'n1', 's1')
    quotes.addDraft(key, comment('a'))
    quotes.flushQuotes()
    expect(stored()).toEqual({})
    expect(quotes.readQuotes(key).drafts.map((each) => each.id)).toEqual(['a'])
    expect(error).toHaveBeenCalledWith('[quotes] could not keep the comments of a Session', expect.any(Error))
    expect(heard).toEqual([expect.any(Error)])
    stop()
    quotes.addDraft(key, comment('b'))
    quotes.flushQuotes()
    expect(heard).toHaveLength(1)
  })

  // worfy-polish ticket 368: it waited for the next change of the same Session, and a restart before it lost the comments.
  it('a refused write is tried again with the next one, of whichever Session it is', async () => {
    const quotes = await import('../../src/renderer/session/quote-store')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    storage.refuses = `${STORED}p1/n1/s1`
    quotes.addDraft(quotes.quoteKey('p1', 'n1', 's1'), comment('a'))
    quotes.flushQuotes()
    expect(stored()).toEqual({})
    storage.refuses = null
    quotes.addDraft(quotes.quoteKey('p1', 'n2', 's2'), comment('b'))
    quotes.flushQuotes()
    expect(Object.keys(stored()).sort()).toEqual(['p1/n1/s1', 'p1/n2/s2'])
  })

  // worfy-polish ticket 378: without another change it waited for the page to go, which a crash does not wait for.
  it('a refused write is tried again when a Session is opened, with nothing changed; nothing is written then without one', async () => {
    vi.useFakeTimers()
    const quotes = await import('../../src/renderer/session/quote-store')
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const key = quotes.quoteKey('p1', 'n1', 's1')
    storage.full = true
    quotes.addDraft(key, comment('a'))
    vi.advanceTimersByTime(quotes.WRITE_DELAY_MS)
    storage.full = false
    vi.advanceTimersByTime(60_000)
    expect(stored()).toEqual({})
    quotes.noteLiveQuotes('s2', quotes.quoteKey('p1', 'n2', 's2'))
    vi.advanceTimersByTime(quotes.WRITE_DELAY_MS)
    expect(stored()).toMatchObject({ [key]: { drafts: [{ id: 'a' }] } })
    quotes.noteLiveQuotes('s1', key)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('an entry that does not read as one — not JSON, another version, a wrong shape — reads as none', async () => {
    const empty = { at: 1, pending: [], rounds: [], sent: [] }
    storage.setItem(`${STORED}p1/n1/a`, '{not json')
    storage.setItem(`${STORED}p1/n1/b`, JSON.stringify({ v: 1, drafts: [comment('old')], sent: [] }))
    storage.setItem(`${STORED}p1/n1/c`, JSON.stringify({ v: 2, ...empty, drafts: [{ id: 'x' }] }))
    storage.setItem(`${STORED}p1/n1/d`, JSON.stringify({ v: 2, ...empty, drafts: [comment('ok')] }))
    const quotes = await import('../../src/renderer/session/quote-store')
    for (const name of ['a', 'b', 'c']) expect(quotes.readQuotes(`p1/n1/${name}`)).toBe(quotes.EMPTY_QUOTES)
    expect(quotes.readQuotes('p1/n1/d').drafts.map((each) => each.id)).toEqual(['ok'])
  })
})
