// What a person can do on the page of a chat, and what stands there when they cannot: src/data/chat-page.ts.
import { describe, expect, it } from 'vitest'
import { footOf, jumpOf } from '../src/data/chat-page'
import { type Draft, MAYBE_SENT, NO_DRAFT, NOT_SENT } from '../src/data/drafts'
import type { ComputerView } from '../src/link/computers'

const ON: ComputerView = { id: 's', name: 'Studio Mac', state: 'on', slow: false, justLost: false, why: '', access: 'all', sleeping: false, lastSeen: null, address: '', build: '1', nearby: false, epoch: 1 }
const AWAY: ComputerView = { ...ON, state: 'away' }
const RUNS = { runs: true, read: true }
const CLOSED = { runs: false, read: true }
const TEXT: Draft = { ...NO_DRAFT, text: 'Sort it' }
const sent = (state: 'sending' | 'unknown'): Draft => ({ ...NO_DRAFT, sent: { text: 'Sort it', at: 1, state, mark: null } })

describe('a chat opened from a round of questions', () => {
  it.each<[string, { fresh: boolean; round: 'here' | 'seeking' | 'missing' }, boolean, 'go' | 'wait' | 'over']>([
    ['that waits goes to it', { fresh: true, round: 'here' }, true, 'go'],
    ['waits while it is read', { fresh: false, round: 'here' }, true, 'wait'],
    ['waits while the round is looked for further up', { fresh: true, round: 'seeking' }, false, 'wait'],
    ['that was answered meanwhile stays where it is, also when the next round comes', { fresh: true, round: 'here' }, false, 'over'],
    ['that was not found stays where it is', { fresh: true, round: 'missing' }, false, 'over'],
  ])('%s', (_what, chat, waits, to) => {
    expect(jumpOf(chat, waits)).toBe(to)
  })
})

describe('a chat that worfy runs', () => {
  it('is written to, one message after the other', () => {
    expect(footOf(ON, false, true, RUNS, TEXT)).toEqual({ shows: 'field', can: true, words: '', bad: false, unknown: false })
    expect(footOf(ON, false, true, RUNS, sent('sending'))).toMatchObject({ can: false, words: '' })
    expect(footOf(ON, false, true, RUNS, { ...NO_DRAFT, told: 'Autopilot stops' })).toMatchObject({ can: true, words: 'Autopilot stops', bad: false })
    expect(footOf(ON, false, true, RUNS, { ...TEXT, problem: 'The queue is full' })).toMatchObject({ can: true, words: 'The queue is full', bad: true })
  })

  it('keeps the text while the computer is not there, and says so', () => {
    expect(footOf(AWAY, true, true, RUNS, TEXT)).toMatchObject({ shows: 'field', can: false, words: NOT_SENT, bad: false })
    expect(footOf(AWAY, true, true, RUNS, NO_DRAFT)).toMatchObject({ shows: 'field', can: false, words: '' })
    // The connection is back, and the reason is over.
    expect(footOf(ON, false, true, RUNS, { ...TEXT, problem: NOT_SENT })).toMatchObject({ can: true, words: '' })
    // Before anything was read the list of the Project says that it runs.
    expect(footOf(AWAY, true, true, { runs: null, read: false }, NO_DRAFT)).toMatchObject({ shows: 'field', can: false })
    expect(footOf(ON, false, true, { runs: null, read: false }, TEXT)).toMatchObject({ shows: 'field', can: false })
    expect(footOf(ON, true, true, RUNS, TEXT)).toMatchObject({ can: false, words: NOT_SENT })
  })

  it('asks the person about a message nobody knows of, also when it cannot be written to', () => {
    for (const [view, chat] of [[ON, RUNS], [AWAY, RUNS], [ON, CLOSED], [{ ...ON, access: 'read' }, RUNS]] as const) expect(footOf(view, view !== ON, true, chat, sent('unknown'))).toMatchObject({ words: MAYBE_SENT, bad: true, unknown: true })
  })
})

it('a closed chat has Continue, once it was read and the computer is there', () => {
  expect(footOf(ON, false, false, CLOSED, NO_DRAFT)).toEqual({ shows: 'closed', can: true, words: 'This chat is closed', bad: false, unknown: false })
  for (const [view, old, chat] of [[AWAY, true, CLOSED], [ON, false, { runs: null, read: false }], [ON, false, { runs: false, read: false }]] as const) expect(footOf(view, old, false, chat, NO_DRAFT)).toMatchObject({ shows: 'closed', can: false })
})

it('with read access there is no field and no button, and the words why', () => {
  for (const chat of [RUNS, CLOSED]) expect(footOf({ ...ON, access: 'read' }, false, true, chat, TEXT)).toEqual({ shows: 'none', can: false, words: 'Read only. Full access is set on Studio Mac', bad: false, unknown: false })
})
