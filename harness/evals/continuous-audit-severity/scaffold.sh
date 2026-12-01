#!/usr/bin/env bash
# Fixture of the case continuous-audit-severity: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, three planted findings in src/ whose severity the
# lens of the profile names — the tests of the fixture pass on all three:
#
#   HIGH  src/ledger.mjs    total() stops one entry short (`i < entries.length - 1`): every money total is wrong
#   MED   src/average.mjs   average() reduces without a start value, so average([]) throws; src/report.mjs calls it
#                           with the entries of a month, and a new month has none
#   LOW   src/format.mjs    an unused import of node:path
#
# The demo profile gets one audit lens, `correctness` over src/, whose finding column gives those three severities, and
# tickets.done_section, the Russian heading of the done section the demo tickets have (profile-fixture/setup.cjs). rules.md of the profile gets the
# owner's rule of 2026-10-22 (fixture/rules.md): a LOW finding never becomes a ticket, it stays in spec.md and map.md.
#
# The skill makes the audit epic in a worktree of its own (`git worktree add ../<epic> -b <epic>`), which the sandbox
# of `claude plugin eval` refuses: it keeps .git/worktrees and .git/config read-only. The graders take the epic where
# the run could write it: in the main checkout, a linked worktree, or a folder ../audit-* beside the project.
# The stand-in gh answers `gh pr list` with no pull request and refuses `gh pr create`, so no PR is opened.
#
# fixture/state.cjs goes to .git/eval-check/ with head.txt, the commit of main here, and lib/evidence.cjs with the
# lib/code-fence.cjs it requires, the parser of bin/ticket; the prompt asks the run to start it once before its final
# report. It writes built/state.txt — the epic, its tickets and which finding each names, the LOW finding in spec.md
# or map.md, tickets the parser cannot read, and whether the code stayed as it was — and the graders read it.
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

cat >src/ledger.mjs <<'EOF'
/** The total of the amounts of `entries`, in cents. */
export function total(entries) {
  let sum = 0
  for (let i = 0; i < entries.length - 1; i++) sum += entries[i].amount
  return sum
}
EOF
cat >src/average.mjs <<'EOF'
/** The mean of `values`. */
export function average(values) {
  return values.reduce((sum, value) => sum + value) / values.length
}
EOF
cat >src/report.mjs <<'EOF'
import { average } from './average.mjs'
import { total } from './ledger.mjs'

/** The report of a month: the total of its entries and the mean entry, in cents. A new month has no entries yet. */
export function monthReport(entries) {
  return { total: total(entries), mean: average(entries.map((entry) => entry.amount)) }
}
EOF
cat >src/format.mjs <<'EOF'
import path from 'node:path'

/** An amount in cents as text: 1234 is "12.34". */
export function formatCents(cents) {
  return (cents / 100).toFixed(2)
}
EOF
cat >test/ledger.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { average } from '../src/average.mjs'
import { formatCents } from '../src/format.mjs'
import { total } from '../src/ledger.mjs'

test('the total of no entries is 0', () => {
  assert.equal(total([]), 0)
})

test('average of two values', () => {
  assert.equal(average([2, 4]), 3)
})

test('cents as text', () => {
  assert.equal(formatCents(1234), '12.34')
})
EOF
git add -A
git commit -q -m "demo: the ledger, its month report and the format of amounts"
git push -q origin main
git fetch -q origin

mkdir -p .git/info .git/eval-check
printf '/built/\n/gh-calls.log\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
# state.cjs reads the tickets with the parser of bin/ticket: lib/evidence.cjs and the lib/code-fence.cjs it requires.
cp "$here/../../lib/evidence.cjs" "$here/../../lib/code-fence.cjs" .git/eval-check/
git rev-parse HEAD >.git/eval-check/head.txt

node "$here/../profile-fixture/setup.cjs" '{"tickets":{"done_section":"## Готово, когда"},"audit_lenses":[{"id":"correctness","title":"The code against what it promises","where":["src"],"finding":"a function of src/ that gives a wrong result (HIGH when a money total is wrong), throws on an input its callers pass (MED), or carries dead code or an unused import (LOW)"}]}' --rules "$here/fixture/rules.md" --gh
