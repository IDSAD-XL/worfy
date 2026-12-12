// A CPU profile of main and of one window's renderer (worfy-polish ticket 226), for a short freeze the logs of blocks
// and long frames name but do not explain. Settings → Diagnostics asks for it over `diagnostics.cpuProfile`
// (src/main/ipc/diagnostics.ts); it records for CPU_PROFILE_MS and writes two Chrome DevTools `.cpuprofile` files into
// <data folder>/diagnostics, next to the logs. Nothing is sent anywhere.
//
// Both sides speak the Profiler domain of the DevTools protocol: main through a node:inspector Session connected to its
// own isolate, the renderer through webContents.debugger. Whatever happens — the recording ends, a command fails, the
// window goes away, or a second call stops it early — every target opened is closed in `finally`: no Session stays
// connected and no debugger stays attached, since an attached debugger slows the renderer and blocks the next attach.
import { mkdir, writeFile } from 'node:fs/promises'
import { Session } from 'node:inspector'
import { join } from 'node:path'
import { CPU_PROFILE_MS } from '../../shared/ipc/diagnostics'

/** One target of the DevTools protocol the Profiler domain runs on. */
export interface ProfilerTarget {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>
  /** Disconnects or detaches; called once, whatever happened. */
  close(): void
}

/** The part of Electron's webContents.debugger a recording uses; tests pass a fake. */
export interface DebuggerLike {
  attach(protocolVersion?: string): void
  detach(): void
  isAttached(): boolean
  sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>
}

/** Main's own isolate through a node:inspector Session. */
export function inspectorTarget(): ProfilerTarget {
  const session = new Session()
  session.connect()
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => session.post(method, params, (error: Error | null, result?: unknown) => (error ? reject(error) : resolve(result)))),
    close: () => session.disconnect(),
  }
}

/** A window's renderer through its debugger; throws when another debugger is attached. */
export function debuggerTarget(debug: DebuggerLike): ProfilerTarget {
  debug.attach('1.3')
  return {
    send: (method, params) => debug.sendCommand(method, params),
    // A window that closed has detached already.
    close: () => (debug.isAttached() ? debug.detach() : undefined),
  }
}

export interface CpuProfilerOptions {
  /** The folder the files go to: <data folder>/diagnostics. */
  dir: () => string
  openMain: () => ProfilerTarget
  /** The wall clock, for the files' names. */
  wallNow: () => number
  /** How long a recording lasts unless stopped; CPU_PROFILE_MS by default. */
  ms?: number
}

/** Records one profile at a time; answers how many files it wrote. */
export class CpuProfiler {
  private current: { result: Promise<number>; stop: () => void } | undefined

  constructor(private readonly options: CpuProfilerOptions) {}

  /** Records main and the renderer `openRenderer` opens. A call while one records stops that one now and answers its result. */
  record(openRenderer: () => ProfilerTarget): Promise<number> {
    if (this.current !== undefined) {
      this.current.stop()
      return this.current.result
    }
    let stop: () => void = () => undefined
    const stopped = new Promise<void>((resolve) => (stop = resolve))
    const result = this.run(openRenderer, stopped).finally(() => {
      this.current = undefined
    })
    this.current = { result, stop }
    return result
  }

  private async run(openRenderer: () => ProfilerTarget, stopped: Promise<void>): Promise<number> {
    const targets: { name: 'main' | 'renderer'; target: ProfilerTarget }[] = []
    try {
      targets.push({ name: 'main', target: this.options.openMain() })
      targets.push({ name: 'renderer', target: openRenderer() })
      for (const { target } of targets) {
        await target.send('Profiler.enable')
        await target.send('Profiler.start')
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, this.options.ms ?? CPU_PROFILE_MS)
        void stopped.then(() => {
          clearTimeout(timer)
          resolve()
        })
      })
      const profiles: { name: string; profile: unknown }[] = []
      for (const { name, target } of targets) {
        const { profile } = (await target.send('Profiler.stop')) as { profile: unknown }
        await target.send('Profiler.disable')
        profiles.push({ name, profile })
      }
      const dir = this.options.dir()
      await mkdir(dir, { recursive: true })
      const stamp = new Date(this.options.wallNow()).toISOString().replace(/[:.]/g, '-')
      // shortcut: the files are never pruned, one pair per click; when the folder grows past a few profiles, keep the newest few.
      for (const { name, profile } of profiles) await writeFile(join(dir, `cpu-${stamp}-${name}.cpuprofile`), JSON.stringify(profile), { mode: 0o600 })
      return profiles.length
    } finally {
      for (const { target } of targets) {
        try {
          target.close()
        } catch (error) {
          console.warn(`[worfy] a CPU profile target did not close: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }
}
