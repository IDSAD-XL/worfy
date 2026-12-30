// The `diagnostics` channels in main (worfy-polish ticket 226; src/main/ipc/diagnostics.ts) through registerIpc, as a
// window calls them:
// - `diagnostics.rendererLog` appends the long frames a window sends to <data folder>/diagnostics/renderer-frames.log,
//   one line each, as the window's recorder (src/renderer/perf/long-frames.ts; test/unit/renderer-long-frames.test.tsx)
//   sends them, and refuses a frame shorter than 100 ms;
// - `diagnostics.blocks` counts both logs by day and gives the 10 newest lines of both;
// - `diagnostics.cpuProfile` writes a `.cpuprofile` of main and one of the calling window's renderer, and leaves no
//   inspector Session connected and no debugger attached: on success, on an error and on a second call while it
//   records (which stops the recording now);
// - `diagnostics.windowError` writes an error of a window into worfy's log, 20 a minute from one window (worfy-insights
//   ticket 01).
// Main's profiler is the real node:inspector Session in one test.
import { Session } from 'node:inspector'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppLog, parseAppLog } from '../../src/main/diagnostics/app-log'
import { diagnosticsHandlers, type DiagnosticsDeps } from '../../src/main/ipc/diagnostics'
import { registerIpc } from '../../src/main/ipc/index'
import { CpuProfiler, debuggerTarget, inspectorTarget, type DebuggerLike, type ProfilerTarget } from '../../src/main/perf/cpu-profile'
import { BLOCK_LOG_FILE, RENDERER_LOG_FILE, blockLine } from '../../src/main/perf/watchdog'
import { accessOf, type IpcResult } from '../../src/shared/ipc/channels'
import { removeTestTree } from '../remove'

const NOW = new Date(2026, 11, 6, 18).getTime()

let root: string
let dir: string

/** A debugger of a webContents: one attach at a time, as Electron's; a command can be made to fail. */
class FakeDebugger implements DebuggerLike {
  attached = false
  detaches = 0
  commands: string[] = []
  failOn: string | undefined
  attachError: Error | undefined
  attach(): void {
    if (this.attachError !== undefined) throw this.attachError
    if (this.attached) throw new Error('Debugger is already attached to the target')
    this.attached = true
  }
  detach(): void {
    if (!this.attached) throw new Error('Debugger is not attached to the target')
    this.attached = false
    this.detaches += 1
  }
  isAttached(): boolean {
    return this.attached
  }
  async sendCommand(method: string): Promise<unknown> {
    this.commands.push(method)
    if (method === this.failOn) throw new Error(`${method} failed`)
    return method === 'Profiler.stop' ? { profile: { nodes: [{ id: 1 }], process: 'renderer' } } : {}
  }
}

/** Main's profiler as a counted stand-in. */
function fakeMain(): { target: () => ProfilerTarget; opened: number; closed: number; commands: string[] } {
  const state = {
    opened: 0,
    closed: 0,
    commands: [] as string[],
    target: (): ProfilerTarget => {
      state.opened += 1
      return {
        send: async (method) => {
          state.commands.push(method)
          return method === 'Profiler.stop' ? { profile: { nodes: [{ id: 1 }], process: 'main' } } : {}
        },
        close: () => void (state.closed += 1),
      }
    },
  }
  return state
}

type Call = (channel: string, input?: unknown) => Promise<IpcResult<unknown>>

async function handlers(deps: Partial<DiagnosticsDeps> = {}, sender: { debugger: DebuggerLike; id?: number } = { debugger: new FakeDebugger() }): Promise<Call> {
  const listeners = new Map<string, (event: IpcMainInvokeEvent, input?: unknown) => unknown>()
  const module = diagnosticsHandlers({
    dir: () => dir,
    now: () => NOW,
    openFolder: async () => '',
    windowError: () => undefined,
    openMain: fakeMain().target,
    openRenderer: (contents) => debuggerTarget(contents.debugger),
    profileMs: 20,
    ...deps,
  })
  await registerIpc({ handle: (channel, listener) => void listeners.set(channel, listener) }, { isTrustedSender: () => true, modules: { './diagnostics.ts': async () => module } })
  return async (channel, input) => (await listeners.get(`worfy:${channel}`)!({ senderFrame: { url: 'app://index.html' }, sender } as unknown as IpcMainInvokeEvent, input)) as IpcResult<unknown>
}

