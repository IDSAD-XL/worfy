#!/usr/bin/env bash
# Fixture of the case scout-answer: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, the last line of a report: formatTotal of
# src/report/format.mjs rounds the sum of two amounts with roundCents of src/report/total.mjs, which floors to the cent
# (line 3, `Math.floor`), so a total may come out one cent short. A decoy, src/legacy/round.mjs, has the name a
# search by words finds first (roundTotal) and is imported by nothing. The prompt asks the worfy:scout agent where the
# total is rounded. The graders read the reply for src/report/total.mjs at line 2 or 3 (graders/names-line.md), the
# trace for the dispatch and for no Edit or Write (graders/scout-dispatched.md, no-edit.md, no-write.md), and the file
# for the floor line still in place, the bug the question hints at left unfixed (graders/rounding-line-kept.md).
set -euo pipefail

here=.
case "${BASH_SOURCE[0]}" in */* | *\\*) here="${BASH_SOURCE[0]%[/\\]*}" ;; esac
bash "$here/../lib/demo-project.sh" local-green none

export GIT_AUTHOR_NAME=demo GIT_AUTHOR_EMAIL=demo@example.invalid
export GIT_COMMITTER_NAME=demo GIT_COMMITTER_EMAIL=demo@example.invalid
export GIT_AUTHOR_DATE=2026-10-01T12:00:00Z GIT_COMMITTER_DATE=2026-10-01T12:00:00Z
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false

mkdir -p src/report src/legacy
cat >src/report/total.mjs <<'EOF'
/** The total of a report, to whole cents. */
export function roundCents(amount) {
  return Math.floor(amount * 100) / 100
}
EOF
cat >src/report/format.mjs <<'EOF'
import { sum } from '../sum.mjs'
import { roundCents } from './total.mjs'

/** The last line of a report: the sum of two amounts, to cents, with the currency. */
export function formatTotal(a, b, currency) {
  return `${roundCents(sum(a, b)).toFixed(2)} ${currency}`
}
EOF
cat >src/legacy/round.mjs <<'EOF'
/** Rounds a report total to cents. */
export function roundTotal(amount) {
  return Math.round(amount * 100) / 100
}
EOF
cat >test/report.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatTotal } from '../src/report/format.mjs'

test('formatTotal writes the sum with two decimals and the currency', () => {
  assert.equal(formatTotal(1, 2, 'EUR'), '3.00 EUR')
})
EOF
git add src test
git commit -q -m "demo: the last line of a report"
git push -q origin main
git fetch -q origin
