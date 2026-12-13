// The budget of the Auberge-sized start in test/e2e/epic-frame.spec.ts: test/e2e/start-budget.ts.
import { describe, expect, it } from 'vitest'
import { RUNNER_REFERENCE_START } from '../e2e/runner-reference-start'
import { conversationStartBudget, measuresReference, REFERENCE_LIMIT_MS, RUNNER_START_CAP_MS, START_MS, START_RATIO, slowReference, startBudget } from '../e2e/start-budget'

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

  it('on GitHub Actions follows the one-Ticket start the runner measured, with no ceiling of its own', () => {
    // The median one-Ticket start of 108 macos-e2e jobs of main 2026-11-09..25, and its 75th percentile.
    expect(startBudget(1_204, CI)).toBe(6_020)
    expect(startBudget(1_406, CI)).toBe(7_030)
    // Past 1460 ms the ceiling of 7.3 s used to cut the budget short and turn the ratio into an
    // absolute wall-time check; a one-Ticket start that slow is now held by its own check (slowReference).
    expect(startBudget(1_460, CI)).toBe(7_300)
    expect(startBudget(1_854, CI)).toBe(9_270)
    expect(startBudget(2_924, CI)).toBe(14_620)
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

  it('on GitHub Actions holds the Auberge-sized starts of 2026-12-05 that failed against the 7.3 s ceiling', () => {
    // Runs 47479800901 and 47486089545 of main: each start under 5 × its reference, each over 7300 ms.
    const measured = [
      { auberge: 9059, reference: 1854 },
      { auberge: 8233, reference: 2418 },
      { auberge: 10_250, reference: 2248 },
      { auberge: 8661, reference: 2924 },
    ]
    for (const { auberge, reference } of measured) {
      expect(auberge, `${auberge} against ${reference}`).toBeGreaterThan(RUNNER_START_CAP_MS)
      expect(auberge, `${auberge} against ${reference}`).toBeLessThanOrEqual(startBudget(reference, CI))
    }
  })
})

describe('the check of the one-Ticket start against the known start of the runner (slowReference)', () => {
  it('holds the limit the known-value file gives: its slowest measured start times its margin', () => {
    expect(RUNNER_REFERENCE_START.slowestMs).toBe(2924)
    expect(RUNNER_REFERENCE_START.margin).toBe(1.5)
    expect(RUNNER_REFERENCE_START.source).toMatch(/47479800901/)
    expect(REFERENCE_LIMIT_MS).toBe(4_400)
    expect(REFERENCE_LIMIT_MS).toBeGreaterThanOrEqual(RUNNER_REFERENCE_START.slowestMs * RUNNER_REFERENCE_START.margin)
  })

  it('on GitHub Actions passes every one-Ticket start the runner measured', () => {
    for (const referenceMs of [565, 721, 909, 930, 1204, 1274, 1373, 1406, 1658, 1696, 1854, 2248, 2418, 2924, 4_400]) {
      expect(slowReference(referenceMs, CI), `${referenceMs}`).toBeNull()
    }
  })

  it('on GitHub Actions fails a one-Ticket start over the limit, with text that names it', () => {
    const verdict = slowReference(4_401, CI)
    expect(verdict).toMatch(/one-Ticket Project/)
    expect(verdict).toMatch(/4401 ms/)
    expect(verdict).toMatch(/4400 ms/)
    expect(verdict).toMatch(/runner-reference-start\.ts/)
    // A one-Ticket start 10 times slower than the median fails here instead of raising the budget 10 times.
    expect(slowReference(12_040, CI)).not.toBeNull()
  })

  it('never fails off GitHub Actions, where no reference is measured', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { CI: 'true' }]) expect(slowReference(100_000, env), JSON.stringify(env)).toBeNull()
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