const profiles = (): string[] => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.cpuprofile')).sort() : [])

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'worfy-diagnostics-'))
  dir = join(root, 'diagnostics')
})

afterEach(() => {
  vi.restoreAllMocks()
  removeTestTree(root)
})

describe('the long frames of a window', () => {
  it('are appended to renderer-frames.log in the diagnostics folder, one line each, and nothing else is written', async () => {
    const call = await handlers()
    const at = Date.parse('2026-12-06T10:00:00.000Z')
    expect(await call('diagnostics.rendererLog', { frames: [{ at, ms: 150, label: 'TimerHandler:setInterval>tick' }] })).toEqual({ ok: true, value: undefined })
    expect(await call('diagnostics.rendererLog', { frames: [{ at: at + 1000, ms: 420, label: 'render' }] })).toEqual({ ok: true, value: undefined })
    expect(readFileSync(join(dir, RENDERER_LOG_FILE), 'utf8')).toBe('2026-12-06T10:00:00.000Z 150 TimerHandler:setInterval>tick\n2026-12-06T10:00:01.000Z 420 render\n')
    expect(readdirSync(root, { recursive: true }).sort()).toEqual(['diagnostics', join('diagnostics', RENDERER_LOG_FILE)])
  })

  it('a frame shorter than 100 ms, or no frame at all, is refused and writes nothing', async () => {
    const call = await handlers()
    expect((await call('diagnostics.rendererLog', { frames: [{ at: NOW, ms: 99, label: 'x' }] })).ok).toBe(false)
    expect((await call('diagnostics.rendererLog', { frames: [] })).ok).toBe(false)
    expect(existsSync(join(dir, RENDERER_LOG_FILE))).toBe(false)
  })

  it('a label with spaces stays one word in its line, and a label the window cannot send is refused', async () => {
    const call = await handlers()
    expect(await call('diagnostics.rendererLog', { frames: [{ at: NOW, ms: 120, label: 'two words' }] })).toEqual({ ok: true, value: undefined })
    expect((await call('diagnostics.rendererLog', { frames: [{ at: NOW, ms: 120, label: 'x'.repeat(201) }] })).ok).toBe(false)
    expect(readFileSync(join(dir, RENDERER_LOG_FILE), 'utf8')).toBe(`${new Date(NOW).toISOString()} 120 two_words\n`)
  })
})

describe('diagnostics.windowError', () => {
  const error = { kind: 'error', message: 'TypeError: x', stack: 'TypeError: x\n    at run (index.js:1:2)' }

  /** The channel over a real log, called by the window `id`. */
  async function logged(id: number, log: AppLog): Promise<Call> {
    return handlers({ windowError: (input, from) => log.windowError(input, from) }, { debugger: new FakeDebugger(), id })
  }
  const lines = (): string[] => parseAppLog(readFileSync(join(dir, 'app.log'), 'utf8')).map((record) => `${record.level} ${record.text}`)

  it('is `local`, and writes the error with its component and its stack', async () => {
    const call = await logged(1, new AppLog({ dir }))
    expect(accessOf('diagnostics.windowError')).toBe('local')
    expect(await call('diagnostics.windowError', { ...error, kind: 'react', component: 'Journal' })).toEqual({ ok: true, value: undefined })
    expect(await call('diagnostics.windowError', { ...error, message: 'Script error.', stack: '' })).toEqual({ ok: true, value: undefined })
    expect(await call('diagnostics.windowError', { ...error, message: 'Error: other than its stack' })).toEqual({ ok: true, value: undefined })
    expect(lines()).toEqual([
      'window [window] react in Journal: TypeError: x\n    at run (index.js:1:2)',
      'window [window] error: Script error.',
      'window [window] error: Error: other than its stack\nTypeError: x\n    at run (index.js:1:2)',
    ])
  })

  it('refuses a stack, a message or a component that is too long, a field it does not know and an unknown kind', async () => {
    const call = await logged(1, new AppLog({ dir }))
    for (const wrong of [{ stack: 'x'.repeat(8_001) }, { message: 'x'.repeat(1_001) }, { component: 'x'.repeat(201) }, { url: 'file:///x' }, { kind: 'log' }]) {
      expect((await call('diagnostics.windowError', { ...error, ...wrong })).ok, Object.keys(wrong)[0]).toBe(false)
    }
    expect(existsSync(dir)).toBe(false)
    expect((await call('diagnostics.windowError', { ...error, message: 'x'.repeat(1_000), stack: 'y'.repeat(8_000), component: 'z'.repeat(200) })).ok).toBe(true)
  })

  it('the 21st error of a window in a minute is only counted; another window has a limit of its own, and the next minute too', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const log = new AppLog({ dir })
      const [first, second] = [await logged(1, log), await logged(2, log)]
      for (let n = 0; n < 23; n += 1) await first('diagnostics.windowError', error)
      expect(lines()).toHaveLength(20)
      await second('diagnostics.windowError', error)
      expect(lines()).toHaveLength(21)
      vi.advanceTimersByTime(60_000)
      expect(lines().slice(21)).toEqual(['window [window] 3 more errors'])
      await first('diagnostics.windowError', error)
      expect(lines()).toHaveLength(23)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the quit writes the count of a minute that has not ended', async () => {
    const log = new AppLog({ dir })
    const call = await logged(1, log)
    for (let n = 0; n < 21; n += 1) await call('diagnostics.windowError', error)
    log.flush()
    expect(lines().at(-1)).toBe('window [window] 1 more errors')
  })
})

