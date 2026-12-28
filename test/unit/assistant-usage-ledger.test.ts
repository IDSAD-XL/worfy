// The usage ledger of the Assistant (src/main/assistant/budget/ledger.ts, summaries in
// src/shared/assistant/budget.ts): the tokens of every call — the Assistant's Sessions and the
// checks of sources — for the day and the week, by source, by wake and for the conversation, and
// the estimate of the Assistant's share of the Limits windows.
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LimitWindowState, LimitsState } from '../../src/shared/agent/limits'
import { USAGE_KEEP_WAKES, withLedgerShare, type UsageCallInput } from '../../src/shared/assistant/budget'
import { DAILY_WAKE_LIMIT_BOUNDS } from '../../src/shared/assistant/settings'
import { removeTestTree } from '../remove'
import { AssistantUsageLedger, USAGE_FILE } from '../../src/main/assistant/budget/ledger'

// 12:00 in Kyiv (UTC+2 in November).
const NOW = Date.UTC(2026, 10, 25, 10, 0)
const HOUR = 60 * 60_000
const DAY = 24 * HOUR

let zone: string | undefined
beforeAll(() => {
  zone = process.env.TZ
  process.env.TZ = 'Europe/Kyiv'
})
afterAll(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worfy-assistant-usage-'))
})
afterEach(() => {
  removeTestTree(dir)
})

/** A call with `input` input tokens, a tenth of them as output, and a cost of input / 1000 USD. */
function call(over: Partial<UsageCallInput> & Pick<UsageCallInput, 'kind'>, input: number): UsageCallInput {
  return {
    source: null,
    wakeId: null,
    model: null,
    usage: { inputTokens: input, outputTokens: input / 10, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 },
    costUsd: input / 1000,
    ...over,
  }
}

function files(root: string): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
}

describe('the token summary', () => {
  it('sums the day and the week, by source, by wake and for the conversation', () => {
    let clock = NOW - 10 * DAY
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    // Ten days ago: outside the week, and dropped from the file on the next write.
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 9000))
    // Five days ago and yesterday 23:30 in Kyiv: in the week, not in the day.
    clock = NOW - 5 * DAY
    ledger.noteCall(call({ kind: 'source-check', source: 'jira' }, 500))
    clock = Date.UTC(2026, 10, 24, 21, 30)
    ledger.noteWake('w0', false)
    ledger.noteCall(call({ kind: 'wake', wakeId: 'w0' }, 700))
    // Today.
    clock = NOW - 2 * HOUR
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 100))
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 200))
    ledger.noteCall(call({ kind: 'source-check', source: 'jira' }, 300))
    ledger.noteWake('w1', true)
    ledger.noteCall(call({ kind: 'wake', wakeId: 'w1' }, 1000))
    ledger.noteCall(call({ kind: 'wake', wakeId: 'w1' }, 2000))
    clock = NOW
    ledger.noteCall(call({ kind: 'conversation', model: 'claude-opus-5-5' }, 4000))

    const { day, week } = ledger.summary()

    expect(day.from).toBe(Date.UTC(2026, 10, 24, 22, 0))
    expect(day.total).toMatchObject({ calls: 6, inputTokens: 7600, outputTokens: 760, tokens: 8360 })
    expect(day.total.costUsd).toBeCloseTo(7.6)
    expect(day.sources).toEqual({
      slack: { calls: 2, inputTokens: 300, outputTokens: 30, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, tokens: 330, costUsd: expect.closeTo(0.3) },
      jira: { calls: 1, inputTokens: 300, outputTokens: 30, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, tokens: 330, costUsd: expect.closeTo(0.3) },
    })
    expect(day.wakes.count).toBe(1)
    expect(day.wakes.total).toMatchObject({ calls: 2, inputTokens: 3000 })
    expect(day.wakes.byWake).toEqual([{ id: 'w1', at: NOW - 2 * HOUR, urgent: true, total: expect.objectContaining({ calls: 2, tokens: 3300 }) }])
    expect(day.conversation).toMatchObject({ calls: 1, inputTokens: 4000, tokens: 4400 })

    // The week: today and the six local days before it.
    expect(week.from).toBe(Date.UTC(2026, 10, 18, 22, 0))
    expect(week.total).toMatchObject({ calls: 8, inputTokens: 8800 })
    expect(week.sources.jira).toMatchObject({ calls: 2, inputTokens: 800 })
    expect(week.sources.slack).toMatchObject({ calls: 2, inputTokens: 300 })
    expect(week.wakes.count).toBe(2)
    expect(week.wakes.byWake.map((wake) => wake.id)).toEqual(['w0', 'w1'])
  })

  it('counts the requests for the text of Summary by themselves, never as a wake, and their number of the day (worfy-polish 370)', () => {
    let clock = Date.UTC(2026, 10, 24, 21, 30)
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteCall(call({ kind: 'summary' }, 400))
    clock = NOW
    ledger.noteCall(call({ kind: 'summary' }, 100))
    ledger.noteCall(call({ kind: 'summary' }, 200))
    const { day, week } = ledger.summary()
    expect(day.summary).toMatchObject({ calls: 2, tokens: 330 })
    expect(week.summary).toMatchObject({ calls: 3, tokens: 770 })
    expect(day.total.tokens).toBe(330)
    expect(day.wakes).toMatchObject({ count: 0, total: { tokens: 0, calls: 0 } })
    expect(ledger.automaticWakesToday()).toBe(0)
    // Its own requests alone: a check, a wake or an answer of the Chat is none.
    ledger.noteCall(call({ kind: 'conversation' }, 100))
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 100))
    expect(ledger.summaryRequestsToday()).toBe(2)
  })

  it('keeps the calls in the data folder only, and a restart reads them back', () => {
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 100))
    ledger.noteOtherTurn(0.5)

    expect(files(dir)).toEqual([USAGE_FILE])
    const restarted = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    expect(restarted.summary().day.sources.slack).toMatchObject({ calls: 1, inputTokens: 100 })
  })

  it('drops what is older than the week from the file, but for what the highest daily limit counts', () => {
    let clock = NOW - 10 * DAY
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteWake('oldest', false)
    for (let n = 1; n < USAGE_KEEP_WAKES; n += 1) ledger.noteWake(`w${n}`, false)
    ledger.noteWake('old', false)
    ledger.noteCall(call({ kind: 'wake', wakeId: 'old' }, 100))
    ledger.noteOtherTurn(1)
    ledger.noteOtherTotal('old-conversation', 2)
    clock = NOW
    ledger.noteCall(call({ kind: 'conversation' }, 100))

    const stored = ledger.snapshot()
    expect(USAGE_KEEP_WAKES).toBe(DAILY_WAKE_LIMIT_BOUNDS.max)
    expect(stored.wakes).toHaveLength(USAGE_KEEP_WAKES)
    expect(stored.wakes.map((wake) => wake.id)).not.toContain('oldest')
    expect(stored.calls).toHaveLength(1)
    expect(stored.otherCost).toEqual({})
    expect(stored.otherTotals).toEqual({})
  })
})

