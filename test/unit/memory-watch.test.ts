// The watch of the computer's memory (src/main/diagnostics/memory-watch.ts, worfy-polish ticket 550) over a made source of
// numbers: the warning comes once, names the Session and its programs, and goes when the memory is free again.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGAIN_MS, CALM_TICKS, computerMemory, LIST_MS, LOW_SHARE, LOW_TICKS, MemoryWatch, processRows, programOf, usageUnder, WATCH_MS, type MemoryWatchDeps, type ProcessRow, type WorkingSession } from '../../src/main/diagnostics/memory-watch'
import { interruptWork, workingSessions } from '../../src/main/diagnostics/memory-watch-app'
import { memoryUserText, memoryWarningSchema, memoryWarningText, type MemoryWarning } from '../../src/shared/memory'
import { ms } from '../time-scale'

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

  it('names the Session that uses the most, not the first of the list', async () => {
    const { state, told, pass } = watching()
    state.rows = [...BUSY, row(201, 200, 30, 'cargo build')]
    state.free = 4
    await pass(LOW_TICKS)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ sessionId: 'session-2', usedKb: 31 * GB })
    state.sessions = [second, first]
    await pass(LIST_MS / WATCH_MS)
    expect(told).toHaveLength(1)
  })

  it('counts calm reads in a row only: reads between the two thresholds among them begin the count anew', async () => {
    const { state, told, pass } = watching()
    state.free = 4
    await pass(LOW_TICKS)
    for (let round = 0; round < 3; round += 1) {
      state.free = 20
      await pass(CALM_TICKS - 1)
      state.free = 8.2
      await pass(1)
    }
    expect(told).toHaveLength(1)
    state.free = 20
    await pass(CALM_TICKS)
    expect(told).toEqual([expect.anything(), null])
  })

  it('does not name the same Session again for some minutes, as the word of macOS goes to and fro; much less memory is told at once', async () => {
    const { state, told, pass } = watching()
    state.free = 5
    await pass(LOW_TICKS)
    const from = state.now
    while (state.now - from < AGAIN_MS - LIST_MS) {
      state.normal = true
      await pass(CALM_TICKS)
      state.normal = false
      await pass(LOW_TICKS + 1)
    }
    expect(told).toEqual([expect.anything(), null])
    // Under half of the threshold there is no time to wait.
    state.free = 3
    await pass(LIST_MS / WATCH_MS)
    expect(told).toEqual([expect.anything(), null, expect.objectContaining({ sessionId: 'session-1' })])
    state.normal = true
    await pass(CALM_TICKS)
    state.normal = false
    state.free = 5
    await pass(AGAIN_MS / WATCH_MS - LIST_MS / WATCH_MS)
    expect(told).toHaveLength(4)
    await pass((2 * LIST_MS) / WATCH_MS)
    expect(told).toHaveLength(5)
  })

  it('an Interrupt takes the warning of its Session back, however full the memory still is; five minutes later it comes anew (worfy-polish ticket 582)', async () => {
    const { state, told, pass, watch } = watching()
    state.free = 4
    await pass(LOW_TICKS)
    const { sessionId } = told[0]!
    watch.interrupted('another-session')
    expect(told).toHaveLength(1)
    watch.interrupted(sessionId)
    expect(watch.warning).toBeNull()
    expect(told).toEqual([expect.anything(), null])
    // The person wrote «go on» at once: the Session works, and the memory is as full as it was.
    await pass(AGAIN_MS / WATCH_MS - 1)
    expect(told).toHaveLength(2)
    await pass(LIST_MS / WATCH_MS)
    expect(told).toHaveLength(3)
    expect(told[2]).toMatchObject({ sessionId })
    expect(told[2]?.id).not.toBe(told[0]?.id)
  })

  it('that pause is of the Session it named: another one is named at once', async () => {
    const { state, told, pass } = watching()
    state.free = 5
    await pass(LOW_TICKS)
    state.free = 30
    await pass(CALM_TICKS)
    state.sessions = [second]
    state.rows = [row(200, 1, 12, '/opt/claude')]
    state.free = 5
    await pass(LIST_MS / WATCH_MS)
    expect(told).toEqual([expect.anything(), null, expect.objectContaining({ sessionId: 'session-2' })])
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

  it('the agent of a Session in a folder with a space is named, and so is one it starts again; a program with such a path as an argument is not', () => {
    const agent = '/Users/user/Library/Application Support/demo/agent-sdk/claude'
    const rows = [row(10, 1, 3, `${agent} --resume 1`), row(11, 10, 2, `${agent} --version`), row(12, 10, 1, '/opt/tools/git clone work/claude')]
    expect(usageUnder(rows, [10]).programs).toEqual([{ name: 'claude', count: 2 }, { name: 'another program', count: 1 }])
  })

  it('the Codex of a Session in a folder with a space is named: its line goes on with a subcommand', () => {
    const agent = '/Users/user/Library/Application Support/demo/codex'
    expect(usageUnder([row(10, 1, 3, `${agent} app-server`)], [10]).programs).toEqual([{ name: 'codex', count: 1 }])
    expect(usageUnder([row(10, 1, 3, `${agent}.exe app-server`)], [10]).programs).toEqual([{ name: 'codex', count: 1 }])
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
    ['"C:\\Program Files\\nodejs\\node.exe" "C:\\my repo\\node_modules\\typescript\\bin\\tsc" -p x', 'tsc'],
    ['C:\\Windows\\System32\\cmd.exe /c x', 'cmd'],
    ['(some thing)', 'another program'],
    // A folder with a space, which `ps` does not quote: never a piece of the path.
    ['node /home/user/my repo/node_modules/typescript/bin/tsc --noEmit', 'tsc'],
    ['node /home/user/my repo/scripts/build.js', 'node'],
    ['/home/user/my own tools/bin/node /repo/node_modules/vitest/vitest.mjs', 'vitest'],
    ['C:\\Program Files\\nodejs\\node.exe C:\\repo\\node_modules\\eslint\\bin\\eslint.js', 'eslint'],
    ['/home/user/my own tools/thing/server --port 1', 'another program'],
    // An agent by its own path alone, not by an argument; one that may be either is not named.
    ['/opt/tools/claude --resume 1', 'claude'],
    ['claude -p x', 'claude'],
    ['"C:\\Users\\Demo User\\bin\\claude.exe" --resume 1', 'claude'],
    ['node /opt/tools/bin/claude --resume 1', 'claude'],
    ['node /opt/tools/bin/claude', 'claude'],
    // A script in `bin` without an extension may be a folder cut at its space.
    ['node /Users/user/bin/Demo Person/run.js', 'node'],
    ['node /Users/user/bin/Demo Person.js', 'node'],
    ['node /Users/user/bin/claude demo/run.js', 'node'],
    ['git clone https://example.com/demo/claude', 'git'],
    ['/usr/bin/git clone /srv/demo/claude', 'git'],
    ['/bin/bash /opt/tools/fetch codex/claude', 'bash'],
    ['/opt/tools/git clone work/claude', 'another program'],
    ['/opt/tools/git clone work/bin/claude', 'another program'],
    // The code of a runtime, and what its script is given, name nothing.
    ['node -e require("/repo/node_modules/demo/index.js")', 'node'],
    ['node -p import("/repo/node_modules/demo/index.js")', 'node'],
    ['node /repo/tools/serve.js --plugin /repo/node_modules/demo/index.js', 'serve'],
    ['node server.js /repo/node_modules/demo/index.js', 'node'],
    ['node --require /repo/node_modules/demo/index.js /repo/tools/serve.js', 'serve'],
    ['node --experimental-vm-modules node_modules/jest/bin/jest.js', 'jest'],
    // Never an argument or the value of an option.
    ['node --eval=fetch("/a/SECRET.js") /b/SECRET.js', 'node'],
    ['python -uc print("/a/SECRET.py")', 'python'],
    ['node --env-file /home/user/SECRET.js /repo/tools/serve.js', 'serve'],
    ['node --env-file=/home/user/SECRET /repo/tools/serve.js', 'serve'],
    ['node --a-new-option /home/user/SECRET.js /repo/tools/serve.js', 'node'],
    ['node --require /home/user/SECRET.js /repo/tools/serve.js', 'serve'],
    ['/usr/bin/cat src/SECRET.ts', 'cat'],
    ['python3 -m pytest /repo/tests/SECRET.py', 'pytest'],
    ['python3 -u /repo/tools/audit.py --key SECRET', 'audit'],
    ['node /repo/node_modules/.pnpm/vitest@4.0.0/node_modules/vitest/dist/workers/forks.js', 'vitest'],
    ['', 'another program'],
  ])('%s: %s', (command, name) => {
    expect(programOf(command)).toBe(name)
  })
})

