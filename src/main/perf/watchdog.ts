// The main-thread watchdog (worfy-perf ticket 03): every block of the main process's thread longer than 200 ms
// becomes one line of a local log in worfy's data folder (ADR 0005) — its time, the label of the task that held the
// thread, and its length in ms. Nothing is ever sent anywhere. Settings → Diagnostics counts the lines by day
// (src/main/ipc/diagnostics.ts).
//
// Labels. A task is named by running it in runLabelled() / labelled(): the IPC wrapper of src/main/ipc/index.ts
// names each call by its channel, and the timers and the file watcher of the spec's load sources name themselves.
// The label lives in an AsyncLocalStorage store, so it follows the task across `await`: into an fs callback, a promise
// continuation, a timer the task sets. A wrapper that set the label on entry and cleared it on exit would cover the
// synchronous part only, and the 6 s block the owner's `sample` showed — it began in an `fs.stat` callback — would
// read as `unknown`.
//
// Which callback held the thread. An async_hooks hook with `before` and `after` only: `before` takes the time and the
// store of the callback about to run (AsyncLocalStorage.getStore() there already gives the callback's store, under the
// Node of Electron 44 — measured), `after` measures it. A callback longer than the limit is kept for the next tick;
// writing happens there, never inside a hook. A callback that holds a nested one counts only its own time, so one
// block is never counted twice. A callback that runs with no label is `unknown`.
//
// The tick. One timer (1 s, unref'd) and one histogram (perf_hooks.monitorEventLoopDelay). The histogram catches what
// the hook does not see — JS that Electron calls from native code outside any async resource, such as an event
// emitted by a window. When it saw a delay over the limit and the hook kept no block in that second, the tick writes
// one `unknown` block of that length — but only when the process spent at least half of that length in CPU time and
// the delay is not over 10 s. A delay with no JS behind it is no block: the Mac asleep, Windows resuming, App Nap
// throttling the timer of a hidden worfy, a debugger pause or SIGSTOP all make the timer late without any CPU spent.
// Without blocks the tick writes nothing.
//
// The log. <data folder>/diagnostics/main-thread.log, one line per block: `<ISO time> <ms> <label>`. When a line would
// take the file past 1 MiB, it becomes main-thread.log.1 and the older ones move up to .3: at most 4 MiB in all, as
// the link journal (src/main/link/log-file.ts). A file that cannot be written stops the log, said once on the console.
// The renderer's long frames (worfy-polish ticket 226) go to renderer-frames.log through the same BlockLog, line format
// and rotation, and Settings → Diagnostics reads both.
import { AsyncLocalStorage, createHook } from 'node:async_hooks'
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { BlockDay } from '../../shared/ipc/diagnostics'
import { removeFile } from '../storage/remove'

/** A block of the main thread longer than this is written to the log (the spec's limit, Q4). */
export const BLOCK_THRESHOLD_MS = 200

/** The label of a block that no labelled task held. */
export const UNKNOWN_TASK = 'unknown'

export const BLOCK_LOG_FILE = 'main-thread.log'

/**
 * The log of the renderer's long frames (worfy-polish ticket 226), in the same folder, format and rotation: the windows
 * send their frames over `diagnostics.rendererLog` (src/renderer/perf/long-frames.ts, src/main/ipc/diagnostics.ts).
 */
export const RENDERER_LOG_FILE = 'renderer-frames.log'

/** How often the watchdog looks at what it saw. */
export const WATCHDOG_TICK_MS = 1_000

/** A delay only the histogram saw that is longer than this is taken for a suspended process, not a block. */
export const MAX_UNSEEN_BLOCK_MS = 10_000

/** The share of a delay only the histogram saw that the process must have spent in CPU time for it to be a block. */
export const UNSEEN_BLOCK_CPU_SHARE = 0.5

const tasks = new AsyncLocalStorage<string>()

