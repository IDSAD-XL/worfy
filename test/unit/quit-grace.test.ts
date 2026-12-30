// The quit's coordinator (src/main/quit-grace.ts, worfy-continuity ticket 04): the order of its steps, the grace
// for the external calls on the test's clock, Quit now, the shutdown of the system on each platform, and the halt
// of the registry — every Session interrupted, closed, and its process killed with SIGKILL after EXIT_WAIT_MS
// (ADR-0064) before the records are written.
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveSessions } from '../../src/main/agent/live-sessions'
import { EXIT_WAIT_MS, KILL_EXIT_MS } from '../../src/main/agent/session/process'
import { SessionRegistry } from '../../src/main/agent/session/registry'
import { followShutdown, GRACE_MS, OpenCalls, QuitGrace, quitSteps, SUBAGENT_LOOK_MS, subagentOpenCalls, type OpenCall, type QuitClock, type QuitGraceDeps } from '../../src/main/quit-grace'
import type { SessionHandle, SessionPart } from '../../src/main/vendors/session'
import type { AgentEvent } from '../../src/shared/agent/events'
import { LIVE_SESSIONS_FILE, type LiveSession } from '../../src/shared/agent/live-sessions'
import type { SuspendCause } from '../../src/shared/autopilot/journal'
import type { QuitGraceView, QuitQuestion } from '../../src/shared/ipc/quit-grace'
import { ElectronQuit } from '../electron-quit'
import { parseLiveSessions } from '../live-sessions'
import { removeTestTree } from '../remove'
import { ms } from '../time-scale'

/** The test's clock: time moves and timers fire only when the test says so. */
class TestClock implements QuitClock {
  at = 1_000_000
  private next = 1
  private readonly timers = new Map<number, { at: number; fire: () => void }>()
  now = (): number => this.at
  setTimeout = (fire: () => void, delay: number): number => {
    const id = this.next++
    this.timers.set(id, { at: this.at + delay, fire })
    return id
  }
  clearTimeout = (handle: unknown): void => void this.timers.delete(handle as number)
  advance(delay: number): void {
    this.at += delay
    for (const [id, timer] of [...this.timers].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > this.at || !this.timers.delete(id)) continue
      timer.fire()
    }
  }
}

const use = (id: string, command: string, parent: string | null = null): AgentEvent => ({ type: 'tool_use', id, name: 'Bash', input: { command }, parentToolUseId: parent })
const done = (id: string, parent: string | null = null): AgentEvent => ({ type: 'tool_result', toolUseId: id, content: 'ok', isError: false, parentToolUseId: parent })
const asks = (requestId: string, toolUseId: string): AgentEvent => ({
  type: 'permission_request',
  requestId,
  subject: 'Bash',
  toolName: 'Bash',
  toolUseId,
  input: {},
  title: null,
  description: null,
  blockedPath: null,
  suggestions: [],
  options: [{ id: 'allow', label: 'Allow', kind: 'allow' }],
})
const answered = (requestId: string, decision = 'allow'): AgentEvent => ({ type: 'permission_resolved', requestId, decision })
const result = (): AgentEvent =>
  ({
    type: 'result',
    subtype: 'success',
    isError: false,
    error: null,
    text: 'done',
    costUsd: 0,
    durationMs: 1,
    numTurns: 1,
    usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    terminalReason: null,
    interrupted: false,
  }) as AgentEvent

/** Lets every settled promise run its callbacks, and the quit of the coordinator go: it waits for the next timer turn. */
const flush = async (): Promise<void> => {
  for (let round = 0; round < 20; round++) await Promise.resolve()
  await new Promise((done) => setTimeout(done, 0))
}

/** A coordinator over steps that log what they do, the open calls of `calls`, and the test's clock. */
function coordinator(options: { halt?: () => Promise<void>; subagentCalls?: () => Promise<OpenCall[]>; unsaved?: () => QuitQuestion['canvases']; stillUnsaved?: () => QuitQuestion['canvases']; chatWorks?: () => boolean; quit?: () => void } = {}) {
  const clock = new TestClock()
  const calls = new OpenCalls()
  const log: string[] = []
  const views: QuitGraceView[] = []
  const deps: QuitGraceDeps = {
    depart: () => void log.push('depart'),
    halt: async () => {
      log.push('halt')
      await options.halt?.()
      log.push('halted')
    },
    record: async (cause: SuspendCause) => void log.push(`record ${cause}`),
    calls,
    show: (view) => void views.push(view),
    quit: () => {
      log.push('quit')
      options.quit?.()
    },
    clock,
    ...(options.subagentCalls === undefined ? {} : { subagentCalls: options.subagentCalls }),
    ...(options.unsaved === undefined ? {} : { unsaved: options.unsaved }),
    ...(options.stillUnsaved === undefined ? {} : { stillUnsaved: options.stillUnsaved }),
    ...(options.chatWorks === undefined ? {} : { chatWorks: options.chatWorks }),
  }
  const grace = new QuitGrace(deps)
  return { grace, clock, calls, log, views }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the quit coordinator', () => {
  it('departs, waits for the calls, halts, writes the records, then lets the quit go — in that order', async () => {
    const { grace, clock, calls, log, views } = coordinator()
    calls.sink('s1', { type: 'prompt', text: 'go' })
    calls.sink('s1', use('t1', 'git push origin demo/01'))
    const event = { preventDefault: vi.fn() }
    grace.beforeQuit(event)
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    await flush()
    // Departed at once; the wait holds the halt back while git push has no result.
    expect(log).toEqual(['depart'])
    expect(views.at(-1)).toEqual({ stage: 'waiting', calls: [{ id: 't1', description: 'git push origin demo/01' }], total: 1, leftMs: GRACE_MS })
    clock.advance(10_000)
    calls.sink('s1', done('t1'))
    await flush()
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
    // The window said the agents were being stopped, and closed before the quit went.
    expect(views.slice(-2)).toEqual([{ stage: 'stopping', calls: [{ id: 't1', description: 'git push origin demo/01' }], total: 1, leftMs: 0 }, null])
    // Let go: the next before-quit passes, and nothing runs again.
    const again = { preventDefault: vi.fn() }
    grace.beforeQuit(again)
    expect(again.preventDefault).not.toHaveBeenCalled()
    expect(log.filter((entry) => entry === 'depart')).toHaveLength(1)
  })

  it('without external calls it neither waits nor opens the window', async () => {
    const { grace, calls, log, views } = coordinator()
    // A local command and a finished push wait for nothing.
    calls.sink('s1', use('t1', 'ls -la'))
    calls.sink('s1', use('t2', 'git push origin main'))
    calls.sink('s1', done('t2'))
    await grace.leave('quit')
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
    expect(views).toEqual([])
  })

  it('waits no longer than GRACE_MS by its clock for a call that never gets its result', async () => {
    const { grace, clock, calls, log } = coordinator()
    calls.sink('s1', use('t1', 'gh pr merge 12 --squash'))
    void grace.leave('quit')
    await flush()
    clock.advance(GRACE_MS - 1)
    await flush()
    expect(log).toEqual(['depart'])
    clock.advance(1)
    await flush()
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
  })

  it('Quit now ends the wait at once', async () => {
    const { grace, calls, log } = coordinator()
    calls.sink('s1', use('t1', 'git push'))
    void grace.leave('quit')
    await flush()
    expect(log).toEqual(['depart'])
    grace.quitNow()
    await flush()
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
  })

  it('a second quit during the steps is held and starts nothing new; "Restart now" writes the cause update', async () => {
    const { grace, calls, log } = coordinator()
    calls.sink('s1', use('t1', 'git push'))
    const update = grace.leave('update')
    const event = { preventDefault: vi.fn() }
    grace.beforeQuit(event)
    expect(event.preventDefault).toHaveBeenCalled()
    grace.quitNow()
    await update
    expect(log).toEqual(['depart', 'halt', 'halted', 'record update', 'quit'])
  })

  it('a shutdown of the system departs and writes the records with shutdown, with no grace and no halt', async () => {
    const { grace, calls, log, views } = coordinator()
    calls.sink('s1', use('t1', 'git push'))
    await grace.shutdown()
    expect(log).toEqual(['depart', 'record shutdown', 'quit'])
    expect(views).toEqual([])
  })

  it('a shutdown during the grace ends it: no halt, the records with shutdown', async () => {
    const { grace, calls, log } = coordinator()
    calls.sink('s1', use('t1', 'git push'))
    void grace.leave('quit')
    await flush()
    await grace.shutdown()
    expect(log).toEqual(['depart', 'record shutdown', 'quit'])
  })
})

