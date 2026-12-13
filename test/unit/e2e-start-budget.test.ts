// The budget of the Auberge-sized start in test/e2e/epic-frame.spec.ts: test/e2e/start-budget.ts.
import { describe, expect, it } from 'vitest'
import { RUNNER_REFERENCE_START } from '../e2e/runner-reference-start'
import {
  conversationStartBudget,
  measuresReference,
  overCeiling,
  REFERENCE_LIMIT_MS,
  RUNNER_START_CAP_MS,
  START_MS,
  START_RATIO,
  slowReference,
  startBudget,
  startFailures,
} from '../e2e/start-budget'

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

  it('on GitHub Actions is the ratio alone: 5 times the one-Ticket start, the ceiling a check of its own (overCeiling)', () => {
    // The median one-Ticket start of 108 macos-e2e jobs of main 2026-11-09..25, and its 75th percentile.
    expect(startBudget(1_204, CI)).toBe(6_020)
    expect(startBudget(1_406, CI)).toBe(7_030)
    // Past R = 1460 ms the ratio allows more than the ceiling; the ceiling still fails such a start.
    expect(startBudget(1_460, CI)).toBe(7_300)
    expect(startBudget(1_854, CI)).toBe(9_270)
    expect(overCeiling(9_270, CI)).not.toBeNull()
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

})

describe('the check of the one-Ticket start against the known start of the runner (slowReference)', () => {
  it('holds the limit the known-value file gives: the 90th percentile of normal runs times its margin', () => {
    expect(RUNNER_REFERENCE_START.typicalMs).toBe(1204)
    expect(RUNNER_REFERENCE_START.p90Ms).toBe(1658)
    expect(RUNNER_REFERENCE_START.margin).toBe(1.5)
    expect(RUNNER_REFERENCE_START.source).toMatch(/2026-11-09\.\.25/)
    expect(REFERENCE_LIMIT_MS).toBe(2_500)
    expect(REFERENCE_LIMIT_MS).toBeGreaterThanOrEqual(RUNNER_REFERENCE_START.p90Ms * RUNNER_REFERENCE_START.margin)
  })

  it('on GitHub Actions passes the one-Ticket starts of normal runs', () => {
    for (const referenceMs of [565, 721, 909, 930, 1204, 1274, 1373, 1406, 1658, 1696, 1854, 2248, 2418, 2_500]) {
      expect(slowReference(referenceMs, CI), `${referenceMs}`).toBeNull()
    }
  })

  it('on GitHub Actions fails a one-Ticket start over the limit, with text that names it', () => {
    const verdict = slowReference(2_501, CI)
    expect(verdict).toMatch(/one-Ticket Project/)
    expect(verdict).toMatch(/2501 ms/)
    expect(verdict).toMatch(/2500 ms/)
    expect(verdict).toMatch(/runner-reference-start\.ts/)
    // The slowest R of 2026-12-05 (run 47479800901, its retry) fails here.
    expect(slowReference(2_924, CI)).not.toBeNull()
    expect(slowReference(12_040, CI)).not.toBeNull()
  })

  it('never fails off GitHub Actions, where no reference is measured', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { CI: 'true' }]) expect(slowReference(100_000, env), JSON.stringify(env)).toBeNull()
  })
})

describe('the ceiling of the runner, a check of its own on the Auberge-sized start (overCeiling)', () => {
  it('on GitHub Actions fails a start over 7.3 s, the slowest measured 4853 ms times 1.5, with text that names the ceiling', () => {
    expect(RUNNER_START_CAP_MS).toBe(7_300)
    expect(RUNNER_START_CAP_MS).toBeGreaterThanOrEqual(4853 * 1.5)
    expect(overCeiling(7_300, CI)).toBeNull()
    const verdict = overCeiling(7_301, CI)
    expect(verdict).toMatch(/Auberge-sized Project/)
    expect(verdict).toMatch(/7301 ms/)
    expect(verdict).toMatch(/ceiling of 7300 ms/)
  })

  it('never fails off GitHub Actions, where the budget is 3 s', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'false' }, { CI: 'true' }]) expect(overCeiling(100_000, env), JSON.stringify(env)).toBeNull()
  })
})

describe('every check of the Auberge-sized start (startFailures)', () => {
  const failsOn = (interactiveMs: number, referenceMs: number) => startFailures(interactiveMs, referenceMs, CI).join('\n')

  it('on GitHub Actions passes the starts the runner measured on normal runs', () => {
    const measured = [
      { auberge: 3897, reference: 1274 },
      { auberge: 3911, reference: 909 },
      { auberge: 2739, reference: 721 },
      { auberge: 1736, reference: 565 },
      { auberge: 2338, reference: 930 },
      { auberge: 4448, reference: 1373 },
      { auberge: 5585, reference: 1696 },
    ]
    for (const { auberge, reference } of measured) expect(startFailures(auberge, reference, CI), `${auberge} against ${reference}`).toEqual([])
  })

  it('on GitHub Actions never lets a start over 7.3 s pass, however slow the one-Ticket start', () => {
    // The 90th percentile of the one-Ticket start over 108 jobs, the 2026-12-05 ones, 10 times the median.
    for (const referenceMs of [1_460, 1_658, 1_854, 2_248, 2_418, 2_500, 2_924, 7_210]) {
      expect(failsOn(7_301, referenceMs), `${referenceMs}`).toMatch(/ceiling of 7300 ms/)
    }
    // A fixed 2.5 s added to every start (721 + 2500 ms) does not raise what passes above 7.3 s.
    expect(failsOn(7_301, 3_221)).toMatch(/ceiling of 7300 ms/)
    expect(startFailures(7_300, 3_221, CI)).not.toEqual([])
    expect(failsOn(7_300, 3_221)).toMatch(/one-Ticket Project/)
  })

  it('on GitHub Actions fails each Auberge-sized start of 2026-12-05, on the ceiling or on the slow one-Ticket start', () => {
    // Runs 47479800901 and 47486089545 of main: each start under 5 × its reference, each over 7300 ms.
    const measured = [
      { auberge: 9059, reference: 1854 },
      { auberge: 8233, reference: 2418 },
      { auberge: 10_250, reference: 2248 },
      { auberge: 8661, reference: 2924 },
    ]
    for (const { auberge, reference } of measured) expect(failsOn(auberge, reference), `${auberge} against ${reference}`).toMatch(/ceiling of 7300 ms/)
    expect(failsOn(8661, 2924)).toMatch(/one-Ticket Project became interactive in 2924 ms/)
  })

  it('on GitHub Actions fails a start of 8 s against the 90th percentile of the one-Ticket start on the ceiling only', () => {
    const failures = startFailures(8_000, 1_658, CI)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatch(/ceiling of 7300 ms/)
  })

  it('on GitHub Actions fails a start over 5 times its one-Ticket start on the ratio only', () => {
    const failures = startFailures(3_606, 721, CI)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatch(/3606 ms, over 3605 ms: 5 × the 721 ms of a one-Ticket Project/)
  })

  it('off GitHub Actions fails a start over 3 s, whatever the reference', () => {
    expect(startFailures(3_000, 0, {})).toEqual([])
    const failures = startFailures(3_001, 0, {})
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatch(/3001 ms, over 3000 ms/)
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
