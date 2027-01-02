// A round of questions on the phone (src/data/polls.ts): which one the computer names as waiting, what can be pressed and why not,
// and what the card says of an answer in each state.
import { describe, expect, it } from 'vitest'
import type { HomeAsk, HomeProjectShown } from '../../src/shared/home/read'
import type { HomeChat } from '../../src/shared/ipc/home'
import type { PollAnswer } from '../../src/shared/polls/answer'
import { parseRound, type Round } from '../../src/shared/polls/round'
import { roundInWords } from '../../src/shared/polls/text'
import type { ComputerHome } from '../src/data/home'
import { askedRound, isAsked, NO_POLL, pollCan, pollCard, type PollEntry, type PollStands } from '../src/data/polls'
import type { ComputerView } from '../src/link/computers'

const roundOf = (...titles: string[]): Round => parseRound(titles.map((title, at) => `\u2753 **Q${at + 1}** - **${title}**: Which one?\n\n\u27a1\ufe0f The first.`).join('\n\n---\n\n')) as Round
const ROUND = roundOf('Storage', 'Retries')
const WORDS = '2 questions: Storage, Retries'

const view = (over: Partial<ComputerView> = {}): ComputerView => ({ id: 's', name: 'Studio Mac', state: 'on', slow: false, justLost: false, why: '', access: 'all', sleeping: false, lastSeen: 1, address: '', build: '1', nearby: false, epoch: 1, ...over })
const home: ComputerHome = { projects: [], fresh: true, at: null, problem: '' }

describe('the round the computer names', () => {
  const chat: HomeChat = { nodeId: 'n1', sessionId: 'live-1', sdkSessionId: 'sdk-1', kind: 'session', title: 'Returns', state: 'idle', at: 5, now: null, tasks: 0 }
  const ask = (over: object = {}): HomeAsk => ({ known: true, id: 'session:live-1:poll', verb: 'Answer', kind: 'session-question', title: 'Returns', text: WORDS, since: 3, target: { kind: 'session', sessionId: 'live-1' }, answerHere: false, sent: null, ...over }) as HomeAsk
  const project = (...asks: HomeAsk[]): HomeProjectShown => ({ id: 'kite', name: 'kite', path: '/home/user/kite', paused: false, at: 5, asks, asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [chat], finished: [], results: [], next: [] })

  it('is the one of this chat, by its Node or by its history', () => {
    expect(askedRound(project(ask()), { node: 'n1', session: null })).toBe(WORDS)
    expect(askedRound(project(ask()), { node: null, session: 'sdk-1' })).toBe(WORDS)
    expect(askedRound(project(ask()), { node: 'n2', session: 'sdk-2' })).toBeNull()
    expect(askedRound(project(ask({ target: { kind: 'session', sessionId: 'live-2' } })), { node: 'n1', session: null })).toBeNull()
  })

  it('is no open question with a request, and no error of the Session', () => {
    expect(askedRound(project(ask({ target: { kind: 'session', sessionId: 'live-1', requestId: 'r1' } })), { node: 'n1', session: null })).toBeNull()
    expect(askedRound(project(ask({ kind: 'session-error', text: 'The process ended' })), { node: 'n1', session: null })).toBeNull()
  })

  it.each<[string, string, boolean]>([
    ['the same words', WORDS, true],
    ['after the topic of a Product Session', `What next: ${WORDS}`, true],
    ['cut at its end', '2 questions: Storage, Ret\u2026', true],
    ['a value hidden there alone', '2 questions: \u2039NAME_1\u203a, Retries', true],
    ['another count with a hidden value', '3 questions: \u2039NAME_1\u203a, Retries, Logo', false],
    ['another title', '2 questions: Storage, Logo', false],
    ['the beginning alone, and not cut', '2 questions: Storage', false],
  ])('%s', (_what, words, is) => {
    expect(roundInWords(ROUND)).toBe(WORDS)
    expect(isAsked(words, ROUND)).toBe(is)
  })
})

describe('what can be done with an open round', () => {
  const around = { view: view(), home, asked: WORDS, chat: { runs: true, fresh: true, turn: false }, busy: false }
  const can = (over: Partial<Omit<typeof around, 'asked'>> & { asked?: string | null; chat?: { runs: boolean | null; fresh: boolean; turn: boolean } } = {}) => pollCan(ROUND, { ...around, ...over })

  it('is answered when the computer names it', () => expect(can()).toEqual({ reads: false, fill: true, send: true, why: '' }))

  it('a phone that may only read has no button and no field', () => {
    expect(can({ view: view({ access: 'read' }) })).toEqual({ reads: true, fill: false, send: false, why: 'Read only. Full access is set on Studio Mac' })
  })

  it.each<[string, Parameters<typeof can>[0], { fill: boolean; why: RegExp }]>([
    ['without a connection', { view: view({ state: 'away' }) }, { fill: false, why: /^Studio Mac is not connected\. What you filled in stays here\.$/ }],
    ['by an old list', { home: { ...home, fresh: false, problem: 'The list did not come', at: null } }, { fill: false, why: /The list did not come/ }],
    ['in a closed chat', { chat: { runs: false, fresh: true, turn: false } }, { fill: false, why: /closed/ }],
    ['before the chat was read', { chat: { runs: true, fresh: false, turn: false } }, { fill: false, why: /^$/ }],
    ['while another message is on its way', { busy: true }, { fill: true, why: /on its way/ }],
    ['while the turn that asks still runs', { asked: null, chat: { runs: true, fresh: true, turn: true } }, { fill: true, why: /ended its turn/ }],
    ['that the computer does not name', { asked: null }, { fill: true, why: /Studio Mac does not show these questions as waiting/ }],
    ['while it names another one', { asked: '1 question: Logo' }, { fill: true, why: /Studio Mac does not show/ }],
  ])('%s nothing goes, and the card says why', (_what, over, { fill, why }) => {
    expect(can(over)).toEqual({ reads: false, fill, send: false, why: expect.stringMatching(why) })
  })
})