/** Runs `task` under `label`: a block in it, or in anything it awaits or schedules, is written with that label. */
export function runLabelled<R>(label: string, task: () => R): R {
  const frames = running
  if (frames === undefined) return tasks.run(label, task)
  // The synchronous part is a frame of its own: the callback it runs in began without the label (a timer whose
  // function is labelled(), an IPC call Electron makes from native code outside any callback).
  const id = frames.enter(label)
  try {
    return tasks.run(label, task)
  } finally {
    frames.leave(id)
  }
}

/** `task` with every call run under `label`; for a timer or a watcher callback. */
export function labelled<A extends unknown[], R>(label: string, task: (...args: A) => R): (...args: A) => R {
  return (...args: A) => runLabelled(label, () => task(...args))
}

/** The frames of the running watchdog: a callback, or the synchronous part of a labelled task, entered and left. */
interface Frames {
  /** Answers the id to leave with. */
  enter(label: string): number
  leave(id: number): void
}

/** The watchdog that runs; one at a time (the app starts one, a test starts and stops its own). */
let running: Frames | undefined

/** One block of the main thread. */
export interface Block {
  /** When it began, milliseconds since the epoch; for a block only the histogram saw, up to a tick later than that. */
  at: number
  label: string
  /** Its length, whole ms. */
  ms: number
}

/** The line of a block in the log, without its newline. A label never carries a space or a line break into it. */
export function blockLine(block: Block): string {
  return `${new Date(block.at).toISOString()} ${block.ms} ${block.label.replace(/\s+/g, '_') || UNKNOWN_TASK}`
}

/** The block of a log line; null for a line that is not one. */
export function parseBlockLine(line: string): Block | null {
  const match = /^(\S+) (\d+) (\S+)$/.exec(line)
  if (match === null) return null
  const at = Date.parse(match[1]!)
  return Number.isFinite(at) ? { at, ms: Number(match[2]), label: match[3]! } : null
}

export interface BlockLogOptions {
  /** The folder of the log: <data folder>/diagnostics (diagnosticsDir() of src/main/storage/paths.ts). */
  dir: string
  /** The name of the file in `dir`; BLOCK_LOG_FILE by default, RENDERER_LOG_FILE for the renderer's long frames. */
  file?: string
  /** The size at which the file rotates; 1 MiB by default. */
  maxBytes?: number
  /** How many rotated files are kept; 3 by default, so 4 MiB in all. */
  files?: number
  /** Renames a file while rotating; fs.renameSync by default (a test makes it fail). */
  rename?: (from: string, to: string) => void
}

/** The files of the log in `dir`, the current one first. */
export function blockLogFiles(dir: string, files = 3, name = BLOCK_LOG_FILE): string[] {
  const file = join(dir, name)
  return [file, ...Array.from({ length: files }, (_, index) => `${file}.${index + 1}`)]
}

/** The log of blocks; written only when there is a block. */
export class BlockLog {
  readonly path: string
  private readonly maxBytes: number
  private readonly files: number
  private readonly rename: (from: string, to: string) => void
  private size: number | undefined
  private broken = false
  private rotationFailed = false

  constructor(private readonly options: BlockLogOptions) {
    this.path = join(options.dir, options.file ?? BLOCK_LOG_FILE)
    this.maxBytes = options.maxBytes ?? 1024 * 1024
    this.files = options.files ?? 3
    this.rename = options.rename ?? renameSync
  }

