// The log of the renderer's long frames (worfy-polish ticket 226; src/renderer/perf/long-frames.ts) over a fake
// PerformanceObserver: a frame of 100 ms or more is sent with its time, its length and the label of the script that
// took most of it; a shorter one is not; a URL never goes into a label; nothing is sent while there is nothing to send.
import { afterEach, describe, expect, it } from 'vitest'
import { frameLabel, installLongFrameLog, observedType, type FrameEntry } from '../../src/renderer/perf/long-frames'
import type { LongFrame } from '../../src/shared/ipc/diagnostics'

/** The observers the module made, with the type each observes. */
let observers: FakeObserver[] = []

class FakeObserver {
  static supportedEntryTypes: readonly string[] = ['long-animation-frame', 'longtask']
  type: string | undefined
  disconnected = false
  constructor(readonly callback: (list: { getEntries(): FrameEntry[] }) => void) {
    observers.push(this)
  }
  observe(options: { type: string; buffered?: boolean }): void {
    this.type = options.type
  }
  disconnect(): void {
    this.disconnected = true
  }
  emit(entries: FrameEntry[]): void {
    this.callback({ getEntries: () => entries })
  }
}

const TIME_ORIGIN = Date.parse('2026-12-06T10:00:00.000Z')

function install(types?: readonly string[]) {
  observers = []
  const sent: LongFrame[][] = []
  const flushes: (() => void)[] = []
  const Observer = class extends FakeObserver {}
  if (types !== undefined) Observer.supportedEntryTypes = types
  const stop = installLongFrameLog({
    Observer,
    timeOrigin: TIME_ORIGIN,
    send: (frames) => void sent.push(frames),
    schedule: (flush) => void flushes.push(flush),
  })
  return { sent, flushes, stop, observer: observers[0] }
}

const loaf = (startTime: number, duration: number, scripts: FrameEntry['scripts'] = []): FrameEntry => ({ entryType: 'long-animation-frame', startTime, duration, scripts })

afterEach(() => {
  observers = []
})

describe('the long frames of the renderer', () => {
  it('a 150 ms frame (an artificial delay) is sent with its time, its length and its script; an 80 ms frame is not', () => {
    const { sent, flushes, observer } = install()
    expect(observer?.type).toBe('long-animation-frame')
    observer!.emit([
      loaf(1000, 150.4, [{ invoker: 'TimerHandler:setInterval', invokerType: 'user-callback', sourceFunctionName: 'tick', duration: 140 }]),
      loaf(3000, 80, [{ invoker: 'DOMWindow.onclick', invokerType: 'event-listener', sourceFunctionName: 'click', duration: 70 }]),
    ])
    expect(sent).toEqual([])
    expect(flushes).toHaveLength(1)
    flushes[0]!()
    expect(sent).toEqual([[{ at: TIME_ORIGIN + 1000, ms: 150, label: 'TimerHandler:setInterval>tick' }]])
  })

  it('a frame of exactly 100 ms is written; 99.4 ms is not', () => {
    const { sent, flushes, observer } = install()
    observer!.emit([loaf(10, 100), loaf(20, 99.4)])
    flushes[0]!()
    expect(sent.flat().map((frame) => frame.ms)).toEqual([100])
  })

  it('nothing is scheduled while no long frame came, and one send takes every frame seen before it', () => {
    const { sent, flushes, observer } = install()
    observer!.emit([loaf(10, 60)])
    expect(flushes).toHaveLength(0)
    observer!.emit([loaf(10, 120)])
    observer!.emit([loaf(500, 130)])
    expect(flushes).toHaveLength(1)
    flushes[0]!()
    expect(sent).toEqual([
      [
        { at: TIME_ORIGIN + 10, ms: 120, label: 'render' },
        { at: TIME_ORIGIN + 500, ms: 130, label: 'render' },
      ],
    ])
    observer!.emit([loaf(900, 110)])
    expect(flushes).toHaveLength(2)
  })

  it('falls back to `longtask` where `long-animation-frame` is not supported, and observes nothing where neither is', () => {
    expect(observedType(['longtask'])).toBe('longtask')
    expect(observedType(['long-animation-frame', 'longtask'])).toBe('long-animation-frame')
    expect(observedType(['paint'])).toBeNull()
    const { observer, sent, flushes } = install(['longtask'])
    expect(observer?.type).toBe('longtask')
    observer!.emit([{ entryType: 'longtask', startTime: 5, duration: 210 }])
    flushes[0]!()
    expect(sent).toEqual([[{ at: TIME_ORIGIN + 5, ms: 210, label: 'unknown' }]])
    expect(install(['paint']).observer).toBeUndefined()
  })

  it('stop disconnects the observer', () => {
    const { observer, stop } = install()
    stop()
    expect(observer!.disconnected).toBe(true)
  })
})

describe('the label of a frame', () => {
  it('is the invoker of the longest script, with its function when there is one', () => {
    expect(
      frameLabel(
        loaf(0, 300, [
          { invoker: 'Response.json.then', invokerType: 'resolve-promise', sourceFunctionName: '', duration: 20 },
          { invoker: 'BUTTON#send.onclick', invokerType: 'event-listener', sourceFunctionName: 'onSend', duration: 250 },
        ]),
      ),
    ).toBe('BUTTON#send.onclick>onSend')
  })

  it('never carries a URL or a path: a script that is a whole file is named by its kind', () => {
    const label = frameLabel(loaf(0, 300, [{ invoker: 'file:///Users/someone/worfy/out/renderer/assets/index-abc.js', invokerType: 'classic-script', sourceFunctionName: '', duration: 250 }]))
    expect(label).toBe('classic-script')
    const odd = frameLabel(loaf(0, 300, [{ invoker: 'load https://example.com/a.js', invokerType: 'user-callback', sourceFunctionName: 'go /tmp/x', duration: 250 }]))
    expect(odd).not.toMatch(/example|tmp|\//)
    expect(odd).not.toMatch(/\s/)
  })

  it('a frame without scripts is `render` for a long animation frame and `unknown` for a long task', () => {
    expect(frameLabel(loaf(0, 300))).toBe('render')
    expect(frameLabel({ entryType: 'longtask', startTime: 0, duration: 300 })).toBe('unknown')
  })
})
