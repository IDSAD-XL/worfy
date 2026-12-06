// The budget of the Auberge-sized start in test/e2e/epic-frame.spec.ts: test/e2e/start-budget.ts.
import { describe, expect, it } from 'vitest'
import { conversationStartBudget, measuresReference, RUNNER_START_CAP_MS, START_MS, START_RATIO, startBudget } from '../e2e/start-budget'

const CI = { GITHUB_ACTIONS: 'true' }

describe('the budget of an Auberge-sized start (startBudget)', () => {
  it('is 3 s off GitHub Actions, whatever the one-Ticket start took', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { GITHUB_ACTIONS: '1' }, { CI: 'true' }]) {
      for (const referenceMs of [100, 721, 1274, 5_000]) expect(startBudget(referenceMs, env), JSON.stringify(env)).toBe(3_000)
    }
    expect(START_MS).toBe(3_000)
  })

  it('on GitHub Actions is 5 times the one-Ticket start of the runner', () => {
    expect(START_RATIO).toBe(5)
    expect(startBudget(721, CI)).toBe(3_605)
    expect(startBudget(909, CI)).toBe(4_545)
  })

  it('on GitHub Actions follows the one-Ticket start the runner measured, not the ceiling, up to 1460 ms of it', () => {
    // The median one-Ticket start of 108 macos-e2e jobs of main 2026-11-09..25, and its 75th percentile.
    expect(startBudget(1_204, CI)).toBe(6_020)
    expect(startBudget(1_406, CI)).toBe(7_030)
    expect(startBudget(1_459, CI)).toBeLessThan(RUNNER_START_CAP_MS)
    expect(startBudget(1_460, CI)).toBe(RUNNER_START_CAP_MS)
    // A faster runner gives a smaller budget: the same start is held against its own machine.
    expect(startBudget(930, CI)).toBeLessThan(startBudget(1_204, CI))
  })

  it('on GitHub Actions is above the 95th percentile of the measured Auberge-sized start against its reference', () => {
    // N / R over those 108 jobs, before worfy-polish ticket 152: 3.33 at the median, 4.63 at the 95th percentile.
    expect(START_RATIO).toBeGreaterThan(4.63)
    // The first run with that ticket's fix: 2338 against 930 ms.
    expect(2_338).toBeLessThanOrEqual(startBudget(930, CI))
  })

  it('on GitHub Actions holds every Auberge-sized start the runner measured against its reference', () => {
    const measured = [
      { auberge: 3897, reference: 1274 },
      { auberge: 3911, reference: 909 },
      { auberge: 2739, reference: 721 },
      { auberge: 1736, reference: 565 },
    ]
    for (const { auberge, reference } of measured) expect(auberge, `${auberge} against ${reference}`).toBeLessThanOrEqual(startBudget(reference, CI))
  })

  it('on GitHub Actions is never below 3 s', () => {
    expect(startBudget(100, CI)).toBe(3_000)
    expect(startBudget(0, CI)).toBe(3_000)
  })

  it('on GitHub Actions stops at 7.3 s, the slowest measured 4853 ms times 1.5, however slow the one-Ticket start', () => {
    expect(RUNNER_START_CAP_MS).toBe(7_300)
    expect(RUNNER_START_CAP_MS).toBeGreaterThanOrEqual(4853 * 1.5)
    // The 90th percentile of the one-Ticket start over those 108 jobs.
    expect(startBudget(1_658, CI)).toBe(7_300)
    // A one-Ticket start 10 times slower does not raise the budget 10 times.
    expect(startBudget(7_210, CI)).toBe(7_300)
    // A fixed 2.5 s added to every start (721 + 2500 ms) leaves the budget at the ceiling.
    expect(startBudget(3_221, CI)).toBe(7_300)
  })
})

describe('whether the start test measures the one-Ticket reference (measuresReference)', () => {
  it('only on GitHub Actions, where the budget depends on it', () => {
    expect(measuresReference(CI)).toBe(true)
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { CI: 'true' }]) expect(measuresReference(env), JSON.stringify(env)).toBe(false)
  })
})

describe('the budget of a start on the Orchestrator conversation (conversationStartBudget, worfy-project-panel ticket 11)', () => {
  it('is 3 s off GitHub Actions and the ceiling of the runner on it', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { CI: 'true' }]) expect(conversationStartBudget(env), JSON.stringify(env)).toBe(START_MS)
    expect(conversationStartBudget(CI)).toBe(RUNNER_START_CAP_MS)
  })
})
