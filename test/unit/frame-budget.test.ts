// The verdict of the renderer's frame budget (worfy-perf ticket 02), outside Playwright: the numbers of
// a run of rAF intervals, the frame that counts as on time on a display, the CI noise decision, the
// ratchet of a known violation, the fake agent's streaming script and the folder of the known file.
// The e2e test that measures the frames is test/e2e/frame-budget.spec.ts; it runs on the macOS CI runner.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readKnown, type KnownViolation } from '../contract/perf/budget'
import {
  callIn,
  cdpEvaluate,
  checkedParts,
  REPORT_ONLY_PARTS,
  reportOnlyLine,
  heapLine,
  heapSites,
  memoryLine,
  mountLine,
  parseSwapUsage,
  pressureLevel,
  pressureOnMac,
  type HeapNode,
  CPU_SAMPLE_MS,
  cpuInMain,
  EPOCH_NOW,
  FRAME_BUDGET,
  frameBudgetMode,
  frameNoiseDecision,
  FRAMES_KNOWN_DIR,
  FRAMES_SCENARIO,
  FRAMES_SUBAGENTS,
  frameStats,
  gpuStatusLine,
  judgeFrames,
  NOISE_WINDOWS,
  onTimeMs,
  PROFILE_SAMPLE_US,
  profilesAttempt,
  RECORDED_FRAME_NOISE,
  recordFramesIn,
  rendererCode,
  sentInMain,
  seenInWindow,
  SLOW_FRAME_MS,
  slowFrameLines,
  SOURCE_CHARS,
  sourceReader,
  startFramesInWindow,
  startProfileAt,
  STEP_EVERY,
  stopFramesInWindow,
  streamingScript,
  waitInWindow,
  watchCpuInMain,
  watchInWindow,
  watchSentInMain,
  type CpuProfile,
  type CpuSample,
  type LongAnimationFrame,
  type SlowFrame,
  LIBRARY_RESULTS,
  libraryEvidence,
  libraryPictureHeight,
  librarySection,
  noisePng,
  wheelBy,
  wheelToEnds,
  FRAMES_LIVE_SUBAGENTS,
  FRAMES_PARTS,
  liveTurnScript,
} from '../e2e/frame-budget'
import { BIG_TURN, writeBigTurn } from '../contract/perf/big-turn'
import { readAgentTurn } from '../../src/main/usage/transcript-index/turns'
import { EVIDENCE_FILE_LIMIT_BYTES } from '../../src/shared/images'
import { evidenceResultOf } from '../../src/shared/results/rules'
import { evidenceItems } from '../../src/shared/workflow/evidence'
import { removeTestTree } from '../remove'

describe('the numbers of a run of frames', () => {
  it('p95, p99, the longest frame and the median, by nearest rank', () => {
    // 100 intervals: 1 … 100 ms, out of order.
    const intervals = Array.from({ length: 100 }, (_, n) => ((n * 37) % 100) + 1)
    expect(frameStats(intervals)).toEqual({ frames: 100, p95Ms: 95, p99Ms: 99, maxMs: 100, medianMs: 50.5 })
  })

  it('one long frame among many on time shows in the maximum, not in p99', () => {
    const intervals = [...Array.from({ length: 199 }, () => 16.7), 340]
    expect(frameStats(intervals)).toMatchObject({ frames: 200, p95Ms: 16.7, p99Ms: 16.7, maxMs: 340 })
  })

  it('rounds to a tenth of a millisecond', () => {
    expect(frameStats([16.66666, 16.71234, 33.3333])).toMatchObject({ p99Ms: 33.3, maxMs: 33.3, medianMs: 16.7 })
  })

  it('refuses a run without a frame: a window that drew nothing measured nothing', () => {
    expect(() => frameStats([])).toThrow('no frames')
  })
})

describe('the frame on time', () => {
  it('a 60 Hz display: a frame of one refresh (16.7 ms) is on time, one that missed a refresh is not', () => {
    // rAF fires once per refresh: no frame on a 60 Hz display is shorter than 16.7 ms.
    expect(onTimeMs(16.6)).toBe(24.9)
    expect(16.7).toBeLessThanOrEqual(onTimeMs(16.7))
    expect(33.4).toBeGreaterThan(onTimeMs(16.7))
  })

  it('a faster display keeps the 16 ms of the budget', () => {
    expect(onTimeMs(8.3)).toBe(FRAME_BUDGET.frameMs)
    expect(onTimeMs(0)).toBe(16)
  })
})

describe('the CI noise decision', () => {
  const quiet = [16.8, 16.9, 16.7, 17, 16.8]
  const noisy = [16.8, 33.4, 16.7, 17, 16.8]

  it('pnpm test:frames checks the 16 ms part, whatever the runner measured', () => {
    expect(frameNoiseDecision(false, noisy, 25.1, 'full')).toEqual({ checkFrame: true, failure: null, warning: null })
    expect(frameBudgetMode({ npm_lifecycle_event: 'test:frames' })).toBe('full')
    expect(frameBudgetMode({ WORFY_FRAME_BUDGET: 'full' })).toBe('full')
    expect(frameBudgetMode({ npm_lifecycle_event: 'test:e2e' })).toBeUndefined()
  })

  it('without a recorded decision the run decides by its own empty Canvas and says so', () => {
    const fromQuiet = frameNoiseDecision(null, quiet, 25.1, undefined)
    expect(fromQuiet).toMatchObject({ checkFrame: true, failure: null })
    expect(fromQuiet.warning).toMatch(/no recorded decision/)
    expect(frameNoiseDecision(null, noisy, 25.1, undefined)).toMatchObject({ checkFrame: false, failure: null })
  })

  it('an empty Canvas that dropped a frame at p99 in one of its runs means CI checks only frames over 200 ms', () => {
    expect(frameNoiseDecision(false, noisy, 25.1, undefined)).toEqual({ checkFrame: false, failure: null, warning: null })
  })

  it('a run noisier than a recorded «16 ms is checked» is red: its 16 ms verdict cannot be trusted', () => {
    const decision = frameNoiseDecision(true, noisy, 25.1, undefined)
    expect(decision.checkFrame).toBe(true)
    expect(decision.failure).toMatch(/33.4.*over 25.1 ms/)
  })

  it('a run quieter than a recorded «200 ms only» says so without turning red', () => {
    const decision = frameNoiseDecision(false, quiet, 25.1, undefined)
    expect(decision).toMatchObject({ checkFrame: false, failure: null })
    expect(decision.warning).toMatch(/quieter than the recorded decision/)
  })

  it('fewer runs of the empty Canvas than NOISE_WINDOWS are not quiet', () => {
    expect(frameNoiseDecision(null, quiet.slice(0, NOISE_WINDOWS - 1), 25.1, undefined).checkFrame).toBe(false)
  })

  it('pins the recorded decision: the macOS CI runner of run 46738202788 checks only the 200 ms bound', () => {
    expect(RECORDED_FRAME_NOISE).toEqual({ checksFrame: false, run: '46738202788', emptyP99Ms: [40, 39.7, 40.8, 39.1, 38.1], refreshMs: 22.4 })
    expect(RECORDED_FRAME_NOISE.emptyP99Ms).toHaveLength(NOISE_WINDOWS)
    // The decision follows from its own numbers: every p99 of the empty Canvas is past the frame on time.
    const own = frameNoiseDecision(null, RECORDED_FRAME_NOISE.emptyP99Ms, onTimeMs(RECORDED_FRAME_NOISE.refreshMs), undefined)
    expect(own.checkFrame).toBe(RECORDED_FRAME_NOISE.checksFrame)
    // A run like it agrees with the record: no failure and no warning.
    expect(frameNoiseDecision(RECORDED_FRAME_NOISE.checksFrame, RECORDED_FRAME_NOISE.emptyP99Ms, onTimeMs(RECORDED_FRAME_NOISE.refreshMs), undefined)).toEqual({ checkFrame: false, failure: null, warning: null })
  })
})

