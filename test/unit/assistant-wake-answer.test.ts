// What becomes of the items of a wake whose Session gave no answer (worfy-polish ticket 519): offline in the morning, the
// Limits used up, a Claude Code that breaks, worfy that ends meanwhile. The decision to wake, its loop, its file and the
// Sessions are the app's own; only Claude Code is a fake, and the clock is vitest's. The rules one by one are in
// test/unit/assistant-wake-planner.test.ts.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AttentionItem } from '../../src/shared/assistant/attention'
import type { WorkHours } from '../../src/shared/assistant/schedule/work-hours'
import { memoryChatState } from '../../src/main/assistant/session/chat-store'
import { memoryView } from '../../src/main/assistant/session/memory'
import { ASSISTANT_SESSION_TIME_LIMIT_MS, AssistantSessions, composeAssistant, type Assistant, type AssistantQuery, type AssistantRun } from '../../src/main/assistant/session/runner'
import { fileWakeStore, runWakeLoop } from '../../src/main/assistant/wake/loop'
import { WAKE_TRIES_MAX, WakePlanner, type WakeStore } from '../../src/main/assistant/wake/planner'
import { removeTestTree } from '../remove'

const HOUR = 60 * 60_000
const OFFICE: WorkHours = { days: ['mon', 'tue', 'wed', 'thu', 'fri'], windows: [{ from: 9 * 60, to: 18 * 60 }], timeZone: 'UTC' }
/** Wednesday 25 November 2026, an hour before the work hours. */
const T0 = Date.UTC(2026, 10, 25, 8)

type Act = 'answer' | 'offline' | 'signed-out' | 'limits' | 'crash' | 'no-result' | 'no-start' | 'stuck-start' | 'hang'

let dir: string
let items: AttentionItem[]
let acts: Act[]
let prompts: string[]
let logs: string[]
let runs: AssistantRun[]
let wakes: number
let writable: boolean
let listeners: Set<() => void>
let running: Assistant | null = null

beforeEach(() => {
  vi.useFakeTimers({ now: T0 })
  dir = mkdtempSync(join(tmpdir(), 'worfy-wake-answer-'))
  ;[items, acts, prompts, logs, runs, wakes, writable, listeners] = [[], [], [], [], [], 0, true, new Set()]
})
afterEach(() => {
  running?.stop()
  running = null
  vi.useRealTimers()
  removeTestTree(dir)
})

function claude(act: Act): AssistantQuery {
  let close: () => void = () => undefined
  const closed = new Promise<void>((done) => (close = done))
  const result = (over: object) => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, usage: {}, ...over })
  return {
    close,
    async *[Symbol.asyncIterator]() {
      yield { type: 'system', subtype: 'init', model: 'claude-opus-5-6' }
      switch (act) {
        case 'hang':
          return void (await closed)
        case 'crash':
          throw new Error('the process exited')
        case 'no-result':
          return
        case 'offline':
          return void (yield result({ is_error: true, api_error: 'connection_failed', result: 'API Error: Unable to connect to API (ENOTFOUND)' }))
        case 'signed-out':
          yield { type: 'assistant', error: 'authentication_failed', message: { content: [] } }
          return void (yield result({ is_error: true, result: 'Please run /login' }))
        case 'limits':
          yield { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: (Date.now() + 3 * HOUR) / 1000 } }
          return void (yield result({ is_error: true, result: "You've hit your session limit" }))
        default:
          yield result({ result: 'Two items wait.' })
      }
    },
  }
}

/** A start of worfy over the same data folder. */
function start(): Assistant {
  const ledger = { noteCall: () => undefined, noteWake: () => void (wakes += 1), automaticWakesToday: () => 0 }
  const log = (message: string): void => void logs.push(message)
  const file = fileWakeStore(join(dir, 'wake.json'))
  const store: WakeStore = {
    read: () => file.read(),
    write: (state) => {
      if (!writable) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' })
      file.write(state)
    },
  }
  const sessions = new AssistantSessions({
    start: (_spec, prompt) => {
      prompts.push(prompt)
      const act = acts.shift() ?? 'answer'
      if (act === 'stuck-start') return new Promise(() => undefined)
      return act === 'no-start' ? Promise.reject(new Error('no Claude Code')) : Promise.resolve(claude(act))
    },
    memory: () => memoryView(undefined, (id) => id),
    ledger,
    itemRecord: (item) => {
      if (item.id.startsWith('UNWRITABLE')) throw new Error('no record of it')
      return { id: item.id }
    },
    chat: { store: memoryChatState(), mayCompact: () => false, limits: () => ({ windows: {} }), now: () => Date.now() },
    log,
  })
  running = composeAssistant({
    sessions,
    startWake: (onWake) =>
      runWakeLoop({
        planner: new WakePlanner({ now: () => Date.now(), items: () => items, workHours: () => OFFICE, limits: () => ({ windows: {} }), ledger, store, log }),
        now: () => Date.now(),
        onWake,
        changes: [(listener) => (listeners.add(listener), () => listeners.delete(listener))],
        log,
      }),
    startClosedList: () => () => undefined,
    onRun: (run) => void runs.push(run),
  })
  return running!
}