describe('diagnostics.blocks', () => {
  it('counts main and the renderer by day apart, and gives the 10 newest lines of both, the newest first', async () => {
    mkdirSync(dir, { recursive: true })
    const at = (hour: number, minute = 0): number => new Date(2026, 11, 6, hour, minute).getTime()
    const main = [blockLine({ at: at(9), ms: 250, label: 'claudeHome.subagents' }), blockLine({ at: at(11), ms: 300, label: 'epic-status.parse', build: '3522' })]
    const renderer = Array.from({ length: 10 }, (_, n) => blockLine({ at: at(10, n), ms: 100 + n, label: n % 2 === 0 ? 'render' : 'TimerHandler:setInterval>tick' }))
    writeFileSync(join(dir, BLOCK_LOG_FILE), `${main.join('\n')}\n`)
    writeFileSync(join(dir, RENDERER_LOG_FILE), `${renderer.join('\n')}\n`)
    const call = await handlers()
    const answer = (await call('diagnostics.blocks')) as IpcResult<{ days: unknown[]; rendererDays: unknown[]; recent: { source: string; at: number; ms: number; label: string }[] }>
    expect(answer.ok).toBe(true)
    if (!answer.ok) return
    expect(answer.value.days).toEqual([{ day: '2026-12-06', blocks: 2, labels: [{ label: 'claudeHome.subagents', blocks: 1 }, { label: 'epic-status.parse', blocks: 1 }] }])
    expect(answer.value.rendererDays).toEqual([{ day: '2026-12-06', blocks: 10, labels: [{ label: 'render', blocks: 5 }, { label: 'TimerHandler:setInterval>tick', blocks: 5 }] }])
    expect(answer.value.recent).toHaveLength(10)
    expect(answer.value.recent[0]).toEqual({ source: 'main', at: at(11), ms: 300, label: 'epic-status.parse' })
    expect(answer.value.recent[1]).toEqual({ source: 'renderer', at: at(10, 9), ms: 109, label: 'TimerHandler:setInterval>tick' })
    // The oldest two of the twelve lines are left out: main's 09:00 block and the renderer's 10:00 frame.
    expect(answer.value.recent.map((line) => line.at)).not.toContain(at(9))
    expect(answer.value.recent.map((line) => line.at)).not.toContain(at(10, 0))
    expect(answer.value.recent.map((line) => line.at)).toEqual([...answer.value.recent.map((line) => line.at)].sort((a, b) => b - a))
  })
})

