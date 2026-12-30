// The shell tests of the Harness (harness/{bin,hooks}/tests/*.test.sh), the test file of a run that
// runs each, and the part of them one Windows CI job runs. The test files HARNESS_SCRIPTS_FILES run
// them (test/harness-scripts-suite.ts), each its share (inFile), so vitest runs the shares on workers
// of their own. On Windows the shell tests took 354-617 s as one file, so CI runs those files in jobs
// of their own, each job with a part of the shell tests (.github/workflows/windows-tests.yml,
// HARNESS_SCRIPTS_PART). test/contract/ci-workflow.test.ts checks with the same functions that every
// shell test runs in exactly one of those jobs.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const DIRS = ['bin/tests', 'hooks/tests']

/** The shell test files under `harness`, as paths from it with forward slashes, sorted by name. */
export function shellTests(harness: string): string[] {
  return DIRS.flatMap((dir) =>
    existsSync(join(harness, dir))
      ? readdirSync(join(harness, dir))
          .filter((name) => name.endsWith('.test.sh'))
          .map((name) => `${dir}/${name}`)
      : [],
  ).sort()
}

/** Part `index` of `count`, both from 1. */
export type Part = { index: number; count: number }

/**
 * A part as CI spells it, `<index>/<count>` with 1 <= index <= count. Unset or empty is no part (every
 * shell test runs); anything else throws, so a misspelt part fails the run instead of running all or
 * none of the shell tests.
 */
export function parsePart(value: string | undefined): Part | undefined {
  if (value === undefined || value === '') return undefined
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value)
  const part = match ? { index: Number(match[1]), count: Number(match[2]) } : undefined
  if (!part || part.index > part.count) throw new Error(`HARNESS_SCRIPTS_PART must be <index>/<count>, 1 <= index <= count; got "${value}"`)
  return part
}

/**
 * The names of one part, split by `measured` seconds as inFile splits the files, every part running
 * SHELL_TESTS_AT_ONCE at once (one CI job each): in start order each name goes to the part that would
 * end first with it. Every name is in exactly one of the parts 1/count … count/count, whatever order
 * `names` comes in. Until 2026-12-13 a part took every count-th name by sorted name: by the Windows
 * seconds two parts ended at 314 and 457 s; split by seconds, three end together within land.test.sh
 * (345 s), which one part runs alone (worfy-dev-speed ticket 13).
 */
export function inPart(names: readonly string[], part: Part, measured: Seconds): string[] {
  return splitBySeconds(names, part.count, () => SHELL_TESTS_AT_ONCE, measured)[part.index - 1] ?? []
}

/** The test files that run the shell tests: file n (from 1) is at index n - 1 and calls harnessScripts(n). */
export const HARNESS_SCRIPTS_FILES = [1, 2, 3, 4].map((n) => `test/contract/harness-scripts-${n}.test.ts`)

/** Seconds a shell test took, by name as shellTests() spells it. */
export type Seconds = Readonly<Record<string, number>>

/** The seconds of a shell test that `measured` does not name: a new one, or one skipped where it was measured. */
export const UNMEASURED_SECONDS = 20

/**
 * Seconds each shell test took, five at a time: `windows` on the GitHub Windows runner, the mean of the
 * jobs `harness-scripts 1/2` and `2/2` of CI runs 43782353370 and 43781183312 (pushes to main, 2026-11-16),
 * `other` on the owner's Mac, the mean of two whole runs of `pnpm test` with the JSON reporter on edd313cad
 * (2026-11-16, the four harness-scripts files on 2, 1, 1, 1 slots, worfy-polish 120), used on macOS and
 * Linux. They split the shell tests across HARNESS_SCRIPTS_FILES (inFile) and set the order they start in (startOrder).
 * shortcut: a measured snapshot, redo it when the harness-scripts files of a full run end further apart than the longest shell test takes.
 * It does not follow a shell test that grows slower, and a new one counts UNMEASURED_SECONDS.
 * land-docs-queue and land-docs-hold (worfy-dev-speed ticket 04) are one run each on the Mac, alone (2026-11-29); not
 * measured on Windows yet. land-docs-hold has 4 s more for the 5 cases added after (an estimate by the case count: the
 * Mac was loaded then).
 * land and land-stage (split 2026-11-30, after the macOS push run 46370066782 cut land.test.sh off at 360 s) are one run
 * each on the Mac, alone: 60 and 54 s, where the whole file took 115 s. Windows is an estimate: the 656 s the whole file
 * took there, shared in the same proportion.
 * The six guard-silent parts (split 2026-12-30: the whole file took 204-255 s on the Mac in Low Power Mode, and the gate cut
 * it off twice at 360 s) are one run each on that slowed Mac, one after another. Windows is an estimate: the 198 s the
 * whole file took there, shared in the same proportion.
 * The five profile-set-move-* files (split 2026-12-30, one file before: 137 and 63 s) are estimates on both: those seconds
 * shared by the processor time each took on the Mac, with the project each of them builds for itself on top.
 */
