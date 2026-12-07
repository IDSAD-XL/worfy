// What the Chromium trace of a retry tells of a slow frame (worfy-polish ticket 214; test/e2e/frame-budget.ts, traceIn):
// the longest stage of the compositor's frame pipeline, the time the main threads of the renderer, the GPU process and
// main were off the CPU inside their tasks, and the longest gap between BeginFrames; and the longest gap between the
// samples of the renderer's CPU profile. The traces here are small hand-made ones in Chromium's JSON trace event format.
import { describe, expect, it, vi } from 'vitest'
import { markTraceInWindow, slowFrameLines, TRACE_BUFFER_KB, TRACE_CATEGORIES, TRACE_MARK, TRACE_READ_MAX_BYTES, traceConfig, traceEventsOf, traceIn, traceReadRefusal, type CpuProfile, type SlowFrame, type TraceEvent, type TraceSeen } from '../e2e/frame-budget'

const AT = Date.parse('2026-12-07T00:07:49.000Z')
const frame: SlowFrame = { part: 'canvas', startAt: AT, endAt: AT + 300, ms: 300 }
/** The mark is 1 s before the frame, at 5 s of the trace's clock. */
const MARK_TS = 5_000_000
const MARK_AT = AT - 1000
/** The trace time, in microseconds, of `at` milliseconds from the frame's start. */
const ts = (at: number): number => MARK_TS + (1000 + at) * 1000

const RENDERER = 10
const GPU = 20
const BROWSER = 30
const OTHER_RENDERER = 11
const PIPELINE = 'cc,benchmark,disabled-by-default-devtools.timeline.frame'

const thread = (pid: number, tid: number, name: string): TraceEvent => ({ name: 'thread_name', ph: 'M', ts: 0, pid, tid, args: { name } })
const mark: TraceEvent = { name: TRACE_MARK, cat: 'blink.user_timing', ph: 'R', ts: MARK_TS, pid: RENDERER, tid: 1 }
const slice = (ph: 'b' | 'e', name: string, at: number, id: string, pid = RENDERER): TraceEvent => ({ name, cat: PIPELINE, ph, ts: ts(at), pid, tid: 2, id2: { local: id } })
const task = (pid: number, at: number, durMs: number, cpuMs?: number): TraceEvent => ({
  name: 'ThreadControllerImpl::RunTask',
  cat: 'toplevel',
  ph: 'X',
  ts: ts(at),
  dur: durMs * 1000,
  ...(cpuMs === undefined ? {} : { tdur: cpuMs * 1000 }),
  pid,
  tid: 1,
})
const beginFrame = (pid: number, at: number): TraceEvent => ({ name: 'BeginFrame', cat: 'disabled-by-default-devtools.timeline.frame', ph: 'I', ts: ts(at), pid, tid: 2 })

const threads = [thread(RENDERER, 1, 'CrRendererMain'), thread(RENDERER, 2, 'Compositor'), thread(GPU, 1, 'CrGpuMain'), thread(BROWSER, 1, 'CrBrowserMain'), thread(OTHER_RENDERER, 1, 'CrRendererMain')]
// Two frames of the pipeline: one long before the slow frame with a 400 ms stage, and one in it whose present stage
// holds a 200 ms swap.
const pipeline = [
  slice('b', 'PipelineReporter', -900, '0x1'),
  slice('b', 'SendBeginMainFrameToCommit', -900, '0x1'),
  slice('e', 'SendBeginMainFrameToCommit', -500, '0x1'),
  slice('e', 'PipelineReporter', -500, '0x1'),
  slice('b', 'PipelineReporter', -10, '0x2'),
  slice('b', 'SendBeginMainFrameToCommit', -10, '0x2'),
  slice('e', 'SendBeginMainFrameToCommit', 20, '0x2'),
  slice('b', 'SubmitCompositorFrameToPresentationCompositorFrame', 20, '0x2'),
  slice('b', 'StartDrawToSwapStart', 30, '0x2'),
  slice('e', 'StartDrawToSwapStart', 50, '0x2'),
  slice('b', 'SwapStartToSwapEnd', 50, '0x2'),
  slice('e', 'SwapStartToSwapEnd', 250, '0x2'),
  slice('e', 'SubmitCompositorFrameToPresentationCompositorFrame', 260, '0x2'),
  slice('e', 'PipelineReporter', 260, '0x2'),
  // A reporter of another process (main's own compositor) with a longer stage in the frame: not the window's frames.
  slice('b', 'PipelineReporter', 0, '0x2', BROWSER),
  slice('b', 'SubmitCompositorFrameToPresentationCompositorFrame', 0, '0x2', BROWSER),
  slice('e', 'SubmitCompositorFrameToPresentationCompositorFrame', 290, '0x2', BROWSER),
  slice('e', 'PipelineReporter', 290, '0x2', BROWSER),
]
const tasks = [
  // The window's renderer: 10 ms off the CPU, a task inside it (already in its time), and half of a task of 100 ms off
  // the CPU that ends after the frame: 60 ms.
  task(RENDERER, 0, 100, 90),
  task(RENDERER, 10, 50, 5),
  task(RENDERER, 250, 100, 0),
  // The GPU process: 200 ms of a task of 300 ms off the CPU fall in the frame.
  task(GPU, -100, 300, 0),
  // Main: a task with no CPU time recorded.
  task(BROWSER, 0, 300),
  // Another renderer, not the window's.
  task(OTHER_RENDERER, 0, 300, 0),
]
// The window's BeginFrames: the longest gap that spans the frame is 16 → 180 ms; one of the GPU process falls in it.
const beginFrames = [...[-40, -20, 0, 16, 180, 196, 320, 400].map((at) => beginFrame(RENDERER, at)), beginFrame(GPU, 100)]
const trace: TraceSeen = { part: 'canvas', events: [...threads, mark, ...pipeline, ...tasks, ...beginFrames], markAt: MARK_AT }