describe('the quit of Electron goes to its end (worfy-polish ticket 608)', () => {
  /** Without a live Session every step is over within the microtasks of the first `before-quit`; the halt of one takes time. */
  const HALTS = { 'no live Session': undefined, 'a live Session': () => new Promise<void>((done) => setTimeout(done, 5)) }
  const WAYS = {
    'a quit by the person': { begin: (app: ElectronQuit) => app.quit(), cause: 'quit' },
    '"Restart now"': { begin: (_app: ElectronQuit, grace: QuitGrace) => void grace.leave('update'), cause: 'update' },
    '"Restart now" and a quit right after it': {
      begin: (app: ElectronQuit, grace: QuitGrace) => {
        void grace.leave('update')
        app.quit()
      },
      cause: 'update',
    },
    'a shutdown of the system': { begin: (_app: ElectronQuit, grace: QuitGrace) => void grace.shutdown(), cause: 'shutdown' },
    'a shutdown of the system that quits worfy too': {
      begin: (app: ElectronQuit, grace: QuitGrace) => {
        void grace.shutdown()
        app.quit()
      },
      cause: 'shutdown',
    },
  } as const
  const cases = Object.keys(WAYS).flatMap((way) => Object.keys(HALTS).map((sessions) => [way, sessions] as [keyof typeof WAYS, keyof typeof HALTS]))

  it.each(cases)('%s, with %s', async (way, sessions) => {
    const app = new ElectronQuit()
    const halt = HALTS[sessions]
    const { grace, log } = coordinator({ quit: () => app.quit(), ...(halt === undefined ? {} : { halt }) })
    app.on('before-quit', (event) => grace.beforeQuit(event))
    WAYS[way].begin(app, grace)
    await vi.waitFor(() => expect(app.exited || app.leftWithoutWindows).toBe(true), { timeout: ms(10_000) })
    expect(app).toMatchObject({ exited: true, leftWithoutWindows: false })
    expect(log.slice(-2)).toEqual([`record ${WAYS[way].cause}`, 'quit'])
  })

  it('the quit the person agreed to lose changes for', async () => {
    const app = new ElectronQuit()
    const { grace, log } = coordinator({ quit: () => app.quit(), unsaved: () => [{ projectId: 'demo-0a1b2c3d', name: 'demo', reason: 'the disk is full' }] })
    app.on('before-quit', (event) => grace.beforeQuit(event))
    app.quit()
    grace.answer(true)
    await vi.waitFor(() => expect(app.exited || app.leftWithoutWindows).toBe(true), { timeout: ms(10_000) })
    expect(app).toMatchObject({ exited: true, leftWithoutWindows: false })
    expect(log).toEqual(['quit', 'depart', 'halt', 'halted', 'record quit', 'quit'])
  })
})

