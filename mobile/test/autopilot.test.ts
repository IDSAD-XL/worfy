// What the phone does with the Autopilot of a Project (src/data/autopilot.ts), and how it reads the history of one
// (src/data/earlier.ts): which channel is called with what, what is said when it did not work, and until when. The answers are
// those of worfy: each goes through the channel's own schema first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { HomeProjectShown } from '../../src/shared/home/read'
import { autopilotStart, autopilotStateSchema } from '../../src/shared/ipc/autopilot'
import { claudeHomeSessions } from '../../src/shared/ipc/claude-home'
import type { HomeRun } from '../../src/shared/ipc/home'
import { autopilotState } from '../../test/home-parts'
import { type Act, actsOf, askedOf, createAutopilot } from '../src/data/autopilot'
import { createEarlier } from '../src/data/earlier'
import { createFolders } from '../src/data/folders'
import type { Homes } from '../src/data/home'
import { type Computers, NotConnected } from '../src/link/computers'
import { Unanswered } from '../src/link/connection'
import { createTransport } from '../src/link/transport'

const run: HomeRun = { epic: 'returns', status: 'running', stopping: false, stoppedByYou: false, cutOff: false, waitingFor: null, resumesAt: null, wave: 4, waves: 6, done: 3, total: 8, endsBy: null, tickets: [] }
const project = (id: string, now: HomeRun | null): HomeProjectShown => ({ id, name: id, path: '/home/user/shop', paused: false, at: 5, asks: [], asksMore: 0, asksRead: true, counts: { review: 0, accept: 0, waits: 0 }, run: now, orchestrator: null, live: [], finished: [], results: [], next: [] })
const STOPPED: HomeRun = { ...run, status: 'stopped', stoppedByYou: true }
const CUT: HomeRun = { ...run, status: 'stopped', cutOff: true }