  write(block: Block): void {
    if (this.broken) return
    const line = `${blockLine(block)}\n`
    const bytes = Buffer.byteLength(line)
    try {
      if (this.size === undefined) {
        mkdirSync(this.options.dir, { recursive: true })
        this.size = Math.max(0, sizeOf(this.path))
      }
      if (this.size > 0 && this.size + bytes > this.maxBytes) this.tryRotate()
      appendFileSync(this.path, line, { mode: 0o600 })
      this.size += bytes
    } catch (error) {
      this.broken = true
      console.warn(`[worfy] the diagnostics log ${this.path} cannot be written, it stops: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Rotates; when a rename fails (on Windows another program may hold the file), says so once and goes on in the same file. */
  private tryRotate(): void {
    try {
      this.rotate()
      this.rotationFailed = false
    } catch (error) {
      if (this.rotationFailed) return
      this.rotationFailed = true
      console.warn(`[worfy] the diagnostics log ${this.path} could not rotate, it goes on in the same file: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private rotate(): void {
    const [, ...older] = blockLogFiles(this.options.dir, this.files, this.options.file)
    removeFile(older[older.length - 1]!)
    for (let index = older.length - 2; index >= 0; index -= 1) {
      if (sizeOf(older[index]!) >= 0) this.rename(older[index]!, older[index + 1]!)
    }
    this.rename(this.path, older[0]!)
    this.size = 0
  }
}

/** The size of a file; -1 when it is not there. */
function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return -1
  }
}

/** The part of perf_hooks' IntervalHistogram the watchdog reads; tests pass a fake. */
export interface DelayHistogram {
  /** The longest delay since the last reset, in nanoseconds. */
  readonly max: number
  reset(): void
  enable(): boolean
  disable(): boolean
}

export interface WatchdogOptions {
  /** Where each block goes; BlockLog.write in the app. */
  write: (block: Block) => void
  /** A monotonic clock in ms, for lengths; performance.now() by default (it stands still while the Mac sleeps). */
  clock?: () => number
  /** The CPU time the process has spent, ms (user and system); process.cpuUsage() by default. */
  cpuTime?: () => number
  /** The wall clock in ms since the epoch, for the time of a block; Date.now by default. */
  wallNow?: () => number
  thresholdMs?: number
  /** monitorEventLoopDelay() by default. */
  histogram?: DelayHistogram
  /** Starts the tick; answers its stop. An unref'd setInterval of WATCHDOG_TICK_MS by default. */
  schedule?: (tick: () => void) => () => void
}

export interface Watchdog {
  /** Writes what was seen since the last tick; the timer calls it, a test calls it itself. */
  tick(): void
  /** Stops the hook, the histogram and the timer, writing what was seen first. */
  stop(): void
}

export function startWatchdog(options: WatchdogOptions): Watchdog {
  const clock = options.clock ?? (() => performance.now())
  const wallNow = options.wallNow ?? Date.now
  const threshold = options.thresholdMs ?? BLOCK_THRESHOLD_MS
  const histogram = options.histogram ?? monitorEventLoopDelay({ resolution: 20 })
  const cpuTime =
    options.cpuTime ??
    (() => {
      const { user, system } = process.cpuUsage()
      return (user + system) / 1000
    })
  let cpuAtTick = cpuTime()

  // The callbacks that are running, innermost last: their async id, start, label, and the time of the blocks of
  // nested callbacks already kept, which is not theirs.
  const ids: number[] = []
  const starts: number[] = []
  const labels: (string | undefined)[] = []
  const nested: number[] = []
  const seen: Block[] = []
  // The synchronous parts of labelled tasks take negative ids, never an async id.
  let nextTaskId = -1

  const enter = (id: number, label: string | undefined): void => {
    ids.push(id)
    starts.push(clock())
    labels.push(label)
    nested.push(0)
  }
  const leave = (id: number): void => {
    // An exception can end callbacks without their `after`; the frames above this one are gone with them.
    let top = ids.length - 1
    if (ids[top] !== id) {
      top = ids.lastIndexOf(id)
      if (top < 0) return
    }
    const start = starts[top]!
    const label = labels[top]
    const own = clock() - start - nested[top]!
    ids.length = starts.length = labels.length = nested.length = top
    if (own <= threshold) return
    seen.push({ at: wallNow() - (clock() - start), label: label ?? UNKNOWN_TASK, ms: Math.round(own) })
    if (top > 0) nested[top - 1] = nested[top - 1]! + own
  }
  const frames: Frames = {
    enter(label) {
      const id = nextTaskId--
      enter(id, label)
      return id
    },
    leave,
  }
  const hook = createHook({
    before: (asyncId) => enter(asyncId, tasks.getStore()),
    after: leave,
  })

  const tick = (): void => {
    const longest = histogram.max / 1e6
    histogram.reset()
    const cpuNow = cpuTime()
    const cpuSpent = cpuNow - cpuAtTick
    cpuAtTick = cpuNow
    // shortcut: a block the hook missed is dropped when the hook kept another one in the same second; when the log shows
    // many `unknown` gaps next to labelled blocks, keep the histogram's samples per callback instead.
    // shortcut: CPU time is the whole process's, and a block outside any callback that waited on a synchronous call
    // spends little of it, so such a block is dropped; when the owner sees stalls the log does not have, compare the
    // main thread's own CPU time instead.
    const unseen = seen.length === 0 && longest > threshold && longest <= MAX_UNSEEN_BLOCK_MS && cpuSpent >= longest * UNSEEN_BLOCK_CPU_SHARE
    if (unseen) seen.push({ at: wallNow() - longest, label: UNKNOWN_TASK, ms: Math.round(longest) })
    for (const block of seen.splice(0)) options.write(block)
  }

  hook.enable()
  histogram.enable()
  running = frames
  const stopTimer =
    options.schedule?.(tick) ??
    (() => {
      const timer = setInterval(tick, WATCHDOG_TICK_MS)
      timer.unref()
      return () => clearInterval(timer)
    })()

  let stopped = false
  return {
    tick,
    stop() {
      if (stopped) return
      stopped = true
      stopTimer()
      hook.disable()
      if (running === frames) running = undefined
      tick()
      histogram.disable()
    },
  }
}

const localDay = (time: number): string => {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** The blocks of the log's text counted by local day for the `days` days up to `now`, the newest day first. */
export function countBlockDays(text: string, now: number, days = 14): BlockDay[] {
  const today = new Date(now)
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)).getTime()
  const byDay = new Map<string, Map<string, number>>()
  for (const line of text.split('\n')) {
    const block = parseBlockLine(line)
    if (block === null || block.at < first || block.at > now) continue
    const day = localDay(block.at)
    const labels = byDay.get(day) ?? new Map<string, number>()
    labels.set(block.label, (labels.get(block.label) ?? 0) + 1)
    byDay.set(day, labels)
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, labels]) => ({
      day,
      blocks: [...labels.values()].reduce((sum, count) => sum + count, 0),
      labels: [...labels.entries()]
        .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
        .slice(0, 3)
        .map(([label, blocks]) => ({ label, blocks })),
    }))
}

/** The text of the log `name` in `dir`, its rotated files too; '' for a file that is not there. */
export async function readBlockLog(dir: string, name = BLOCK_LOG_FILE): Promise<string> {
  const texts = await Promise.all(blockLogFiles(dir, 3, name).map((file) => readFile(file, 'utf8').catch(() => '')))
  return texts.join('\n')
}

/** Reads the log in `dir`, its rotated files too, and counts it by day. */
export async function readBlockDays(dir: string, now: number, days = 14): Promise<BlockDay[]> {
  return countBlockDays(await readBlockLog(dir), now, days)
}

/** The `count` newest blocks of the log's text up to `now`, the newest first. */
export function newestBlocks(text: string, now: number, count: number): Block[] {
  const blocks: Block[] = []
  for (const line of text.split('\n')) {
    const block = parseBlockLine(line)
    if (block !== null && block.at <= now) blocks.push(block)
  }
  return blocks.sort((a, b) => b.at - a.at).slice(0, count)
}

/** Starts the app's watchdog over the log in `dir`; answers its stop. */
export function startAppWatchdog(dir: string): () => void {
  const log = new BlockLog({ dir })
  const watchdog = startWatchdog({ write: (block) => log.write(block) })
  return () => watchdog.stop()
}