function arrive(id: string, over: Partial<AttentionItem> = {}): void {
  const at = Date.now()
  items.push({ id, source: 'pr-inbox', projectId: 'p1', subject: { kind: 'pr', id, label: id }, kind: 'needs-review', text: 't', startedAt: at, updatedAt: at, revision: 'r', state: 'new', duty: null, events: 1, ...over })
  for (const listener of listeners) listener()
}

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
/** Which of the messages to Claude Code carried the item. */
const carried = (id: string): number[] => prompts.flatMap((prompt, n) => (prompt.includes(id) ? [n] : []))

describe('the items of a wake that got no answer', () => {
  it.each([
    ['offline', 'no-answer', 10],
    ['signed-out', 'no-answer', 10],
    ['limits', 'no-answer', 12],
    ['crash', 'failed', 10],
    ['no-result', 'no-answer', 10],
    ['no-start', 'failed', 10],
    ['hang', 'timed-out', 10.25],
  ] as const)('%s in the morning: they are told by the wake that follows, once, and the log says why', async (act, outcome, at) => {
    acts = [act]
    start()
    arrive('NIGHT-ITEM')
    await pass(HOUR)
    if (act === 'hang') await pass(ASSISTANT_SESSION_TIME_LIMIT_MS)
    expect(runs).toMatchObject([{ reason: 'morning', outcome }])
    expect(logs).toContainEqual(expect.stringContaining(`got no answer (${outcome}`))
    await pass(T0 + (at - 8) * HOUR - 1 - Date.now())
    expect(prompts).toHaveLength(1)
    await pass(1)
    expect(carried('NIGHT-ITEM')).toEqual([0, 1])
    expect(runs[1]).toMatchObject({ reason: 'morning', outcome: 'answered' })
    for (let day = 0; day < 2; day++) {
      await pass(2 * HOUR)
      arrive(`OTHER-${day}`)
      await pass(22 * HOUR)
    }
    expect(carried('OTHER-1')).not.toEqual([])
    expect(carried('NIGHT-ITEM')).toEqual([0, 1])
  })

  it('worfy that ends while the Session of an urgent wake runs: the next worfy tells of it, once', async () => {
    acts = ['hang']
    const first = start()
    await pass(1_000)
    arrive('RUN-STOPPED', { source: 'autopilot', kind: 'run-stopped' })
    await pass(1_000)
    expect(prompts).toHaveLength(1)
    first.stop()
    await pass(1_000)
    expect(runs).toMatchObject([{ reason: 'urgent', outcome: 'stopped' }])
    start()
    await pass(24 * HOUR)
    expect(carried('RUN-STOPPED')).toEqual([0, 1])
  })

  it('a message of the user the Limits refused: what came with it comes with the next', async () => {
    acts = ['limits']
    const assistant = start()
    arrive('RUN-WAITS')
    expect(await assistant.userMessage('What waits?')).toMatchObject({ outcome: 'no-answer', trouble: { kind: 'limits' } })
    await pass(30 * 60_000)
    expect(await assistant.userMessage('What waits now?')).toMatchObject({ outcome: 'answered' })
    expect(await assistant.userMessage('And now?')).toMatchObject({ outcome: 'answered' })
    expect(carried('RUN-WAITS')).toEqual([0, 1])
  })

  it('a message that waits holds no item: a wake that comes meanwhile tells it, and what waits at its turn goes with the message (worfy-polish 558)', async () => {
    acts = ['hang', 'answer']
    const assistant = start()
    await pass(50 * 60_000)
    const stop = new AbortController()
    const written = Date.now()
    const first = assistant.userMessage('First', { signal: stop.signal })
    const second = assistant.userMessage('Second')
    // At the start of the work hours, before the silence of the first answer closes it.
    await pass(9 * 60_000)
    arrive('MORNING-ITEM')
    await pass(60_000)
    expect(runs).toMatchObject([{ reason: 'morning', outcome: 'answered' }])
    expect(carried('MORNING-ITEM')).toEqual([1])
    arrive('LATE-ITEM')
    await pass(0)
    stop.abort()
    expect([(await first)?.outcome, (await second)?.outcome]).toEqual(['interrupted', 'answered'])
    expect(prompts).toHaveLength(3)
    expect([carried('MORNING-ITEM'), carried('LATE-ITEM')]).toEqual([[1], [2]])
    // When it was written, not when its turn came.
    expect(prompts[2]).toContain(new Date(written).toISOString())
    await pass(24 * HOUR)
    expect(carried('LATE-ITEM')).toEqual([2])
  })

  it('a message taken back before its turn takes no item', async () => {
    acts = ['hang']
    const assistant = start()
    const [stop, back] = [new AbortController(), new AbortController()]
    const first = assistant.userMessage('First', { signal: stop.signal })
    const second = assistant.userMessage('Second', { signal: back.signal })
    await pass(0)
    arrive('MORNING-ITEM')
    back.abort()
    expect(await second).toMatchObject({ outcome: 'interrupted', wakeId: null })
    stop.abort()
    await first
    await pass(HOUR)
    expect(carried('MORNING-ITEM')).toEqual([1])
    expect(runs.at(-1)).toMatchObject({ reason: 'morning', outcome: 'answered' })
  })

  it('an item no Session gets through takes a few wakes of the day, not all of them, and the others still go', async () => {
    acts = Array<Act>(WAKE_TRIES_MAX).fill('crash')
    start()
    await pass(HOUR)
    arrive('BAD-ITEM', { source: 'autopilot', kind: 'run-stopped' })
    await pass(24 * HOUR)
    expect([wakes, carried('BAD-ITEM').length]).toEqual([WAKE_TRIES_MAX, WAKE_TRIES_MAX])
    // The user hears of it with the run that broke last, once.
    expect(runs.map((run) => run.stuck)).toEqual([null, null, { itemId: 'BAD-ITEM', next: 'sooner' }])
    arrive('GOOD-ITEM')
    await pass(HOUR)
    expect(runs.at(-1)).toMatchObject({ outcome: 'answered' })
    expect(carried('GOOD-ITEM')).toEqual([WAKE_TRIES_MAX])
    // A day after its last try it goes once more, and this Session answers.
    await pass(2 * HOUR)
    expect(carried('BAD-ITEM')).toHaveLength(WAKE_TRIES_MAX + 1)
  })

  it.each(['no-start', 'stuck-start'] as const)('a Claude Code that does not start (%s) is on no item: after a day of it both are told, together, and once', async (act) => {
    acts = Array<Act>(12).fill(act)
    start()
    await pass(HOUR)
    arrive('RUN-ONE', { source: 'autopilot', kind: 'run-stopped' })
    arrive('RUN-TWO', { source: 'autopilot', kind: 'run-stopped' })
    await pass(24 * HOUR)
    expect(carried('RUN-ONE')).toEqual(Array.from({ length: 13 }, (_, n) => n))
    expect(carried('RUN-TWO')).toEqual(carried('RUN-ONE'))
    expect(runs.at(-1)).toMatchObject({ outcome: 'answered' })
    // The first that failed and the one that answered.
    expect(wakes).toBe(2)
    expect(runs.every((run) => run.stuck === null)).toBe(true)
  })

  it('an item the first message cannot be put together with is on no other: the one that came with it is told, and the user hears of the item', async () => {
    start()
    await pass(HOUR)
    arrive('UNWRITABLE', { source: 'autopilot', kind: 'run-stopped' })
    arrive('RUN-GOOD', { source: 'autopilot', kind: 'run-stopped' })
    await pass(24 * HOUR)
    expect(carried('RUN-GOOD')).toEqual([0])
    expect(runs.flatMap((run) => run.stuck ?? [])).toEqual([{ itemId: 'UNWRITABLE', next: 'sooner' }])
    // The two together, the good one alone, the other one alone.
    expect(runs).toHaveLength(2 + WAKE_TRIES_MAX)
  })

  it('a message of the user goes while wake.json cannot be written', async () => {
    const assistant = start()
    arrive('RUN-WAITS')
    await pass(0)
    writable = false
    expect(await assistant.userMessage('What waits?')).toMatchObject({ outcome: 'answered' })
    writable = true
    await pass(24 * HOUR)
    expect(carried('RUN-WAITS')).toEqual([0])
  })
})
