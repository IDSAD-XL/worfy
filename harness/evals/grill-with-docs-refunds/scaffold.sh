#!/usr/bin/env bash
# Fixture of the case grill-with-docs-refunds: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, a small ledger with its documents: src/ledger.mjs
# sums entries, CONTEXT.md is the glossary in the format of skills/domain-modeling (terms Entry and Total), and
# docs/adr/0001-entries-in-one-file.md is its one ADR. The demo profile names both, as a worfy project does:
# docs.context.path CONTEXT.md and docs.adr_dir docs/adr (profile-fixture/setup.cjs).
#
# The prompt is `/worfy:grill-with-docs` with a plan for refunds that settles one term and one decision — a Refund is
# a new Entry with a negative amount that names the Entry it reverses, and an Entry is never changed — and leaves the
# rest open. fixture/state.cjs goes to .git/eval-check/ with head.txt, the commit of main here; the prompt asks the run
# to start it once before its final reply. It writes built/state.txt — whether the glossary or a new ADR records a
# negative Refund, whether the old terms stayed, and whether the code stayed as it was — for the regex graders, and
# built/decision.md, the Refund term and the new ADRs, for the llm grader that judges what they decide.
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

mkdir -p docs/adr
cat >src/ledger.mjs <<'EOF'
/** The Total of `entries`: the sum of their amounts, in cents. */
export function total(entries) {
  return entries.reduce((sum, entry) => sum + entry.amount, 0)
}
EOF
cat >test/ledger.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { total } from '../src/ledger.mjs'

test('total sums the amounts', () => {
  assert.equal(total([{ amount: 250 }, { amount: 100 }]), 350)
})
EOF
cat >CONTEXT.md <<'EOF'
# Ledger

The money a household spends, kept as a list of entries that the household and its auditors read.

## Language

**Entry**:
One movement of money on a date: an amount in cents and a note.
_Avoid_: Transaction, record

**Total**:
The sum of the amounts of the Entries of a period.
_Avoid_: Balance
EOF
cat >docs/adr/0001-entries-in-one-file.md <<'EOF'
# Entries in one JSON file

The ledger keeps all Entries in one JSON file in the repository, not in a database: a household writes a few
hundred Entries a year, and the auditors read the file with their own tools.
EOF
git add -A
git commit -q -m "demo: the ledger, its glossary and ADR 0001"
git push -q origin main
git fetch -q origin

mkdir -p .git/info .git/eval-check
printf '/built/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
git rev-parse HEAD >.git/eval-check/head.txt

node "$here/../profile-fixture/setup.cjs" '{"docs":{"context":{"path":"CONTEXT.md","vocabulary_section":null,"decided_in":null},"adr_dir":"docs/adr"}}'
