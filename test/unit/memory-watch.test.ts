// The watch of the computer's memory (src/main/diagnostics/memory-watch.ts, worfy-polish ticket 550) over a made source of
// numbers: the warning comes once, names the Session and its programs, and goes when the memory is free again.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CALM_TICKS, computerMemory, LIST_MS, LOW_SHARE, LOW_TICKS, MemoryWatch, processRows, programOf, usageUnder, WATCH_MS, type MemoryWatchDeps, type ProcessRow, type WorkingSession } from '../../src/main/diagnostics/memory-watch'
import { interruptWork, workingSessions } from '../../src/main/diagnostics/memory-watch-app'
import { memoryUserText, memoryWarningSchema, memoryWarningText, type MemoryWarning } from '../../src/shared/memory'

const GB = 1024 * 1024
const TOTAL = 48 * GB

const row = (pid: number, ppid: number, gb: number, command: string): ProcessRow => ({ pid, ppid, rssKb: gb * GB, command })
const TSC = 'node /repo/node_modules/typescript/bin/tsc --noEmit -p tsconfig.json'
const ESLINT = 'node /repo/node_modules/.bin/eslint src'

/** Agent 100 with two shells, three type checks and a lint under it: 21.5 GB; agent 200 with 1 GB. */
const BUSY: ProcessRow[] = [
  row(1, 0, 0.1, '/sbin/launchd'),
  row(100, 1, 0.5, '/opt/claude --output-format stream-json'),
  row(101, 100, 0, '/bin/zsh -c tsc'),
  row(102, 101, 6, TSC),
  row(103, 101, 6, TSC),
  row(104, 100, 6, TSC),
  row(105, 100, 3, ESLINT),
  row(200, 1, 1, '/opt/claude'),
  row(300, 1, 9, '/Applications/Browser.app/Contents/MacOS/Browser'),
]

const first: WorkingSession = { id: 'session-1', who: 'The Orchestrator of demo', pids: [100] }
const second: WorkingSession = { id: 'session-2', who: 'A Session of demo', pids: [200] }

function watching(given: Partial<MemoryWatchDeps> = {}) {
  const state = { free: 30, sessions: [first, second] as WorkingSession[], rows: BUSY, normal: false, now: 1_000_000 }
  const told: (MemoryWarning | null)[] = []
  const list = vi.fn(() => Promise.resolve(state.rows))
  const read = vi.fn(() => ({ totalKb: TOTAL, availableKb: state.free * GB }))
  const saysNormal = vi.fn(() => Promise.resolve(state.normal))
  const warn = vi.fn()
  const watch = new MemoryWatch({ sessions: () => state.sessions, read, saysNormal, list, changed: (warning) => told.push(warning), now: () => state.now, warn, ...given })
  /** Reads as the timer does, `times` times. */
  const pass = async (times: number): Promise<void> => {
    for (let at = 0; at < times; at += 1) {
      state.now += WATCH_MS
      await watch.tick()
    }
  }
  return { state, told, list, read, saysNormal, warn, watch, pass }
}