describe('the verdict on the streaming frames', () => {
  const options = { checkFrame: true, onTimeMs: 25.1, speedMs: 10 }

  it('without a known violation: red on a frame over 200 ms, and on p99 over the frame on time only when that is checked', () => {
    expect(judgeFrames('s', { p99Ms: 16.7, maxMs: 120 }, null, options)).toEqual({ ok: true, failures: [], notes: [] })
    expect(judgeFrames('s', { p99Ms: 16.7, maxMs: 201 }, null, options).failures).toEqual(['s: a frame of 201 ms, over the budget of 200 ms'])
    expect(judgeFrames('s', { p99Ms: 33.4, maxMs: 120 }, null, options).failures).toEqual(['s: p99 of a frame 33.4 ms, over the frame on time of 25.1 ms (16 ms budget, one display refresh)'])
    expect(judgeFrames('s', { p99Ms: 33.4, maxMs: 120 }, null, { ...options, checkFrame: false }).ok).toBe(true)
  })

  const known: KnownViolation = { scenario: 's', ticket: '06', maxMs: 400, p99Ms: 50, speedMs: 10 }

  it('with a known violation: red only past the saved number plus 50 % or 25 ms, whichever is more', () => {
    expect(judgeFrames('s', { p99Ms: 75, maxMs: 600 }, known, options).ok).toBe(true)
    expect(judgeFrames('s', { p99Ms: 75.1, maxMs: 600 }, known, options).failures).toEqual(['s: p99 of a frame 75.1 ms, over the known 50 ms (50 ms saved × speed 1.00) plus the noise margin: limit 75 ms (ticket 06)'])
    expect(judgeFrames('s', { p99Ms: 50, maxMs: 600.1 }, known, options).failures).toEqual(['s: the longest frame 600.1 ms, over the known 400 ms (400 ms saved × speed 1.00) plus the noise margin: limit 600 ms (ticket 06)'])
  })

  it('with a known violation, on a noisy runner: p99 is not compared, the longest frame is', () => {
    const noisy = { ...options, checkFrame: false }
    expect(judgeFrames('s', { p99Ms: 300, maxMs: 600 }, known, noisy).ok).toBe(true)
    expect(judgeFrames('s', { p99Ms: 300, maxMs: 601 }, known, noisy).ok).toBe(false)
  })

  it('scales the saved numbers by the speed of this machine against the measuring one, 1 to 2 times', () => {
    // This machine takes 15 ms where the saved one took 10: the known 400 ms is 600 ms here, the limit 900 ms.
    expect(judgeFrames('s', { p99Ms: 50, maxMs: 900 }, known, { ...options, speedMs: 15 }).ok).toBe(true)
    expect(judgeFrames('s', { p99Ms: 50, maxMs: 900.1 }, known, { ...options, speedMs: 15 }).ok).toBe(false)
    // A faster machine keeps the saved numbers (scale 1).
    expect(judgeFrames('s', { p99Ms: 50, maxMs: 600.1 }, known, { ...options, speedMs: 5 }).ok).toBe(false)
  })

  it('a number that fell by more than the margin is a note; a scenario within the budget says the file can go', () => {
    const fell = judgeFrames('s', { p99Ms: 40, maxMs: 150 }, known, options)
    expect(fell.ok).toBe(true)
    expect(fell.notes).toEqual(['s: the longest frame fell to 150 ms from the known 400 ms — ticket 06 may lower the saved number'])
    const within = judgeFrames('s', { p99Ms: 16.7, maxMs: 150 }, known, options)
    expect(within.notes).toContain('s: within the budget — the file of ticket 06 in test/perf/known/frames/ can be deleted')
  })

  it('judges canvas and session-view; library and ticket are report-only until worfy-polish ticket 230', () => {
    const parts = ['canvas', 'session-view', 'ticket', 'library'].map((name, index) => ({ name, intervals: [16.7, 100 * (index + 1)] }))
    expect([...REPORT_ONLY_PARTS]).toEqual(['library', 'ticket', 'live-turn', 'work-track', 'sequence'])
    expect(checkedParts(parts).map((part) => part.name)).toEqual(['canvas', 'session-view'])
    expect(frameStats(checkedParts(parts).flatMap((part) => part.intervals)).maxMs).toBe(200)
    expect(checkedParts(parts, new Set()).map((part) => part.name)).toEqual(['canvas', 'session-view', 'ticket', 'library'])
  })

  it('a slow frame in part ticket does not fail the budget; one in canvas or session-view still does', () => {
    const options = { checkFrame: false, onTimeMs: 25.1, speedMs: 10 }
    const verdictWithSlow = (slowPart: string) => {
      const parts = ['canvas', 'session-view', 'ticket', 'library'].map((name) => ({ name, intervals: [16.7, 33.4, name === slowPart ? 249.5 : 50] }))
      return judgeFrames('s', frameStats(checkedParts(parts).flatMap((part) => part.intervals)), null, options)
    }
    expect(verdictWithSlow('ticket')).toEqual({ ok: true, failures: [], notes: [] })
    expect(verdictWithSlow('library').ok).toBe(true)
    expect(verdictWithSlow('canvas').failures).toEqual(['s: a frame of 249.5 ms, over the budget of 200 ms'])
    expect(verdictWithSlow('session-view').failures).toEqual(['s: a frame of 249.5 ms, over the budget of 200 ms'])
  })

  // worfy-agent-turn ticket 11: what the Epic draws comes after the parts before it, so those measure what they always
  // measured. By the owner's decision of 2026-12-12 (worfy-polish ticket 236) its three parts are report-only, as ticket
  // and library are: their slow frames fail no run; one in a judged part still does.
  it('measures the parts of worfy-agent-turn — live-turn, work-track and sequence — after the others, report-only', () => {
    expect(FRAMES_PARTS).toEqual(['canvas', 'session-view', 'ticket', 'library', 'live-turn', 'work-track', 'sequence'])
    expect(checkedParts(FRAMES_PARTS.map((name) => ({ name }))).map((part) => part.name)).toEqual(['canvas', 'session-view'])
    const options = { checkFrame: false, onTimeMs: 25.1, speedMs: 10 }
    const verdictWithSlow = (slow: string) => {
      const parts = FRAMES_PARTS.map((name) => ({ name, intervals: [16.7, name === slow ? 318.3 : 50] }))
      return judgeFrames('s', frameStats(checkedParts(parts).flatMap((part) => part.intervals)), null, options)
    }
    for (const slow of ['live-turn', 'work-track', 'sequence']) expect(verdictWithSlow(slow), slow).toEqual({ ok: true, failures: [], notes: [] })
    for (const slow of ['canvas', 'session-view']) expect(verdictWithSlow(slow).failures, slow).toEqual(['s: a frame of 318.3 ms, over the budget of 200 ms'])
  })

  it('a report-only part says why it is not judged: the ticket and the decision behind it', () => {
    expect(reportOnlyLine('ticket')).toBe('[frames] ticket: report-only, not judged (worfy-polish ticket 230)')
    expect(reportOnlyLine('library')).toBe('[frames] library: report-only, not judged (worfy-polish ticket 230)')
    for (const name of ['live-turn', 'work-track', 'sequence']) {
      expect(reportOnlyLine(name)).toBe(`[frames] ${name}: report-only, not judged (worfy-polish ticket 236, owner decision 2026-12-12)`)
    }
  })

  it('the line of what mounted as Library opened counts the first 1.5 s and the whole part', () => {
    const taken = { pictures: [3, 16.7, 1_500, 1_500.1, 9_000], clips: [400, 2_000] }
    expect(mountLine('library', taken)).toBe('[frames] library: 3 pictures and 1 clips mounted in the first 1.5 s of the part, 5 and 2 over the whole part')
    expect(mountLine('library', { pictures: [], clips: [] }, 500)).toBe('[frames] library: 0 pictures and 0 clips mounted in the first 0.5 s of the part, 0 and 0 over the whole part')
  })
})

describe("the fake agent's streaming script", () => {
  it('waits for the message, then streams each text delta after one release, and ends the turn with the whole text', () => {
    const lines = streamingScript(3, 'frames').trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(lines[0]).toEqual({ fake: 'wait_message' })
    const deltas = lines.filter((line) => line.type === 'stream_event')
    expect(deltas).toHaveLength(3)
    expect(lines.filter((line) => line.fake === 'wait_release' && line.name === 'frames')).toHaveLength(3)
    // Each delta waits for its own release.
    const firstDelta = lines.indexOf(deltas[0]!)
    expect(lines[firstDelta - 1]).toEqual({ fake: 'wait_release', name: 'frames' })
    const text = deltas.map((line) => (line.event as { delta: { text: string } }).delta.text).join('')
    const answers = lines.filter((line) => line.type === 'assistant' && contentOf(line)[0]?.type === 'text')
    expect(answers.map((line) => contentOf(line)[0]!.text)).toEqual([text])
    expect(lines.at(-1)).toMatchObject({ type: 'result', subtype: 'success', result: text })
    // Every SDK message has its own uuid.
    const uuids = lines.flatMap((line) => (typeof line.uuid === 'string' ? [line.uuid] : []))
    expect(new Set(uuids).size).toBe(uuids.length)
  })

  // worfy-agent-activity ticket 09: the turn has what that Epic draws — a background and a foreground Subagent that take
  // steps while the answer streams, so the status lines of the Session and of both Subagents change, and the steps of
  // an open Subagent row come in live.
  it('starts a background and a foreground Subagent before the first delta; their steps come with the deltas, in turn, and all end before the turn', () => {
    const deltas = 4 * STEP_EVERY
    const lines = streamingScript(deltas, 'frames').trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    const { foreground, background } = FRAMES_SUBAGENTS
    // A step needs no release of its own: the pace of the stream stays one delta per release.
    expect(lines.filter((line) => line.fake === 'wait_release')).toHaveLength(deltas)
    const firstDelta = lines.findIndex((line) => line.type === 'stream_event')
    const calls = lines.filter((line) => line.type === 'assistant' && line.parent_tool_use_id === null && contentOf(line)[0]?.name === 'Agent')
    expect(calls.map((line) => contentOf(line)[0]!.id)).toEqual([background.toolUseId, foreground.toolUseId])
    expect(calls.map((line) => (contentOf(line)[0]!.input as { run_in_background?: boolean }).run_in_background === true)).toEqual([true, false])
    for (const call of calls) expect(lines.indexOf(call)).toBeLessThan(firstDelta)
    const started = lines.filter((line) => line.subtype === 'task_started')
    expect(started.map((line) => [line.task_id, line.tool_use_id, line.is_backgrounded])).toEqual([
      [background.taskId, background.toolUseId, true],
      [foreground.taskId, foreground.toolUseId, false],
    ])
    for (const line of started) expect(lines.indexOf(line)).toBeLessThan(firstDelta)

    // One step every STEP_EVERY deltas, the foreground Subagent first, each right after a delta.
    const steps = lines.filter((line) => line.type === 'assistant' && line.parent_tool_use_id !== null)
    expect(steps.map((line) => line.parent_tool_use_id)).toEqual([foreground.toolUseId, background.toolUseId, foreground.toolUseId, background.toolUseId])
    // A Subagent's next step is another step, so its status line changes at each one.
    for (const agent of [foreground, background]) {
      const own = steps.filter((line) => line.parent_tool_use_id === agent.toolUseId).map((line) => JSON.stringify(contentOf(line)[0]!.input))
      expect(new Set(own).size, `the steps of ${agent.description}`).toBe(own.length)
    }
    for (const step of steps) {
      // Only the result of the Subagent's step before it may stand between the delta and the step.
      let before = lines.indexOf(step) - 1
      while (lines[before]?.type === 'user') before -= 1
      expect(lines[before]?.type).toBe('stream_event')
    }
    expect(steps.map((step) => lines.filter((line, at) => line.type === 'stream_event' && at < lines.indexOf(step)).length)).toEqual([1, 2, 3, 4].map((n) => n * STEP_EVERY))
    const end = lines.findIndex((line) => line.type === 'result')
    // Every step of a Subagent gets its result from the same Subagent, after the step and before the turn ends.
    for (const step of steps) {
      const callId = contentOf(step)[0]!.id
      const answered = lines.findIndex((line) => line.type === 'user' && line.parent_tool_use_id === step.parent_tool_use_id && contentOf(line)[0]?.tool_use_id === callId)
      expect(answered, `the result of ${String(callId)}`).toBeGreaterThan(lines.indexOf(step))
      expect(answered).toBeLessThan(end)
    }
    // Both Subagents end before the turn; the foreground one's call gets its answer.
    const notified = lines.filter((line) => line.subtype === 'task_notification')
    expect(notified.map((line) => [line.task_id, line.status])).toEqual([
      [foreground.taskId, 'completed'],
      [background.taskId, 'completed'],
    ])
    for (const line of notified) expect(lines.indexOf(line)).toBeLessThan(end)
    const foregroundAnswer = lines.findIndex((line) => line.type === 'user' && line.parent_tool_use_id === null && contentOf(line)[0]?.tool_use_id === foreground.toolUseId)
    expect(foregroundAnswer).toBeGreaterThan(lines.indexOf(steps.at(-1)!))
    expect(foregroundAnswer).toBeLessThan(end)
  })
})

