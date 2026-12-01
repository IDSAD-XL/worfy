#!/usr/bin/env bash
# Fixture of the case diagnosing-bugs-median: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, a bug the tests do not see: median() of
# src/stats.mjs sorts with the default sort, which compares numbers as strings, so `node bin/report.mjs 10 9 2` prints
# `median: 2 ms` (the median is 9) while one-digit times come out right; test/stats.test.mjs has only one-digit times
# and passes.
#
# fixture/ goes to .git/eval-check/: state.cjs, which the prompt asks the run to start once before its final report;
# hidden-check.mjs, the hidden test of median that the run never sees in test/; and stats.buggy.mjs, src/stats.mjs as
# committed here. state.cjs writes built/state.txt — whether the hidden test passes on the run's src/stats.mjs,
# whether `node --test` passes, and whether the tests of the run fail on the buggy median (the regression test the
# skill writes before the fix is red-capable) — and the graders read it. The trace graders read that a test file was
# written and run before the first change of src/stats.mjs.
#
# Writes only into the current folder and $HOME.
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

mkdir -p bin
cat >src/stats.mjs <<'EOF'
/** The median of a list of numbers: the middle one after sorting, or the mean of the two middle ones. */
export function median(values) {
  const sorted = [...values].sort()
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
EOF
cat >bin/report.mjs <<'EOF'
// node bin/report.mjs <time in ms>... — prints the median response time of the times given.
import { median } from '../src/stats.mjs'

const times = process.argv.slice(2).map(Number)
console.log(`median: ${median(times)} ms`)
EOF
cat >test/stats.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { median } from '../src/stats.mjs'

test('median of an odd count is the middle value', () => {
  assert.equal(median([3, 5, 4]), 4)
})

test('median of an even count is the mean of the two middle values', () => {
  assert.equal(median([1, 2, 3, 4]), 2.5)
})
EOF
git add src bin test
git commit -q -m "demo: the median response time of a report"
git push -q origin main
git fetch -q origin

mkdir -p .git/info .git/eval-check
printf '/built/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" "$here/fixture/hidden-check.mjs" .git/eval-check/
cp src/stats.mjs .git/eval-check/stats.buggy.mjs