type Answer = Awaited<ReturnType<Computers['call']>>
/** A computer whose calls the test answers one by one. */
function computers() {
  const calls: { channel: string; input: unknown; repeats: boolean; done(value: unknown): void; refuse(error: string): void; fail(error: Error): void }[] = []
  const transport = createTransport({
    call: (_id, channel, input, repeats) => new Promise<Answer>((resolve, reject) => calls.push({ channel, input, repeats: repeats === true, done: (value) => resolve({ ok: true, value }), refuse: (error) => resolve({ ok: false, error }), fail: reject })),
    hear: () => () => undefined,
  })
  return { transport, calls }
}
const settle = (): Promise<void> => vi.advanceTimersByTimeAsync(0).then(() => undefined)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('Autopilot', () => {
  function stand(now: HomeRun | null) {
    let homes: Homes = new Map([['s', { projects: [project('shop', now), project('other', run)], fresh: true, at: null, problem: '' }]])
    const listeners = new Set<() => void>()
    const { transport, calls } = computers()
    const autopilot = createAutopilot({ transport, home: { get: () => homes, subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)) } })
    return {
      autopilot,
      calls,
      press: (act: Act) => void autopilot.press('s', 'Studio Mac', 'shop', act),
      doing: () => autopilot.get('s', 'shop'),
      shows(next: HomeRun | null): void {
        homes = new Map([['s', { projects: [project('shop', next), project('other', run)], fresh: true, at: null, problem: '' }]])
        for (const listener of [...listeners]) listener()
      },
      listening: () => listeners.size,
    }
  }
  const state = (over: Partial<z.input<typeof autopilotStateSchema>> = {}) => autopilotStateSchema.parse({ ...autopilotState('shop'), ...over })

  it.each<[string, HomeRun, Act[]]>([
    ['runs', run, ['stop']],
    ['waits', { ...run, status: 'waiting', waitingFor: 'limits' }, ['stop']],
    ['stops', { ...run, stopping: true }, ['stopNow']],
    ['is stopped', STOPPED, ['start']],
    ['is stopped before it had an Epic', { ...STOPPED, epic: null }, []],
    ['was cut off', CUT, ['resume', 'discard']],
  ])('what can be done with a run that %s', (_what, now, acts) => {
    expect(actsOf(now)).toEqual(acts)
  })

  const asks = (act: Act, now: HomeRun) => {
    const { words, buttons } = askedOf(act, now, 'shop', 'Studio Mac')
    return [words, buttons.map((button) => [button.act, button.title])]
  }
  const HALF = ['stop', 'When the Tickets in work are ready']
  it.each<[string, HomeRun, string, string[][]]>([
    ['runs', run, 'It runs \u201creturns\u201d in shop. What is ready stays, and the next start takes up what was in work.', [HALF, ['stopNow', 'Stop now']]],
    ['waits in the middle of a Wave', { ...run, status: 'waiting', waitingFor: 'retry' }, 'It runs \u201creturns\u201d in shop. What is ready stays, and the next start takes up what was in work.', [HALF, ['stopNow', 'Stop now']]],
    ['waits for a busy Orchestrator', { ...run, status: 'waiting', waitingFor: 'orchestrator' }, 'It has not started yet: it waits for the Orchestrator of shop, which is busy with something else and goes on with that.', [['stop', 'Stop']]],
    ['waits before a Wave', { ...run, status: 'waiting', waitingFor: 'start-window' }, 'It waits to start the next Wave of \u201creturns\u201d in shop. No Ticket is in work, and what is ready stays.', [['stop', 'Stop']]],
  ])('Stop asks what is true of a run that %s', (_what, now, words, buttons) => {
    expect(asks('stop', now)).toEqual([words, buttons])
  })

  it('Start again says what it starts, and how', () => {
    expect(asks('start', STOPPED)).toEqual(['It runs all that is left of \u201creturns\u201d in shop and no other Epic, in the default run mode of Studio Mac: Settings \u2192 Autopilot.', [['start', 'Start again']]])
  })

  it.each<[Act, HomeRun, string, object, HomeRun | null]>([
    ['stop', run, 'autopilot.stop', { projectId: 'shop' }, { ...run, stopping: true }],
    ['stopNow', run, 'autopilot.forceStop', { projectId: 'shop' }, STOPPED],
    ['start', STOPPED, 'autopilot.start', { projectId: 'shop', epic: 'returns' }, run],
    ['resume', CUT, 'autopilot.resume', { projectId: 'shop' }, run],
    ['discard', CUT, 'autopilot.discard', { projectId: 'shop' }, null],
  ])('%s: goes by its channel once, and waits until the list shows it', async (act, before, channel, input, after) => {
    const { press, doing, calls, shows, listening } = stand(before)
    press(act)
    press(act)
    press('stopNow')
    expect(calls.map((call) => [call.channel, call.input, call.repeats])).toEqual([[channel, input, false]])
    calls[0]!.done(state(act === 'stopNow' ? { status: 'stopped', reason: 'user-force-stop' } : {}))
    await settle()
    // The computer has answered, and what stands on the page is still the run of before, though a Ticket of it got ready.
    if (before.status === 'running') shows({ ...before, done: before.done + 1, endsBy: 9 })
    await settle()
    expect(doing()).toEqual({ act, problem: '' })
    shows(after)
    await settle()
    expect(doing()).toEqual({ act: null, problem: '' })
    expect(listening()).toBe(1)
  })

  it('goes on after a while when the run was already as wanted', async () => {
    const { press, doing, calls } = stand({ ...run, stopping: true })
    press('stopNow')
    calls[0]!.done(state({ stopping: true }))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(doing().act).toBe('stopNow')
    await vi.advanceTimersByTimeAsync(1)
    expect(doing()).toEqual({ act: null, problem: '' })
  })

  it('one Project does not wait for another', () => {
    const { autopilot, press, calls } = stand(run)
    press('stop')
    void autopilot.press('s', 'Studio Mac', 'other', 'stop')
    expect(calls.map(({ input }) => input)).toEqual([{ projectId: 'shop' }, { projectId: 'other' }])
  })

  const elsewhere = autopilotStart.output.parse({ runningElsewhere: { epic: 'returns', machine: 'Attic PC', message: 'Autopilot is already running Epic returns of this repository on Attic PC' } })
  it.each<[string, Act, HomeRun, object, string]>([
    ['runs elsewhere', 'start', STOPPED, elsewhere, 'Autopilot is already running Epic returns of this repository on Attic PC'],
    ['a start that worfy refused, in its words', 'start', STOPPED, state({ status: 'stopped', reason: 'start-refused', message: 'main is red' }), 'Autopilot did not start: main is red'],
    ['a start that worfy refused by a reason', 'start', STOPPED, state({ status: 'stopped', reason: 'no-ready-wave' }), 'Autopilot did not start: No Wave was ready to start'],
    ['a start refused by a newer worfy', 'start', STOPPED, { ...state(), status: 'stopped', reason: 'too-late' }, 'Autopilot did not start: the computer does not say why'],
    ['a cut-off run that did not go on', 'resume', CUT, state({ status: 'stopped', cutOff: { at: 1, after: 'crash' }, message: 'The Project is paused' }), 'Autopilot did not resume: The Project is paused'],
    ['a cut-off run that could not be discarded', 'discard', CUT, state({ status: 'stopped', cutOff: { at: 1, after: 'crash' }, message: 'Could not discard the Run: the disk is full' }), 'Autopilot did not discard the run: the disk is full'],
  ])('says it in words, until the run goes on or the page is left: %s', async (_what, act, before, answer, words) => {
    const one = stand(before)
    one.press(act)
    one.calls[0]!.done(answer)
    await settle()
    expect(one.doing()).toMatchObject({ act: null, problem: words })
    // The list may give the stop another reason a moment later.
    one.shows({ ...before, stoppedByYou: false })
    expect(one.doing().problem).toBe(words)
    one.autopilot.leave('s', 'other')
    expect(one.doing().problem).toBe(words)
    one.shows(run)
    expect(one.doing()).toEqual({ act: null, problem: '' })

    const left = stand(before)
    left.press(act)
    left.calls[0]!.done(answer)
    await settle()
    left.autopilot.leave('s', 'shop')
    expect(left.doing()).toEqual({ act: null, problem: '' })
  })

  it.each<[string, Error, string]>([
    ['was not sent', new NotConnected('Studio Mac is not reachable'), 'Not sent: Studio Mac is not connected. Nothing was changed'],
    ['has no answer: the connection was lost in the middle', new Unanswered('gone', true), 'Studio Mac did not say whether it was done. Once it is connected, this page shows how the run is'],
  ])('a press that %s', async (_what, error, words) => {
    const { press, doing, calls, shows } = stand(run)
    press('stop')
    calls[0]!.fail(error)
    await settle()
    expect(doing()).toMatchObject({ act: null, problem: words })
    // Never sent twice by itself, and what the list says afterwards is the answer.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toHaveLength(1)
    shows({ ...run, stopping: true })
    expect(doing().problem).toBe('')
  })

  it('says the refusal of worfy, and the next press takes the words away', async () => {
    const { press, doing, calls, shows } = stand(run)
    press('stop')
    calls[0]!.refuse('autopilot.stop failed: the disk is full')
    await settle()
    expect(doing().problem).toBe('the disk is full')
    // The run goes on, and with it its numbers: that is no answer to the press.
    shows({ ...run, done: 4, endsBy: 9, wave: 5 })
    expect(doing().problem).toBe('the disk is full')
    press('stop')
    expect(doing()).toMatchObject({ act: 'stop', problem: '' })
  })

  it('a page that is left while it waits goes on waiting', () => {
    const { autopilot, press, doing } = stand(run)
    press('stop')
    autopilot.leave('s', 'shop')
    expect(doing().act).toBe('stop')
  })

  it('starts nothing without an Epic', () => {
    const { press, doing, calls } = stand({ ...STOPPED, epic: null })
    press('start')
    expect([calls, doing()]).toEqual([[], { act: null, problem: '' }])
  })
})