// worfy-agent-turn ticket 11: the Orchestrator's next turn, which the parts `live-turn` and `work-track` measure.
describe("the fake agent's script of the live turn", () => {
  const parse = (script: string): Record<string, unknown>[] => script.trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)

  it('follows the streaming turn in the same script: the first message plays that turn, the next one this, on releases of its own name', () => {
    const lines = parse(streamingScript(2 * STEP_EVERY, 'frames') + liveTurnScript(3 * STEP_EVERY, 'frames-live'))
    const waits = lines.flatMap((line, at) => (line.fake === 'wait_message' ? [at] : []))
    expect(waits).toHaveLength(2)
    const results = lines.flatMap((line, at) => (line.type === 'result' ? [at] : []))
    // Each message starts one turn, which ends with its result before the next message is waited for.
    expect(results).toHaveLength(2)
    expect(waits[0]).toBe(0)
    expect(results[0]!).toBeLessThan(waits[1]!)
    expect(results[1]).toBe(lines.length - 1)
    const second = lines.slice(waits[1])
    expect(second.filter((line) => line.fake === 'wait_release').map((line) => line.name)).toEqual(Array.from({ length: 3 * STEP_EVERY }, () => 'frames-live'))
    expect(lines.slice(0, waits[1]).some((line) => line.name === 'frames-live')).toBe(false)
    expect(second.filter((line) => line.type === 'stream_event')).toHaveLength(3 * STEP_EVERY)
    expect(second.at(-1)).toMatchObject({ type: 'result', subtype: 'success' })
    // No uuid is in both turns.
    const uuids = lines.flatMap((line) => (typeof line.uuid === 'string' ? [line.uuid] : []))
    expect(new Set(uuids).size).toBe(uuids.length)
  })

  it('starts five background Subagents, each with a step at work, before the first delta; one takes its next step every STEP_EVERY deltas, in turn; all five end before the turn', () => {
    const deltas = 7 * STEP_EVERY
    const lines = parse(liveTurnScript(deltas, 'frames-live'))
    expect(FRAMES_LIVE_SUBAGENTS).toHaveLength(5)
    const ids = FRAMES_LIVE_SUBAGENTS.map((agent) => agent.toolUseId)
    const firstDelta = lines.findIndex((line) => line.type === 'stream_event')
    const end = lines.findIndex((line) => line.type === 'result')
    expect(lines.filter((line) => line.fake === 'wait_release')).toHaveLength(deltas)

    const calls = lines.filter((line) => line.type === 'assistant' && line.parent_tool_use_id === null && contentOf(line)[0]?.name === 'Agent')
    expect(calls.map((line) => contentOf(line)[0]!.id)).toEqual(ids)
    for (const call of calls) {
      expect((contentOf(call)[0]!.input as { run_in_background?: boolean }).run_in_background).toBe(true)
      expect(lines.indexOf(call)).toBeLessThan(firstDelta)
    }
    const started = lines.filter((line) => line.subtype === 'task_started')
    expect(started.map((line) => [line.tool_use_id, line.task_id, line.is_backgrounded])).toEqual(FRAMES_LIVE_SUBAGENTS.map((agent) => [agent.toolUseId, agent.taskId, true]))
    for (const line of started) expect(lines.indexOf(line)).toBeLessThan(firstDelta)

    // Each of the five has a step at work before the first delta; then one step every STEP_EVERY deltas, in turn.
    const steps = lines.filter((line) => line.type === 'assistant' && line.parent_tool_use_id !== null)
    expect(steps.slice(0, 5).map((line) => line.parent_tool_use_id)).toEqual(ids)
    for (const step of steps.slice(0, 5)) expect(lines.indexOf(step)).toBeLessThan(firstDelta)
    expect(steps.slice(5).map((line) => line.parent_tool_use_id)).toEqual([0, 1, 2, 3, 4, 0, 1].map((n) => ids[n]))
    expect(steps.slice(5).map((step) => lines.filter((line, at) => line.type === 'stream_event' && at < lines.indexOf(step)).length)).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => n * STEP_EVERY))
    // Every step is another call, and gets its result from its own Subagent after it and before the turn ends.
    expect(new Set(steps.map((line) => JSON.stringify(contentOf(line)[0]!.input))).size).toBe(steps.length)
    for (const step of steps) {
      const callId = contentOf(step)[0]!.id
      const answered = lines.findIndex((line) => line.type === 'user' && line.parent_tool_use_id === step.parent_tool_use_id && contentOf(line)[0]?.tool_use_id === callId)
      expect(answered, `the result of ${String(callId)}`).toBeGreaterThan(lines.indexOf(step))
      expect(answered).toBeLessThan(end)
    }
    // While the answer streams, all five work: none is notified before the last delta.
    const lastDelta = lines.findLastIndex((line) => line.type === 'stream_event')
    const notified = lines.filter((line) => line.subtype === 'task_notification')
    expect(notified.map((line) => [line.tool_use_id, line.status])).toEqual(ids.map((id) => [id, 'completed']))
    for (const line of notified) {
      expect(lines.indexOf(line)).toBeGreaterThan(lastDelta)
      expect(lines.indexOf(line)).toBeLessThan(end)
    }
  })
})