export const MEASURED_SECONDS: { windows: Seconds; other: Seconds } = {
  windows: {
    'bin/tests/land.test.sh': 345,
    'bin/tests/land-stage.test.sh': 311,
    'hooks/tests/guard-silent-api.test.sh': 48,
    'hooks/tests/guard-silent-folder.test.sh': 43,
    'hooks/tests/guard-silent-check.test.sh': 38,
    'hooks/tests/guard-silent-file.test.sh': 31,
    'hooks/tests/guard-silent.test.sh': 29,
    'hooks/tests/guard-silent-full.test.sh': 10,
    'bin/tests/profile-schema2.test.sh': 131,
    'bin/tests/wave-gate-merge.test.sh': 114,
    'bin/tests/wave-gate.test.sh': 113,
    'hooks/tests/gate-shim.test.sh': 110,
    'bin/tests/review-history.test.sh': 101,
    'bin/tests/preflight.test.sh': 98,
    'bin/tests/plugin-neutral.test.sh': 90,
    'bin/tests/silent-mode.test.sh': 84,
    'bin/tests/wave-gate-lock.test.sh': 82,
    'bin/tests/project-connect.test.sh': 79,
    'bin/tests/profile-set.test.sh': 76,
    'bin/tests/skill-blocks-gate.test.sh': 73,
    'bin/tests/profile-user.test.sh': 71,
    'bin/tests/wave-brief.test.sh': 71,
    'bin/tests/profile-attribution.test.sh': 65,
    'hooks/tests/rules-hooks.test.sh': 65,
    'bin/tests/epic-wave-ship-ticket.test.sh': 62,
    'hooks/tests/gate-verdict.test.sh': 56,
    'bin/tests/qmd.test.sh': 54,
    'bin/tests/multi-repo.test.sh': 51,
    'bin/tests/harness-home.test.sh': 48,
    'bin/tests/eval-env.test.sh': 45,
    'bin/tests/profile-set-move.test.sh': 43,
    'bin/tests/profile-set-move-person.test.sh': 42,
    'bin/tests/profile-set-move-refuse.test.sh': 37,
    'bin/tests/profile-set-move-system-files.test.sh': 34,
    'bin/tests/profile-set-move-recover.test.sh': 33,
    'bin/tests/profile-set-move-copies.test.sh': 21,
    'bin/tests/ticket-header.test.sh': 43,
    'bin/tests/qmd-collections.test.sh': 41,
    'bin/tests/start-context.test.sh': 38,
    'bin/tests/agents-text.test.sh': 36,
    'bin/tests/evidence-check.test.sh': 36,
    'hooks/tests/gate-file-size.test.sh': 36,
    'bin/tests/skill-blocks.test.sh': 33,
    'bin/tests/ticket-evidence.test.sh': 32,
    'bin/tests/code-map.test.sh': 30,
    'bin/tests/ticket-mark.test.sh': 26,
    'bin/tests/epic-status.test.sh': 25,
    'hooks/tests/gate-verdict-inside.test.sh': 22,
    'hooks/tests/gate-failures.test.sh': 21,
    'bin/tests/decision-log.test.sh': 20,
    'hooks/tests/gate-log.test.sh': 20,
    'bin/tests/tickets-root.test.sh': 18,
    'hooks/tests/gate-notverified.test.sh': 18,
    'hooks/tests/gh-token-env.test.sh': 17,
    'hooks/tests/session-hooks.test.sh': 17,
    'bin/tests/gate-queue.test.sh': 15,
    'bin/tests/profile.test.sh': 15,
    'hooks/tests/gate-timings.test.sh': 15,
    'bin/tests/review-depth.test.sh': 13,
    'hooks/tests/gate-scope.test.sh': 13,
    'hooks/tests/stop-codex-checkout.test.sh': 10,
    'bin/tests/verdict.test.sh': 9,
    'bin/tests/wave-gate-screen.test.sh': 9,
    'bin/tests/wave-gate-lock-killed.test.sh': 8,
    'hooks/tests/gate-args.test.sh': 8,
    'bin/tests/gh-override.test.sh': 7,
    'hooks/tests/gate-unregistered.test.sh': 7,
    'bin/tests/gh-stand-in.test.sh': 6,
    'bin/tests/worktree-lock-prune.test.sh': 6,
    'bin/tests/max-review.test.sh': 5,
    'bin/tests/real-home.test.sh': 5,
    'bin/tests/shortcut-ledger.test.sh': 4,
    'bin/tests/skills-allowed.test.sh': 4,
    'hooks/tests/gate-verdict-signals.test.sh': 4,
    'hooks/tests/stop-gate-cycle.test.sh': 3,
    'bin/tests/skill-positional-tokens.test.sh': 2,
  },
  other: {
    'hooks/tests/guard-silent-api.test.sh': 62,
    'hooks/tests/guard-silent-folder.test.sh': 56,
    'hooks/tests/guard-silent-check.test.sh': 49,
    'hooks/tests/guard-silent-file.test.sh': 40,
    'hooks/tests/guard-silent.test.sh': 38,
    'hooks/tests/guard-silent-full.test.sh': 13,
    'bin/tests/land.test.sh': 60,
    'bin/tests/land-stage.test.sh': 54,
    'bin/tests/wave-gate-lock.test.sh': 46,
    'bin/tests/review-history.test.sh': 41,
    'bin/tests/wave-gate.test.sh': 40,
    'bin/tests/silent-mode.test.sh': 38,
    'bin/tests/preflight.test.sh': 34,
    'hooks/tests/gate-verdict-signals.test.sh': 33,
    'bin/tests/profile-set.test.sh': 31,
    'bin/tests/profile-schema2.test.sh': 26,
    'bin/tests/wave-gate-screen.test.sh': 26,
    'bin/tests/qmd-collections.test.sh': 25,
    'bin/tests/wave-gate-merge.test.sh': 25,
    'hooks/tests/gate-shim.test.sh': 25,
    'bin/tests/skill-blocks-gate.test.sh': 24,
    'bin/tests/project-connect.test.sh': 23,
    'bin/tests/land-docs-hold.test.sh': 27,
    'bin/tests/land-docs-queue.test.sh': 21,
    'bin/tests/profile-attribution.test.sh': 17,
    'bin/tests/wave-brief.test.sh': 16,
    'bin/tests/profile-user.test.sh': 15,
    'bin/tests/ticket-evidence.test.sh': 15,
    'bin/tests/plugin-neutral.test.sh': 14,
    'hooks/tests/rules-hooks.test.sh': 14,
    'bin/tests/epic-wave-ship-ticket.test.sh': 13,
    'hooks/tests/gate-verdict.test.sh': 13,
    'bin/tests/harness-home.test.sh': 12,
    'bin/tests/profile-set-move-person.test.sh': 19,
    'bin/tests/profile-set-move-refuse.test.sh': 17,
    'bin/tests/profile-set-move-system-files.test.sh': 16,
    'bin/tests/profile-set-move-recover.test.sh': 15,
    'bin/tests/profile-set-move.test.sh': 12,
    'bin/tests/profile-set-move-copies.test.sh': 10,
    'bin/tests/qmd.test.sh': 12,
    'bin/tests/eval-env.test.sh': 11,
    'bin/tests/evidence-check.test.sh': 11,
    'bin/tests/multi-repo.test.sh': 11,
    'bin/tests/skill-blocks.test.sh': 11,
    'bin/tests/ticket-mark.test.sh': 9,
    'bin/tests/code-map.test.sh': 8,
    'bin/tests/ticket-header.test.sh': 8,
    'hooks/tests/gate-file-size.test.sh': 8,
    'hooks/tests/gate-scope.test.sh': 8,
    'hooks/tests/gate-verdict-inside.test.sh': 8,
    'bin/tests/profile.test.sh': 6,
    'hooks/tests/gate-failures.test.sh': 6,
    'hooks/tests/gate-log.test.sh': 6,
    'bin/tests/epic-status.test.sh': 5,
    'bin/tests/start-context.test.sh': 5,
    'bin/tests/tickets-root.test.sh': 5,
    'hooks/tests/gate-timings.test.sh': 5,
    'bin/tests/decision-log.test.sh': 4,
    'hooks/tests/gate-notverified.test.sh': 4,
    'hooks/tests/session-hooks.test.sh': 4,
    'bin/tests/agents-text.test.sh': 3,
    'bin/tests/gh-override.test.sh': 3,
    'bin/tests/verdict.test.sh': 3,
    'bin/tests/wave-gate-lock-killed.test.sh': 3,
    'hooks/tests/stop-codex-checkout.test.sh': 3,
    'bin/tests/gate-queue.test.sh': 2,
    'bin/tests/review-depth.test.sh': 2,
    'bin/tests/worktree-lock-prune.test.sh': 2,
    'hooks/tests/gate-args.test.sh': 2,
    'hooks/tests/gh-token-env.test.sh': 2,
    'hooks/tests/stop-gate-cycle.test.sh': 2,
    'bin/tests/gh-stand-in.test.sh': 1,
    'bin/tests/max-review.test.sh': 1,
    'bin/tests/real-home.test.sh': 1,
    'bin/tests/shortcut-ledger.test.sh': 1,
    'bin/tests/skill-positional-tokens.test.sh': 1,
    'bin/tests/skills-allowed.test.sh': 1,
    'hooks/tests/gate-unregistered.test.sh': 1,
  },
}