describe('the share of the Limits windows, an estimate', () => {
  const resetsInTwoHours = (utilization: number | null): LimitWindowState => ({
    utilization,
    resetsAt: (NOW + 2 * HOUR) / 1000,
    status: 'allowed',
    receivedAt: NOW - 60_000,
    source: 'sdk',
  })
  const state = (windows: Record<string, LimitWindowState>): LimitsState => ({ windows })

  it('splits the window by the cost of the calls since the window began: the Assistant against every other turn worfy saw', () => {
    let clock = NOW - 4 * HOUR
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    // Before the 5-hour window began (it began 3 hours ago): only the 7-day window counts it.
    ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, 1000))
    ledger.noteOtherTurn(9)
    clock = NOW - HOUR
    ledger.noteCall(call({ kind: 'conversation' }, 1000))
    ledger.noteOtherTurn(3)
    clock = NOW

    const shares = ledger.limitsShare(state({ five_hour: resetsInTwoHours(0.6), seven_day: { ...resetsInTwoHours(0.2), resetsAt: (NOW + 3 * DAY) / 1000 } }))

    expect(shares).toEqual([
      { window: 'five_hour', estimate: true, method: 'cost-share', utilization: 0.6, share: expect.closeTo(0.6 * (1 / 4)), since: NOW - 3 * HOUR },
      { window: 'seven_day', estimate: true, method: 'cost-share', utilization: 0.2, share: expect.closeTo(0.2 * (2 / 14)), since: NOW - 4 * DAY },
    ])
  })

  it('gives the whole window as the upper bound when no other turn was noted, and nothing for an unknown window', () => {
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    ledger.noteCall(call({ kind: 'conversation' }, 1000))

    expect(ledger.limitsShare(state({ five_hour: resetsInTwoHours(0.4), seven_day: resetsInTwoHours(null) }))).toEqual([
      { window: 'five_hour', estimate: true, method: 'cost-share', utilization: 0.4, share: 0.4, since: NOW - 3 * HOUR },
    ])
  })

  it('gives a share of 0 when nothing was spent since the window began', () => {
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    expect(ledger.limitsShare(state({ five_hour: resetsInTwoHours(0.4) }))).toEqual([
      { window: 'five_hour', estimate: true, method: 'cost-share', utilization: 0.4, share: 0, since: NOW - 3 * HOUR },
    ])
  })

  it('counts the Assistant and the other turns from the same start: the hour the window began in', () => {
    // The window began at NOW - 2:30; its hour at NOW - 3:00. Both turns of NOW - 2:45 are in it.
    let clock = NOW - 2 * HOUR - 45 * 60_000
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteCall(call({ kind: 'conversation' }, 1000))
    ledger.noteOtherTurn(3)
    clock = NOW
    const window = { ...resetsInTwoHours(0.4), resetsAt: (NOW + 2 * HOUR + 30 * 60_000) / 1000 }
    expect(ledger.limitsShare(state({ five_hour: window }))).toEqual([
      { window: 'five_hour', estimate: true, method: 'cost-share', utilization: 0.4, share: expect.closeTo(0.4 * (1 / 4)), since: NOW - 2 * HOUR - 30 * 60_000 },
    ])
  })

  it('estimates the other 7-day windows of the SDK too, by the start of their name', () => {
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    ledger.noteCall(call({ kind: 'conversation' }, 1000))
    const opus = { ...resetsInTwoHours(0.3), resetsAt: (NOW + 3 * DAY) / 1000 }
    expect(ledger.limitsShare(state({ seven_day_opus: opus, overage: resetsInTwoHours(0.5) }))).toEqual([
      { window: 'seven_day_opus', estimate: true, method: 'cost-share', utilization: 0.3, share: 0.3, since: NOW - 4 * DAY },
    ])
  })
})