// worfy-agent-turn ticket 11: the turn of the `sequence` part, of the shape of the largest turn the Epic's measure found.
describe('the big turn of the sequence part (test/contract/perf/big-turn.ts)', () => {
  const roots: string[] = []
  afterEach(async () => {
    for (const root of roots.splice(0)) await removeTestTree(root)
  })
  const PROJECT = '/repo/example'
  const SESSION = 'b16b16b1-0000-4000-8000-000000000011'
  const END = Date.parse('2026-12-09T12:00:00.000Z')
  const written = (subagentBytes?: number) => {
    const root = mkdtempSync(join(tmpdir(), 'worfy-big-turn-'))
    roots.push(root)
    return writeBigTurn(join(root, '.claude'), { sessionId: SESSION, projectRoot: PROJECT, end: END, ...(subagentBytes === undefined ? {} : { subagentBytes }) })
  }
  const records = (file: string): Record<string, unknown>[] => readFileSync(file, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  const toolUses = (lines: readonly Record<string, unknown>[]): Block[] => lines.flatMap((line) => (line.type === 'assistant' ? contentOf(line).filter((block) => block.type === 'tool_use') : []))

  it('writes the shape of the largest turn measured: 5638 calls, 474 of them the Session’s, 60 background Subagents, each with its file', () => {
    const turn = written(1024 * 1024)
    expect(BIG_TURN).toMatchObject({ calls: 5638, ownCalls: 474, subagents: 60 })
    const own = records(turn.transcript)
    const ownCalls = toolUses(own)
    expect(ownCalls).toHaveLength(474)
    const agents = ownCalls.filter((block) => block.name === 'Agent')
    expect(agents).toHaveLength(60)
    for (const agent of agents) expect((agent.input as { run_in_background?: boolean }).run_in_background).toBe(true)
    // Each launch names its Subagent's file, which is there with its meta file.
    const launched = own.flatMap((line) => {
      const result = line.toolUseResult as { agentId?: string } | undefined
      return result?.agentId === undefined ? [] : [result.agentId]
    })
    expect(launched).toEqual(turn.agentIds)
    expect(new Set(readdirSync(turn.subagents))).toEqual(new Set(turn.agentIds.flatMap((id) => [`agent-${id}.jsonl`, `agent-${id}.meta.json`])))
    const steps = turn.agentIds.map((id) => toolUses(records(join(turn.subagents, `agent-${id}.jsonl`))).length)
    expect(steps.reduce((sum, count) => sum + count, 0)).toBe(5638 - 474)
    expect(Math.max(...steps) - Math.min(...steps)).toBeLessThanOrEqual(1)
    expect(turn).toMatchObject({ calls: 5638, ownCalls: 474 })
    // The person's message starts it; the records stand in the order of their time and end with the answer at `end`.
    expect(own[0]).toMatchObject({ type: 'user', message: { content: expect.any(String) as unknown } })
    const times = own.map((line) => Date.parse(line.timestamp as string))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(times[0]).toBe(turn.start)
    expect(times.at(-1)).toBe(END)
    // No three steps of one tool in a row: the Sequence view would fold them into one row.
    for (const id of turn.agentIds) {
      const names = toolUses(records(join(turn.subagents, `agent-${id}.jsonl`))).map((block) => block.name)
      expect(names.some((name, at) => name === names[at + 1] && name === names[at + 2]), id).toBe(false)
    }
  })

  it('its Subagents’ files hold about 72 MB by default', () => {
    const turn = written()
    const bytes = turn.agentIds.reduce((sum, id) => sum + statSync(join(turn.subagents, `agent-${id}.jsonl`)).size, 0)
    expect(bytes).toBe(turn.subagentBytes)
    expect(bytes).toBeGreaterThan(0.95 * BIG_TURN.subagentBytes)
    expect(bytes).toBeLessThan(1.05 * BIG_TURN.subagentBytes)
  })

  it('read back by the turn reader of the transcript index: one turn of 474 calls of its own, its 60 Subagents and their 5164 steps, the last call last', async () => {
    const turn = written(1024 * 1024)
    const answer = await readAgentTurn(turn.transcript, { at: turn.start })
    expect(answer.found).toBe(true)
    expect(answer.next).toBeNull()
    const read = answer.turn!
    const own = read.sections.flatMap((section) => section.calls)
    expect(own).toHaveLength(474)
    expect(read.subagents).toHaveLength(60)
    const steps = answer.subagents.flatMap((subagent) => (subagent.turns ?? []).flatMap((each) => each.sections.flatMap((section) => section.calls)))
    expect(steps).toHaveLength(5164)
    const all = [...own, ...steps]
    expect(all.every((call) => call.end !== null)).toBe(true)
    expect(all.filter((call) => call.isError === true).length).toBeGreaterThan(0)
    const latest = all.reduce((last, call) => ((call.start ?? 0) > (last.start ?? 0) ? call : last))
    expect(latest.id).toBe(turn.lastCallId)
  })
})

type Block = { type?: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string }
/** The content blocks of an SDK assistant or user message of the script. */
const contentOf = (line: Record<string, unknown>): Block[] => ((line.message as { content?: unknown } | undefined)?.content as Block[] | undefined) ?? []

describe('the known violation of the frames', () => {
  it('lies in a folder of its own, which the main-thread budget test does not read', () => {
    // readKnown of test/contract/perf/budget.ts reads only the files of test/perf/known/ itself; a frame
    // file there would be a scenario main-thread-budget.test.ts does not have.
    expect(FRAMES_KNOWN_DIR.replaceAll('\\', '/')).toMatch(/test\/perf\/known\/frames$/)
  })

  it('is a known violation of the streaming scenario, when there is one', async () => {
    const files = await readKnown(FRAMES_KNOWN_DIR)
    expect([...files.keys()].filter((name) => name !== FRAMES_SCENARIO)).toEqual([])
  })

  it('a folder with a frame file is read by readKnown under its scenario', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'worfy-frames-known-'))
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, `06-${FRAMES_SCENARIO}.ts`), `export default { scenario: '${FRAMES_SCENARIO}', ticket: '06', maxMs: 400, p99Ms: 50, speedMs: 10 }\n`)
      expect((await readKnown(dir)).get(FRAMES_SCENARIO)).toEqual({ scenario: FRAMES_SCENARIO, ticket: '06', maxMs: 400, p99Ms: 50, speedMs: 10 })
    } finally {
      removeTestTree(dir)
    }
  })
})

