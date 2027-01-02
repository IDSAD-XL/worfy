// What is filled in of a poll and not sent (worfy-live-blocks ticket 04, src/renderer/polls/poll-store.ts): kept in memory at
// once and in the window's localStorage after a delay, read again after a restart, gone once the history has its answer or its
// Node is gone. What a person typed is never lost without a word: a storage that refuses is told of, a Session that gets
// another id takes the answers along, and an answer from elsewhere takes away only what it says too.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PollDraft } from '../../src/renderer/polls/poll-store'
import type { PollState } from '../../src/renderer/polls/read-polls'
import { answerText, type PollAnswer } from '../../src/shared/polls/answer'
import { unsentOf } from '../../src/shared/polls/draft'
import { parseRound, type Round } from '../../src/shared/polls/round'
import type { Layout, LayoutNode } from '../../src/shared/layout/types'

const STORED = 'worfy.polls:'
const SESSION = 'p1/n1/s1'
const KEY = `${SESSION}:m1#abc`

const ROUND = ((): Round => {
  const read = parseRound('❓ **Q1** - **Storage**: Where?\n\n➡️ S3.\n\n---\n\n❓ **Q2** - **Refund**: Which?\n\n- (a) Card\n- (b) Balance\n\n➡️ (b), at once.')
  if (read.kind !== 'round') throw new Error('no round')
  return read
})()

/** A window's localStorage, as far as the store uses it; `full` makes every write fail as a full quota does. */
class Storage {
  items = new Map<string, string>()
  full = false
  /** What was done to it, in order: a crash between two writes must lose nothing. */
  log: string[] = []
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
    if (this.full) throw new Error('QuotaExceededError')
    this.log.push(`set ${name.slice(STORED.length)}`)
    this.items.set(name, value)
  }
  removeItem(name: string) {
    this.log.push(`remove ${name.slice(STORED.length)}`)
    this.items.delete(name)
  }
}

let storage: Storage
let onPage: Map<string, () => void>

const node = (id: string, archived = false): LayoutNode => ({ id, kind: 'session', x: 0, y: 0, w: 100, h: 50, hidden: false, locked: false, pinned: false, tags: [], data: {}, ...(archived ? { archived: { at: 1, rule: 'idle' as const, batch: 'b1' } } : {}) })
const layout = (...nodes: LayoutNode[]): Layout => ({ nodes, viewport: { x: 0, y: 0, zoom: 1 } })
const store = () => import('../../src/renderer/polls/poll-store')
const stored = (): Record<string, Partial<PollDraft>> => Object.fromEntries([...storage.items].map(([name, value]) => [name.slice(STORED.length), JSON.parse(value) as Partial<PollDraft>]))
const entry = (fields: object = {}): string => JSON.stringify({ v: 1, at: 5, picks: { 2: 1 }, words: { 1: 'on the server' }, reopened: false, message: null, ...fields })
const polls = (state: PollState) => new Map([[KEY.slice(SESSION.length + 1), { round: ROUND, state }]])
const answers = (first: PollAnswer['given'], second: PollAnswer['given']): PollAnswer[] => ROUND.questions.map(({ n, title }, at) => ({ n, title, given: at === 0 ? first : second }))
const answered = (given: PollAnswer[]): PollState => ({ kind: 'answered', answers: given, said: [answerText(given)] })
const OWN: PollAnswer['given'] = { kind: 'own', text: 'on the server' }
const BALANCE: PollAnswer['given'] = { kind: 'option', letter: 'b', label: 'Balance' }