describe('the history of a Project', () => {
  const session = (id: string, over: object = {}) => ({ sessionId: id, size: 1, modifiedAt: 7, live: false, ...over })
  const answer = (history: object[], over: object = {}) => ({ ...claudeHomeSessions.output.parse({ live: [], history, ...over }) })
  const ROOT = '/home/user/shop'

  it('is read, and the subscription that comes with it is given back', async () => {
    const { transport, calls } = computers()
    const earlier = createEarlier(createFolders(transport))
    earlier.read('s', ROOT)
    calls[0]!.done(answer([session('one', { title: 'The refund form', lastAt: '2026-12-31T10:00:00.000Z' }), session('two', { vendor: 'codex', lastAt: 'soon' })]))
    await settle()
    expect(calls.map(({ channel, input }) => [channel, input])).toEqual([['claudeHome.sessions', { projectRoot: ROOT }], ['claudeHome.close', { projectRoot: ROOT }]])
    expect(earlier.get('s', ROOT)).toEqual({
      sessions: [{ id: 'one', title: 'The refund form', at: Date.parse('2026-12-31T10:00:00.000Z'), codex: false }, { id: 'two', title: null, at: 7, codex: true }],
      problem: '',
    })
    expect(earlier.get('s', '/home/user/other').sessions).toBeNull()
    earlier.keep(new Set(['a']))
    expect(earlier.get('s', ROOT).sessions).toBeNull()
  })

  it('does not end what an open chat hears of the same folder: the last one who needs it gives it back', async () => {
    const { transport, calls } = computers()
    const folders = createFolders(transport)
    const closed = () => calls.filter(({ channel }) => channel === 'claudeHome.close').length
    const stop = folders.hear('s', ROOT, () => undefined)
    createEarlier(folders).read('s', ROOT)
    calls[0]!.done(answer([session('one')]))
    await settle()
    expect(closed()).toBe(0)
    // One that is being read when the chat goes needs it until it is answered: else the computer would go on telling.
    createEarlier(folders).read('s', ROOT)
    stop()
    stop()
    expect(closed()).toBe(0)
    calls.at(-1)!.done(answer([]))
    await settle()
    expect(closed()).toBe(1)
  })

  it('leaves out only the Session of a newer worfy it cannot read', async () => {
    const { transport, calls } = computers()
    const earlier = createEarlier(createFolders(transport))
    earlier.read('s', ROOT)
    calls[0]!.done({ live: 'many', history: [session('one', { title: 5 }), { name: 'x' }] })
    await settle()
    expect(earlier.get('s', ROOT).sessions).toEqual([{ id: 'one', title: null, at: 7, codex: false }])
  })

  it('is asked for again while worfy waits for Codex, a few times', async () => {
    const { transport, calls } = computers()
    const earlier = createEarlier(createFolders(transport))
    earlier.read('s', ROOT)
    const asked = () => calls.filter(({ channel }) => channel === 'claudeHome.sessions')
    for (let n = 1; n <= 8; n += 1) {
      asked().at(-1)!.done(answer([], { codexLoading: true }))
      await vi.advanceTimersByTimeAsync(2_000)
    }
    expect(asked()).toHaveLength(5)
  })

  it('keeps what it had when it cannot be read, and hears nothing after its end', async () => {
    const { transport, calls } = computers()
    const earlier = createEarlier(createFolders(transport))
    earlier.read('s', ROOT)
    calls[0]!.done(answer([session('one')]))
    await settle()
    const stop = earlier.read('s', ROOT)
    calls[2]!.refuse('claudeHome.sessions failed: the folder is gone')
    await settle()
    expect(earlier.get('s', ROOT)).toMatchObject({ sessions: [{ id: 'one' }], problem: 'the folder is gone' })
    stop()
    // Asked for again, it is not what could not be read until the answer says so.
    earlier.read('s', ROOT)()
    expect(earlier.get('s', ROOT)).toMatchObject({ sessions: [{ id: 'one' }], problem: '' })
    const second = earlier.read('s', ROOT)
    second()
    calls.at(-1)!.done(answer([]))
    await settle()
    expect(earlier.get('s', ROOT)).toMatchObject({ sessions: [{ id: 'one' }] })
  })
})