describe('what the Chromium trace of a retry saw in a slow frame (traceIn)', () => {
  it('records the frame stages, the tasks with their CPU time, the GPU and display compositor and the window’s mark', () => {
    expect(TRACE_CATEGORIES).toEqual(expect.arrayContaining(['toplevel', 'cc', 'gpu', 'viz', 'benchmark', 'graphics.pipeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing']))
  })

  it('(a) names the longest stage of a PipelineReporter of the window’s renderer in the frame and the longest stage inside it; a stage outside the frame or of another process does not count', () => {
    expect(traceIn(frame, trace)).toMatch(/^trace: pipeline: longest stage SubmitCompositorFrameToPresentationCompositorFrame 240 ms \(inside it SwapStartToSwapEnd 200 ms\); /)
  })

  it('(b) sums the time each main thread was off the CPU in its outermost tasks over the frame; the renderer is the window’s', () => {
    expect(traceIn(frame, trace)).toContain('; off cpu in tasks of main threads: renderer 60 ms, gpu 200 ms, browser n/a; ')
  })

  it('(c) tells the longest gap between two of the window’s BeginFrames that spans part of the frame', () => {
    expect(traceIn(frame, trace)).toMatch(/; longest gap between BeginFrames 164 ms$/)
  })

  it('puts the trace on the epoch by the mark: a frame after the trace’s end (its buffer full) reads n/a, not 0 ms', () => {
    expect(traceIn(frame, { ...trace, markAt: MARK_AT - 1000 })).toMatch(/^trace: pipeline: n\/a; off cpu in tasks of main threads: renderer n\/a, gpu n\/a, browser n\/a; longest gap between BeginFrames n\/a$/)
  })

  it('a frame between two tasks of a thread, inside the trace, reads 0 ms for it', () => {
    // The renderer's tasks end at 100 and start again at 250; the GPU task runs to 200, 80 ms of it in the frame.
    expect(traceIn({ ...frame, startAt: AT + 120, endAt: AT + 240, ms: 120 }, trace)).toContain('; off cpu in tasks of main threads: renderer 0 ms, gpu 80 ms, browser n/a; ')
  })

  it('reads n/a for each number its events are missing for, and never throws', () => {
    expect(traceIn(frame, undefined)).toBe('trace: n/a, not recorded')
    expect(traceIn(frame, { ...trace, events: trace.events.filter((event) => event.name !== TRACE_MARK) })).toBe('trace: n/a, no mark to put it on the epoch')
    expect(traceIn(frame, { ...trace, events: [mark] })).toBe('trace: pipeline: n/a; off cpu in tasks of main threads: renderer n/a, gpu n/a, browser n/a; longest gap between BeginFrames n/a')
    // Ends with no begin, begins with no end, slices with no id, a stage with no reporter around it.
    const broken = [
      mark,
      slice('e', 'SwapStartToSwapEnd', 10, '0x9'),
      slice('b', 'PipelineReporter', 0, '0x8'),
      slice('b', 'SwapStartToSwapEnd', 10, '0x8'),
      { ...slice('b', 'PipelineReporter', 0, '0x7'), id2: undefined },
      slice('b', 'StartDrawToSwapStart', 0, '0x6'),
      slice('e', 'StartDrawToSwapStart', 200, '0x6'),
    ]
    expect(() => traceIn(frame, { ...trace, events: broken })).not.toThrow()
    expect(traceIn(frame, { ...trace, events: broken })).toMatch(/^trace: pipeline: n\/a; /)
  })

  it('an end with no name closes the innermost open slice of its id', () => {
    const unnamed = pipeline.map((event) => (event.ph === 'e' ? { ...event, name: '' } : event))
    expect(traceIn(frame, { ...trace, events: [...threads, mark, ...unnamed] })).toMatch(/^trace: pipeline: longest stage SubmitCompositorFrameToPresentationCompositorFrame 240 ms \(inside it SwapStartToSwapEnd 200 ms\); /)
  })

  it('each slow frame line ends with the trace of its own part; a part with no trace reads n/a; no trace, no segment', () => {
    const lines = (traces?: TraceSeen[]): string[] =>
      slowFrameLines([frame, { ...frame, part: 'library' }], { events: [], longFrames: [], mainBlocks: [], ...(traces === undefined ? {} : { traces }) })
    const [canvas, library] = lines([trace])
    expect(canvas).toMatch(/; trace: pipeline: longest stage SubmitCompositorFrameToPresentationCompositorFrame 240 ms .*; longest gap between BeginFrames 164 ms$/)
    expect(library).toMatch(/; trace: n\/a, not recorded$/)
    expect(lines().join('\n')).not.toContain('trace')
  })
})

