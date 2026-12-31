import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { searchForWorkspaceRoot } from 'vite'
import { configDefaults, defineConfig } from 'vitest/config'
import { CI_RETRIES } from './test/flaky'
import { sequencerFor } from './test/harness-scripts-sequencer'
import { WAIT_DEFAULT_TIMEOUT } from './test/scaled-waits'
import { removeStaleProbes, removeStaleTempFolders } from './test/stale-leftovers'
import { ms } from './test/time-scale'

// Worktrees of other tickets live under .claude/worktrees/ inside this checkout;
// their tests must never be picked up by a run here.
// WORFY_TEST_EXCLUDE: files a Windows CI shard leaves out because a job of its own runs them
// (.github/workflows/windows-tests.yml), paths from the repository root separated by spaces. vitest
// 5.0.3's --exclude does not reach the projects below, which extend this config. Unset elsewhere.
const ciExclude = (process.env.WORFY_TEST_EXCLUDE ?? '').split(/\s+/).filter(Boolean)
const exclude = [...configDefaults.exclude, '.claude/worktrees/**', 'out/**', 'test/e2e/**', 'test/acceptance/**', ...ciExclude]
// The main-thread budget test runs in a project of its own, after the others (see the `budget` project).
const MAIN_THREAD_BUDGET = 'test/contract/main-thread-budget.test.ts'

// What a killed test run leaves behind — probe files of an older version in src/, and the folders
// of a run in the system temporary folder — is removed before each run (test/stale-leftovers.ts).
// The removal goes through the removal of the application: a folder in the temporary folder may
// hold a junction, and under the Node of Electron on Windows fs.rmSync with `recursive` empties the
// folder behind it (worfy-windows ticket 51).
removeStaleProbes(join(import.meta.dirname, 'src'))
// realpath(3), as Vite spells the files it checks against server.fs.allow: the JavaScript realpath
// keeps an 8.3 short name (C:\Users\RUNNER~1 on the GitHub Windows runner).
const tempDir = realpathSync.native(tmpdir())
removeStaleTempFolders(tempDir, Date.now())

// Every time limit below is times the run's multiplier, one value on every machine: see test/time-scale.ts.

export default defineConfig({
  server: {
    fs: {
      // test/unit/glob-probe.tsx builds its copies of src/ modules under the system temp directory;
      // Vite refuses to load files outside the allowed directories.
      allow: [searchForWorkspaceRoot(process.cwd()), tempDir],
    },
  },
  test: {
    exclude,
    // The files that run the Harness shell tests start first: vitest's own order put them last of a run
    // without a results cache (test/harness-scripts-sequencer.ts). A shuffled run keeps vitest's order.
    sequence: { sequencer: sequencerFor(process.argv) },
    // vitest's own reporters as they were (minimal under an agent, default otherwise, github-actions
    // in GitHub Actions), and test-results/vitest-timings.json with the time of each test file
    // (test/timings-reporter.ts; read by scripts/test-timings.mjs). test-results/ is not in git.
    // test/flaky-reporter.ts prints a FLAKY line for each test that passed only on the retry.
    // test/failures-reporter.ts writes a failure record for each failed test, with the argv that runs
    // it alone, into the file the Harness gate names in GATE_FAILURES_FILE; without it, nothing.
    reporters: [...configDefaults.reporters, './test/timings-reporter.ts', './test/failures-reporter.ts', './test/flaky-reporter.ts'],
    // A failed test runs once more in CI, never locally (test/flaky.ts). The time limits below are
    // per attempt: a test that runs into its limit and is retried takes twice its limit.
    retry: CI_RETRIES,
    // The FLAKY line names the line of the test's declaration (test/flaky.ts); vitest collects it only
    // with this option, at the cost of one stack trace per declared test.
    includeTaskLocation: true,
    testTimeout: ms(5_000),
    hookTimeout: ms(10_000),
    // A wait for a condition that names no timeout of its own — expect.poll here, vi.waitFor and
    // vi.waitUntil through test/setup-waits.ts — gives up after vitest's 1 s times the multiplier
    // (test/scaled-waits.ts). test/setup-no-remote-fetch.ts fails a test that ran worfy's git fetch against a remote
    // not on the disk. test/setup-temp-folders.ts fails a test file that left a folder in the temporary folder; it stands
    // first, so that its hook runs after all others. Each project below adds its own setup files to these.
    expect: { poll: { timeout: ms(WAIT_DEFAULT_TIMEOUT) } },
    setupFiles: ['test/setup-temp-folders.ts', 'test/setup-waits.ts', 'test/setup-no-remote-fetch.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['test/unit/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'contract',
          environment: 'node',
          include: ['test/contract/**/*.test.ts'],
          exclude: [...exclude, MAIN_THREAD_BUDGET],
          // Contract tests start real processes (bash, git, node, the Harness scripts). Alone one
          // takes about a second; in a full run on a loaded Mac they reach 4–5 s, past vitest's
          // 5 s default, and fail on time alone. A test that really hangs still fails at 15 s times the multiplier.
          testTimeout: ms(15_000),
          // How many concurrent tests of one file run at once: the shell tests of the Harness
          // (test/contract/harness-scripts-<n>.test.ts, four files that vitest runs on workers of
          // their own) are the only ones. Five kept the shell tests near 100 s on the Mac when they
          // were one file; more would load the machine further in a full run, where
          // wave-gate.test.sh has already hit its 120 s limit once (docs/lessons/testing.md).
          // Five is the most for a file run alone (a CI job of a part); in a run of all four files
          // each file lowers it to its share of five with vi.setConfig (atOnce,
          // test/harness-shell-tests.ts), so the four together run five, not twenty.
          // Five is also vitest 5.0.3's default; it is set here on purpose, so a new default in a
          // vitest update does not change the load on the Mac unnoticed.
          maxConcurrency: 5,
          // Every test file gets a new empty WORFY_CLAUDE_HOME unless the run set one, so no contract
          // test reads the ~/.claude of the machine it runs on; the homes lie in one folder per run,
          // removed at its end. On Windows one Git Bash runs for the whole run, so /tmp of every Git
          // Bash a test starts is the system temp folder (test/global-setup-git-bash.ts).
          globalSetup: ['test/global-setup-contract.ts', 'test/global-setup-git-bash.ts'],
          setupFiles: ['test/setup-contract.ts'],
        },
      },
      {
        // The main-thread budget test (worfy-perf ticket 01) measures how long main's services hold the
        // event loop; any other test file running beside it on the same CPUs adds its own blocks.
        // Run alone in one process it is green; beside test-timeout-scale.test.ts alone its blocks
        // grew 1.5-2 times and two scenarios went red. So it is a project of its own whose group runs
        // after every other project of the run has finished (sequence.groupOrder), on a CI shard too.
        extends: true,
        test: {
          name: 'budget',
          environment: 'node',
          include: [MAIN_THREAD_BUDGET],
          testTimeout: ms(15_000),
          sequence: { groupOrder: 1 },
          globalSetup: ['test/global-setup-contract.ts'],
          setupFiles: ['test/setup-contract.ts'],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: ['test/unit/**/*.test.tsx', 'test/contract/**/*.test.tsx'],
          setupFiles: ['test/setup-dom.ts'],
        },
      },
    ],
  },
})
