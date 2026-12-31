// The words the phone shows of a Project (worfy-mobile ticket 04): every one that src/shared/home/words.ts can say.
import { describe, expect, it } from 'vitest'
import type { HomeAsk } from '../../src/shared/home/read'
import { ageOf, askWord, atComputerWords, chatWord, projectWord, runWords, tasksWords, waveWords } from '../../src/shared/home/words'
import type { HomeRun } from '../../src/shared/ipc/home'

const run = (over: Partial<HomeRun> = {}): HomeRun => ({ epic: 'returns', status: 'running', stopping: false, stoppedByYou: false, cutOff: false, waitingFor: null, resumesAt: null, wave: 4, waves: 6, done: 3, total: 8, endsBy: null, tickets: [], ...over })
const NOTHING = { counts: { review: 0, accept: 0, waits: 0 }, run: null, orchestrator: null, live: [], paused: false }
const ASK = { id: 'a', verb: 'Answer', kind: 'session-question', title: 'Fix the login', text: 'Which plan?', since: 3, target: { kind: 'session', sessionId: 's1' }, answerHere: true, sent: null, known: true } as const satisfies HomeAsk

describe('a Project, a chat and an Ask', () => {
  it.each([
    ['Waits for you', { counts: { review: 0, accept: 0, waits: 2 } }],
    ['Stopped', { run: run({ status: 'stopped' }) }],
    ['Works', { run: run() }],
    ['Nothing runs', {}],
    ['Nothing runs, paused', { paused: true }],
  ])('a Project: %s', (word, facts) => {
    expect(projectWord({ ...NOTHING, ...facts })).toBe(word)
  })

  it.each([
    ['Waits for you', 'needs_permission', 2],
    ['Ended in an error', 'error', 0],
    ['Closed', 'closed', 0],
    ['Starts', 'starting', 0],
    ['Works', 'busy', 0],
    ['Works', 'idle', 1],
    ['Idle', 'idle', 0],
  ] as const)('a chat: %s', (word, state, tasks) => {
    expect(chatWord({ state, tasks })).toBe(word)
  })

  it('the background tasks of a chat are counted', () => {
    expect([0, 1, 3].map(tasksWords)).toEqual(['', '1 background task', '3 background tasks'])
  })

  it.each([
    ['Question', ASK],
    ['Permission', { ...ASK, verb: 'Allow', kind: 'permission' }],
    ['Stopped', { ...ASK, verb: 'Resume', kind: 'run-failed' }],
    ['Review', { ...ASK, verb: 'Review', kind: 'pull-requests' }],
    ['Accept', { ...ASK, verb: 'Accept', kind: 'checks' }],
    ['Question', { ...ASK, kind: 'ticket', form: 'question' }],
    ['Your step', { ...ASK, kind: 'ticket', form: 'action' }],
    ['Sent', { ...ASK, kind: 'ticket', form: 'question', sent: { at: 4, state: 'sent' } }],
    ['Sent, not recorded yet', { ...ASK, kind: 'ticket', form: 'question', sent: { at: 4, state: 'not-recorded' } }],
    ['Waits for you', { known: false, id: 'budget:1', title: 'Budget', text: 'Raise it?', since: 3 }],
  ] as const)('an Ask: %s', (word, ask) => {
    expect(askWord(ask as HomeAsk)).toBe(word)
  })

  it('what waits at the computer is counted', () => {
    expect(atComputerWords({ review: 2, accept: 1, waits: 2 })).toBe('2 to review, 1 to accept')
    expect(atComputerWords({ review: 0, accept: 3, waits: 1 })).toBe('3 to accept')
    expect(atComputerWords({ review: 0, accept: 0, waits: 4 })).toBe('')
  })
})

describe('the run of Autopilot', () => {
  const when = (at: number): string => `<${at}>`
  it.each([
    ['Autopilot runs \u201creturns\u201d', 'Wave 4 of 6', {}],
    ['Autopilot runs \u201creturns\u201d', 'Wave 4 of 6, by about <7>', { endsBy: 7 }],
    ['Autopilot runs \u201creturns\u201d', '3 of 8 ready in \u201creturns\u201d', { wave: null, waves: null }],
    ['Autopilot runs \u201creturns\u201d', '\u201creturns\u201d', { wave: null, waves: null, done: 0, total: 0 }],
    ['Autopilot runs', '', { epic: null, wave: null, waves: null, done: 0, total: 0 }],
    ['Autopilot stops', 'When the Tickets in work are ready', { stopping: true }],
    // A Stop while the run waits: it takes nothing new either.
    ['Autopilot stops', 'When the Tickets in work are ready', { status: 'waiting', stopping: true, waitingFor: 'limits' }],
    ['Autopilot waits', 'For the Limits, goes on at <9>', { status: 'waiting', waitingFor: 'limits', resumesAt: 9 }],
    ['Autopilot waits', 'The share of the Limits for today is used', { status: 'waiting', waitingFor: 'daily-share' }],
    ['Autopilot waits', 'The 5-hour Limits are full', { status: 'waiting', waitingFor: 'five-hour' }],
    ['Autopilot waits', 'Outside its start window', { status: 'waiting', waitingFor: 'start-window' }],
    ['Autopilot waits', 'After an API error', { status: 'waiting', waitingFor: 'retry' }],
    ['Autopilot waits', 'For the Orchestrator, which is busy', { status: 'waiting', waitingFor: 'orchestrator' }],
    ['Autopilot waits', 'Goes on at <9>', { status: 'waiting', waitingFor: 'the moon', resumesAt: 9 }],
    ['Autopilot waits', 'Wave 4 of 6', { status: 'waiting', waitingFor: 'the moon' }],
    ['You stopped Autopilot', '3 of 8 ready in \u201creturns\u201d', { status: 'stopped', stoppedByYou: true }],
    ['Autopilot stopped', '3 of 8 ready in \u201creturns\u201d', { status: 'stopped' }],
    ['Autopilot was cut off by a restart', '3 of 8 ready in \u201creturns\u201d', { status: 'stopped', cutOff: true }],
  ] as [string, string, Partial<HomeRun>][])('%s / %s', (title, note, over) => {
    expect(runWords(run(over), when)).toEqual({ title, note })
  })

  it('counts the Tickets of its Wave', () => {
    const tickets: HomeRun['tickets'] = [{ num: 1, title: 'One', state: 'done' }, { num: 2, title: 'Two', state: 'work' }]
    expect(waveWords(run({ tickets }))).toEqual({ title: 'returns, Wave 4 of 6', ready: '1 of 2 ready' })
    expect(waveWords(run({ tickets, wave: null }))).toEqual({ title: 'returns', ready: '1 of 2 ready' })
    expect(waveWords(run())).toBeNull()
    expect(waveWords(run({ tickets, epic: null }))).toBeNull()
  })
})

it('an age is said in the largest part that says enough', () => {
  const [minute, hour, day] = [60_000, 3_600_000, 86_400_000]
  const ages: [string, number][] = [['now', -hour], ['now', 0], ['now', minute - 1], ['1 min', minute], ['59 min', hour - 1], ['1 h', hour], ['1 h 20 min', hour + 20 * minute], ['2 h', 3 * hour - 1], ['23 h', day - 1], ['1 day', day], ['13 days', 13.5 * day], ['59 days', 59 * day], ['2 months', 60 * day], ['7 months', 214 * day]]
  expect(ages.map(([, age]) => ageOf(1e12 - age, 1e12))).toEqual(ages.map(([words]) => words))
})