describe('the card', () => {
  const given = (...all: PollAnswer['given'][]): PollAnswer[] => ROUND.questions.map(({ n, title }, at) => ({ n, title, given: all[at] ?? null }))
  const [YES, NO] = [{ kind: 'yes' } as const, { kind: 'no' } as const]
  const filled: PollEntry = { ...NO_POLL, picks: { 1: 'yes' } }
  const answered = (elsewhere: boolean, ...all: PollAnswer['given'][]): PollStands => ({ is: 'answered', answers: given(...all), text: 'x', elsewhere })

  const own = (text: string) => ({ kind: 'own', text }) as const
  const written: PollEntry = { ...NO_POLL, words: { 1: 'with Ada and Bob \n' } }
  const SENT = { state: 'unknown', text: 'x' } as const

  it.each<[string, PollStands, PollEntry, { state: 'sending' | 'unknown'; text: string } | null, object]>([
    ['one of the computer waits in the queue, and nobody knows whether ours arrived', { is: 'queued', answers: given(NO), text: 'y' }, filled, SENT, { title: 'Already answered', unsent: [given(YES)[0]] }],
    ['the same with more answers than ours', { is: 'queued', answers: given(YES, NO), text: 'y' }, filled, SENT, { title: 'Already answered', unsent: [] }],
    ['ours waits, and the phone did not know that it arrived', { is: 'queued', answers: given(NO), text: 'x' }, filled, SENT, { title: 'You answered', unsent: [] }],
    ['the same with a hidden value', { is: 'queued', answers: given(own('with \u2039NAME_1\u203a and \u2039NAME_2\u203a')), text: 'y' }, written, SENT, { title: 'You answered', unsent: [] }],
    ['answered with a value that is hidden there', answered(false, own('with \u2039NAME_1\u203a and \u2039NAME_2\u203a')), written, null, { title: 'Answered', unsent: [] }],
    ['answered with other words around a hidden value', answered(true, own('without \u2039NAME_1\u203a and \u2039NAME_2\u203a')), written, null, { title: 'Already answered', unsent: [{ n: 1 }] }],
    ['answered with more words after it', answered(true, own('with \u2039NAME_1\u203a and \u2039NAME_2\u203a today')), written, null, { title: 'Already answered', unsent: [{ n: 1 }] }],
    ['taken out of the queue, and something else was written', { is: 'chat' }, { ...filled, message: 'x' }, null, { title: 'Already answered', note: 'Answered in the chat. The agent did not get your answers.', unsent: [given(YES)[0]], unsentWords: 'Filled in here' }],
    ['taken out of the queue, and newer questions came', { is: 'replaced' }, { ...filled, message: 'x' }, null, { title: 'Already answered', note: 'Newer questions stand below. The agent did not get your answers.', unsent: [given(YES)[0]] }],
    ['open', { is: 'open' }, filled, null, { shows: 'questions', title: '2 questions wait for you' }],
    ['its answer goes', { is: 'open' }, filled, { ...SENT, state: 'sending' }, { shows: 'answers', title: 'Sending your answers', answers: given(YES) }],
    ['nobody knows whether it arrived', { is: 'open' }, filled, SENT, { title: 'Not known whether your answers arrived', answers: given(YES) }],
    ['it arrived, and the chat does not show it yet', { is: 'open' }, { ...filled, message: 'x' }, null, { title: 'You answered', answers: given(YES), back: false }],
    ['it waits in the queue', { is: 'queued', answers: given(YES), text: 'x' }, { ...filled, message: 'x' }, null, { title: 'You answered', unsent: [] }],
    ['one of the computer waits in the queue', { is: 'queued', answers: given(NO), text: 'y' }, filled, null, { title: 'Already answered', answers: given(NO), unsent: [given(YES)[0]] }],
    ['answered from here', answered(false, YES), NO_POLL, null, { title: 'Answered', answers: given(YES), unsent: [] }],
    ['answered at the computer', answered(true, NO), NO_POLL, null, { title: 'Already answered', answers: given(NO), unsent: [] }],
    ['the same with something filled in here', answered(true, NO), filled, null, { title: 'Already answered', unsent: [given(YES)[0]] }],
    ['answered in words', { is: 'chat' }, NO_POLL, null, { title: 'Answered in the chat', note: '' }],
    ['replaced with something filled in', { is: 'replaced' }, filled, null, { title: 'Already answered', note: 'Newer questions stand below. Nothing was sent from here.', unsent: [given(YES)[0]] }],
  ])('%s', (_what, stands, entry, sent, card) => {
    expect(pollCard(stands, ROUND, entry, sent, false)).toMatchObject(card)
  })

  it('an answer that nothing shows can be taken back', () => {
    expect(pollCard({ is: 'open' }, ROUND, { ...filled, message: 'x' }, null, true)).toMatchObject({ title: 'You answered', back: true, note: expect.stringContaining('did not get it') })
  })

  it('one question is said as one', () => {
    expect(pollCard({ is: 'open' }, roundOf('Storage'), NO_POLL, null, false).title).toBe('1 question waits for you')
  })
})