beforeEach(() => {
  vi.resetModules()
  storage = new Storage()
  onPage = new Map()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('addEventListener', (name: string, listener: () => void) => onPage.set(name, listener))
  vi.useFakeTimers({ now: 7_000 })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('what is filled in of a poll', () => {
  it('is in memory at once, in the storage after the delay, and there again after a restart', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, words: { 1: 'on the ser' } })
    vi.advanceTimersByTime(drafts.WRITE_DELAY_MS - 1)
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    vi.advanceTimersByTime(drafts.WRITE_DELAY_MS - 1)
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(1)
    expect(stored()).toEqual({ [KEY]: { v: 1, at: 7_299, picks: { 2: 1 }, words: { 1: 'on the server' }, editing: {}, reopened: false, message: null } })
    vi.resetModules()
    const next = await store()
    expect(next.pollDraft(KEY)).toEqual({ ...next.EMPTY_DRAFT, at: 7_299, picks: { 2: 1 }, words: { 1: 'on the server' } })
    expect(next.pollDraft(`${SESSION}:another`)).toBe(next.EMPTY_DRAFT)
  })

  it('is read from the entry of an earlier version, which also said what questions were open; the next write names none, and that version reads it after a rollback (ticket 13)', async () => {
    storage.items.set(STORED + KEY, entry({ editing: { 1: true }, message: 'Q1. Storage: «on the server»' }))
    const drafts = await store()
    const kept = { at: 5, picks: { 2: 1 }, words: { 1: 'on the server' } }
    expect(drafts.pollDraft(KEY)).toEqual({ ...drafts.EMPTY_DRAFT, ...kept, message: 'Q1. Storage: «on the server»', sending: 'sent' })
    drafts.changePoll(KEY, { sending: 'no', message: null })
    drafts.flushPolls()
    // `editing` was required there: an entry without it read as none, and the answers were gone.
    expect(stored()).toEqual({ [KEY]: { ...kept, v: 1, at: 7_000, editing: {}, reopened: false, message: null } })
  })

  it('is there again with «No», which an earlier version does not know: it reads the rest of the entry after a rollback (ticket 14)', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 1: 'no', 2: 1 }, words: { 1: 'on the server' } })
    drafts.flushPolls()
    // That version takes «yes» and numbers alone as `picks`; one other value there, and the whole entry read as none.
    expect(stored()[KEY]).toMatchObject({ v: 1, picks: { 2: 1 }, no: [1], words: { 1: 'on the server' } })
    vi.resetModules()
    expect((await store()).pollDraft(KEY).picks).toEqual({ 1: 'no', 2: 1 })
  })

  it.each(['pagehide', 'beforeunload'])('is written as the page goes, before the delay is over: %s', async (event) => {
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    onPage.get(event)!()
    expect(stored()[KEY]?.words).toEqual({ 1: 'on the server' })
  })

  it('leaves no entry when nothing is an answer any more', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 1: 'yes' } })
    drafts.flushPolls()
    expect(Object.keys(stored())).toEqual([KEY])
    drafts.changePoll(KEY, { picks: {}, words: { 1: '  ' } })
    drafts.flushPolls()
    expect(stored()).toEqual({})
  })

  it.each([
    ['no JSON', '{"v":1,'],
    ['another version', entry({ v: 2 })],
    ['no version', JSON.stringify({ picks: { 2: 1 }, words: {} })],
    ['another form', entry({ picks: ['yes'] })],
    ['a pick that is no option', entry({ picks: { 2: 'no' } })],
    ['nothing', 'null'],
  ])('is empty where the entry does not read, and the entries beside it stay: %s', async (_, broken) => {
    storage.items.set(STORED + KEY, broken)
    storage.items.set(`${STORED}p1/n1/s1:m2`, entry())
    const drafts = await store()
    expect(drafts.pollDraft(KEY)).toBe(drafts.EMPTY_DRAFT)
    expect(drafts.pollDraft('p1/n1/s1:m2').words).toEqual({ 1: 'on the server' })
    drafts.changePoll(KEY, { picks: { 1: 'yes' } })
    drafts.flushPolls()
    expect(stored()[KEY]?.picks).toEqual({ 1: 'yes' })
  })

  it('is empty without a storage, and works in the window', async () => {
    vi.stubGlobal('localStorage', undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 1: 'yes' } })
    drafts.flushPolls()
    expect(drafts.pollDraft(KEY).picks).toEqual({ 1: 'yes' })
  })
})