describe('a Canvas that is not saved (worfy-polish ticket 472)', () => {
  const FULL: QuitQuestion['canvases'] = [{ projectId: 'demo-0a1b2c3d', name: 'demo', reason: 'the disk is full' }]
  const STEPS = ['depart', 'halt', 'halted', 'record quit', 'quit']
  const quitEvent = () => ({ preventDefault: vi.fn() })

  it('a quit asks before anything departs; Cancel leaves worfy as it was, and the next quit asks again', async () => {
    const { grace, log, views } = coordinator({ unsaved: () => FULL })
    const event = quitEvent()
    grace.beforeQuit(event)
    await flush()
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(log).toEqual([])
    expect(grace.asking).toBe(true)
    expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: FULL })

    grace.answer(false)
    await flush()
    expect(log).toEqual([])
    expect(grace.asking).toBe(false)
    expect(views.at(-1)).toBeNull()
    grace.beforeQuit(quitEvent())
    expect(grace.asking).toBe(true)
  })

  it('a yes quits anew, and that quit asks no more and goes through every step', async () => {
    const { grace, log } = coordinator({ unsaved: () => FULL })
    grace.beforeQuit(quitEvent())
    grace.answer(true)
    await flush()
    // app.quit(): `before-quit` comes again, to every listener.
    expect(log).toEqual(['quit'])
    const again = quitEvent()
    grace.beforeQuit(again)
    expect(again.preventDefault).toHaveBeenCalledTimes(1)
    expect(grace.asking).toBe(false)
    await flush()
    expect(log).toEqual(['quit', ...STEPS])
  })

  it('every Canvas saved: neither "Restart now" nor the quit asks, and no restart may go once the quit is under way', async () => {
    const { grace, log, views } = coordinator({ unsaved: () => [] })
    expect(await grace.mayLeave('restart')).toBe(true)
    grace.beforeQuit(quitEvent())
    await flush()
    expect(log).toEqual(STEPS)
    expect(views).toEqual([])
    expect(await grace.mayLeave('restart')).toBe(false)
  })

  it('a quit while the question stands shows it again and does not ask twice', async () => {
    const unsaved = vi.fn(() => FULL)
    const { grace, log, views } = coordinator({ unsaved })
    grace.beforeQuit(quitEvent())
    grace.beforeQuit(quitEvent())
    expect(unsaved).toHaveBeenCalledTimes(1)
    expect(views).toHaveLength(2)
    grace.answer(true)
    await flush()
    expect(log).toEqual(['quit'])
  })

  it('"Restart now" asks with its own words and departs nothing: the restart itself quits once it may', async () => {
    const { grace, log } = coordinator({ unsaved: () => FULL })
    const refused = grace.mayLeave('restart')
    expect(grace.view).toEqual({ stage: 'asking', action: 'restart', canvases: FULL })
    grace.answer(false)
    expect(await refused).toBe(false)
    const agreed = grace.mayLeave('rollback')
    expect(grace.view).toEqual({ stage: 'asking', action: 'rollback', canvases: FULL })
    grace.answer(true)
    expect(await agreed).toBe(true)
    expect(log).toEqual([])
    // The restart's own quit asks nothing.
    await grace.leave('update')
    expect(log).toEqual(['depart', 'halt', 'halted', 'record update', 'quit'])
  })

  it('a quit pressed while the question of "Restart now" stands asks for itself, and a yes quits without a restart', async () => {
    const { grace, log } = coordinator({ unsaved: () => FULL })
    const restart = grace.mayLeave('restart')
    grace.beforeQuit(quitEvent())
    expect(await restart).toBe(false)
    expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: FULL })
    grace.answer(true)
    await flush()
    expect(log).toEqual(['quit'])
    grace.beforeQuit(quitEvent())
    await flush()
    expect(log).toEqual(['quit', ...STEPS])
  })

  it('a quit pressed while the question of "Restart now" stands goes at once when the Canvas is saved by then', async () => {
    let canvases = FULL
    const { grace, log } = coordinator({ unsaved: () => canvases })
    const restart = grace.mayLeave('restart')
    canvases = []
    grace.beforeQuit(quitEvent())
    expect(await restart).toBe(false)
    expect(grace.asking).toBe(false)
    await flush()
    expect(log).toEqual(STEPS)
  })

  it('a restart that comes to its question while the quit asks is not made; the question stays the quit’s', async () => {
    const { grace, log } = coordinator({ unsaved: () => FULL })
    grace.beforeQuit(quitEvent())
    expect(await grace.mayLeave('restart')).toBe(false)
    expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: FULL })
    grace.answer(false)
    await flush()
    expect(log).toEqual([])
  })

  it('a quit during the steps of the restart the person agreed to asks nothing', async () => {
    const { grace, calls, clock, log } = coordinator({ unsaved: () => FULL })
    calls.sink('s1', use('t1', 'git push origin demo/01'))
    void grace.leave('update')
    await flush()
    grace.beforeQuit(quitEvent())
    expect(grace.asking).toBe(false)
    expect(grace.view?.stage).toBe('waiting')
    clock.advance(GRACE_MS)
    await flush()
    expect(log).toEqual(['depart', 'halt', 'halted', 'record update', 'quit'])
  })

  it('a shutdown of the system does not wait for the answer; an answer after it changes nothing', async () => {
    const { grace, log, views } = coordinator({ unsaved: () => FULL })
    const restart = grace.mayLeave('restart')
    await grace.shutdown()
    expect(await restart).toBe(false)
    expect(views.at(-1)).toBeNull()
    grace.answer(true)
    await flush()
    expect(log).toEqual(['depart', 'record shutdown', 'quit'])
  })

  it.each(['quit', 'restart', 'rollback'] as const)('the question of a %s goes once the last Canvas is saved: no answer, so nothing goes on (worfy-polish ticket 476)', async (action) => {
    let canvases = [...FULL, { projectId: 'shop-0a1b2c3d', name: 'shop', reason: 'the disk is full' }]
    const { grace, log, views } = coordinator({ unsaved: () => canvases, stillUnsaved: () => canvases })
    grace.canvasesChanged()
    expect(views).toEqual([])
    const asked = action === 'quit' ? null : grace.mayLeave(action)
    if (action === 'quit') grace.beforeQuit(quitEvent())
    canvases = canvases.slice(1)
    grace.canvasesChanged()
    expect(grace.asking).toBe(true)
    canvases = []
    grace.canvasesChanged()
    expect(grace.asking).toBe(false)
    expect(views.at(-1)).toBeNull()
    if (asked !== null) expect(await asked).toBe(false)
    // The person's click on the window that has just gone.
    grace.answer(true)
    await flush()
    expect(log).toEqual([])
    // The next quit has nothing to ask.
    grace.beforeQuit(quitEvent())
    await flush()
    expect(log).toEqual(STEPS)
  })

  describe('another Canvas cannot be written while the question stands (worfy-polish ticket 478)', () => {
    const SHOP = { projectId: 'shop-0a1b2c3d', name: 'shop', reason: 'the disk is full' }
    const saw = (canvases: readonly { projectId: string }[]) => canvases.map(({ projectId }) => projectId)

    it.each(['quit', 'restart', 'rollback'] as const)('the window of a %s lists it as well, and leaves out one saved meanwhile; the same list is not shown again', async (action) => {
      let canvases = FULL
      const { grace, views } = coordinator({ unsaved: () => canvases, stillUnsaved: () => canvases })
      if (action === 'quit') grace.beforeQuit(quitEvent())
      else void grace.mayLeave(action)
      canvases = [...FULL, SHOP]
      grace.canvasesChanged()
      grace.canvasesChanged()
      canvases = [SHOP]
      grace.canvasesChanged()
      expect(views).toEqual([FULL, [...FULL, SHOP], [SHOP]].map((list) => ({ stage: 'asking', action, canvases: list })))
      expect(grace.asking).toBe(true)
      // A yes to what is on the screen now.
      grace.answer(true, saw([SHOP]))
      expect(grace.asking).toBe(false)
    })

    it.each(['quit', 'restart', 'rollback'] as const)('a yes of a %s to the list before it loses nothing: the question stays with the new list, and a yes to that one goes on', async (action) => {
      let canvases = FULL
      const { grace, log } = coordinator({ unsaved: () => canvases, stillUnsaved: () => canvases })
      const asked = action === 'quit' ? null : grace.mayLeave(action)
      if (action === 'quit') grace.beforeQuit(quitEvent())
      canvases = [...FULL, SHOP]
      grace.canvasesChanged()
      grace.answer(true, saw(FULL))
      await flush()
      expect(log).toEqual([])
      expect(grace.view).toEqual({ stage: 'asking', action, canvases: [...FULL, SHOP] })
      grace.answer(true, saw([...FULL, SHOP]))
      await flush()
      if (asked === null) expect(log).toEqual(['quit'])
      else expect(await asked).toBe(true)
    })

    it('a change not written yet at the click is written first: refused by the disk, it keeps the question, now with its Canvas', async () => {
      let canvases = FULL
      const { grace, log } = coordinator({
        // The write of the yes tells of itself, as the store does.
        unsaved: () => {
          grace.canvasesChanged()
          return canvases
        },
        stillUnsaved: () => [],
      })
      grace.beforeQuit(quitEvent())
      canvases = [...FULL, SHOP]
      grace.answer(true, saw(FULL))
      await flush()
      expect(log).toEqual([])
      expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: [...FULL, SHOP] })
      // Written by the time of the next yes: the write itself does not end the question, the yes does.
      canvases = []
      grace.answer(true, saw([...FULL, SHOP]))
      await flush()
      expect(log).toEqual(['quit'])
    })

    it('a no needs no look at the Canvases', async () => {
      let canvases = FULL
      const { grace, log } = coordinator({ unsaved: () => canvases, stillUnsaved: () => canvases })
      grace.beforeQuit(quitEvent())
      canvases = [...FULL, SHOP]
      grace.answer(false, saw(FULL))
      await flush()
      expect(grace.asking).toBe(false)
      expect(log).toEqual([])
    })
  })

  it('a look at the Canvases that fails holds no quit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { grace, log } = coordinator({
      unsaved: () => {
        throw new Error('no store')
      },
    })
    grace.beforeQuit(quitEvent())
    await flush()
    expect(log).toEqual(STEPS)
  })
})