describe('the name of a program in a very long line', () => {
  it('is found in a moment: main stands meanwhile', () => {
    const from = performance.now()
    expect(programOf(`node ${'a'.repeat(400_000)}`)).toBe('node')
    expect(programOf(`node /${'a'.repeat(400_000)} b/node_modules/eslint/bin/eslint.js`)).toBe('eslint')
    expect(performance.now() - from).toBeLessThan(ms(2_000))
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

  it('Interrupt with more background tasks than the person agreed to ends nothing, and says how many', async () => {
    const tasks = made('tasks', { turn: true, tasks: 3 })
    const { registry, noteInput } = registryOf(tasks)
    const words = '3 background tasks of this Session are still running, and this Interrupt would end them.'
    await expect(interruptWork(registry, 'tasks')).rejects.toThrow(words)
    await expect(interruptWork(registry, 'tasks', 2)).rejects.toThrow(words)
    expect(tasks.stopWork).not.toHaveBeenCalled()
    expect(noteInput).not.toHaveBeenCalled()
    expect(await interruptWork(registry, 'tasks', 3)).toBe(true)
  })

  it('an Interrupt that ended the work tells the watch, once the work is over; one that ended nothing does not', async () => {
    const turn = made('turn', { turn: true })
    let over = () => {}
    turn.stopWork.mockReturnValue(new Promise((resolve) => (over = resolve)))
    const watch = { interrupted: vi.fn() }
    const { registry } = registryOf(turn, made('tasks', { tasks: 2 }), made('idle'))
    const ending = interruptWork(registry, 'turn', 0, undefined, watch)
    expect(watch.interrupted).not.toHaveBeenCalled()
    over()
    expect(await ending).toBe(true)
    expect(watch.interrupted).toHaveBeenCalledExactlyOnceWith('turn')
    await expect(interruptWork(registry, 'tasks', 1, undefined, watch)).rejects.toThrow('2 background tasks')
    expect(await interruptWork(registry, 'idle', 0, undefined, watch)).toBe(false)
    expect(watch.interrupted).toHaveBeenCalledTimes(1)
  })

  it('Interrupt ends the turn and the background tasks, those of a Session without a turn too', async () => {
    const turn = made('turn', { turn: true })
    const tasks = made('tasks', { tasks: 50 })
    const idle = made('idle')
    const { registry, noteInput } = registryOf(turn, tasks, idle)
    expect(await interruptWork(registry, 'turn')).toBe(true)
    expect(turn.stopWork).toHaveBeenCalledTimes(1)
    expect(noteInput).toHaveBeenCalledExactlyOnceWith('turn', 'interrupted the turn')
    expect(await interruptWork(registry, 'tasks', 50)).toBe(true)
    expect(noteInput).toHaveBeenLastCalledWith('tasks', 'ended the background tasks')
    expect(tasks.stopWork).toHaveBeenCalledTimes(1)
    expect(await interruptWork(registry, 'idle')).toBe(false)
    expect(await interruptWork(registry, 'gone')).toBe(false)
    expect(idle.stopWork).not.toHaveBeenCalled()
  })
})