describe('the entry of a poll', () => {
  it('goes once the history has the answer that was sent, though Masking changed it', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, words: { 1: 'on the server' } })
    drafts.markSent(KEY, 'Answers with \u2039NAME_1\u203a')
    // At once: a crash right after the send must not offer the same answers again.
    expect(stored()[KEY]?.message).toBe('Answers with \u2039NAME_1\u203a')
    drafts.forgetPollsInMemory()
    expect(drafts.pollDraft(KEY).sending).toBe('sent')
    drafts.settlePolls(SESSION, polls({ kind: 'chat', last: true, said: ['something else'] }))
    drafts.settlePolls(SESSION, polls(answered(answers(null, BALANCE))))
    expect(drafts.pollDraft(KEY).sending).toBe('sent')
    drafts.settlePolls(SESSION, polls({ ...answered(answers(OWN, BALANCE)), said: ['Answers with \u2039NAME_1\u203a'] } as PollState))
    drafts.flushPolls()
    expect([drafts.pollDraft(KEY), stored()]).toEqual([drafts.EMPTY_DRAFT, {}])
  })

  it('goes with an answer from elsewhere that says all of it, and stays with one that does not', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, words: { 1: ' on the server ' } })
    drafts.flushPolls()
    drafts.settlePolls(SESSION, polls({ kind: 'open' }))
    drafts.settlePolls(SESSION, polls({ kind: 'replaced' }))
    drafts.settlePolls(SESSION, polls(answered(answers({ kind: 'yes' }, BALANCE))))
    drafts.forgetPollsInMemory()
    expect(unsentOf(ROUND, drafts.pollDraft(KEY), answers({ kind: 'yes' }, BALANCE)).map(({ n }) => n)).toEqual([1])
    drafts.settlePolls('p1/n1/another', polls(answered(answers(OWN, BALANCE))))
    expect(Object.keys(stored())).toEqual([KEY])
    drafts.settlePolls(SESSION, polls(answered(answers(OWN, BALANCE))))
    drafts.flushPolls()
    expect(stored()).toEqual({})
  })

  it('stays while its own answer is on the way to main', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, sending: 'now' })
    drafts.settlePolls(SESSION, polls(answered(answers(null, BALANCE))))
    expect(drafts.pollDraft(KEY).sending).toBe('now')
  })

  it('goes with a Node that is gone, not with an archived one, nor with one of another Project', async () => {
    const drafts = await store()
    const keys = ['p1/n1/s1:m', 'p1/n2/s2:m', 'p2/n1/s1:m', 'p1/n3/s3:m']
    for (const key of keys) drafts.changePoll(key, { picks: { 1: 'yes' } })
    drafts.flushPolls()
    drafts.dropGonePolls('p1', layout(node('n1'), node('n2')), layout(node('n2', true)))
    drafts.flushPolls()
    expect(Object.keys(stored())).toEqual(['p1/n2/s2:m', 'p2/n1/s1:m', 'p1/n3/s3:m'])
    expect(Object.keys(drafts.usePollDrafts.getState())).toEqual(['p1/n2/s2:m', 'p2/n1/s1:m', 'p1/n3/s3:m'])
    drafts.dropGonePolls('p1', undefined, layout())
    expect(Object.keys(drafts.usePollDrafts.getState())).toHaveLength(3)
  })

  it('goes with the Session of its Node changed longest ago, when a fourth one is filled in', async () => {
    const drafts = await store()
    const fill = (key: string) => {
      vi.advanceTimersByTime(1_000)
      drafts.changePoll(key, { picks: { 1: 'yes' } })
    }
    for (const key of ['p1/n1/s1:a', 'p1/n1/s2:a', 'p1/n2/s9:a', 'p1/n1/s3:a', 'p1/n1/s1:b']) fill(key)
    expect(Object.keys(drafts.usePollDrafts.getState())).toHaveLength(5)
    fill('p1/n1/s4:a')
    drafts.flushPolls()
    expect(Object.keys(stored()).sort()).toEqual(['p1/n1/s1:a', 'p1/n1/s1:b', 'p1/n1/s3:a', 'p1/n1/s4:a', 'p1/n2/s9:a'])
  })

  it('stays however old while its message waits', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 1: 'yes' } })
    drafts.markSent(KEY, 'the message')
    drafts.changePoll(`${SESSION}:m2`, { picks: { 1: 'yes' } })
    for (const session of ['s2', 's3', 's4']) {
      vi.advanceTimersByTime(1_000)
      drafts.changePoll(`p1/n1/${session}:a`, { picks: { 1: 'yes' } })
    }
    drafts.flushPolls()
    expect(Object.keys(stored()).sort()).toEqual([KEY, 'p1/n1/s2:a', 'p1/n1/s3:a', 'p1/n1/s4:a'])
    expect(stored()[KEY]?.message).toBe('the message')
  })

  it('is not pushed out by the copies /clear leaves, of which the last three stay too', async () => {
    const drafts = await store()
    const kept = () => Object.keys(stored()).sort()
    drafts.changePoll('p1/n1/old:a', { picks: { 1: 'yes' } })
    drafts.changePoll('p1/n1/s1:b', { picks: { 1: 'yes' } })
    const clear = (count: number) => {
      vi.advanceTimersByTime(1_000)
      drafts.pollsRenamed(`s${count}`, `s${count + 1}`, false)
      drafts.changePoll(`p1/n1/s${count + 1}:b`, { picks: { 1: 'yes', 2: 1 } })
      // The mark of a copy is there after a restart too.
      drafts.forgetPollsInMemory()
    }
    ;[1, 2, 3].forEach(clear)
    expect(kept()).toEqual(['old:a', 's1:b', 's2:b', 's3:b', 's4:b'].map((key) => `p1/n1/${key}`))
    clear(4)
    expect(kept()).toEqual(['old:a', 's2:b', 's3:b', 's4:b', 's5:b'].map((key) => `p1/n1/${key}`))
    // Filled in further, a copy is one of the Session's own again.
    drafts.changePoll('p1/n1/s2:b', { picks: { 1: 'yes' } })
    ;[5, 6, 7].forEach(clear)
    expect(kept()).toEqual(['old:a', 's2:b', 's5:b', 's6:b', 's7:b', 's8:b'].map((key) => `p1/n1/${key}`))
  })

  it('is no copy beside one: a Session with an answer of its own is not counted among the copies', async () => {
    const drafts = await store()
    drafts.changePoll('p1/n1/s1:a', { picks: { 1: 'yes' } })
    drafts.changePoll('p1/n1/s1:b', { picks: { 1: 'yes' } })
    drafts.pollsRenamed('s1', 's2', false)
    drafts.changePoll('p1/n1/s1:a', { picks: { 1: 'yes', 2: 1 } })
    for (const count of [2, 3, 4]) {
      vi.advanceTimersByTime(1_000)
      drafts.changePoll(`p1/n1/s${count}:b`, { picks: { 1: 'yes', 2: 1 } })
      drafts.pollsRenamed(`s${count}`, `s${count + 1}`, false)
    }
    drafts.changePoll('p1/n1/s5:b', { picks: { 1: 'yes' } })
    drafts.flushPolls()
    expect(Object.keys(stored()).filter((key) => key.startsWith('p1/n1/s1:'))).toEqual(['p1/n1/s1:a', 'p1/n1/s1:b'])
  })
})