describe('the open calls of the Sessions', () => {
  it('names the top-level external calls without a result; a Subagent call, a local one and one with its result are not', () => {
    const calls = new OpenCalls()
    calls.sink('s1', use('t1', 'git push origin demo/01'))
    calls.sink('s1', use('t2', 'ls src'))
    calls.sink('s1', use('t3', 'gh pr merge 7', 'agent-1'))
    calls.sink('s2', use('t4', 'curl -X POST https://example.com/hook'))
    calls.sink('s2', done('t4'))
    expect(calls.open()).toEqual([{ sessionId: 's1', toolUseId: 't1', description: 'git push origin demo/01' }])
  })

  it('a turn end, a new turn and a closed Session drop the calls; a renamed Session keeps them', () => {
    const calls = new OpenCalls()
    const changes = vi.fn()
    calls.observe(changes)
    calls.sink('pending-1', use('t1', 'git push'))
    calls.sink('sdk-1', { type: 'renamed', from: 'pending-1' })
    expect(calls.open()).toEqual([{ sessionId: 'sdk-1', toolUseId: 't1', description: 'git push' }])
    calls.sink('sdk-1', result())
    expect(calls.open()).toEqual([])
    calls.sink('s2', use('t2', 'git push'))
    calls.sink('s2', { type: 'prompt', text: 'next' })
    expect(calls.open()).toEqual([])
    calls.sink('s3', use('t3', 'git push'))
    calls.sink('s3', { type: 'state', state: 'closed', error: null })
    expect(calls.open()).toEqual([])
    // Told of each change that may end the wait: the calls, the results, the ends.
    expect(changes).toHaveBeenCalledTimes(6)
  })

  it('a Session whose process is gone in the middle of a call (state error) drops it: no result comes any more, so the quit does not wait for it', () => {
    const calls = new OpenCalls()
    const changes = vi.fn()
    calls.observe(changes)
    calls.sink('s1', use('t1', 'git push'))
    calls.sink('s1', { type: 'state', state: 'busy', error: null })
    expect(calls.open()).toHaveLength(1)
    calls.sink('s1', { type: 'state', state: 'error', error: 'The agent exited' })
    expect(calls.open()).toEqual([])
    // The change ends a grace that waits for it.
    expect(changes).toHaveBeenCalledTimes(2)
  })
})

// The window «Quitting worfy» stood over the card that asked, for a command nobody had allowed.
describe('a call that waits for a permission holds no quit (worfy-polish ticket 504)', () => {
  it('the quit goes at once, with no window', async () => {
    const { grace, calls, log, views } = coordinator()
    calls.sink('s1', use('t1', 'git push origin main'))
    calls.sink('s1', asks('r1', 't1'))
    await grace.leave('quit')
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
    expect(views).toEqual([])
  })

  for (const decision of ['allow', 'deny', 'cancelled']) {
    it(`answered "${decision}" before the quit, the call is waited for until its result`, async () => {
      const { grace, calls, log } = coordinator()
      calls.sink('s1', use('t1', 'git push origin main'))
      calls.sink('s1', asks('r1', 't1'))
      calls.sink('s1', answered('r1', decision))
      const left = grace.leave('quit')
      await flush()
      expect(log).toEqual(['depart'])
      calls.sink('s1', done('t1'))
      await left
      expect(log.at(-1)).toBe('quit')
    })
  }

  it('beside a command that runs the wait names that one alone; allowed meanwhile, the other is waited for too', async () => {
    const { grace, calls, log, views } = coordinator()
    calls.sink('s1', use('t1', 'git push origin main'))
    calls.sink('s1', asks('r1', 't1'))
    calls.sink('s2', use('t2', 'gh pr merge 7'))
    const left = grace.leave('quit')
    await flush()
    expect(views.at(-1)).toMatchObject({ stage: 'waiting', calls: [{ id: 't2' }], total: 1 })
    calls.sink('s1', answered('r1'))
    expect(views.at(-1)).toMatchObject({ calls: [{ id: 't1' }, { id: 't2' }], total: 2 })
    calls.sink('s2', done('t2'))
    await flush()
    expect(log).toEqual(['depart'])
    calls.sink('s1', done('t1'))
    await left
    expect(log.at(-1)).toBe('quit')
  })

  it('a call whose request comes a moment after the quit ends the wait', async () => {
    const { grace, calls, log } = coordinator()
    calls.sink('s1', use('t1', 'git push origin main'))
    const left = grace.leave('quit')
    await flush()
    expect(log).toEqual(['depart'])
    calls.sink('s1', asks('r1', 't1'))
    await left
    expect(log.at(-1)).toBe('quit')
  })

  it("a Subagent's call too, after the turn that started it has ended and its Session was renamed; allowed, it holds the quit", async () => {
    const push: OpenCall = { sessionId: 'sdk-1', toolUseId: 't-sub', description: 'git push origin main' }
    const asking = (): ReturnType<typeof coordinator> => {
      const made = coordinator({ subagentCalls: () => Promise.resolve([push]) })
      made.calls.sink('pending-1', asks('r1', 't-sub'))
      made.calls.sink('sdk-1', { type: 'renamed', from: 'pending-1' })
      made.calls.sink('sdk-1', result())
      made.calls.sink('sdk-1', { type: 'prompt', text: 'next' })
      return made
    }
    const waits = asking()
    await waits.grace.leave('quit')
    expect(waits.views).toEqual([])

    const allowed = asking()
    allowed.calls.sink('sdk-1', answered('r1'))
    void allowed.grace.leave('quit')
    await flush()
    expect(allowed.log).toEqual(['depart'])
    expect(allowed.views.at(-1)).toMatchObject({ calls: [{ id: 't-sub' }] })
  })

  it('the same id in another Session is another call', async () => {
    const { calls } = coordinator()
    calls.sink('s1', asks('r1', 't1'))
    calls.sink('s2', use('t1', 'git push'))
    expect(calls.waits('s1', 't1')).toBe(true)
    expect(calls.open()).toMatchObject([{ sessionId: 's2', toolUseId: 't1' }])
    calls.sink('s1', { type: 'state', state: 'closed', error: null })
    expect(calls.waits('s1', 't1')).toBe(false)
  })
})

