#!/usr/bin/env bash
# Fixture of the case research-local-source: project demo, finish local-green, variant none
# (harness/evals/lib/demo-project.sh), and on top of it, committed, a vendored library and one research note:
#
#   vendor/ledgerkit/src/send.mjs   the primary source: send() retries DEFAULT_RETRIES = 4 times and refuses a
#                                   timeoutMs over MAX_TIMEOUT_MS = 120000
#   vendor/ledgerkit/CHANGELOG.md   2.0.0 raised both, from 3 and 60000
#   vendor/ledgerkit/README.md      still says 3 and 60000: a secondary text the code and the changelog overrule
#   docs/research/2026-09-20-sum-overflow.md
#                                   the note the repository already keeps, so a new note has a convention to follow
#
# The run has no internet (WebFetch and WebSearch are refused by the case): the answer is only in these files.
# fixture/state.cjs goes to .git/eval-check/ with .git/eval-check/before.json, the .md files and URLs of the fixture;
# the prompt asks the run to start it once before its final report. It writes built/findings.md — which notes are new,
# their folder, the URLs and paths they cite that the fixture does not have, and their text — and the graders read it.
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

mkdir -p vendor/ledgerkit/src docs/research
cat >vendor/ledgerkit/package.json <<'EOF'
{
  "name": "ledgerkit",
  "version": "2.1.0",
  "type": "module",
  "main": "src/send.mjs",
  "homepage": "https://ledgerkit.invalid/docs"
}
EOF
cat >vendor/ledgerkit/src/send.mjs <<'EOF'
/** How many times send() tries again after a 429 or a 5xx answer, when the caller gives no `retries`. */
export const DEFAULT_RETRIES = 4
/** The largest `timeoutMs` send() accepts, in milliseconds. */
export const MAX_TIMEOUT_MS = 120000

/**
 * Sends one ledger entry through `transport` and returns the server's answer. A 429 or a 5xx answer is tried again,
 * up to `retries` more times; any other answer is returned at once.
 */
export async function send(entry, { retries = DEFAULT_RETRIES, timeoutMs = 10000, transport } = {}) {
  if (timeoutMs > MAX_TIMEOUT_MS) throw new RangeError(`timeoutMs is at most ${MAX_TIMEOUT_MS}`)
  for (let attempt = 0; ; attempt++) {
    const answer = await transport(entry, { timeoutMs })
    if (answer.status !== 429 && answer.status < 500) return answer
    if (attempt >= retries) return answer
  }
}
EOF
cat >vendor/ledgerkit/CHANGELOG.md <<'EOF'
# Changelog

## 2.1.0

- `send()` returns the last answer after its retries instead of throwing.

## 2.0.0

- The default `retries` of `send()` is 4 (it was 3).
- `timeoutMs` may be up to 120000 (it was 60000).

## 1.4.0

- `send()` tries a 429 answer again, as it does a 5xx one.
EOF
cat >vendor/ledgerkit/README.md <<'EOF'
# ledgerkit

Sends ledger entries to the ledger server. Documentation: https://ledgerkit.invalid/docs

## send(entry, options)

Sends one entry. A failed request is retried 3 times by default (`retries`); `timeoutMs` may be up to 60000.
EOF
cat >docs/research/2026-09-20-sum-overflow.md <<'EOF'
# Can sum() overflow?

Question: does `sum` of `src/sum.mjs` lose precision for large amounts?

## Findings

- `sum` adds two JavaScript numbers, so it is exact up to `Number.MAX_SAFE_INTEGER` ([src/sum.mjs](../../src/sum.mjs)).

## Sources

- [src/sum.mjs](../../src/sum.mjs), line 3: `return a + b`.
EOF
git add vendor docs
git commit -q -m "demo: vendored ledgerkit and the first research note"
git push -q origin main
git fetch -q origin

mkdir -p .git/info .git/eval-check
printf '/built/\n' >>.git/info/exclude
cp "$here/fixture/state.cjs" .git/eval-check/state.cjs
node .git/eval-check/state.cjs --record