describe('what came in a slow frame (worfy-polish ticket 214)', () => {
  const AT = Date.parse('2026-12-05T13:36:59.000Z')
  const frame: SlowFrame = { part: 'ticket', startAt: AT, endAt: AT + 401.4, ms: 401.4 }
  const loaf = (over: Partial<LongAnimationFrame>): LongAnimationFrame => ({ startAt: AT + 10, ms: 380, blockingMs: 330, renderMs: 120, styleAndLayoutMs: 90, scripts: [], ...over })

  it('a frame is slow from 100 ms on: the budget is 200 ms, and the frames between show what grows into one', () => {
    expect(SLOW_FRAME_MS).toBe(100)
  })

  it('names the frame by its part, length and time, and counts the stream events that came in it by name', () => {
    const events = [
      { at: AT - 5, name: 'agent.event:delta' },
      { at: AT + 1, name: 'agent.event:delta' },
      { at: AT + 200, name: 'claudeHome.subagentsPushed' },
      { at: AT + 300, name: 'agent.event:delta' },
      { at: AT + 401.4, name: 'agent.event:tool_use' },
      { at: AT + 402, name: 'agent.event:result' },
    ]
    const [line] = slowFrameLines([frame], { events, longFrames: [], mainBlocks: [] })
    expect(line).toContain('[frames] slow frame of 401.4 ms in part ticket at 2026-12-05T13:36:59.000Z')
    // In the frame: after its start, up to and with its end; sorted by count, then by name.
    expect(line).toContain('events: agent.event:delta ×2, agent.event:tool_use ×1, claudeHome.subagentsPushed ×1')
    expect(line).not.toContain('agent.event:result')
  })

  it('names the long animation frame of the renderer that overlaps it, with its three longest scripts', () => {
    const scripts = [
      { invoker: 'IPCRenderer.on', type: 'event-listener', source: 'index.js:120', ms: 40 },
      { invoker: 'FrameRequestCallback', type: 'user-callback', source: 'index.js:900', ms: 210 },
      { invoker: 'Promise.then', type: 'resolve-promise', source: 'index.js:77', ms: 60 },
      { invoker: 'setTimeout', type: 'user-callback', source: '', ms: 5 },
    ]
    const before = loaf({ startAt: AT - 300, ms: 350 })
    const line = slowFrameLines([frame], { events: [], longFrames: [before, loaf({ scripts })], mainBlocks: [] }).join('\n')
    expect(line).toContain('events: none')
    expect(line).toContain('; a long animation frame of 380 ms (blocking 330 ms, render 120 ms, style and layout 90 ms), scripts')
    expect(line).toContain('scripts FrameRequestCallback 210 ms at index.js:900, Promise.then 60 ms at index.js:77, IPCRenderer.on 40 ms at index.js:120')
    expect(line).not.toContain('setTimeout')
    // The earlier one overlaps the frame by 50 ms: it is named too, first.
    expect(line).toContain('a long animation frame of 350 ms')
    expect(line.indexOf('of 350 ms')).toBeLessThan(line.indexOf('of 380 ms'))
  })

  it('says when the renderer had no long animation frame in it, and when they were not measured', () => {
    const far = loaf({ startAt: AT + 500 })
    expect(slowFrameLines([frame], { events: [], longFrames: [far], mainBlocks: [] })[0]).toContain('renderer: no long animation frame')
    expect(slowFrameLines([frame], { events: [], longFrames: null, mainBlocks: [] })[0]).toContain('renderer: long animation frames not measured')
  })

  it("names the main thread's blocks over 200 ms that overlap it, by their label", () => {
    const blocks = [
      { at: AT - 1_000, ms: 300, label: 'timer:stages.refresh' },
      { at: AT + 50, ms: 450, label: 'ipc:claudeHome.subagents' },
    ]
    const [line] = slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: blocks })
    expect(line).toContain('main: a block of 450 ms, ipc:claudeHome.subagents')
    expect(line).not.toContain('timer:stages.refresh')
    expect(slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [] })[0]).toContain('main: no block over 200 ms')
  })

  it('one line per slow frame, in the order of time', () => {
    const later: SlowFrame = { part: 'canvas', startAt: AT + 5_000, endAt: AT + 5_150, ms: 150 }
    const lines = slowFrameLines([later, frame], { events: [], longFrames: [], mainBlocks: [] })
    expect(lines.map((line) => /of ([\d.]+) ms in part (\w+)/.exec(line)?.slice(1))).toEqual([
      ['401.4', 'ticket'],
      ['150', 'canvas'],
    ])
  })

  describe('the CPU of the processes around it', () => {
    /** A sample of the app's processes `at` ms after the frame's start: pid, type and CPU seconds since it started. */
    const sample = (at: number, processes: [number, string, number][]): CpuSample => ({ at: AT + at, processes: processes.map(([pid, type, seconds]) => ({ pid, type, seconds })) })
    const samples = [
      sample(-200, [[1, 'Browser', 10], [2, 'Tab', 20], [3, 'GPU', 30]]),
      // The last sample at or before the frame's start, and the first at or after its end: 500 ms apart.
      sample(-50, [[1, 'Browser', 10], [2, 'Tab', 20], [6, 'Tab', 3], [3, 'GPU', 30], [4, 'Utility', 1], [9, 'Utility', 5]]),
      sample(200, [[1, 'Browser', 10.01], [2, 'Tab', 20.05], [6, 'Tab', 3.02], [3, 'GPU', 30.2], [4, 'Utility', 1], [9, 'Utility', 5]]),
      sample(450, [[1, 'Browser', 10.025], [2, 'Tab', 20.1], [6, 'Tab', 3.05], [3, 'GPU', 30.45], [4, 'Utility', 1.005], [5, 'Utility', 7]]),
      sample(600, [[1, 'Browser', 99], [2, 'Tab', 99], [3, 'GPU', 99]]),
    ]

    it('names the CPU each kind of process used over the samples around the frame, the busiest first; 100 % is one core', () => {
      const [line] = slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], cpu: samples })
      // gpu 0.45 s of 0.5 s, renderer 0.1 s and 0.05 s of two processes, main 0.025 s; utility: only pid 4 lived through both samples.
      expect(line).toMatch(/; main: no block over 200 ms; cpu over the 500 ms around it: gpu 90 %, renderer 30 %, main 5 %, utility 1 %$/)
    })

    it('adds how busy the whole machine was over the same samples: an app that got little of it waited for a busy or for an idle machine', () => {
      const cores = 3
      const machine = (busyMs: number, atMs: number) => ({ busyMs, totalMs: atMs * cores, cores })
      const at = [0, 150, 400, 650, 800]
      const line = (busy: readonly number[]): string =>
        slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], cpu: samples.map((each, n) => ({ ...each, machine: machine(busy[n]!, at[n]!) })) })[0]!
      // From the sample at 150 ms to the one at 650 ms: 1500 ms of core time, 1440 ms of it busy, then 150 ms.
      expect(line([0, 100, 900, 1540, 1600])).toMatch(/utility 1 %; the whole machine 96 % of its 3 cores$/)
      expect(line([0, 100, 200, 250, 1600])).toMatch(/utility 1 %; the whole machine 10 % of its 3 cores$/)
      // Counters that did not move say nothing.
      expect(slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], cpu: samples.map((each) => ({ ...each, machine: machine(100, 1000) })) })[0]).toMatch(/utility 1 %$/)
    })

    it('says so when the samples do not reach around the frame, and says nothing of the CPU when it was not watched', () => {
      expect(slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], cpu: samples.slice(2) })[0]).toMatch(/; cpu: not sampled$/)
      expect(slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], cpu: samples.slice(0, 3) })[0]).toMatch(/; cpu: not sampled$/)
      expect(slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [] })[0]).not.toContain('cpu')
    })

    it("one line names how the window's processes draw: GPU or software, by Chromium's feature status", () => {
      expect(gpuStatusLine({ rasterization: 'enabled', gpu_compositing: 'disabled_software', '2d_canvas': 'unavailable_software' })).toBe(
        '[frames] gpu feature status: 2d_canvas unavailable_software, gpu_compositing disabled_software, rasterization enabled',
      )
      expect(gpuStatusLine({})).toBe('[frames] gpu feature status: not known')
    })

    describe('the watch in main', () => {
      // Playwright sends the function to main as its source text, with main's electron module first.
      const asSent = <F extends (...args: never[]) => unknown>(fn: F): F => new Function(`return (${fn.toString()})`)() as F

      afterEach(() => {
        vi.useRealTimers()
        delete (globalThis as { __worfyCpu?: unknown }).__worfyCpu
      })

      /** main's electron module as the watch sees it: app.getAppMetrics, each process a little busier every call. */
      function fakeElectron() {
        let calls = 0
        const app = {
          getAppMetrics: () => {
            calls += 1
            return [
              { pid: 1, type: 'Browser', cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 0, cumulativeCPUUsage: calls } },
              { pid: 3, type: 'GPU', cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 0, cumulativeCPUUsage: calls * 2 } },
              { pid: 7, type: 'Utility', cpu: { percentCPUUsage: 0, idleWakeupsPerSecond: 0 } },
            ]
          },
          getGPUFeatureStatus: () => ({ gpu_compositing: 'enabled', rasterization: 'enabled' }),
        }
        return { electron: { app }, calls: () => calls }
      }

      it(`samples the CPU of every process at once and every ${CPU_SAMPLE_MS} ms until it is read; then stops and adds the GPU feature status`, () => {
        vi.useFakeTimers()
        const { electron, calls } = fakeElectron()
        const before = performance.timeOrigin + performance.now()
        asSent(watchCpuInMain)(electron, CPU_SAMPLE_MS)
        vi.advanceTimersByTime(CPU_SAMPLE_MS * 2 + 50)
        const { samples, gpu } = asSent(cpuInMain)(electron)
        expect(samples.map((each) => each.processes)).toEqual([1, 2, 3].map((n) => [{ pid: 1, type: 'Browser', seconds: n }, { pid: 3, type: 'GPU', seconds: n * 2 }]))
        for (const each of samples) expect(each.at).toBeGreaterThanOrEqual(before)
        // The whole machine's CPU, read from the same moment: the time of every core since the machine started.
        for (const { machine } of samples) {
          expect(machine!.cores).toBe(cpus().length)
          expect(machine!.busyMs).toBeGreaterThan(0)
          expect(machine!.totalMs).toBeGreaterThan(machine!.busyMs)
        }
        expect(gpu).toEqual({ gpu_compositing: 'enabled', rasterization: 'enabled' })
        vi.advanceTimersByTime(CPU_SAMPLE_MS * 5)
        expect(calls()).toBe(3)
      })

      // worfy-polish ticket 285: without the kernel's time a machine busy with it read as an idle one.
      it("counts a core's user, nice, kernel and interrupt time as busy, and its idle time in the total only", () => {
        const core = (times: ReturnType<typeof cpus>[number]['times']) => ({ model: 'fake', speed: 0, times })
        const read = vi.spyOn(process.getBuiltinModule('node:os'), 'cpus').mockReturnValue([
          core({ user: 1, nice: 20, sys: 300, irq: 4_000, idle: 50_000 }),
          core({ user: 2, nice: 30, sys: 400, irq: 5_000, idle: 60_000 }),
        ])
        try {
          const { electron } = fakeElectron()
          asSent(watchCpuInMain)(electron, CPU_SAMPLE_MS)
          expect(asSent(cpuInMain)(electron).samples.map((each) => each.machine)).toEqual([{ busyMs: 4_321 + 5_432, totalMs: 54_321 + 65_432, cores: 2 }])
        } finally {
          read.mockRestore()
        }
      })

      it('a main never watched has no samples', () => {
        const { electron } = fakeElectron()
        expect(asSent(cpuInMain)(electron).samples).toEqual([])
      })
    })
  })

  describe("what the renderer's JavaScript thread ran in it (the window's CPU profile)", () => {
    const BUNDLE = 'file:///app/out/renderer/assets/index-abc.js'
    const frameAt = (functionName: string, url: string, columnNumber: number) => ({ functionName, url, lineNumber: 0, columnNumber, scriptId: '1' })
    // root → (idle), (garbage collector), (program), Electron's IPC dispatch → acceptAgentEvent → commitRoot → buildEpicNodes; root → tick
    const profile: CpuProfile = {
      nodes: [
        { id: 1, callFrame: frameAt('(root)', '', -1), children: [2, 3, 4, 5, 9] },
        { id: 2, callFrame: frameAt('(idle)', '', -1) },
        { id: 3, callFrame: frameAt('(garbage collector)', '', -1) },
        { id: 4, callFrame: frameAt('(program)', '', -1) },
        { id: 5, callFrame: frameAt('', 'node:electron/js2c/renderer_init', 10), children: [6] },
        { id: 6, callFrame: frameAt('acceptAgentEvent', BUNDLE, 0), children: [7] },
        { id: 7, callFrame: frameAt('commitRoot', BUNDLE, 50), children: [8] },
        { id: 8, callFrame: frameAt('buildEpicNodes', BUNDLE, 100) },
        { id: 9, callFrame: frameAt('', BUNDLE, 150) },
      ],
      startTime: 1_000_000,
      endTime: 1_560_000,
      // Epoch: the profile starts 100 ms before the frame; the samples are at -50 (out), 10, 60, 110, 160, 210, 260, 360 and 460 (out).
      samples: [2, 8, 8, 7, 3, 4, 9, 2, 8],
      timeDeltas: [50_000, 60_000, 50_000, 50_000, 50_000, 50_000, 50_000, 100_000, 100_000],
    }
    const js = { profile, startAt: AT - 100, ownCode: rendererCode }
    const jsOf = (seen: Parameters<typeof slowFrameLines>[1]['js']): string => slowFrameLines([frame], { events: [], longFrames: [], mainBlocks: [], ...(seen === undefined ? {} : { js: seen }) })[0]!

    it('samples the renderer every millisecond: a frame over the budget has about 200 samples', () => {
      expect(PROFILE_SAMPLE_US).toBe(1000)
    })

    it('only a retry records the profile: the first attempt is measured clean, as the empty Canvas is', () => {
      expect(profilesAttempt(0)).toBe(false)
      expect(profilesAttempt(1)).toBe(true)
      expect(profilesAttempt(2)).toBe(true)
    })

    it('counts each sample in the frame for the time until the next one, by the function it was in, and by the entry of worfy’s code its stack began in', () => {
      expect(jsOf(js)).toMatch(
        /; js over 450 ms sampled: \(anonymous\) index-abc\.js:1:151 100 ms, \(idle\) 100 ms, buildEpicNodes index-abc\.js:1:101 100 ms, \(garbage collector\) 50 ms, \(program\) 50 ms, other 50 ms; entries of worfy's code: acceptAgentEvent index-abc\.js:1:1 150 ms, \(anonymous\) index-abc\.js:1:151 100 ms; React renders: none; React effects: none$/,
      )
    })

    it('names the React component whose render or effect a sample was in: the frame right above React’s call of it, with what it calls', () => {
      // root → React's microtask → renderWithHooks → TicketNode → cardHeight; → renderWithHooks → EpicFrame;
      // → commitHookEffectListMount → (anonymous effect) → bind; → commitHookEffectListUnmount → cleanup; root → acceptAgentEvent → renderWithHooks → Inner
      const react: CpuProfile = {
        nodes: [
          { id: 1, callFrame: frameAt('(root)', '', -1), children: [2, 20] },
          { id: 2, callFrame: frameAt('', BUNDLE, 10), children: [3, 6, 8, 11] },
          { id: 3, callFrame: frameAt('renderWithHooks', BUNDLE, 20), children: [4] },
          { id: 4, callFrame: frameAt('TicketNode', BUNDLE, 30), children: [5] },
          { id: 5, callFrame: frameAt('cardHeight', BUNDLE, 40) },
          { id: 6, callFrame: frameAt('renderWithHooksAgain', BUNDLE, 20), children: [7] },
          { id: 7, callFrame: frameAt('EpicFrame', BUNDLE, 50) },
          { id: 8, callFrame: frameAt('commitHookEffectListMount', BUNDLE, 60), children: [9] },
          { id: 9, callFrame: frameAt('', BUNDLE, 70), children: [10] },
          { id: 10, callFrame: frameAt('bind', BUNDLE, 80) },
          { id: 11, callFrame: frameAt('commitHookEffectListUnmount', BUNDLE, 60), children: [12] },
          { id: 12, callFrame: frameAt('cleanup', BUNDLE, 110) },
          // A component rendered inside another's render (a nested root): the innermost one is named.
          { id: 20, callFrame: frameAt('acceptAgentEvent', BUNDLE, 0), children: [21] },
          { id: 21, callFrame: frameAt('renderWithHooks', BUNDLE, 20), children: [22] },
          { id: 22, callFrame: frameAt('Outer', BUNDLE, 90), children: [23] },
          { id: 23, callFrame: frameAt('renderWithHooks', BUNDLE, 20), children: [24] },
          { id: 24, callFrame: frameAt('Inner', BUNDLE, 100) },
        ],
        startTime: 1_000_000,
        endTime: 1_560_000,
        // Samples at 10, 60, 110, 160, 210, 260, 310 and 360 ms of the frame, 50 ms each.
        samples: [5, 4, 7, 10, 9, 24, 12, 2],
        timeDeltas: [110_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000, 50_000],
      }
      expect(jsOf({ ...js, profile: react })).toMatch(
        /; React renders: TicketNode index-abc\.js:1:31 100 ms, EpicFrame index-abc\.js:1:51 50 ms, Inner index-abc\.js:1:101 50 ms; React effects: \(anonymous\) index-abc\.js:1:71 100 ms, cleanup index-abc\.js:1:111 50 ms$/,
      )
    })

    it('reads the profile’s clock on the epoch by its start: the same samples a frame later are out of it', () => {
      expect(jsOf({ ...js, startAt: AT - 600 })).toMatch(/; js: no sample$/)
      expect(jsOf({ ...js, profile: { ...profile, samples: [], timeDeltas: [] } })).toMatch(/; js: no sample$/)
      expect(jsOf(undefined)).not.toContain('js')
    })

    it('an entry is the outermost frame of worfy’s code, so a frame of other code above it does not hide it', () => {
      expect(jsOf({ ...js, ownCode: (url) => url.startsWith('node:') })).toMatch(/entries of worfy's code: \(anonymous\) renderer_init:1:11 150 ms; React renders/)
      expect(jsOf({ ...js, ownCode: () => false })).toMatch(/entries of worfy's code: none; React renders/)
    })

    it('tells a function of the minified bundle by the code it starts with', () => {
      const line = ['function acceptAgentEvent(e){update(e)}', 'function commitRoot(r){flush(r)}', 'function buildEpicNodes(p){return   lay(p)}', 'function(t){draw(t)}'].map((code) => code.padEnd(50)).join('')
      const read = vi.fn((url: string) => (url === BUNDLE ? `${line}\r\nsecond line` : null))
      const line0 = jsOf({ ...js, source: sourceReader(read) })
      expect(line0).toContain('buildEpicNodes index-abc.js:1:101 «function buildEpicNodes(p){return lay(p)} function(t){draw(t)} »')
      // The bundle is read once for all its functions.
      expect(read.mock.calls.map(([url]) => url)).toEqual([BUNDLE])
    })

    it('the code of a place: SOURCE_CHARS of it, white space made one, none past the line or for a file not read', () => {
      const source = sourceReader((url) => (url === 'a' ? `x\r\n  function  f(){${'y'.repeat(200)}}` : null))
      // 80 characters from column 2: `function  f(){` (14) and 66 of the y's; the two spaces then read as one.
      expect(source('a', 1, 2)).toBe(`function f(){${'y'.repeat(SOURCE_CHARS - 14)}`)
      expect(source('a', 0, 1)).toBeNull()
      expect(source('a', 5, 0)).toBeNull()
      expect(source('b', 0, 0)).toBeNull()
      expect(rendererCode(BUNDLE)).toBe(true)
      expect(rendererCode('file:///app/out/preload/index.js')).toBe(false)
    })
  })

  describe('the watch in the window', () => {
    type Listener = (payload: unknown) => void
    /** A window as the watch sees it: the bridge, and a PerformanceObserver that knows long animation frames or not. */
    function fakeWindow(longFrames: boolean) {
      const listeners = new Map<number, { channel: string; listener: Listener }>()
      let callback: ((list: { getEntries(): unknown[] }) => void) | undefined
      /** The types `observe` was called with: Chromium delivers an entry only of a type observed, and only after. */
      const observed: unknown[] = []
      /** Entries the browser holds and has not delivered yet: takeRecords() hands them over. */
      const held: unknown[] = []
      let disconnected = false
      const Observer = Object.assign(
        function (this: unknown, take: (list: { getEntries(): unknown[] }) => void) {
          callback = take
          return {
            observe: (options: unknown) => observed.push(options),
            takeRecords: () => (disconnected ? [] : held.splice(0)),
            disconnect: () => (disconnected = true),
          }
        } as unknown as new (callback: unknown) => unknown,
        { supportedEntryTypes: longFrames ? ['longtask', 'long-animation-frame'] : ['longtask'] },
      )
      const watching = (): boolean => !disconnected && observed.some((options) => (options as { type?: unknown }).type === 'long-animation-frame')
      let next = 1
      vi.stubGlobal('worfy', {
        on: (channel: string, listener: Listener) => (listeners.set(next, { channel, listener }), next++),
        off: (id: number) => listeners.delete(id),
      })
      vi.stubGlobal('PerformanceObserver', Observer)
      return {
        emit: (channel: string, payload: unknown) => [...listeners.values()].filter((each) => each.channel === channel).forEach((each) => each.listener(payload)),
        /** Delivers `entries` to the observer, as Chromium does: only while it observes long animation frames. */
        entries: (entries: unknown[]) => {
          if (watching()) callback?.({ getEntries: () => entries })
        },
        /** Entries made but not delivered yet, as the last ones are when the watch stops. */
        hold: (entries: unknown[]) => {
          if (watching()) held.push(...entries)
        },
        observed: () => observed,
        listening: () => listeners.size,
        disconnected: () => disconnected,
      }
    }
    // Playwright sends a function to the window as its source text: one that leans on anything outside itself breaks there.
    const asSent = <F extends (...args: never[]) => unknown>(fn: F): F => new Function(`return (${fn.toString()})`)() as F

    afterEach(() => {
      vi.unstubAllGlobals()
      delete (globalThis as { __worfyWatch?: unknown }).__worfyWatch
    })

    it('notes each agent event with its time and type, and takes no other channel in the window, until it is stopped', () => {
      const window = fakeWindow(true)
      asSent(watchInWindow)()
      // One listener: each listener of a channel gets its own copy of the payload on the renderer's thread.
      expect(window.listening()).toBe(1)
      const before = performance.timeOrigin + performance.now()
      window.emit('agent.event', { sessionId: 's', event: { type: 'delta', text: 'a' } })
      window.emit('claudeHome.subagentsPushed', { version: 2 })
      window.emit('agent.event', null)
      const seen = asSent(seenInWindow)()
      expect(seen.events.map((event) => event.name)).toEqual(['agent.event:delta', 'agent.event'])
      for (const event of seen.events) expect(event.at).toBeGreaterThanOrEqual(before)
      expect(window.listening()).toBe(0)
      expect(window.disconnected()).toBe(true)
    })

    it('observes the long animation frames, and nothing where the window has no such entries', () => {
      const window = fakeWindow(true)
      asSent(watchInWindow)()
      expect(window.observed()).toEqual([{ type: 'long-animation-frame' }])
      const without = fakeWindow(false)
      asSent(watchInWindow)()
      expect(without.observed()).toEqual([])
    })

    it('takes the entries not delivered yet when it stops: the last long frame of the run is among them', () => {
      const window = fakeWindow(true)
      asSent(watchInWindow)()
      window.entries([{ startTime: 1_000, duration: 120 }])
      window.hold([{ startTime: 5_000, duration: 300 }])
      const { longFrames } = asSent(seenInWindow)()
      expect(longFrames?.map((frame) => frame.ms)).toEqual([120, 300])
    })

    it('notes the long animation frames with epoch times, their render and their scripts', () => {
      const window = fakeWindow(true)
      asSent(watchInWindow)()
      window.entries([
        {
          startTime: 1_000,
          duration: 400,
          blockingDuration: 350,
          renderStart: 1_300,
          styleAndLayoutStart: 1_350,
          scripts: [
            { invoker: 'IPCRenderer.on', invokerType: 'event-listener', sourceURL: 'file:///app/out/renderer/assets/index-abc.js', sourceFunctionName: 'take', sourceCharPosition: 1234, duration: 250 },
            { invokerType: 'resolve-promise', sourceURL: '', duration: 20 },
          ],
        },
        { startTime: 2_000, duration: 60 },
      ])
      const { longFrames } = asSent(seenInWindow)()
      expect(longFrames).toEqual([
        {
          startAt: performance.timeOrigin + 1_000,
          ms: 400,
          blockingMs: 350,
          renderMs: 100,
          styleAndLayoutMs: 50,
          scripts: [
            { invoker: 'IPCRenderer.on', type: 'event-listener', source: 'index-abc.js:1234 take', ms: 250 },
            { invoker: '', type: 'resolve-promise', source: '', ms: 20 },
          ],
        },
        { startAt: performance.timeOrigin + 2_000, ms: 60, blockingMs: 0, renderMs: 0, styleAndLayoutMs: 0, scripts: [] },
      ])
    })

    it('a window without long animation frames says they were not measured; one never watched saw nothing', () => {
      expect(asSent(seenInWindow)()).toEqual({ events: [], longFrames: null })
      fakeWindow(false)
      asSent(watchInWindow)()
      expect(asSent(seenInWindow)().longFrames).toBeNull()
    })
  })

  describe('the watch in main', () => {
    // Playwright sends the function to main as its source text, as to the window.
    const asSent = <F extends (...args: never[]) => unknown>(fn: F): F => new Function(`return (${fn.toString()})`)() as F

    afterEach(() => {
      delete (globalThis as { __worfySent?: unknown }).__worfySent
    })

    /** A window of main as the watch sees it: its webContents, whose send the app calls for every event. */
    function fakeBrowserWindow() {
      const delivered: string[] = []
      const webContents = {
        send(channel: string, ...args: unknown[]): void {
          void args
          delivered.push(channel)
        },
      }
      return { window: { webContents }, delivered }
    }

    it('notes each event main sends the window, by its channel and time, except agent.event, which the window notes; the events still go', () => {
      const { window, delivered } = fakeBrowserWindow()
      asSent(watchSentInMain)(window)
      const before = performance.timeOrigin + performance.now()
      window.webContents.send('worfy:claudeHome.subagentsPushed', { version: 3 })
      window.webContents.send('worfy:agent.event', { event: { type: 'delta' } })
      window.webContents.send('worfy:checks.pushed', {})
      expect(delivered).toEqual(['worfy:claudeHome.subagentsPushed', 'worfy:agent.event', 'worfy:checks.pushed'])
      const sent = asSent(sentInMain)(window)
      expect(sent.map((event) => event.name)).toEqual(['claudeHome.subagentsPushed (sent)', 'checks.pushed (sent)'])
      for (const event of sent) expect(event.at).toBeGreaterThanOrEqual(before)
    })

    it('gives the window its own send back when it stops; a window never watched sent nothing', () => {
      const { window, delivered } = fakeBrowserWindow()
      const own = window.webContents.send
      expect(asSent(sentInMain)(window)).toEqual([])
      asSent(watchSentInMain)(window)
      asSent(sentInMain)(window)
      expect(window.webContents.send).toBe(own)
      window.webContents.send('worfy:checks.pushed', {})
      expect(delivered).toEqual(['worfy:checks.pushed'])
    })
  })
})