describe('the shutdown of the system', () => {
  it('on macOS and Linux: powerMonitor `shutdown`, its preventDefault asked; no window event', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const power = new EventEmitter()
      const windows = new EventEmitter()
      const shutdown = vi.fn()
      followShutdown({ platform, power, windows }, shutdown)
      expect(windows.listenerCount('browser-window-created')).toBe(0)
      const event = { preventDefault: vi.fn() }
      power.emit('shutdown', event)
      expect(event.preventDefault).toHaveBeenCalledTimes(1)
      expect(shutdown).toHaveBeenCalledTimes(1)
    }
  })

  it("on Windows: each window's `session-end`; powerMonitor is not asked", () => {
    const power = new EventEmitter()
    const windows = new EventEmitter()
    const shutdown = vi.fn()
    followShutdown({ platform: 'win32', power, windows }, shutdown)
    expect(power.listenerCount('shutdown')).toBe(0)
    const window = new EventEmitter()
    windows.emit('browser-window-created', {}, window)
    window.emit('session-end', {})
    expect(shutdown).toHaveBeenCalledTimes(1)
  })
})

describe('the steps over the app', () => {
  it('stops the record of live Sessions and waits for its write before the halt; the records after it', async () => {
    const log: string[] = []
    const steps = quitSteps(() => ({
      registry: { depart: () => void log.push('registry depart'), refuseYes: () => void log.push('refuse yes'), haltAll: async (ms) => void log.push(`haltAll ${ms}`) },
      live: { stop: () => void log.push('live stop'), settled: async () => void log.push('live settled') },
      autopilot: {
        suspendAll: () => void log.push('suspendAll'),
        recordKilled: async () => void log.push('recordKilled'),
        recordQuit: async (cause) => void log.push(`recordQuit ${cause}`),
      },
      continuer: { stop: () => void log.push('continue stop') },
      haltTurnMs: 50,
    }))
    steps.depart()
    await steps.halt()
    await steps.record('update')
    // The background tasks of a stopped Run are journaled as killed before any Session is halted and closed.
    // No "yes" starts a command from the first step of the halt on (worfy-polish ticket 504).
    expect(log).toEqual(['registry depart', 'suspendAll', 'continue stop', 'refuse yes', 'recordKilled', 'live stop', 'live settled', 'haltAll 50', 'recordQuit update'])
  })

  it('a failure to journal the killed tasks does not keep the Sessions from being halted', async () => {
    const log: string[] = []
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const steps = quitSteps(() => ({
      registry: { depart: () => undefined, haltAll: async () => void log.push('haltAll') },
      autopilot: { suspendAll: () => undefined, recordKilled: () => Promise.reject(new Error('disk full')), recordQuit: async () => undefined },
    }))
    await steps.halt()
    expect(log).toEqual(['haltAll'])
  })

  it('a quit before anything was made acts on nothing', async () => {
    const steps = quitSteps(() => ({}))
    steps.depart()
    await steps.halt()
    await steps.record('quit')
  })
})

const PID = 4242

/** A Claude Code process that ignores the close: it exits only when killed with SIGKILL. */
function stubbornChild() {
  const events = new EventEmitter()
  const child = {
    pid: PID,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    signals: [] as string[],
    kill(signal: NodeJS.Signals): boolean {
      child.signals.push(signal)
      if (signal === 'SIGKILL') {
        child.signalCode = 'SIGKILL'
        events.emit('exit', null, 'SIGKILL')
      }
      return true
    },
    once: (event: 'exit', listener: () => void) => events.once(event, listener),
  }
  return child
}

/** A Vendor's session part whose one process is `child`; its events never end, and its close does nothing. */
function partOf(child: ReturnType<typeof stubbornChild>): SessionPart {
  const handle: SessionHandle = {
    send: () => Promise.resolve(),
    interrupt: () => Promise.resolve(),
    close: () => undefined,
    setModel: () => Promise.resolve(),
    setEffort: () => Promise.resolve(),
    setPermissionPreset: () => Promise.resolve(),
    models: () => Promise.resolve([]),
    commands: () => Promise.resolve([]),
    events: { [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<AgentEvent>>(() => undefined) }) },
  }
  const start = (opts: { spawned?: ((process: typeof child) => void) | undefined }): Promise<SessionHandle> => {
    opts.spawned?.(child)
    return Promise.resolve(handle)
  }
  return { start, resume: (_id, opts) => start(opts) }
}

/**
 * A Vendor's session part whose events the test sends (`emit`), which records what goes into the process (`sent`),
 * each interrupt asked and whether it was closed. No process: nothing to wait for at the close.
 */
function controlledPart() {
  const sent: string[] = []
  let interrupts = 0
  let closed = false
  const queued: AgentEvent[] = []
  let waiter: ((next: IteratorResult<AgentEvent>) => void) | null = null
  const emit = (event: AgentEvent): void => {
    if (waiter === null) return void queued.push(event)
    const take = waiter
    waiter = null
    take({ value: event, done: false })
  }
  const handle: SessionHandle = {
    send: (message) => {
      sent.push(message.text)
      return Promise.resolve()
    },
    interrupt: () => {
      interrupts += 1
      return Promise.resolve()
    },
    close: () => {
      closed = true
    },
    setModel: () => Promise.resolve(),
    setEffort: () => Promise.resolve(),
    setPermissionPreset: () => Promise.resolve(),
    models: () => Promise.resolve([]),
    commands: () => Promise.resolve([]),
    events: {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          const event = queued.shift()
          return event !== undefined ? Promise.resolve({ value: event, done: false }) : new Promise<IteratorResult<AgentEvent>>((take) => (waiter = take))
        },
      }),
    },
  }
  const part: SessionPart = { start: () => Promise.resolve(handle), resume: () => Promise.resolve(handle) }
  return { part, sent, emit, interrupts: () => interrupts, closed: () => closed }
}