describe("the Assistant's share of the week by the Limits ledger (worfy-limits-ledger ticket 10, Q8 (a))", () => {
  const since = NOW - 4 * DAY
  const costShare = [
    { window: 'five_hour', estimate: true as const, method: 'cost-share' as const, utilization: 0.6, share: 0.15, since: NOW - 3 * HOUR },
    { window: 'seven_day', estimate: true as const, method: 'cost-share' as const, utilization: 0.2, share: 0.05, since },
  ]
  const at = (time: number, costUsd: number) => ({ at: time, kind: 'conversation' as const, source: null, wakeId: null, model: 'claude-sonnet-5', usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0 }, costUsd })
  // k = 0.2 of the week per 4 API dollars of every response on this Machine.
  const calibration = { estimate: true as const, utilization: 0.2, since, until: NOW - HOUR, weight: 4, k: 0.05, low: 0.04875, high: 0.05125 }

  it("takes the week's share from the ledger's k times the Assistant's calls in the window; the 5-hour window keeps cost-share", () => {
    // One call before the window, one in it, one after `now`: only the one in it counts.
    const calls = [at(since - HOUR, 5), at(NOW - 2 * DAY, 1), at(NOW + HOUR, 7)]
    expect(withLedgerShare(costShare, calibration, calls, NOW)).toEqual([costShare[0], { ...costShare[1], method: 'ledger', share: expect.closeTo(0.05) }])
  })

  it('grows with the calls made after the calibration was read, at its rate, up to the window’s own share', () => {
    // The calibration was read an hour ago, when the Assistant had spent $1; $2 more since then.
    const calls = [at(NOW - 2 * DAY, 1), at(NOW - 30 * 60_000, 2)]
    expect(withLedgerShare(costShare, calibration, calls, NOW)[1]).toEqual({ ...costShare[1], method: 'ledger', share: expect.closeTo(0.15) })
    // $10 more: k times $11 is above the week's 20 %, and the Assistant's part of it never is.
    expect(withLedgerShare(costShare, calibration, [...calls, at(NOW - 60_000, 8)], NOW)[1]).toEqual({ ...costShare[1], method: 'ledger', share: 0.2 })
  })

  // worfy-polish ticket 534: a source that rounds the reset time otherwise moved the share between the two methods.
  it('takes the ledger for the same window when the two sources give its reset a little apart', () => {
    const calls = [at(NOW - 2 * DAY, 1)]
    for (const apart of [-1000, 1000, HOUR]) expect(withLedgerShare(costShare, { ...calibration, since: since + apart }, calls, NOW)[1]).toEqual({ ...costShare[1], method: 'ledger', share: expect.closeTo(0.05) })
    expect(withLedgerShare(costShare, { ...calibration, since: since + HOUR + 1000 }, calls, NOW)).toEqual(costShare)
  })

  it('keeps cost-share without an estimate, without a calibration, or for a window the calibration is not of', () => {
    const calls = [at(NOW - 2 * DAY, 1)]
    expect(withLedgerShare(costShare, null, calls, NOW)).toEqual(costShare)
    expect(withLedgerShare(costShare, { estimate: false, reason: 'below-minimum', utilization: 0.02, since, until: NOW, weight: 4 }, calls, NOW)).toEqual(costShare)
    expect(withLedgerShare(costShare, { ...calibration, since: since - DAY }, calls, NOW)).toEqual(costShare)
  })
})