describe('the warning', () => {
  it('comes once, names the Session and its programs, and goes when the memory is free again', async () => {
    const { state, told, pass, watch } = watching()
    await pass(3)
    expect(told).toEqual([])
    state.free = 4
    await pass(LOW_TICKS)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ sessionId: 'session-1', who: 'The Orchestrator of demo', availableKb: 4 * GB, totalKb: TOTAL, usedKb: 21.5 * GB })
    expect(told[0]?.programs).toEqual([
      { name: 'tsc', count: 3 },
      { name: 'eslint', count: 1 },
      { name: 'claude', count: 1 },
    ])
    expect(memoryWarningSchema.safeParse(told[0]).success).toBe(true)
    expect(watch.warning).toBe(told[0])
    // Minutes of it say nothing new.
    await pass(40)
    expect(told).toHaveLength(1)
    state.free = 20
    await pass(CALM_TICKS)
    expect(told).toEqual([expect.anything(), null])
    expect(watch.warning).toBeNull()
  })

  it('does not flicker: one low read brings none, and memory between the two thresholds changes nothing', async () => {
    const { state, told, pass } = watching()
    for (let at = 0; at < 5; at += 1) {
      state.free = 4
      await pass(LOW_TICKS - 1)
      state.free = 30
      await pass(1)
    }
    expect(told).toEqual([])
    state.free = 4
    await pass(LOW_TICKS)
    expect(told).toHaveLength(1)
    // 17 % free: over the threshold of the warning, under the one of its end.
    state.free = 8.2
    await pass(20)
    // A calm read or two among them is not the end yet.
    state.free = 20
    await pass(CALM_TICKS - 1)
    state.free = 8.2
    await pass(5)
    expect(told).toHaveLength(1)
  })

  it('stays with the Session it named in a pause between two turns', async () => {
    const { state, told, pass } = watching()
    state.free = 4
    await pass(LOW_TICKS)
    state.sessions = [second]
    state.rows = [row(200, 1, 12, '/opt/claude')]
    await pass(CALM_TICKS - 1)
    state.sessions = [first, second]
    state.rows = BUSY
    await pass(LIST_MS / WATCH_MS)
    expect(told).toHaveLength(1)
  })

  it('goes to another Session at once when the one it named works no more', async () => {
    const { state, told, pass } = watching()
    state.free = 4
    await pass(LOW_TICKS)
    state.sessions = [second]
    state.rows = [row(200, 1, 1, '/opt/claude'), row(201, 200, 12, 'cargo build')]
    // Sooner than the next list would come by itself.
    expect(CALM_TICKS * WATCH_MS).toBeLessThan(LIST_MS)
    await pass(CALM_TICKS)
    expect(told).toHaveLength(2)
    expect(told[1]).toMatchObject({ sessionId: 'session-2', programs: [{ name: 'cargo', count: 1 }, { name: 'claude', count: 1 }] })
    expect(told[1]?.id).not.toBe(told[0]?.id)
  })

  it('goes when no Session works any more', async () => {
    const { state, told, pass, watch } = watching()
    watch.wake()
    state.free = 4
    await pass(LOW_TICKS)
    state.sessions = []
    await pass(CALM_TICKS)
    expect(told).toEqual([expect.anything(), null])
    await pass(1)
    expect(watch.running).toBe(false)
  })

  it('says nothing when no Session uses much: worfy has nothing to stop', async () => {
    const { state, told, pass, list } = watching()
    state.rows = [row(100, 1, 1, '/opt/claude'), row(300, 1, 40, '/opt/other-program')]
    state.free = 3
    await pass(20)
    expect(told).toEqual([])
    // 100 seconds of low memory: a list at once and one in each half a minute, not one with each read.
    expect(list.mock.calls.length).toBeLessThanOrEqual(1 + Math.ceil((20 * WATCH_MS) / LIST_MS))
  })

  it('says nothing while the system calls its memory normal', async () => {
    const { state, told, pass, list } = watching()
    state.normal = true
    state.free = 4
    await pass(10)
    expect(told).toEqual([])
    expect(list).not.toHaveBeenCalled()
  })

  it('a list that fails is logged once and tried again', async () => {
    const list = vi.fn<() => Promise<readonly ProcessRow[]>>().mockRejectedValue(new Error('ps failed (ENOENT)'))
    const { state, told, pass, warn } = watching({ list })
    state.free = 4
    await pass(15)
    expect(list.mock.calls.length).toBeGreaterThan(1)
    expect(warn).toHaveBeenCalledTimes(1)
    list.mockResolvedValue(BUSY)
    await pass(LIST_MS / WATCH_MS)
    expect(told).toHaveLength(1)
  })
})