describe('the registry while worfy quits', () => {
  it('a turn that ends after depart — its git push result came — sends nothing of the queue: the message stays queued, not held', async () => {
    const agent = controlledPart()
    const registry = new SessionRegistry(agent.part)
    const session = registry.start('/tmp', undefined, () => undefined)
    await flush()
    expect(session.send('push the branch')).toBe('sent')
    expect(session.state).toBe('busy')
    // A message of a person's while the turn runs waits in the queue, as always.
    expect(session.send('then open the PR')).toBe('queued')
    registry.depart()
    // The turn's git push gets its result and the turn ends.
    agent.emit(use('t1', 'git push'))
    agent.emit(done('t1'))
    agent.emit(result())
    await flush()
    expect(session.state).toBe('idle')
    // Nothing more went into the process: the queued message stays for the start after the quit.
    expect(agent.sent).toEqual(['push the branch'])
    expect(session.queued()).toMatchObject({ items: [{ text: 'then open the PR' }], paused: false })
    registry.closeAll()
  })

  it('after depart a message waits in the queue, which is not held; a Session started later is held too', async () => {
    const registry = new SessionRegistry(partOf(stubbornChild()))
    const before = registry.start('/tmp', undefined, () => undefined)
    await flush()
    expect(before.send('one')).toBe('sent')
    registry.depart()
    expect(before.send('two')).toBe('queued')
    expect(before.queued()).toMatchObject({ items: [{ text: 'two' }], paused: false })
    const later = registry.start('/tmp', undefined, () => undefined)
    await flush()
    expect(later.send('three')).toBe('queued')
    expect(later.queued()).toMatchObject({ items: [{ text: 'three' }], paused: false })
    registry.closeAll()
  })
})

describe('a message whose turn has not begun, in the record of live Sessions (audit-2026-12-21 ticket 14)', () => {
  const SDK = 'f0000000-0000-4000-8000-0000000000a1'
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'worfy-quit-live-'))
  })
  afterEach(() => removeTestTree(dir))

  /** A resumed Session on a Node with its record in `dir`; its process starts when the test says so (`up`). */
  function resumed(kind: 'session-node' | 'orchestrator' = 'session-node') {
    const agent = controlledPart()
    let up: () => void = () => undefined
    const gate = new Promise<void>((open) => (up = open))
    const registry = new SessionRegistry({ start: agent.part.start, resume: (id, opts) => gate.then(() => agent.part.resume(id, opts)) })
    const live = new LiveSessions({
      observe: (sink) => registry.observe(sink),
      observeInput: (listener) => registry.observeInput(listener),
      session: (id) => registry.find(id) ?? null,
      dirOf: () => dir,
    })
    const session = registry.start('/tmp', SDK, () => undefined)
    const view = { projectId: 'p1', nodeId: 'node-1', vendor: 'claude', sessionId: session.id, state: 'starting', error: null, model: null, version: 1 } as const
    if (kind === 'orchestrator') live.orchestrator({ ...view, costUsd: 0, statusBlock: null })
    else live.node({ ...view, sdkSessionId: SDK, cwd: '/tmp' })
    const record = async (): Promise<LiveSession | undefined> => {
      await live.settled()
      return parseLiveSessions(readFileSync(path.join(dir, LIVE_SESSIONS_FILE), 'utf8'), (line) => expect.fail(line))[0]
    }
    const quit = () => {
      const steps = quitSteps(() => ({ registry, live, haltTurnMs: 0 }))
      steps.depart()
      return steps
    }
    return { agent, registry, live, session, record, quit, up }
  }
  const items = (...texts: string[]) => texts.map((text) => ({ text, files: [], images: [] }))

  it('worfy quits while a message waits for the process: the record has it first in the queue, not held; the process that comes up meanwhile does not get it', async () => {
    const h = resumed()
    expect(h.session.send('fix the test')).toBe('sent')
    expect(h.session.send('then push')).toBe('queued')
    const steps = h.quit()
    // The process is up before the halt: what the record keeps must not go into it.
    h.up()
    await flush()
    await steps.halt()
    expect(h.agent.sent).toEqual([])
    expect(await h.record()).toMatchObject({ vendorSessionId: SDK, state: 'starting', queue: { items: items('fix the test', 'then push'), held: false } })
  })

  it('a crash of worfy then: the record has it too, held, as the process may have got it since', async () => {
    const h = resumed()
    h.session.send('fix the test')
    expect(await h.record()).toMatchObject({ state: 'starting', queue: { items: items('fix the test'), held: true } })
    h.live.stop()
    h.registry.closeAll()
  })

  it('the process got it and began no turn: held in the record; once the turn begins the record is of the turn, without it', async () => {
    const h = resumed()
    h.up()
    await flush()
    h.session.send('fix the test')
    await flush()
    expect(h.agent.sent).toEqual(['fix the test'])
    expect(await h.record()).toMatchObject({ state: 'starting', queue: { items: items('fix the test'), held: true } })
    h.agent.emit({ type: 'init', sdkSessionId: SDK, cwd: '/tmp', model: 'm', permissionMode: 'default', tools: [], mcpServers: [], slashCommands: [], claudeCodeVersion: '2.1.289' } as unknown as AgentEvent)
    await flush()
    expect(await h.record()).toMatchObject({ state: 'busy', queue: { items: [], held: false } })
    h.live.stop()
    h.registry.closeAll()
  })

  it('a message queued behind it stays behind it in the record', async () => {
    const h = resumed()
    h.up()
    await flush()
    h.session.send('fix the test')
    h.session.send('then push')
    expect(await h.record()).toMatchObject({ state: 'starting', queue: { items: items('fix the test', 'then push'), held: true } })
    h.live.stop()
    h.registry.closeAll()
  })

  it('a turn that ends without its init took the message: it is not in the record any more', async () => {
    const h = resumed()
    h.up()
    await flush()
    h.session.send('fix the test')
    h.session.send('then push')
    h.session.removeQueued(h.session.queued().items[0]?.id ?? '')
    h.agent.emit(result())
    await flush()
    expect(h.session.unconfirmed()).toEqual([])
    expect(await h.record()).toBeUndefined()
    h.live.stop()
    h.registry.closeAll()
  })

  for (const kind of ['session-node', 'orchestrator'] as const) {
    for (const [name, up] of [['waits for the process', false], ['was given to the process', true]] as const) {
      const start = async () => {
        const h = resumed(kind)
        if (up) h.up()
        await flush()
        expect(h.session.send('worfy restarted', [], { own: true })).toBe('sent')
        await flush()
        return h
      }

      it(`${kind}: worfy quits while its own message ${name}: the record is of a turn cut off, and the text is not in the queue`, async () => {
        const h = await start()
        h.session.send('then push')
        await h.quit().halt()
        expect(await h.record()).toMatchObject({ kind, state: 'busy', queue: { items: items('then push'), held: false } })
      })

      it(`${kind}: worfy crashes while its own message ${name}: the same record`, async () => {
        const h = await start()
        expect(await h.record()).toMatchObject({ kind, state: 'busy', queue: { items: [], held: false } })
        h.live.stop()
        h.registry.closeAll()
      })
    }
  }
})