describe('the events read from a trace file (traceEventsOf)', () => {
  const kept = [thread(RENDERER, 1, 'CrRendererMain'), mark, beginFrame(RENDERER, 0), slice('b', 'PipelineReporter', 0, '0x1'), task(GPU, 0, 10, 5)]
  const dropped: TraceEvent[] = [
    { name: 'LayerTreeHostImpl::PrepareToDraw', cat: 'cc', ph: 'X', ts: 1, dur: 5, pid: GPU, tid: 7 },
    { name: 'Resource', cat: 'blink', ph: 'b', ts: 1, pid: GPU, tid: 7, id: 3 },
  ]

  it('keeps the events traceIn reads, from an array of events or `{ traceEvents }`, and drops the rest', () => {
    expect(traceEventsOf(JSON.stringify([...kept, ...dropped]))).toEqual(kept)
    expect(traceEventsOf(JSON.stringify({ traceEvents: [...kept, ...dropped], metadata: {} }))).toEqual(kept)
  })

  it('a text that is not a trace has no events, and an event without its fields is left out: it never throws', () => {
    for (const text of ['', 'not json', 'null', '5', '{"traceEvents": 5}', '{"traceEvents": [null, 1, {"name": "BeginFrame"}]}', '[{"name": "BeginFrame", "ph": "I", "ts": "1", "pid": 1, "tid": 1}]']) {
      expect(traceEventsOf(text), text).toEqual([])
    }
  })

  it('the trace records into a buffer of 32 MB, a third of Electron’s default, until it is full', () => {
    expect(TRACE_BUFFER_KB).toBe(32_768)
    expect(traceConfig()).toEqual({ included_categories: [...TRACE_CATEGORIES], recording_mode: 'record-until-full', trace_buffer_size_in_kb: TRACE_BUFFER_KB })
  })

  it('a trace file over 64 MB is not read, and the line says why', () => {
    expect(TRACE_READ_MAX_BYTES).toBe(64 * 1024 * 1024)
    expect(traceReadRefusal(0)).toBeNull()
    expect(traceReadRefusal(TRACE_READ_MAX_BYTES)).toBeNull()
    expect(traceReadRefusal(TRACE_READ_MAX_BYTES + 1)).toBe('not read: 64.0 MB, over the 64 MB the test reads')
    expect(traceReadRefusal(100 * 1024 * 1024)).toBe('not read: 100.0 MB, over the 64 MB the test reads')
  })

  it('the window’s mark answers its epoch time: the time origin plus its start', () => {
    vi.stubGlobal('performance', { timeOrigin: 1_000, mark: (name: string) => ({ startTime: name === TRACE_MARK ? 250.5 : 0 }) })
    try {
      expect(markTraceInWindow(TRACE_MARK)).toBe(1_250.5)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('the longest gap between the samples of the renderer’s CPU profile in a slow frame', () => {
  const profileOf = (timeDeltas: number[]): CpuProfile => ({
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1, columnNumber: -1 }, children: [2] },
      { id: 2, callFrame: { functionName: '(idle)', url: '', lineNumber: -1, columnNumber: -1 } },
    ],
    startTime: 0,
    endTime: 1_000_000,
    samples: timeDeltas.map(() => 2),
    timeDeltas,
  })
  const lineOf = (profile: CpuProfile): string => slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], js: { profile, startAt: AT - 100, ownCode: () => false } })[0]!

  it('is the longest gap between two samples that spans part of the frame, before what the samples ran', () => {
    // Samples at -50, 10, 60, 210, 260, 380 and 680 ms of the frame: 60 → 210 is the longest gap in it, 380 → 680 is after it.
    expect(lineOf(profileOf([50_000, 60_000, 50_000, 150_000, 50_000, 120_000, 300_000]))).toMatch(/; profile: longest gap between samples 150 ms; js over /)
  })

  it('reads n/a with no two samples around the frame', () => {
    expect(lineOf(profileOf([50_000]))).toMatch(/; profile: longest gap between samples n\/a; js: no sample$/)
    expect(lineOf(profileOf([]))).toMatch(/; profile: longest gap between samples n\/a; js: no sample$/)
  })
})
