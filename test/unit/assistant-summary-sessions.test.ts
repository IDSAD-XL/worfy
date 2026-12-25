// What worfy notes of each Session for the text of the Assistant's Summary (worfy-polish ticket 370;
// src/main/assistant/summary/sessions.ts): what a later event does to an earlier one.
import { beforeEach, describe, expect, it } from 'vitest'
import type { AgentEvent, OpenRequestEvent } from '../../src/shared/agent/events'
import { ANSWERED_KEEP, SESSIONS_KEEP, SessionNotes, type NotedSessions } from '../../src/main/assistant/summary/sessions'
import { answers, asks, ends, prompt, says, turns } from '../summary-world'

let now: number
let news: number
let departing: boolean
let running: { sessionId: string; cwd: string; state: 'busy' | 'idle' | 'closed'; open?: OpenRequestEvent[] }[]
let send: (id: string, event: AgentEvent) => void
let notes: SessionNotes
beforeEach(() => {
  now = 1_000
  news = 0
  departing = false
  running = []
  const sessions: NotedSessions = {
    observe: (sink) => {
      send = sink
      return () => (send = () => undefined)
    },
    list: () => running,
    find: (id) => ({ openRequests: () => running.find((each) => each.sessionId === id)?.open ?? [] }),
    isDeparting: () => departing,
  }
  notes = new SessionNotes({ sessions, projectOf: () => 'p', now: () => now, changed: () => void (news += 1) })
})
const permission = { type: 'permission_request', requestId: 'r', toolName: 'Bash' } as unknown as AgentEvent