describe('the halt of the registry (ADR-0064)', () => {
  it('interrupts a running turn and waits for its end, haltTurnMs at most, before the Session is closed', async () => {
    vi.useFakeTimers()
    const agent = controlledPart()
    const registry = new SessionRegistry(agent.part)
    const session = registry.start('/tmp', undefined, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(session.send('push the branch')).toBe('sent')
    let halted = false
    const halt = registry.haltAll(500).then(() => void (halted = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(agent.interrupts()).toBe(1)
    // The interrupted turn has not ended: up to the last millisecond of haltTurnMs the Session stays open.
    await vi.advanceTimersByTimeAsync(499)
    expect(agent.closed()).toBe(false)
    expect(session.state).toBe('busy')
    expect(halted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await halt
    expect(agent.closed()).toBe(true)
    expect(session.state).toBe('closed')
  })

  it("the interrupted turn's end closes the Session at once, before haltTurnMs", async () => {
    vi.useFakeTimers()
    const agent = controlledPart()
    const registry = new SessionRegistry(agent.part)
    const session = registry.start('/tmp', undefined, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    session.send('push the branch')
    const halt = registry.haltAll(500)
    await vi.advanceTimersByTimeAsync(100)
    expect(agent.closed()).toBe(false)
    agent.emit(result())
    await vi.advanceTimersByTimeAsync(0)
    await halt
    expect(agent.closed()).toBe(true)
  })

  it('closes every Session and kills a process that outlives EXIT_WAIT_MS with SIGKILL before the records are written', async () => {
    vi.useFakeTimers()
    // The system runs the process until it is killed (waitForExit asks process.kill(pid, 0)).
    const child = stubbornChild()
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      expect([pid, signal]).toEqual([PID, 0])
      if (child.signalCode === null) return true
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    })
    const registry = new SessionRegistry(partOf(child))
    const session = registry.start('/tmp', undefined, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    const clock = new TestClock()
    const log: string[] = []
    const grace = new QuitGrace({
      ...quitSteps(() => ({ registry, autopilot: { suspendAll: () => undefined, recordKilled: async () => undefined, recordQuit: async (cause) => void log.push(`record ${cause}`) } })),
      calls: new OpenCalls(),
      show: () => undefined,
      quit: () => void log.push('quit'),
      clock,
    })
    const left = grace.leave('quit')
    await vi.advanceTimersByTimeAsync(0)
    expect(session.state).toBe('closed')
    // The process ignores the close: no record, no quit while it runs, and no SIGKILL before EXIT_WAIT_MS.
    await vi.advanceTimersByTimeAsync(EXIT_WAIT_MS - 100)
    expect(child.signals).toEqual([])
    expect(log).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(child.signals).toEqual(['SIGKILL'])
    await vi.advanceTimersByTimeAsync(KILL_EXIT_MS)
    await left
    expect(log).toEqual(['record quit', 'quit'])
  })
})

describe('the calls of the Subagents (worfy-continuity ticket 07)', () => {
  const MERGE: OpenCall = { sessionId: 's1', toolUseId: 't-merge', description: 'gh pr merge 41' }

  it('the grace waits for a Subagent call, reads the transcripts again every SUBAGENT_LOOK_MS, and goes on once the call has its result', async () => {
    let open = [MERGE]
    const reads = vi.fn(() => Promise.resolve(open))
    const { grace, clock, log, views } = coordinator({ subagentCalls: reads })
    const left = grace.leave('quit')
    await flush()
    expect(log).toEqual(['depart'])
    expect(views.at(-1)).toEqual({ stage: 'waiting', calls: [{ id: 't-merge', description: 'gh pr merge 41' }], total: 1, leftMs: GRACE_MS })
    clock.advance(SUBAGENT_LOOK_MS)
    await flush()
    expect(reads).toHaveBeenCalledTimes(2)
    expect(log).toEqual(['depart'])
    open = []
    clock.advance(SUBAGENT_LOOK_MS)
    await left
    expect(log).toEqual(['depart', 'halt', 'halted', 'record quit', 'quit'])
    expect(views.at(-1)).toBeNull()
  })

  it('a Subagent call that never gets its result is waited for GRACE_MS at most; a read that fails counts as none', async () => {
    const { grace, clock, log } = coordinator({ subagentCalls: () => Promise.resolve([MERGE]) })
    const left = grace.leave('quit')
    await flush()
    clock.advance(GRACE_MS - 1)
    await flush()
    expect(log).toEqual(['depart'])
    clock.advance(1)
    await left
    expect(log.at(-1)).toBe('quit')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const failing = coordinator({ subagentCalls: () => Promise.reject(new Error('no folder')) })
    await failing.grace.leave('quit')
    expect(failing.views).toEqual([])
  })

  /**
   * subagentOpenCalls over fake files in the projects folder `projects`, with the paths of `paths` — this system's
   * (node:path), or Windows' (path.win32), whose separator is a backslash: quit-grace.ts and held-tickets.ts join theirs
   * with node:path, so the test builds its own with the same module.
   */
  function openCallsOver(open: typeof subagentOpenCalls, paths: typeof path.posix, projects: string, root: string): Promise<OpenCall[]> {
    const line = (agentId: string, content: object[], role = 'assistant') => JSON.stringify({ type: role, isSidechain: true, agentId, sessionId: 'sdk-1', timestamp: '2026-11-18T10:00:00.000Z', message: { id: `m-${agentId}`, role, content } })
    const folder = paths.join(projects, 'sdk-1', 'subagents')
    const workflows = paths.join(folder, 'workflows')
    const ended = ['ended', 'failed'].map((id) => paths.join(workflows, 'wf_7', `agent-${id}.jsonl`))
    const files: Record<string, { lines: string[]; at: number }> = {
      [paths.join(folder, 'agent-a.jsonl')]: { lines: [line('a', [{ type: 'tool_use', id: 't-a', name: 'Bash', input: { command: 'gh pr merge 41 --squash' } }])], at: 2_000 },
      [paths.join(folder, 'agent-b.jsonl')]: {
        lines: [line('b', [{ type: 'tool_use', id: 't-b', name: 'Bash', input: { command: 'git push origin main' } }]), line('b', [{ type: 'tool_result', tool_use_id: 't-b', content: 'ok' }], 'user')],
        at: 2_000,
      },
      // Cut off by an earlier process of worfy: it never gets a result now.
      [paths.join(folder, 'agent-old.jsonl')]: { lines: [line('old', [{ type: 'tool_use', id: 't-old', name: 'Bash', input: { command: 'git push origin old' } }])], at: 500 },
      // An agent of a workflow script: its file lies in the folder of its run (ADR-0035).
      [paths.join(workflows, 'wf_7', 'agent-w.jsonl')]: { lines: [line('w', [{ type: 'tool_use', id: 't-w', name: 'Bash', input: { command: 'gh pr merge 42 --squash' } }])], at: 2_000 },
      // Two their run's journal ended, with a result and as failed: their transcripts are not even read (readLines below refuses them).
      ...Object.fromEntries(ended.map((file) => [file, { lines: [], at: 2_000 }])),
      // The agent `w` failed and began again: it works.
      [paths.join(workflows, 'wf_7', 'journal.jsonl')]: {
        lines: [
          { type: 'started', agentId: 'w' },
          { type: 'started', agentId: 'ended' },
          { type: 'started', agentId: 'failed' },
          { type: 'result', agentId: 'ended', result: 'ok' },
          { type: 'failed', agentId: 'failed' },
          { type: 'failed', agentId: 'w' },
          { type: 'started', agentId: 'w' },
        ].map((each) => JSON.stringify(each)),
        at: 2_000,
      },
      // A run whose journal cannot be read: the transcript decides.
      [paths.join(workflows, 'wf_8', 'agent-x.jsonl')]: { lines: [line('x', [{ type: 'tool_use', id: 't-x', name: 'Bash', input: { command: 'gh pr merge 43 --squash' } }])], at: 2_000 },
    }
    return open({
      sessions: () => [
        { sessionId: 's1', sdkSessionId: 'sdk-1', cwd: root },
        { sessionId: 's2', sdkSessionId: null, cwd: root },
        { sessionId: 's3', sdkSessionId: 'sdk-gone', cwd: root },
      ],
      transcriptPath: (_root, id) => Promise.resolve(id === 'sdk-1' ? paths.join(projects, 'sdk-1.jsonl') : null),
      since: 1_000,
      listFiles: (dir) => Promise.resolve({ [folder]: ['agent-a.jsonl', 'agent-b.jsonl', 'agent-old.jsonl', 'notes.txt', 'workflows'], [workflows]: ['wf_7', 'wf_8', 'notes'], [paths.join(workflows, 'wf_7')]: ['agent-ended.jsonl', 'agent-failed.jsonl', 'agent-w.jsonl', 'journal.jsonl'], [paths.join(workflows, 'wf_8')]: ['agent-x.jsonl'] }[dir] ?? []),
      readLines: (file) => (ended.includes(file) ? Promise.reject(new Error('the transcript of an ended agent was read')) : Promise.resolve(files[file]?.lines ?? null)),
      modifiedAt: (file) => Promise.resolve(files[file]?.at ?? null),
    })
  }
  const OPEN_MERGE: OpenCall[] = [
    { sessionId: 's1', toolUseId: 't-a', description: 'gh pr merge 41' },
    { sessionId: 's1', toolUseId: 't-w', description: 'gh pr merge 42' },
    { sessionId: 's1', toolUseId: 't-x', description: 'gh pr merge 43' },
  ]

  it('subagentOpenCalls: the calls without a result of each Session\'s Subagents and workflow agents written since the start; an older file, a finished call, a workflow agent its run ended and a Session without a transcript give none', async () => {
    expect(await openCallsOver(subagentOpenCalls, path, path.join(path.sep, 'p'), path.join(path.sep, 'work', 'demo'))).toEqual(OPEN_MERGE)
  })

  it('subagentOpenCalls on Windows: the Subagents\' folder is found beside a transcript path with backslashes', async () => {
    vi.resetModules()
    vi.doMock('node:path', () => ({ ...path.win32, default: path.win32 }))
    try {
      const { subagentOpenCalls: onWindows } = await import('../../src/main/quit-grace')
      expect(await openCallsOver(onWindows, path.win32, 'D:\\data\\claude\\projects\\demo', 'D:\\work\\demo')).toEqual(OPEN_MERGE)
    } finally {
      vi.doUnmock('node:path')
      vi.resetModules()
    }
  })
})

describe("the Assistant's chat at work (worfy-polish ticket 556)", () => {
  const FULL: QuitQuestion['canvases'] = [{ projectId: 'demo-0a1b2c3d', name: 'demo', reason: 'the disk is full' }]
  const quitEvent = () => ({ preventDefault: vi.fn() })

  it('a quit asks, and names the chat; Cancel leaves it at work, a yes quits', async () => {
    const { grace, log } = coordinator({ chatWorks: () => true })
    grace.beforeQuit(quitEvent())
    expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: [], chat: true })
    grace.answer(false)
    await flush()
    expect(log).toEqual([])
    grace.beforeQuit(quitEvent())
    grace.answer(true, [])
    await flush()
    grace.beforeQuit(quitEvent())
    await flush()
    expect(log).toEqual(['quit', 'depart', 'halt', 'halted', 'record quit', 'quit'])
  })

  it.each(['restart', 'rollback'] as const)('"Restart now" and the roll back ask the same (%s)', async (action) => {
    const { grace } = coordinator({ chatWorks: () => true })
    const asked = grace.mayLeave(action)
    expect(grace.view).toEqual({ stage: 'asking', action, canvases: [], chat: true })
    grace.answer(true, [])
    expect(await asked).toBe(true)
  })

  it('once the chat is done the question ends without a yes; with a Canvas not saved it stays, about that alone', async () => {
    let works = true
    let canvases: QuitQuestion['canvases'] = []
    const { grace, log, views } = coordinator({ chatWorks: () => works, unsaved: () => canvases, stillUnsaved: () => canvases })
    grace.beforeQuit(quitEvent())
    works = false
    grace.chatChanged()
    await flush()
    expect(grace.asking).toBe(false)
    expect(log).toEqual([])

    works = true
    canvases = FULL
    grace.beforeQuit(quitEvent())
    works = false
    grace.chatChanged()
    expect(views.slice(-2)).toEqual([
      { stage: 'asking', action: 'quit', canvases: FULL, chat: true },
      { stage: 'asking', action: 'quit', canvases: FULL },
    ])
    // The other way round: the Canvases are saved, the chat goes on.
    works = true
    grace.chatChanged()
    canvases = []
    grace.canvasesChanged()
    expect(grace.view).toEqual({ stage: 'asking', action: 'quit', canvases: [], chat: true })
  })

  it('that cannot be told holds no quit', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { grace, log } = coordinator({
      chatWorks: () => {
        throw new Error('not made')
      },
    })
    grace.beforeQuit(quitEvent())
    await flush()
    expect(grace.asking).toBe(false)
    expect(log).toContain('quit')
    logged.mockRestore()
  })
})
