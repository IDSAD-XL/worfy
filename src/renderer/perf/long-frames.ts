// The log of the window's long frames (worfy-polish ticket 226): the renderer's side of the main-thread watchdog
// (src/main/perf/watchdog.ts). A PerformanceObserver of `long-animation-frame` entries — `longtask` where Chromium has
// no such entry — sees every frame of LONG_FRAME_MS or more, and each becomes a line of
// <data folder>/diagnostics/renderer-frames.log in main, over `diagnostics.rendererLog`: when it began, its length and
// a label. Settings → Diagnostics counts the lines by day next to main's blocks and shows the newest of both.
//
// The label is the script that took most of the frame, as Chromium attributes it: its invoker (`DOMWindow.onclick`,
// `TimerHandler:setInterval`, `Response.json.then`) and the name of its function. Never a URL or a path: the invoker of
// a whole script is its URL, so such a script is named by its kind, and any word with a slash in it is dropped. A frame
// with no script long enough to be attributed is `render` (style, layout, paint); a long task has no attribution and
// is `unknown`, as main's blocks without a label are.
//
// Cost. The observer is the browser's own and costs nothing while frames are short. Frames are sent in one call a
// second after the first one of a batch; while no frame is long, no timer runs. Installed once per window
// (src/renderer/main.tsx).
import { LONG_FRAME_MS, type LongFrame } from '../../shared/ipc/diagnostics'
import { invoke } from '../ipc'

/** The label of a frame no script was attributed to. */
export const UNKNOWN_FRAME = 'unknown'

/** How long the recorder gathers frames before it sends them. */
export const SEND_AFTER_MS = 1_000

/** The part of a PerformanceScriptTiming the label reads. */
export interface FrameScript {
  invoker?: string
  invokerType?: string
  sourceFunctionName?: string
  duration: number
}

/** The part of a long-animation-frame or longtask entry the recorder reads. */
export interface FrameEntry {
  entryType: string
  startTime: number
  duration: number
  scripts?: readonly FrameScript[]
}

/** The part of PerformanceObserver the recorder uses; tests pass a fake. */
export interface ObserverConstructor {
  readonly supportedEntryTypes: readonly string[]
  new (callback: (list: { getEntries(): FrameEntry[] }) => void): { observe(options: { type: string; buffered?: boolean }): void; disconnect(): void }
}

export interface LongFrameOptions {
  /** globalThis.PerformanceObserver by default. */
  Observer?: ObserverConstructor
  /** performance.timeOrigin by default: an entry's startTime is counted from it. */
  timeOrigin?: number
  /** Sends a batch to main; `diagnostics.rendererLog` by default. */
  send?: (frames: LongFrame[]) => void
  /** Runs `flush` once, later; a SEND_AFTER_MS timeout by default. */
  schedule?: (flush: () => void) => void
}

/** The entry type the recorder observes among the supported ones; null when there is neither. */
export function observedType(supported: readonly string[]): 'long-animation-frame' | 'longtask' | null {
  if (supported.includes('long-animation-frame')) return 'long-animation-frame'
  return supported.includes('longtask') ? 'longtask' : null
}

/** A part of a label without any word that holds a slash (a URL, a path) and without spaces. */
const clean = (text: string): string =>
  text
    .split(/\s+/)
    .filter((word) => word !== '' && !/[\\/]/.test(word))
    .join('_')

/** The label of a frame: the invoker of its longest script, with its function. */
export function frameLabel(entry: FrameEntry): string {
  const scripts = entry.scripts ?? []
  if (scripts.length === 0) return entry.entryType === 'long-animation-frame' ? 'render' : UNKNOWN_FRAME
  const longest = scripts.reduce((a, b) => (b.duration > a.duration ? b : a))
  const kind = clean(longest.invokerType ?? '')
  const wholeScript = kind === 'classic-script' || kind === 'module-script'
  const where = (wholeScript ? kind : clean(longest.invoker ?? '')) || kind || 'script'
  const name = clean(longest.sourceFunctionName ?? '')
  return (name === '' ? where : `${where}>${name}`).slice(0, 120)
}

/** Starts the recorder; answers its stop. Does nothing where neither entry type is supported. */
export function installLongFrameLog(options: LongFrameOptions = {}): () => void {
  const Observer = options.Observer ?? (globalThis.PerformanceObserver as unknown as ObserverConstructor | undefined)
  const type = Observer === undefined ? null : observedType(Observer.supportedEntryTypes ?? [])
  if (Observer === undefined || type === null) return () => undefined
  const timeOrigin = options.timeOrigin ?? performance.timeOrigin
  const send = options.send ?? ((frames) => void invoke('diagnostics.rendererLog', { frames }))
  const schedule = options.schedule ?? ((flush) => void setTimeout(flush, SEND_AFTER_MS))
  let pending: LongFrame[] = []
  const flush = (): void => {
    const frames = pending
    pending = []
    // At most 50 a call, as the channel takes.
    for (let start = 0; start < frames.length; start += 50) send(frames.slice(start, start + 50))
  }
  const observer = new Observer((list) => {
    for (const entry of list.getEntries()) {
      if (entry.duration < LONG_FRAME_MS) continue
      if (pending.length === 0) schedule(flush)
      pending.push({ at: Math.round(timeOrigin + entry.startTime), ms: Math.round(entry.duration), label: frameLabel(entry) })
    }
  })
  observer.observe({ type, buffered: true })
  return () => observer.disconnect()
}