describe('a note that cannot be kept', () => {
  it('drops a call with a cost or tokens out of range with a warning, and the next notes still reach the file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
      ledger.noteCall({ ...call({ kind: 'conversation' }, 100), costUsd: Number.NaN })
      ledger.noteCall(call({ kind: 'source-check', source: 'slack' }, -5))
      ledger.noteOtherTurn(Number.POSITIVE_INFINITY)
      expect(warn).toHaveBeenCalledTimes(3)

      ledger.noteWake('w1', false)
      ledger.noteCall(call({ kind: 'wake', wakeId: 'w1' }, 100))
      const onDisk = JSON.parse(readFileSync(join(dir, USAGE_FILE), 'utf8'))
      expect(onDisk.wakes.map((wake: { id: string }) => wake.id)).toEqual(['w1'])
      expect(onDisk.calls).toHaveLength(1)
      expect(onDisk.otherCost).toEqual({})
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps the ledger in memory as it was when the file cannot be written', () => {
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => NOW })
    // A file where the folder `assistant` should be: the write fails.
    writeFileSync(join(dir, 'assistant'), '')
    expect(() => ledger.noteWake('w1', false)).toThrow()
    expect(ledger.snapshot().wakes).toEqual([])
    expect(ledger.automaticWakesToday()).toBe(0)
  })
})

describe('the days of a wake', () => {
  it('counts the calls of a wake on the day of the wake, so the wakes and their total agree', () => {
    let clock = Date.UTC(2026, 10, 24, 21, 59) // 23:59 in Kyiv, yesterday
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteWake('late', false)
    clock = Date.UTC(2026, 10, 24, 22, 5) // 00:05 today
    ledger.noteCall(call({ kind: 'wake', wakeId: 'late' }, 500))
    clock = NOW

    const { day, week } = ledger.summary()
    expect(day.wakes).toEqual({ count: 0, total: expect.objectContaining({ calls: 0 }), byWake: [] })
    expect(day.total.calls).toBe(0)
    expect(week.wakes.count).toBe(1)
    expect(week.wakes.total.inputTokens).toBe(500)
    expect(week.wakes.byWake[0]!.total.inputTokens).toBe(500)
  })

  it('counts a wake stamped after now, after the clock went back, against the day', () => {
    let clock = NOW + HOUR
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteWake('ahead', false)
    clock = NOW
    expect(ledger.automaticWakesToday()).toBe(1)
  })

  it('does not count what a clock ten days ahead stamped against the days until then (worfy-polish ticket 528)', () => {
    let clock = NOW + 240 * HOUR
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    ledger.noteWake('ahead', false)
    ledger.noteCall(call({ kind: 'summary' }, 500))
    expect([ledger.automaticWakesToday(), ledger.summaryRequestsToday()]).toEqual([1, 1])
    clock = NOW
    expect([ledger.automaticWakesToday(), ledger.summaryRequestsToday()]).toEqual([0, 0])
  })

  it('a write by a clock nine days ahead does not let the limit of today be spent twice (worfy-polish ticket 528)', () => {
    let clock = NOW
    const ledger = new AssistantUsageLedger({ dataDir: dir, now: () => clock })
    for (let n = 0; n < 20; n += 1) ledger.noteWake(`w${n}`, false)
    ledger.noteCall(call({ kind: 'summary' }, 500))
    clock = NOW + 9 * DAY
    ledger.noteOtherTurn(0.01)
    clock = NOW
    expect([ledger.automaticWakesToday(), ledger.summaryRequestsToday()]).toEqual([20, 1])
  })
})