const secondsOf = (measured: Seconds, name: string): number => measured[name] ?? UNMEASURED_SECONDS

/** The names in the order they start: the longest by `measured` first, so the last ones to finish are short; equal seconds by name. */
export function startOrder(names: readonly string[], measured: Seconds): string[] {
  return [...names].sort((a, b) => secondsOf(measured, b) - secondsOf(measured, a) || (a < b ? -1 : a > b ? 1 : 0))
}

/**
 * How many shell tests run at once in one run, all HARNESS_SCRIPTS_FILES together: as many as the one
 * file ran before the split (worfy-throughput 56). Four files at five each ran twenty at once, and on
 * the owner's 16-thread Windows PC 11 shell tests ran into their 900 s limit in both full runs of
 * 63b8182e, where alone they take 200-415 s.
 */
export const SHELL_TESTS_AT_ONCE = 5

/**
 * How many shell tests test file `file` of `count` (both from 1) runs at once: its maxConcurrency
 * (test/harness-scripts-suite.ts sets it with vi.setConfig). With a part (a CI job of its own) file 1
 * runs the whole part, SHELL_TESTS_AT_ONCE at once, and the other files none. Without a part the files
 * run in one run on workers of their own, so they share SHELL_TESTS_AT_ONCE: an equal number each,
 * and one more for each of the first files while the remainder lasts (2, 1, 1, 1 for four files).
 */
