// The budget of the Auberge-sized start in test/e2e/epic-frame.spec.ts: test/e2e/start-budget.ts.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RUNNER_PROBE, RUNNER_REFERENCE_START } from '../e2e/runner-reference-start'
import {
  conversationStartBudget,
  machineLine,
  machineOf,
  measuresReference,
  overCeiling,
  REFERENCE_LIMIT_MS,
  RUNNER_START_CAP_MS,
  START_MS,
  START_RATIO,
  slowReference,
  startBudget,
  startFailures,
  startLimits,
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

describe('a slow runner against a slow worfy (machineOf, startLimits; worfy-polish ticket 399)', () => {
  // windows-e2e jobs of main, 2026-12-05..24: the one-Ticket start R, the Auberge-sized start N, and the time of
  // window.spec.ts:16 in the same job, a start of Electron that ends before any window. The probe window did not exist
  // yet; on the 8 Windows runners of run 51634986195, which timed both, it took 0.98 to 1.13 of that start, so
  // that start stands for it here.
  const NORMAL = [
    { reference: 880, auberge: 2539, probe: 372 },
    { reference: 927, auberge: 1810, probe: 372 },
    { reference: 1002, auberge: 2735, probe: 456 },
    { reference: 1206, auberge: 2403, probe: 537 },
    { reference: 1249, auberge: 3101, probe: 594 },
    { reference: 1479, auberge: 4554, probe: 611 },
    { reference: 1611, auberge: 5349, probe: 636 },
    { reference: 1637, auberge: 5382, probe: 652 },
    { reference: 1704, auberge: 3349, probe: 858 },
    { reference: 1720, auberge: 3453, probe: 766 },
    { reference: 1766, auberge: 4362, probe: 847 },
  ]
  // Run 51618994210, windows-e2e (7/8), 2026-12-24: both attempts on one runner, every test of the job about twice as slow.
  const SLOW_RUNNER = [
    { reference: 4073, auberge: 7047, probe: 1200 },
    { reference: 4421, auberge: 12_680, probe: 1200 },
  ]
  const windows = (probe: number) => machineOf([probe, probe, probe], 'win32')

  it('passes both starts of the slow runner, and names it in the log', () => {
    for (const { reference, auberge, probe } of SLOW_RUNNER) {
      expect(startFailures(auberge, reference, CI), 'without its speed').not.toEqual([])
      expect(startFailures(auberge, reference, CI, windows(probe)), `${auberge} against ${reference}`).toEqual([])
    }
    const line = machineLine([1190, 1200, 1300], machineOf([1190, 1200, 1300], 'win32'))
    expect(line).toMatch(/SLOW RUNNER, probe window 1190 ms, 1200 ms, 1300 ms/)
    expect(line).toMatch(/1\.95 × its usual time/)
    expect(line).toMatch(/one-Ticket limit 4870 ms, ceiling 14221 ms/)
  })

  it('fails a worfy twice as slow on every normal runner, and on the slow one', () => {
    for (const { reference, auberge, probe } of [...NORMAL, ...SLOW_RUNNER]) {
      const failures = startFailures(2 * auberge, 2 * reference, CI, windows(probe)).join('\n')
      expect(failures, `${2 * reference} at ${probe}`).toMatch(/one-Ticket Project became interactive .*the start of worfy got slower/)
    }
    // Without the speed of the runner a doubled start passed on the fast ones.
    expect(startFailures(2 * 1810, 2 * 927, CI)).toEqual([])
  })

  it('passes every start of a normal runner', () => {
    for (const { reference, auberge, probe } of NORMAL) expect(startFailures(auberge, reference, CI, windows(probe)), `${auberge} against ${reference}`).toEqual([])
  })

  it('gives a normal runner no more than the plain limits, and a faster one a smaller one-Ticket limit', () => {
    for (const { probe } of NORMAL) {
      const limits = startLimits(windows(probe))
      expect(limits.referenceMs, `${probe}`).toBeLessThanOrEqual(REFERENCE_LIMIT_MS)
      expect(limits.ceilingMs, `${probe}`).toBe(RUNNER_START_CAP_MS)
    }
    expect(startLimits({ probeMs: 308, times: 0.5 })).toEqual({ referenceMs: 1_250, ceilingMs: 7_300 })
    expect(startLimits({ probeMs: 918, times: 1.49 })).toEqual({ referenceMs: 2_500, ceilingMs: 7_300 })
    expect(startLimits({ probeMs: 924, times: RUNNER_PROBE.slowFrom })).toEqual({ referenceMs: 3_750, ceilingMs: 10_950 })
  })

  it('judges the machine by the median probe against the usual one of its system', () => {
    expect(RUNNER_PROBE.usualMs.win32).toBe(616)
    expect(machineOf([2_000, 616, 500], 'win32')).toEqual({ probeMs: 616, times: 1 })
  })

  it('names the speed of the runner when a start is over the ceiling', () => {
    expect(overCeiling(7_301, CI, windows(616))).toMatch(/ceiling of 7300 ms.*the probe window.*took 616 ms, 1\.00 × its usual time/)
    expect(overCeiling(14_222, CI, windows(1200))).toMatch(/ceiling of 14221 ms.*took 1200 ms, 1\.95 × its usual time/)
    expect(overCeiling(7_301, CI)).not.toMatch(/probe window/)
  })

  it('has its usual time from the Electron worfy runs on', () => {
    const { devDependencies } = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')) as { devDependencies: { electron: string } }
    expect(
      Number.parseInt(devDependencies.electron, 10),
      'package.json has another major Electron than RUNNER_PROBE was measured on. Measure the usual probe time again: take the "runner speed:" lines of ' +
        'the windows-e2e and macos-e2e jobs that run test/e2e/epic-frame.spec.ts, and write usualMs, source and electronMajor into test/e2e/runner-reference-start.ts',
    ).toBe(RUNNER_PROBE.electronMajor)
  })

  it('keeps the plain limits when the machine is not measured: a failed probe, no probe, a system without a usual time', () => {
    for (const machine of [machineOf([1200, null, 1200], 'win32'), machineOf([], 'win32'), machineOf([1200, 1200, 1200], 'linux')]) {
      expect(machine).toBeNull()
      expect(startLimits(machine)).toEqual({ referenceMs: REFERENCE_LIMIT_MS, ceilingMs: RUNNER_START_CAP_MS })
    }
    expect(machineLine([1200, null, 1200], null)).toBe('runner speed: probe window 1200 ms, failed, 1200 ms; not judged, so the limits are the plain ones')
  })

  it('changes nothing off GitHub Actions', () => {
    expect(startFailures(3_001, 0, {}, windows(1200))).toEqual(startFailures(3_001, 0, {}))
  })
})

describe('a slow macOS runner against a slow worfy (RUNNER_PROBE; worfy-polish ticket 624)', () => {
  // The green macos-e2e jobs of main and of batches, 2026-12-29..31: the one-Ticket start R, the Auberge-sized start N and the
  // median probe window of the same job.
  const GREEN = [
    { reference: 1078, auberge: 2129, probe: 665 },
    { reference: 1230, auberge: 2603, probe: 686 },
    { reference: 1333, auberge: 2578, probe: 741 },
    { reference: 1612, auberge: 3631, probe: 835 },
    { reference: 1466, auberge: 2751, probe: 868 },
    { reference: 1562, auberge: 2822, probe: 880 },
    { reference: 1669, auberge: 3846, probe: 891 },
    { reference: 1543, auberge: 3005, probe: 930 },
    { reference: 1593, auberge: 3178, probe: 931 },
    { reference: 1876, auberge: 5059, probe: 963 },
    { reference: 1493, auberge: 2964, probe: 976 },
    { reference: 1604, auberge: 3487, probe: 1029 },
    { reference: 1610, auberge: 3324, probe: 1033 },
    { reference: 1610, auberge: 3449, probe: 1052 },
    { reference: 1688, auberge: 3318, probe: 1063 },
    { reference: 1695, auberge: 4369, probe: 1134 },
    { reference: 2171, auberge: 4966, probe: 1156 },
    { reference: 1792, auberge: 4112, probe: 1179 },
    { reference: 1885, auberge: 3562, probe: 1317 },
    { reference: 2142, auberge: 3410, probe: 1525 },
    { reference: 2154, auberge: 4509, probe: 1589 },
  ]
  // Run 52941163277, macos-e2e (3/3), 2026-12-31: both attempts on one runner, red on the one-Ticket start alone.
  const SLOW_RUNNER = [
    { reference: 2817, auberge: 5200, probe: 1825 },
    { reference: 2578, auberge: 5125, probe: 1821 },
  ]
  const mac = (probe: number) => machineOf([probe, probe, probe], 'darwin')

  it('has the median of the green jobs for the usual time', () => {
    expect(RUNNER_PROBE.usualMs.darwin).toBe(GREEN.map(({ probe }) => probe).sort((a, b) => a - b)[Math.floor(GREEN.length / 2)])
  })

  it('passes every start of the green jobs and both of the slow runner, which failed without its speed', () => {
    for (const { reference, auberge, probe } of [...GREEN, ...SLOW_RUNNER]) expect(startFailures(auberge, reference, CI, mac(probe)), `${auberge} against ${reference}`).toEqual([])
    for (const { reference, auberge } of SLOW_RUNNER) expect(startFailures(auberge, reference, CI)).not.toEqual([])
  })

  it('fails a worfy twice as slow on each of them', () => {
    for (const { reference, auberge, probe } of [...GREEN, ...SLOW_RUNNER]) {
      expect(startFailures(2 * auberge, 2 * reference, CI, mac(probe)).join('\n'), `${2 * reference} at ${probe}`).toMatch(/one-Ticket Project became interactive .*the start of worfy got slower/)
    }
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
