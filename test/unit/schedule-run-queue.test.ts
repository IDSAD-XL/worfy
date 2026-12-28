// What a person wrote to a scheduled run, after a restart of worfy (src/main/schedules/run-queue.ts, worfy-polish ticket 478),
// over fakes: the Session that takes the queue, the Node that keeps it, and the runs no line will go on with. The whole way
// from the quit to the next start is checked in test/contract/schedule-run-handover.test.ts.
import { describe, expect, it, vi } from 'vitest'
import { NodeGoneError, type RestartMark } from '../../src/main/agent/continuity'
import { holdOverRuns, runQueues, RUN_NOT_CONTINUED } from '../../src/main/schedules/run-queue'
import type { LiveSession } from '../../src/shared/agent/live-sessions'
import type { Schedule, ScheduledRun } from '../../src/shared/schedules/schedule'

const record = (items: LiveSession['queue']['items'], held = false): LiveSession => ({ nodeId: 'node-run', kind: 'session-node', vendor: 'claude', vendorSessionId: 'sdk-run', state: 'busy', queue: { items, held }, runId: null, lastEventAt: 1, continuedAt: [] })
const NEXT = { text: 'and the docs', files: ['/repo/notes.md'], images: [] }

function world(left: LiveSession | null) {
  const steps: string[] = []
  const live = { notRead: () => false, runQueue: (): LiveSession | null => left, releaseRun: vi.fn(() => void steps.push('release')) }
  const nodes = { interrupted: vi.fn<(projectId: string, nodeId: string, mark: RestartMark) => void>() }
  const session = { adoptQueue: vi.fn(() => void steps.push('adopt')), notice: vi.fn() }
  const log = vi.fn()
  return { queues: runQueues({ live, nodes, now: () => 7, log }), live, nodes, session, steps, log }
}

describe('runQueues', () => {
  it('gives the Session the queue as it was, not as worfy’s own word, and lets the file go after it', () => {
    const { queues, session, steps } = world(record([NEXT]))
    expect(queues.waits('p1', 'node-run')).toBe(true)
    queues.give('p1', 'node-run', session)
    expect(session.adoptQueue).toHaveBeenCalledWith(expect.objectContaining({ paused: false, items: [{ id: expect.any(String) as string, text: 'and the docs', attachments: [expect.objectContaining({ path: '/repo/notes.md' })] }] }))
    expect(steps).toEqual(['adopt', 'release'])
    expect(session.notice).not.toHaveBeenCalled()
  })

  it('a message of images alone has nothing left to give, and the chat says so', () => {
    const { queues, session, steps } = world(record([{ text: '', files: [], images: ['shot.png'] }]))
    queues.give('p1', 'node-run', session)
    expect(steps).toEqual(['release'])
    expect(session.notice).toHaveBeenCalledWith('worfy: 1 image of the queue did not survive the restart')
  })

  it('a Session that refuses the queue leaves it in the file', () => {
    const { queues, live, session } = world(record([NEXT]))
    session.adoptQueue.mockImplementation(() => {
      throw new Error('closed')
    })
    expect(() => queues.give('p1', 'node-run', session)).toThrow('closed')
    expect(live.releaseRun).not.toHaveBeenCalled()
  })

  it('without a message: nothing is given, held or let go', () => {
    const { queues, live, nodes, session } = world(null)
    expect(queues.waits('p1', 'node-run')).toBe(false)
    queues.give('p1', 'node-run', session)
    queues.hold('p1', 'node-run')
    expect([live.releaseRun, nodes.interrupted, session.adoptQueue].flatMap((each) => each.mock.calls)).toEqual([])
  })

  it('while live-sessions.json cannot be read a message counts as waiting, and nothing is held or let go (worfy-polish ticket 521)', () => {
    const { queues, live, nodes, session, log } = world(null)
    live.notRead = () => true
    live.runQueue = () => {
      throw new Error('live-sessions.json of p1 cannot be read')
    }
    expect(queues.waits('p1', 'node-run')).toBe(true)
    expect(() => queues.give('p1', 'node-run', session)).toThrow('cannot be read')
    queues.hold('p1', 'node-run')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('waits for the next start'), expect.anything())
    expect([live.releaseRun, nodes.interrupted, session.adoptQueue].flatMap((each) => each.mock.calls)).toEqual([])
  })

  it('held at the Node: its Session gets the message held, with nothing sent for the turn cut off', () => {
    const { queues, live, nodes } = world(record([NEXT]))
    queues.hold('p1', 'node-run')
    expect(nodes.interrupted).toHaveBeenCalledWith('p1', 'node-run', expect.objectContaining({ at: 7, reason: RUN_NOT_CONTINUED, sessionId: 'sdk-run', run: true }))
    expect(nodes.interrupted.mock.calls[0]?.[2].delivery).toMatchObject({ text: null, queue: { paused: true, items: [{ text: 'and the docs' }] } })
    expect(live.releaseRun).not.toHaveBeenCalled()
  })

  it.each([
    ['a Node that is gone takes the message with it', new NodeGoneError('gone'), 1],
    ['any other failure leaves it to the next start', new Error('no layout'), 0],
  ])('%s', (_what, error, released) => {
    const { queues, live, nodes, log } = world(record([NEXT]))
    nodes.interrupted.mockImplementation(() => {
      throw error
    })
    queues.hold('p1', 'node-run')
    expect(live.releaseRun).toHaveBeenCalledTimes(released)
    // The log never has the words of the person.
    expect(log).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(log.mock.calls)).not.toContain('and the docs')
  })
})

describe('holdOverRuns', () => {
  const schedule = (id: string) => ({ id, projectId: 'p1' }) as Schedule
  const line = (nodeId: string | null, over = false) => ({ nodeId, outcome: over ? { kind: 'interrupted' } : null }) as ScheduledRun

  it('holds what no line under way will: a run that is over, one without its Schedule, one whose history cannot be read; the rest is the scheduler’s', () => {
    const hold = vi.fn()
    const lines: Record<string, ScheduledRun[]> = { a: [line('under-way'), line(null), line('over', true)] }
    const store = {
      list: () => [schedule('a'), schedule('broken')],
      history: (id: string) => {
        const found = lines[id]
        if (found === undefined) throw new Error('not readable')
        return found
      },
    }
    holdOverRuns({ hold }, ['under-way', 'over', 'deleted'].map((nodeId) => ({ projectId: 'p1', nodeId })), store)
    expect(hold.mock.calls).toEqual([
      ['p1', 'over'],
      ['p1', 'deleted'],
    ])
  })

  it('reads no history when nothing was left', () => {
    const store = { list: vi.fn(() => []), history: vi.fn(() => []) }
    holdOverRuns({ hold: vi.fn() }, [], store)
    expect(store.list).not.toHaveBeenCalled()
  })
})