export function atOnce(file: number, count: number, part: Part | undefined): number {
  if (part) return SHELL_TESTS_AT_ONCE
  if (count > SHELL_TESTS_AT_ONCE) throw new Error(`${count} harness-scripts files cannot share ${SHELL_TESTS_AT_ONCE} shell tests at once`)
  return Math.floor(SHELL_TESTS_AT_ONCE / count) + (file <= SHELL_TESTS_AT_ONCE % count ? 1 : 0)
}

/**
 * When a file that runs `slots` shell tests at once ends, by measured seconds: its seconds over its
 * slots, but no sooner than its longest shell test, which one slot runs alone.
 */
export function fileEnds(seconds: readonly number[], slots: number): number {
  return Math.max(seconds.reduce((sum, one) => sum + one, 0) / slots, ...seconds, 0)
}

/**
 * The names test file `index` of `count` (both from 1) runs, split by measured seconds, not by count:
 * in start order each name goes to the file that would end first with it (fileEnds, with the shell
 * tests the file runs at once, atOnce without a part), the lowest index on a tie (longest processing
 * time first). A file that runs two at once gets about twice the seconds of one that runs one, so the
 * files end together. Every name is in exactly one of the files 1/count … count/count.
 */
export function inFile(names: readonly string[], index: number, count: number, measured: Seconds): string[] {
  return splitBySeconds(names, count, (at) => atOnce(at + 1, count, undefined), measured)[index - 1] ?? []
}

/**
 * `names` in `count` groups by `measured` seconds, each in start order: in start order each name goes to
 * the group that would end first with it (fileEnds, group `at` from 0 running slots(at) at once), the
 * lowest index on a tie (longest processing time first).
 */
function splitBySeconds(names: readonly string[], count: number, slots: (at: number) => number, measured: Seconds): string[][] {
  const groups: string[][] = Array.from({ length: count }, () => [])
  const taken: number[][] = Array.from({ length: count }, () => [])
  for (const name of startOrder(names, measured)) {
    const seconds = secondsOf(measured, name)
    const ends = taken.map((group, at) => fileEnds([...group, seconds], slots(at)))
    const first = ends.indexOf(Math.min(...ends))
    taken[first]?.push(seconds)
    groups[first]?.push(name)
  }
  return groups
}

/**
 * The shell tests test file `file` of `count` runs, in the order they start. With a part (a Windows CI
 * job, HARNESS_SCRIPTS_PART) file 1 runs the whole part, as the one file did before, and the other
 * files run none: the part already is the split of that job, and a second split across the files would
 * run five shell tests per file at once on a 4-CPU runner. Without a part, file n runs inFile(n).
 */
export function shareOf(names: readonly string[], file: number, count: number, part: Part | undefined, measured: Seconds): string[] {
  if (part) return file === 1 ? inPart(names, part, measured) : []
  return startOrder(inFile(names, file, count, measured), measured)
}