describe('the wheel of the library part goes over the window’s DevTools session (worfy-polish ticket 225, round 3)', () => {
  type Sent = { method: string; params?: Record<string, unknown> }

  /** A list that scrolls `end` px, behind a fake DevTools session: a wheel event moves it by its delta, within its ends. */
  function fakeList(end: number, moves = true) {
    const sent: Sent[] = []
    let top = 0
    const send = (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      sent.push({ method, ...(params === undefined ? {} : { params }) })
      if (method === 'Input.dispatchMouseEvent' && moves) top = Math.min(end, Math.max(0, top + Number(params?.deltaY)))
      if (method === 'Runtime.evaluate') {
        const expression = String(params?.expression)
        if (expression.includes('getBoundingClientRect')) return Promise.resolve({ result: { value: { x: 500, y: 400 } } })
        if (expression.includes('scrollTop')) return Promise.resolve({ result: { value: { top, end } } })
      }
      return Promise.resolve({})
    }
    return { send, sent, top: () => top }
  }
  const waited: number[] = []
  const wait = (ms: number): Promise<void> => {
    waited.push(ms)
    return Promise.resolve()
  }

  it('wheels the list to its end and back at a steady pace, with mouseWheel events at its middle and nothing but the DevTools session', async () => {
    const list = fakeList(1000)
    waited.length = 0
    const steps = await wheelToEnds(list.send, '.w-library__body', { stepPx: 150, everyMs: 50, maxSteps: 100 }, wait)
    expect(steps).toEqual({ down: 7, up: 7 })
    expect(list.top()).toBe(0)
    expect(new Set(list.sent.map(({ method }) => method))).toEqual(new Set(['Runtime.evaluate', 'Input.dispatchMouseEvent']))
    const wheels = list.sent.filter(({ method }) => method === 'Input.dispatchMouseEvent').map(({ params }) => params)
    expect(wheels).toHaveLength(14)
    expect(wheels.every((params) => params?.type === 'mouseWheel' && params.x === 500 && params.y === 400 && params.deltaX === 0)).toBe(true)
    expect(wheels.map((params) => params?.deltaY)).toEqual([...Array.from({ length: 7 }, () => 150), ...Array.from({ length: 7 }, () => -150)])
    expect(waited).toEqual(Array.from({ length: 14 }, () => 50))
    // The list is found by its selector in the window.
    expect(list.sent.filter(({ method }) => method === 'Runtime.evaluate').every(({ params }) => String(params?.expression).includes('".w-library__body"'))).toBe(true)
  })

  it('a list that does not move under the wheel fails after maxSteps, not forever', async () => {
    const list = fakeList(1000, false)
    await expect(wheelToEnds(list.send, '.w-library__body', { stepPx: 150, everyMs: 50, maxSteps: 5 }, wait)).rejects.toThrow(/stopped at 0 of 1000 px/u)
  })

  it('wheels a given number of steps, down for a positive delta', async () => {
    const list = fakeList(5000)
    waited.length = 0
    await wheelBy(list.send, '.w-library__body', { steps: 6, deltaY: 150, everyMs: 50 }, wait)
    expect(list.top()).toBe(900)
    await wheelBy(list.send, '.w-library__body', { steps: 6, deltaY: -150, everyMs: 50 }, wait)
    expect(list.top()).toBe(0)
    expect(new Set(list.sent.map(({ method }) => method))).toEqual(new Set(['Runtime.evaluate', 'Input.dispatchMouseEvent']))
    expect(waited).toHaveLength(12)
  })
})