describe('diagnostics.cpuProfile', () => {
  it('writes a .cpuprofile of main and one of the renderer, then closes the inspector Session and detaches the debugger', async () => {
    const main = fakeMain()
    const debug = new FakeDebugger()
    const call = await handlers({ openMain: main.target }, { debugger: debug })
    expect(await call('diagnostics.cpuProfile')).toEqual({ ok: true, value: { saved: 2 } })
    const files = profiles()
    expect(files).toHaveLength(2)
    expect(files.every((name) => /^cpu-[0-9TZ-]+-(main|renderer)\.cpuprofile$/.test(name))).toBe(true)
    expect(files.map((name) => (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { process: string }).process).sort()).toEqual(['main', 'renderer'])
    expect(main.commands).toEqual(['Profiler.enable', 'Profiler.start', 'Profiler.stop', 'Profiler.disable'])
    expect(debug.commands).toEqual(['Profiler.enable', 'Profiler.start', 'Profiler.stop', 'Profiler.disable'])
    expect([main.opened, main.closed]).toEqual([1, 1])
    expect([debug.isAttached(), debug.detaches]).toEqual([false, 1])
  })

  it('a renderer command that fails answers the error, writes nothing, and still closes both', async () => {
    const main = fakeMain()
    const debug = new FakeDebugger()
    debug.failOn = 'Profiler.start'
    const call = await handlers({ openMain: main.target }, { debugger: debug })
    const answer = await call('diagnostics.cpuProfile')
    expect(answer).toMatchObject({ ok: false })
    expect(JSON.stringify(answer)).toContain('Profiler.start failed')
    expect(profiles()).toEqual([])
    expect([main.opened, main.closed]).toEqual([1, 1])
    expect([debug.isAttached(), debug.detaches]).toEqual([false, 1])
  })

  it('a debugger that cannot attach (another one is attached) answers the error and closes main\'s Session', async () => {
    const main = fakeMain()
    const debug = new FakeDebugger()
    debug.attachError = new Error('Another debugger is already attached')
    const call = await handlers({ openMain: main.target }, { debugger: debug })
    expect(await call('diagnostics.cpuProfile')).toMatchObject({ ok: false })
    expect([main.opened, main.closed]).toEqual([1, 1])
    expect(debug.detaches).toBe(0)
    expect(profiles()).toEqual([])
  })

  it('a second call while it records stops the recording now: both answer the same two files, each target closed once', async () => {
    const main = fakeMain()
    const debug = new FakeDebugger()
    const call = await handlers({ openMain: main.target, profileMs: 10 * 60_000 }, { debugger: debug })
    const started = Date.now()
    const first = call('diagnostics.cpuProfile')
    await vi.waitFor(() => expect(debug.commands).toContain('Profiler.start'))
    const second = call('diagnostics.cpuProfile')
    expect(await Promise.all([first, second])).toEqual([
      { ok: true, value: { saved: 2 } },
      { ok: true, value: { saved: 2 } },
    ])
    expect(Date.now() - started).toBeLessThan(60_000)
    expect(profiles()).toHaveLength(2)
    expect([main.opened, main.closed]).toEqual([1, 1])
    expect([debug.isAttached(), debug.detaches]).toEqual([false, 1])
    // The next call is a new recording, stopped the same way.
    const third = call('diagnostics.cpuProfile')
    await vi.waitFor(() => expect(debug.commands.filter((command) => command === 'Profiler.start')).toHaveLength(2))
    expect(await call('diagnostics.cpuProfile')).toMatchObject({ ok: true })
    expect(await third).toMatchObject({ ok: true })
    expect([main.opened, main.closed, debug.detaches]).toEqual([2, 2, 2])
  })

  it('main\'s profile comes from the real node:inspector Session, which is disconnected after, also after an error', async () => {
    const disconnect = vi.spyOn(Session.prototype, 'disconnect')
    const debug = new FakeDebugger()
    const profiler = new CpuProfiler({ dir: () => dir, openMain: inspectorTarget, wallNow: () => NOW, ms: 30 })
    expect(await profiler.record(() => debuggerTarget(debug))).toBe(2)
    const mainFile = profiles().find((name) => name.endsWith('-main.cpuprofile'))!
    const profile = JSON.parse(readFileSync(join(dir, mainFile), 'utf8')) as { nodes: unknown[]; startTime: number; endTime: number }
    expect(profile.nodes.length).toBeGreaterThan(0)
    expect(profile.endTime).toBeGreaterThan(profile.startTime)
    expect(disconnect).toHaveBeenCalledTimes(1)

    debug.failOn = 'Profiler.stop'
    await expect(profiler.record(() => debuggerTarget(debug))).rejects.toThrow('Profiler.stop failed')
    expect(disconnect).toHaveBeenCalledTimes(2)
    expect(debug.isAttached()).toBe(false)
  })
})