describe('SessionNotes', () => {
  it('takes the Sessions that run already, with what they ask', () => {
    running = [
      { sessionId: 'a', cwd: '/w', state: 'busy', open: [asks('q', 'Which one?') as OpenRequestEvent] },
      { sessionId: 'b', cwd: '/w', state: 'closed' },
    ]
    notes.start()
    expect(notes.list()).toMatchObject([{ id: 'a', projectId: 'p', state: 'works', open: [{ id: 'q', kind: 'question', text: 'Which one?' }] }])
  })

  it('a Session that gets its real id keeps its notes under it; one that starts a new conversation keeps none', () => {
    notes.start()
    send('new-1', prompt('Fix the login'))
    send('new-1', asks('q', 'Which one?'))
    send('real', { type: 'renamed', from: 'new-1', to: 'real' } as unknown as AgentEvent)
    expect(notes.list()).toMatchObject([{ id: 'real', asked: 'Fix the login', open: [{ id: 'q' }] }])
    send('next', { type: 'renamed', from: 'real', to: 'next', newConversation: true } as unknown as AgentEvent)
    expect(notes.list()).toMatchObject([{ id: 'next', asked: null, open: [], answered: [] }])
  })

  it('what the agent writes while it works is no news; its end is', () => {
    notes.start()
    send('a', prompt('Go'))
    send('a', says('One'))
    send('a', says('Two'))
    expect(news).toBe(1)
    send('a', ends())
    expect(news).toBe(2)
    expect(notes.list()[0]).toMatchObject({ state: 'ended', said: 'Two' })
  })

  it('the words of a Subagent, and the ones worfy puts in, are not what the agent said', () => {
    notes.start()
    send('a', prompt('Go'))
    send('a', says('Mine'))
    send('a', { ...says('Of a Subagent'), parentToolUseId: 'toolu_1' } as AgentEvent)
    send('a', { ...says('Put in'), synthetic: true } as AgentEvent)
    expect(notes.list()[0]).toMatchObject({ said: 'Mine' })
  })

  it('a turn stopped with no result has ended all the same; a message during one of its own begins a new one', () => {
    notes.start()
    send('a', prompt('Go'))
    send('a', turns('busy'))
    send('a', says('One'))
    send('a', turns('idle'))
    expect(notes.list()[0]).toMatchObject({ state: 'ended', byItself: false, said: 'One' })
    send('a', turns('busy'))
    expect(notes.list()[0]).toMatchObject({ state: 'works', byItself: true, saidLast: 'One', said: null })
    send('a', prompt('Stop that'))
    expect(notes.list()[0]).toMatchObject({ state: 'works', byItself: false, saidBefore: 'One', saidLast: null, asked: 'Stop that' })
  })

  it('a turn that ends leaves nothing it asked, and a stopped question is not an answered one', () => {
    notes.start()
    send('a', permission)
    send('a', asks('q', 'Which one?'))
    send('a', { type: 'question_resolved', requestId: 'q', outcome: 'cancelled', answers: {} } as unknown as AgentEvent)
    send('a', ends())
    expect(notes.list()[0]).toMatchObject({ open: [], answered: [] })
  })

  it('a request that waits on after the turn stays: at its end, at its error, and at the end of one with no result (worfy-polish 417)', () => {
    const open = asks('q', 'Which one?') as OpenRequestEvent
    running = [{ sessionId: 'a', cwd: '/w', state: 'busy', open: [open] }]
    notes.start()
    const waits = { open: [{ id: 'q', kind: 'question', text: 'Which one?' }] }
    send('a', ends())
    expect(notes.list()[0]).toMatchObject({ state: 'ended', ...waits })
    send('a', prompt('Go on'))
    send('a', { ...ends(), isError: true } as AgentEvent)
    expect(notes.list()[0]).toMatchObject({ state: 'error', ...waits })
    send('a', turns('busy'))
    send('a', turns('idle'))
    expect(notes.list()[0]).toMatchObject({ state: 'ended', ...waits })
    running[0]!.open = []
    send('a', answers('q', 'Which one?', 'The first'))
    expect(notes.list()[0]).toMatchObject({ open: [], answered: [{ question: 'Which one?', answer: 'The first' }] })
  })

  it('an error of the agent and the close of the Session leave nothing it asked', () => {
    for (const state of ['error', 'closed'] as const) {
      running = [{ sessionId: state, cwd: '/w', state: 'busy', open: [asks('q', 'Which one?') as OpenRequestEvent] }]
      const stop = notes.start()
      send(state, turns(state))
      expect(notes.list().find((each) => each.id === state)).toMatchObject({ state, open: [] })
      stop()
    }
  })

  it('an answer stands as the last word until the next message or the agent’s next words; it stays among the answered', () => {
    notes.start()
    const answered = { question: 'Which one?', answer: 'The first' }
    send('a', prompt('Go'))
    send('a', asks('q', 'Which one?'))
    send('a', answers('q', 'Which one?', 'The first'))
    expect(notes.list()[0]).toMatchObject({ settled: [answered] })
    send('a', prompt('Now the tests'))
    expect(notes.list()[0]).toMatchObject({ settled: [], answered: [answered] })
    send('a', asks('q2', 'Which one?'))
    send('a', answers('q2', 'Which one?', 'The first'))
    send('a', says('Then the first'))
    expect(notes.list()[0]).toMatchObject({ settled: [], answered: [answered, answered] })
  })

  it('keeps the last answers and the last Sessions, not all of them', () => {
    notes.start()
    for (let n = 0; n <= ANSWERED_KEEP; n++) {
      send('a', asks(`q${n}`, `Question ${n}?`))
      send('a', answers(`q${n}`, `Question ${n}?`, 'Yes'))
    }
    expect(notes.list()[0]!.answered.map((each) => each.question)).toEqual(Array.from({ length: ANSWERED_KEEP }, (_, n) => `Question ${n + 1}?`))
    for (let n = 0; n < SESSIONS_KEEP; n++) {
      now += 1
      send(`s${n}`, prompt('Go'))
    }
    expect(notes.list()).toHaveLength(SESSIONS_KEEP)
    expect(notes.list().some((each) => each.id === 'a')).toBe(false)
  })

  it('what the Sessions send while worfy quits is no news', () => {
    notes.start()
    send('a', prompt('Go'))
    departing = true
    send('a', { type: 'state', state: 'closed' } as AgentEvent)
    expect(notes.list()[0]).toMatchObject({ state: 'works' })
    expect(news).toBe(1)
  })
})