describe('a storage that refuses', () => {
  // The poll says it to the person: poll.test.tsx.
  it('takes nothing from the window, and each later write tries again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const drafts = await store()
    const other = `${SESSION}:m2`
    drafts.changePoll(other, { picks: { 1: 'yes' } })
    drafts.flushPolls()
    storage.full = true
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.flushPolls()
    expect([error.mock.calls.length, Object.keys(stored())]).toEqual([1, [other]])
    expect(drafts.pollDraft(KEY).words).toEqual({ 1: 'on the server' })
    storage.full = false
    drafts.changePoll(other, { picks: { 1: 'yes', 2: 0 } })
    drafts.flushPolls()
    expect(stored()[KEY]?.words).toEqual({ 1: 'on the server' })
  })
})

describe('a Session that gets another id', () => {
  const next = 'p1/n1/s2:m1#abc'

  it('takes the answers along, and the old entry goes after the new one is stored', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.changePoll('p1/n1/s11:m1#abc', { words: { 1: 'another Session' } })
    drafts.flushPolls()
    storage.log = []
    drafts.pollsRenamed('s1', 's2', true)
    drafts.flushPolls()
    expect(storage.log).toEqual([`set ${next}`, `remove ${KEY}`])
    drafts.forgetPollsInMemory()
    expect([drafts.pollDraft(KEY), drafts.pollDraft(next).words]).toEqual([drafts.EMPTY_DRAFT, { 1: 'on the server' }])
    expect(drafts.pollDraft('p1/n1/s11:m1#abc').words).toEqual({ 1: 'another Session' })
  })

  it('leaves the old entry where it is while the storage refuses the new one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.flushPolls()
    storage.full = true
    drafts.pollsRenamed('s1', 's2', true)
    drafts.pollsRenamed('s2', 's3', true)
    drafts.flushPolls()
    expect(Object.keys(stored())).toEqual([KEY])
    storage.full = false
    drafts.flushPolls()
    expect(Object.keys(stored())).toEqual(['p1/n1/s3:m1#abc'])
  })

  it('is known by the id it resumed, where its view kept them', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.noteLivePolls('temporary', SESSION)
    drafts.pollsRenamed('temporary', 's2', true)
    expect(drafts.pollDraft(next).words).toEqual({ 1: 'on the server' })
  })

  it('after /clear has them too, and the old Session keeps a copy that is not on its way', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.markSent(KEY, 'the message')
    drafts.pollsRenamed('s1', 's2', false)
    expect([KEY, next].map((key) => [drafts.pollDraft(key).words[1], drafts.pollDraft(key).sending, drafts.pollDraft(key).message])).toEqual([
      ['on the server', 'no', null],
      ['on the server', 'sent', 'the message'],
    ])
  })

  it('after /clear and Resume of the old Session: what goes on from its copy is no copy', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { words: { 1: 'on the server' } })
    drafts.pollsRenamed('s1', 's2', false)
    drafts.pollsRenamed('s1', 's3', true)
    drafts.flushPolls()
    expect(Object.fromEntries(Object.entries(stored()).map(([key, { copy }]) => [key, copy]))).toEqual({ [next]: undefined, 'p1/n1/s3:m1#abc': undefined })
  })

  it('resumed on another Node has them there: the old Node keeps none, and an answer given there counts', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, words: { 1: 'on the server' } })
    drafts.changePoll('p2/n1/s1:m1#abc', { words: { 1: 'another Project' } })
    drafts.changePoll('p1/n1/s11:m1#abc', { words: { 1: 'another Session' } })
    drafts.changePoll('p1/n7/s1:m1#abc', { words: { 1: 'in S3' } })
    drafts.flushPolls()
    storage.log = []
    drafts.noteLivePolls('temporary', 'p1/n7/s1')
    drafts.flushPolls()
    expect(storage.log).toEqual(['set p1/n7/s1:m1#abc', `remove ${KEY}`])
    expect([drafts.pollDraft('p1/n7/s1:m1#abc').picks, drafts.pollDraft('p1/n7/s1:m1#abc').words]).toEqual([{ 2: 1 }, { 1: 'in S3' }])
    expect([drafts.pollDraft('p2/n1/s1:m1#abc').words[1], drafts.pollDraft('p1/n1/s11:m1#abc').words[1]]).toEqual(['another Project', 'another Session'])
  })

  it.each([
    ['the words written there later count, not the button pressed before them', 1, 2, [undefined, 'in S3']],
    ['the button pressed there later counts, and the words stay in sight', 2, 1, [1, 'in S3']],
  ])('where both Nodes have the question: %s (worfy-live-blocks ticket 06)', async (_name, pressed, written, expected) => {
    const drafts = await store()
    const press = () => drafts.changePoll(KEY, { picks: { 2: 1 } })
    const write = () => drafts.changePoll('p1/n7/s1:m1#abc', { words: { 2: 'in S3' } })
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1000 * pressed)
    press()
    now.mockReturnValue(1000 * written)
    write()
    now.mockRestore()
    drafts.noteLivePolls('temporary', 'p1/n7/s1')
    const { picks, words, at } = drafts.pollDraft('p1/n7/s1:m1#abc')
    expect([picks[2], words[2]]).toEqual(expected)
    expect(at).toBe(2000)
  })

  it('while an answer is on its way: main\'s word comes to the poll where it is by then', async () => {
    const drafts = await store()
    drafts.changePoll(KEY, { picks: { 2: 1 }, sending: 'now' })
    const follow = drafts.followPoll(KEY)
    drafts.pollsRenamed('s1', 's2', true)
    expect(follow.key()).toBe(next)
    follow.stop()
    drafts.pollsRenamed('s2', 's3', true)
    expect(follow.key()).toBe(next)
  })
})

describe('the Session a chat without a process keeps its polls under', () => {
  it('is the one they were filled in under, on whichever Node of the Project', async () => {
    const drafts = await store()
    drafts.changePoll('p1/n7/s1:m', { picks: { 1: 'yes' } })
    expect(drafts.knownSession('p1', 's1', 'p1/n1/s1')).toBe('p1/n7/s1')
    expect(drafts.knownSession('p2', 's1', 'p2/n1/s1')).toBe('p2/n1/s1')
    expect(drafts.knownSession('p1', '1', 'p1/n1/1')).toBe('p1/n1/1')
    drafts.changePoll('p1/n1/s1:m', { picks: { 1: 'yes' } })
    expect(drafts.knownSession('p1', 's1', 'p1/n1/s1')).toBe('p1/n1/s1')
  })
})