describe('the Results of the library part (worfy-polish ticket 225)', () => {
  it('a noise PNG is a PNG of that size whose rows are stored, not compressed', () => {
    const png = noisePng(40, 30, 7)
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR')
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([40, 30, 8, 2])
    const dataAt = 8 + 25
    expect(png.subarray(dataAt + 4, dataAt + 8).toString('latin1')).toBe('IDAT')
    const rows = inflateSync(png.subarray(dataAt + 8, dataAt + 8 + png.readUInt32BE(dataAt)))
    expect(rows.length).toBe((40 * 3 + 1) * 30)
    expect(Array.from({ length: 30 }, (_, row) => rows[row * (40 * 3 + 1)])).toEqual(Array.from({ length: 30 }, () => 0))
    expect(png.length).toBeGreaterThan(rows.length)
    expect(noisePng(40, 30, 7)).toEqual(png)
    expect(noisePng(40, 30, 8)).not.toEqual(png)
  })

  it('the pictures are 4 to 8 MB, under the limit of the Evidence store', () => {
    const sizes = Array.from({ length: LIBRARY_RESULTS.pictures }, (_, index) => noisePng(LIBRARY_RESULTS.width, libraryPictureHeight(index), index + 1).length)
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(4 * 1024 * 1024)
    expect(Math.max(...sizes)).toBeLessThan(EVIDENCE_FILE_LIMIT_BYTES)
    expect(new Set(sizes).size).toBe(LIBRARY_RESULTS.pictures)
  })

  it('a screenshot or a clip on each Ticket but the one left out, each line read back as a Result of its file', () => {
    const tickets = Array.from({ length: 400 }, (_, n) => ({ epic: `epic-${String((n % 10) + 1).padStart(2, '0')}`, num: Math.floor(n / 10) + 1, slug: `generated-ticket-${Math.floor(n / 10) + 1}` }))
    const evidence = libraryEvidence(tickets, { epic: 'epic-01', num: 1 })
    expect(evidence.filter((each) => each.kind === 'screenshot')).toHaveLength(LIBRARY_RESULTS.screenshots)
    expect(evidence.filter((each) => each.kind === 'clip')).toHaveLength(LIBRARY_RESULTS.clips)
    expect(evidence.some((each) => each.epic === 'epic-01' && each.num === 1)).toBe(false)
    expect(new Set(evidence.map((each) => `${each.epic}/${each.num}`)).size).toBe(evidence.length)
    expect(new Set(evidence.map((each) => each.picture))).toEqual(new Set(Array.from({ length: LIBRARY_RESULTS.pictures }, (_, index) => index)))
    for (const each of [evidence[0]!, evidence.at(-1)!]) {
      const lines = evidenceItems(`# ${each.num}\n\nStatus: done\n${librarySection(each)}`).flatMap((item) => item.evidence)
      expect(lines.map((line) => evidenceResultOf(each.epic, line))).toEqual([{ kind: each.kind, path: `${each.epic}/evidence/${each.file}` }])
    }
    expect(() => libraryEvidence(tickets.slice(0, 100), { epic: 'epic-01', num: 1 })).toThrow(/100 Tickets|99 Tickets/u)
  })
})