describe('what it costs', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('no timer while no Session works; with enough memory a read starts no process', async () => {
    const { state, watch, read, list, saysNormal } = watching()
    state.sessions = []
    watch.wake()
    expect(watch.running).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    state.sessions = [first]
    watch.wake()
    watch.wake()
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(10 * WATCH_MS)
    expect(read).toHaveBeenCalledTimes(10)
    expect(list).not.toHaveBeenCalled()
    expect(saysNormal).not.toHaveBeenCalled()
    state.sessions = []
    await vi.advanceTimersByTimeAsync(WATCH_MS)
    expect(vi.getTimerCount()).toBe(0)
    state.sessions = [first]
    watch.wake()
    watch.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the numbers of each system', () => {
  it('what is available: macOS with the files and the purgeable, Linux by its own word, Windows as it is', () => {
    expect(computerMemory('darwin', { total: 100, free: 1, fileBacked: 20, purgeable: 3 })).toEqual({ totalKb: 100, availableKb: 24 })
    expect(computerMemory('linux', { total: 100, free: 1, available: 60 })).toEqual({ totalKb: 100, availableKb: 60 })
    expect(computerMemory('linux', { total: 100, free: 1 })).toEqual({ totalKb: 100, availableKb: 1 })
    expect(computerMemory('win32', { total: 100, free: 40 })).toEqual({ totalKb: 100, availableKb: 40 })
    expect(computerMemory('win32', { total: 0, free: 0 })).toBeNull()
  })

  it('the Harness and the app call the same memory low', () => {
    const { LOW_SHARE: harness } = createRequire(import.meta.url)(join(import.meta.dirname, '../../harness/lib/computer-memory.cjs')) as { LOW_SHARE: number }
    expect(LOW_SHARE).toBe(harness)
  })

  it('the list of `ps`', () => {
    expect(processRows('darwin', '    1     0  12345 /sbin/launchd\n  102   101 600000 node /repo/tsc -p x\n\n')).toEqual([
      { pid: 1, ppid: 0, rssKb: 12345, command: '/sbin/launchd' },
      { pid: 102, ppid: 101, rssKb: 600000, command: 'node /repo/tsc -p x' },
    ])
  })

  it('the list of Windows: many processes, one, none, and one without a command line', () => {
    const one = { ProcessId: 12, ParentProcessId: 4, WorkingSetSize: 2048, Command: '"C:\\Program Files\\nodejs\\node.exe" x' }
    const parsed = { pid: 12, ppid: 4, rssKb: 2, command: one.Command }
    expect(processRows('win32', JSON.stringify([one, { ...one, Command: null }]))).toEqual([parsed, { ...parsed, command: '' }])
    expect(processRows('win32', `${JSON.stringify(one)}\r\n`)).toEqual([parsed])
    expect(processRows('win32', '\r\n')).toEqual([])
  })

  it('a pid given out again closes no endless circle', () => {
    expect(usageUnder([row(10, 11, 1, 'a'), row(11, 10, 1, 'b')], [10]).usedKb).toBe(2 * GB)
    expect(usageUnder([row(10, 1, 1, 'a')], [99])).toEqual({ usedKb: 0, programs: [] })
  })
})

describe('the name of a program', () => {
  it.each([
    [TSC, 'tsc'],
    [ESLINT, 'eslint'],
    ['node --max-old-space-size=4096 /repo/node_modules/eslint/bin/eslint.js .', 'eslint'],
    ['node /repo/node_modules/@demo/tool/dist/cli.js --token abc', 'tool'],
    ['node (vitest 3)', 'vitest'],
    ['node', 'node'],
    ['node -e token=a/SECRET', 'node'],
    ['node server.js', 'node'],
    ['/usr/bin/git -C /repo status', 'git'],
    ['/Users/user/Library/Application Support/demo/agent-sdk/claude --resume 1', 'claude'],
    ['"C:\\Program Files\\nodejs\\node.exe" "C:\\my repo\\node_modules\\typescript\\bin\\tsc" -p x', 'tsc'],
    ['C:\\Windows\\System32\\cmd.exe /c x', 'cmd'],
    ['(some thing)', 'another program'],
    ['', 'another program'],
  ])('%s: %s', (command, name) => {
    expect(programOf(command)).toBe(name)
  })
})

describe('the words', () => {
  const warning: MemoryWarning = { id: 'w', sessionId: 's', who: 'A Session of demo', availableKb: 4 * GB, totalKb: TOTAL, usedKb: 31 * GB, programs: [{ name: 'tsc', count: 24 }, { name: 'claude', count: 1 }] }
  it('say how much is free, and which Session uses it', () => {
    expect(memoryWarningText(warning)).toBe('Memory is running out: 4.0 GB of 48.0 GB free. A Session of demo uses 31.0 GB (tsc ×24, claude).')
    expect(memoryUserText({ ...warning, programs: [] })).toBe('A Session of demo uses 31.0 GB.')
  })
})

describe('the Sessions of the app', () => {
  const made = (id: string, { turn = false, tasks = 0 } = {}) => ({
    id,
    interruptible: turn,
    backgroundTasks: () => Array.from({ length: tasks }, () => ({})),
    pids: () => [7],
    stopWork: vi.fn(() => Promise.resolve()),
  })
  const registryOf = (...sessions: ReturnType<typeof made>[]) => {
    const noteInput = vi.fn()
    const registry = {
      list: () => sessions.map(({ id }) => ({ sessionId: id, cwd: '/repo' })),
      find: (id: string) => sessions.find((session) => session.id === id),
      noteInput,
    }
    return { registry: registry as unknown as Parameters<typeof interruptWork>[0] & Parameters<typeof workingSessions>[0], noteInput }
  }

  it('work while a turn runs or a background task does', () => {
    const { registry } = registryOf(made('idle'), made('turn', { turn: true }), made('tasks', { tasks: 2 }))
    expect(workingSessions(registry, (id, cwd) => `${id} in ${cwd}`).map(({ id, who, pids }) => ({ id, who, pids }))).toEqual([
      { id: 'turn', who: 'turn in /repo', pids: [7] },
      { id: 'tasks', who: 'tasks in /repo', pids: [7] },
    ])
  })

  it('Interrupt ends the turn and the background tasks, those of a Session without a turn too', async () => {
    const turn = made('turn', { turn: true })
    const tasks = made('tasks', { tasks: 50 })
    const idle = made('idle')
    const { registry, noteInput } = registryOf(turn, tasks, idle)
    expect(await interruptWork(registry, 'turn')).toBe(true)
    expect(turn.stopWork).toHaveBeenCalledTimes(1)
    expect(noteInput).toHaveBeenCalledExactlyOnceWith('turn', 'interrupted the turn')
    expect(await interruptWork(registry, 'tasks')).toBe(true)
    expect(tasks.stopWork).toHaveBeenCalledTimes(1)
    expect(await interruptWork(registry, 'idle')).toBe(false)
    expect(await interruptWork(registry, 'gone')).toBe(false)
    expect(idle.stopWork).not.toHaveBeenCalled()
  })
})