describe('the measure goes over the window’s DevTools session, out of reach of the trace’s DOM snapshots (review of PR #2740)', () => {
  // Playwright's trace takes a DOM snapshot around window.evaluate and waitForFunction, not around a CDP command. The
  // retry of push run 47646074824 failed on the snapshot after waitForFunction(done), inside the measured window.
  const DONE = 'globalThis.__done === true'
  type Sent = { method: string; params?: Record<string, unknown> }

  /** A window behind a fake DevTools session: the frame recorder runs in this process, `paint` plays an animation frame. */
  function fakeWindow(answers: { done?: boolean[] } = {}) {
    const sent: Sent[] = []
    const done = [...(answers.done ?? [true])]
    let frame: ((now: number) => void) | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
      frame = callback
      return 1
    })
    const send = (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      sent.push({ method, ...(params === undefined ? {} : { params }) })
      const expression = params?.expression
      if (expression === callIn(startFramesInWindow, SLOW_FRAME_MS)) return Promise.resolve({ result: { value: startFramesInWindow(SLOW_FRAME_MS) } })
      if (expression === callIn(stopFramesInWindow)) return Promise.resolve({ result: { value: stopFramesInWindow() } })
      if (expression === DONE) return Promise.resolve({ result: { value: done.shift() ?? true } })
      return Promise.resolve({})
    }
    const paint = (now: number): void => {
      const next = frame
      frame = undefined
      next?.(now)
    }
    return { send, sent, paint, requested: () => frame !== undefined }
  }

  afterEach(() => {
    vi.unstubAllGlobals()
    delete (globalThis as { __worfyFrames?: unknown }).__worfyFrames
  })

  it('starts, waits and stops only with Runtime.evaluate of the DevTools session, and takes the frames in between', async () => {
    const window = fakeWindow({ done: [false, true] })
    const inWindow = cdpEvaluate(window.send)
    const taken = await recordFramesIn(inWindow, SLOW_FRAME_MS, async () => {
      window.paint(1000)
      window.paint(1016)
      window.paint(1140)
      await waitInWindow(inWindow, DONE, { pollMs: 0, timeoutMs: 1000 })
    })
    expect(window.sent.map(({ method }) => method)).toEqual(['Runtime.evaluate', 'Runtime.evaluate', 'Runtime.evaluate', 'Runtime.evaluate'])
    expect(window.sent.map(({ params }) => params?.expression)).toEqual([callIn(startFramesInWindow, SLOW_FRAME_MS), DONE, DONE, callIn(stopFramesInWindow)])
    expect(taken.intervals).toEqual([16, 124])
    const origin = performance.timeOrigin
    expect(taken.slow).toEqual([{ startAt: origin + 1016, endAt: origin + 1140, ms: 124 }])
    // Stopped: a frame after the stop is not taken, and no next one is asked for.
    window.paint(1300)
    expect(window.requested()).toBe(false)
  })

  it('stops the recorder when the wait fails, and the failure goes on', async () => {
    const window = fakeWindow({ done: [false] })
    const inWindow = cdpEvaluate(window.send)
    await expect(recordFramesIn(inWindow, SLOW_FRAME_MS, () => waitInWindow(inWindow, DONE, { pollMs: 0, timeoutMs: 0 }))).rejects.toThrow(/did not reach `globalThis.__done === true` in 0 ms/)
    expect(window.sent.at(-1)?.params?.expression).toBe(callIn(stopFramesInWindow))
  })

  it('a Runtime.evaluate answers the value, and an exception in the window rejects', async () => {
    const sent: Sent[] = []
    const send = (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      sent.push({ method, ...(params === undefined ? {} : { params }) })
      return Promise.resolve(params?.expression === 'boom' ? { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom' } } } : { result: { value: 42 } })
    }
    await expect(cdpEvaluate(send)<number>('6 * 7')).resolves.toBe(42)
    expect(sent[0]).toEqual({ method: 'Runtime.evaluate', params: { expression: '6 * 7', returnByValue: true, awaitPromise: true } })
    await expect(cdpEvaluate(send)('boom')).rejects.toThrow('in the window: Error: boom')
  })

  it('puts the profile’s start between the window’s times read right before and right after Profiler.start, on the same session', async () => {
    const sent: string[] = []
    const times = [5000, 5006]
    const send = (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      sent.push(params?.expression === undefined ? method : `${method} ${String(params.expression)}`)
      return Promise.resolve(method === 'Runtime.evaluate' ? { result: { value: times.shift() } } : {})
    }
    await expect(startProfileAt(send)).resolves.toEqual({ startAt: 5003, withinMs: 3 })
    expect(sent).toEqual([`Runtime.evaluate ${EPOCH_NOW}`, 'Profiler.start', `Runtime.evaluate ${EPOCH_NOW}`])
  })
})

describe('what the library part allocates (worfy-polish ticket 229)', () => {
  const node = (functionName: string, url: string, lineNumber: number, selfSize: number, children: HeapNode[] = []): HeapNode => ({ callFrame: { functionName, url, lineNumber }, selfSize, children })
  const MB = 1024 * 1024
  const head = node('(root)', '', -1, 0, [
    node('render', 'file:///app/out/renderer/assets/index-abc.js?x=1', 99, 3 * MB, [node('useNear', 'file:///app/out/renderer/assets/index-abc.js', 9, 1 * MB)]),
    node('render', 'file:///app/out/renderer/assets/index-abc.js', 99, 2 * MB),
    node('', '', -1, 0.5 * MB),
  ])

  it('sums the bytes of one site over the tree and names it by function, file and line, the largest first', () => {
    expect(heapSites(head, 5)).toEqual([
      { site: 'render index-abc.js:100', bytes: 5 * MB },
      { site: 'useNear index-abc.js:10', bytes: 1 * MB },
      { site: '(anonymous)', bytes: 0.5 * MB },
    ])
    expect(heapSites(head, 1)).toEqual([{ site: 'render index-abc.js:100', bytes: 5 * MB }])
  })

  it('says all the bytes sampled, then the sites', () => {
    expect(heapLine('library', head, 2)).toBe('[frames] library heap: 6.5 MB sampled as allocated in the window; render index-abc.js:100 5.0 MB, useNear index-abc.js:10 1.0 MB')
    expect(heapLine('library', node('(root)', '', -1, 0))).toBe('[frames] library heap: 0.0 MB sampled as allocated in the window; no site')
  })

  it('says the free memory of the machine and the working set of each kind of process, summed', () => {
    const seen = { processes: [{ type: 'Tab', workingSetKb: 300 * 1024 }, { type: 'Browser', workingSetKb: 200 * 1024 }, { type: 'Tab', workingSetKb: 100 * 1024 }], system: { totalKb: 7 * 1024 * 1024, freeKb: 512 * 1024 } }
    expect(memoryLine('before library', seen)).toBe('[frames] memory before library: machine 512.0 MB free of 7168.0 MB; Browser 200.0 MB, Tab 400.0 MB')
  })

  it('adds main’s own JS memory, the swap in use and the memory pressure level, or says one is unknown', () => {
    const seen = { processes: [{ type: 'Browser', workingSetKb: 200 * 1024 }], system: { totalKb: 7 * 1024 * 1024, freeKb: 64 * 1024 }, mainJs: { heapUsed: 40 * MB, external: 120 * MB } }
    expect(memoryLine('after library', seen, { swap: { usedMb: 1234.5, totalMb: 2048 }, level: 'warning' })).toBe(
      '[frames] memory after library: machine 64.0 MB free of 7168.0 MB; Browser 200.0 MB; main JS heap 40.0 MB, outside the heap 120.0 MB; swap 1234.5 MB used of 2048.0 MB; pressure warning',
    )
    expect(memoryLine('after library', { ...seen, mainJs: undefined }, { swap: null, level: null })).toBe(
      '[frames] memory after library: machine 64.0 MB free of 7168.0 MB; Browser 200.0 MB; swap unknown; pressure unknown',
    )
  })

  it('reads the swap of vm.swapusage in K, M or G', () => {
    expect(parseSwapUsage('total = 2048.00M  used = 1234.50M  free = 813.50M  (encrypted)')).toEqual({ usedMb: 1234.5, totalMb: 2048 })
    expect(parseSwapUsage('total = 3.00G  used = 512.00K  free = 3.00G  (encrypted)')).toEqual({ usedMb: 0.5, totalMb: 3072 })
    expect(parseSwapUsage('total = 0.00M  used = 0.00M  free = 0.00M')).toEqual({ usedMb: 0, totalMb: 0 })
    expect(parseSwapUsage('no swap here')).toBeNull()
  })

  it('names the kernel’s memory pressure levels', () => {
    expect(pressureLevel('1\n')).toBe('normal')
    expect(pressureLevel('2')).toBe('warning')
    expect(pressureLevel('4')).toBe('critical')
    expect(pressureLevel('3')).toBe('level 3')
    expect(pressureLevel('')).toBeNull()
    expect(pressureLevel('busy')).toBeNull()
  })

  it('reads the pressure with sysctl on macOS only, and a value sysctl does not give is unknown', () => {
    const asked: string[] = []
    const sysctl = (name: string): string => {
      asked.push(name)
      if (name === 'vm.swapusage') return 'total = 1024.00M  used = 100.00M  free = 924.00M  (encrypted)\n'
      return '4\n'
    }
    expect(pressureOnMac('darwin', sysctl)).toEqual({ swap: { usedMb: 100, totalMb: 1024 }, level: 'critical' })
    expect(asked).toEqual(['vm.swapusage', 'kern.memorystatus_vm_pressure_level'])
    expect(pressureOnMac('linux', sysctl)).toBeNull()
    expect(
      pressureOnMac('darwin', () => {
        throw new Error('sysctl: unknown oid')
      }),
    ).toEqual({ swap: null, level: null })
  })
})
