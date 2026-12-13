#!/usr/bin/env bash
# Tests of what holds a code PR in harness/bin/land besides a red push run of main. A main branch red on another machine
# (red_elsewhere): an open issue of its label holds the PRs its scope command names; documents, a main fix and the PRs it
# does not name merge; gh or the scope command failing waits unverified; read again under the lock. And the stage of a
# main push run in progress (workflow.main_stage_jobs): a code PR waits until the push run of
# the code commit before it has passed the jobs of the stage (lint-typecheck and linux-tests in worfy); a stage that passed,
# was skipped or lists no stage job; a newer run that covers an older one; cancelled runs and jobs; commits with documents
# only and commits of code with no push run; a red stage that names its culprit and writes the marker of a red main branch;
# --watch over a stage; a stage not finished after 30 min; jobs gh cannot read and a profile that names the stage wrong;
# land --check answering the same. The world is land.test.sh's (land-world.sh): a bare origin
# with PR refs, a clone as the orchestrator's checkout, node stubs for gh, ticket and the rest. gh is always the stub: no
# network, no real gh, no credential. Split from land.test.sh by theme, so each file stays inside the per-file time limit
# of test/harness-scripts-suite.ts (the macOS CI run 46370066782 cut land.test.sh off at 360 s with these cases in it).
# Run: bash harness/bin/tests/land-stage.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
# The gate registry and state folder of the marker of a red main branch (main-red-<key>.json), as in land.test.sh: one
# entry, key land-test, that matches every world under $T; gate_state <name> gives a world a state folder of its own.
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json"
gate_state() { GATE_STATE="$T/gate-$1"; mkdir -p "$GATE_STATE"; export CLAUDE_GATE_STATE="$(tn "$GATE_STATE")"; MR="$GATE_STATE/main-red-land-test.json"; }
gate_state default
# The project's documents rule (docs_only) the cases with a documents PR put into the state file, as in land.test.sh.
export DOCS_ONLY="node \"$(tn "$STUBS/docs-only.mjs")\""
# The push runs of main, as land.test.sh's red-main cases give them.
# sha <c>: a SHA of 40 times the character c
sha() { printf "$1%.0s" $(seq 1 40); }
# mrun <id> <sha> <status> <conclusion> <attempt> <createdAt> [<updatedAt>]: one push run of main as `gh run list --json` prints it
mrun() { printf '{"databaseId":%s,"headSha":"%s","status":"%s","conclusion":"%s","attempt":%s,"createdAt":"%s","updatedAt":"%s","url":"https://github.com/o/r/actions/runs/%s"}' "$1" "$2" "$3" "$4" "$5" "$6" "${7:-$6}" "$1"; }
# main_runs <run>…: the push runs of main, newest first
main_runs() { local s="" sep=""; for r in "$@"; do s="$s$sep$r"; sep=","; done; printf '[%s]\n' "$s" >"$GHD/main-runs"; }
# docs_pr <N>: PR N changes documents only: one note under notes/, its name in Cyrillic with a space, a path git would quote
docs_pr() {
    git -C "$W/seed" checkout -q -b "d$1" main && mkdir -p "$W/seed/notes" && echo note >"$W/seed/notes/заметка $1.md" && git -C "$W/seed" add -A \
        && git -C "$W/seed" commit -q -m "docs $1" && git -C "$W/seed" push -q origin "d$1:refs/pull/$1/head" && git -C "$W/seed" checkout -q main
}
# C2: the commit the issue of the red_elsewhere cases names, as in land.test.sh
C2="$(sha 2)"

# --- main red on another machine (red_elsewhere): an open issue of its label holds the PRs its scope command names ------
# e.g. the label pc-main-red and the project's scope command on <base> <head> (exit 1 — the PR needs that machine)
export NEEDS="node \"$(tn "$STUBS/scope.mjs")\" <base> <head>"
elsewhere() { edit 's.red_elsewhere={label:"pc-main-red",needs:process.env.NEEDS}'; }
issue_open() { printf '[{"number":1513,"title":"PC gate full red on %s","url":"https://github.com/o/r/issues/1513"}]\n' "$C2" >"$GHD/issues"; }
HELD_REASON="#1 waits: main is red elsewhere: open pc-main-red issue #1513 \"PC gate full red on $C2\" https://github.com/o/r/issues/1513 — the PR needs that machine (red_elsewhere.needs exit 1) and waits until the issue is closed"
new_world elsewhere 1 2
state 1 2
elsewhere; issue_open
echo 0 >"$GHD/scope-$(head_of 2)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merged_of 1)" = 0 ] && grep -qxF "$HELD_REASON" "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' && [ "$(q "$S" 's.prs[0].result.kind')" = waits ] \
    && ok "red elsewhere: an open issue of the label holds a PR the scope command names (exit 1); the reason names the issue, its title and URL; exit 3" || bad "red elsewhere held: exit $rc: $(cat "$W/out")"
[ "$(merged_of 2)" = 1 ] && grep -q '^#2 merged ' "$W/out" && grep -q "Z #2: red_elsewhere.needs exit 0 — merged while pc-main-red issue #1513 is open" "$W/state.log" \
    && ok "red elsewhere: a PR the scope command does not name (exit 0) merges while the issue is open, the log says why" || bad "red elsewhere runner: $(cat "$W/out") $(grep '#2' "$W/state.log")"
grep -qx 'issue list --label pc-main-red --state open --json number,title,url' "$GHD/log" \
    && ok "red elsewhere: the open issues come from gh issue list --label <label> --state open" || bad "red elsewhere gh: $(grep '^issue' "$GHD/log")"
fork1="$(git -C "$W/origin.git" rev-parse "$(head_of 1)~1")"
grep -qx "$fork1 $(head_of 1) cwd=repo" "$GHD/scope.log" \
    && ok "red elsewhere: the scope command gets the PR's fork point and head, in the checkout of the main branch" || bad "red elsewhere scope args: $(cat "$GHD/scope.log" 2>/dev/null) want $fork1"
# a PR with documents only and a PR marked main_fix merge while the issue is open; the scope command is not asked
new_world elsewhere-docs 1
docs_pr 2
state 2
edit 's.docs_only=process.env.DOCS_ONLY'
elsewhere; issue_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 2)" = 1 ] && [ ! -e "$GHD/scope.log" ] && grep -q 'Z #2: documents only — merged while pc-main-red issue #1513 is open' "$W/state.log" \
    && ok "red elsewhere: a PR with documents only merges while the issue is open, the log says why" || bad "red elsewhere docs: exit $rc: $(cat "$W/out")"
new_world elsewhere-fix 1
state 1
edit 's.prs[0].main_fix=true'
elsewhere; issue_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && [ ! -e "$GHD/scope.log" ] && grep -q 'Z #1: main_fix — not held by open pc-main-red issues' "$W/state.log" \
    && ok "red elsewhere: a PR marked main_fix merges while the issue is open, the log says why" || bad "red elsewhere fix: exit $rc: $(cat "$W/out")"
# gh unable to read the issues, a scope command that exits neither 0 nor 1: the PR waits unverified, no merge
new_world elsewhere-ghfail 1
state 1
elsewhere; issue_open; : >"$GHD/issues-fail"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: the open pc-main-red issues: gh exit 1: HTTP 502' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "red elsewhere: gh issue list fails -> the PR waits (unverified), no merge" || bad "red elsewhere gh fail: exit $rc: $(cat "$W/out")"
new_world elsewhere-scopefail 1
state 1
elsewhere; issue_open; echo 2 >"$GHD/scope-$(head_of 1)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: main is red elsewhere: open pc-main-red issue #1513 .* — red_elsewhere.needs exit 2, not 0 or 1: unverified, the PR waits' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "red elsewhere: a scope command that exits neither 0 nor 1 -> the PR waits (unverified), no merge" || bad "red elsewhere scope fail: exit $rc: $(cat "$W/out")"
# no open issue: the PR merges and the scope command is not asked; without red_elsewhere no issue is read at all
new_world elsewhere-closed 1
state 1
elsewhere
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && [ ! -e "$GHD/scope.log" ] \
    && ok "red elsewhere: no open issue of the label -> the PR merges, the scope command is not asked" || bad "red elsewhere closed: exit $rc: $(cat "$W/out")"
new_world elsewhere-off 1
state 1
issue_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ! grep -q '^issue list' "$GHD/log" \
    && ok "red elsewhere: without red_elsewhere in the state file land reads no issue and merges as before" || bad "red elsewhere off: exit $rc: $(cat "$W/out")"
# read again under the lock: the issue opened while land waited for it
new_world elsewhere-lock 1
state 1
elsewhere
mkdir "$LAND_TEST_LOCK" "$GHD/on-sleep"; : >"$GHD/unlock-on-sleep"
issue_open; mv "$GHD/issues" "$GHD/on-sleep/issues"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$HELD_REASON" "$W/out" && [ ! -e "$LAND_TEST_LOCK" ] \
    && ok "red elsewhere: read again under the lock; the issue opened while land waited, no merge" || bad "red elsewhere lock: exit $rc: $(cat "$W/out")"

# --- the stage of a push run in progress (workflow.main_stage_jobs): a code PR waits until its lint-typecheck and linux-tests pass
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# stage_on: the profile names the stage of a push run, as worfy's does
stage_on() { echo '{"workflow":{"main_stage_jobs":["lint-typecheck","linux-tests"]}}' >"$GHD/profile.json"; }
# job <name> <status> [<conclusion>] [<completed_at>]: one job as the jobs of a run list it
job() { printf '{"name":"%s","status":"%s","conclusion":%s,"completed_at":%s}' "$1" "$2" "$([ -n "${3:-}" ] && printf '"%s"' "$3" || echo null)" "$([ -n "${4:-}" ] && printf '"%s"' "$4" || echo null)"; }
# jobs_of <run id> <job>…: the jobs of that run
jobs_of() { local id="$1" s="" sep=""; shift; for j in "$@"; do s="$s$sep$j"; sep=","; done; printf '{"total_count":%s,"jobs":[%s]}\n' "$#" "$s" >"$GHD/jobs-$id"; }
# main_push <file> [<committer date>]: a commit of code on main of the origin that adds <file>; its SHA in $TIP
main_push() {
    echo x >"$W/seed/$1" && git -C "$W/seed" add -A && GIT_COMMITTER_DATE="${2:-}" git -C "$W/seed" commit -q -m "main $1" && git -C "$W/seed" push -q origin main
    TIP="$(git -C "$W/seed" rev-parse HEAD)"
}
# base_run: push run 1 of the first commit of main, green (main holds no commit of code newer than a run but those a case adds)
base_run() { mrun 1 "$(git -C "$W/origin.git" rev-list --max-parents=0 main)" completed success 1 2026-11-09T09:00:00Z 2026-11-09T09:40:00Z; }
# stage_run [<createdAt>]: a commit of code on main, C5 (the merge of #42), its push run 5 in progress above the green run 1
stage_run() {
    main_push c5.txt; C5="$TIP"
    main_runs "$(mrun 5 "$C5" in_progress "" 1 "${1:-$NOW}")" "$(base_run)"
    printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"
}
# two_runs: commits C5 (#42) and C6 (#43) on main, push runs 5 and 6 in progress above the green run 1
two_runs() {
    main_push c5.txt; C5="$TIP"; main_push c6.txt; C6="$TIP"
    main_runs "$(mrun 6 "$C6" in_progress "" 1 "$NOW")" "$(mrun 5 "$C5" in_progress "" 1 "$NOW")" "$(base_run)"
    printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"; printf '[{"number":43,"merge_commit_sha":"%s"}]' "$C6" >"$GHD/pulls-$C6"
}
# the stage still running: linux-tests (2/4) in progress, macOS too
stage_open() {
    jobs_of "${1:-5}" "$(job changes completed success)" "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' in_progress)" \
        "$(job 'linux-tests (3/4)' completed success)" "$(job 'linux-tests (4/4)' completed success)" "$(job macos-tests in_progress)"
}
# the stage green, macOS and Windows still running
stage_green() {
    jobs_of "${1:-5}" "$(job changes completed success)" "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' completed success)" \
        "$(job 'linux-tests (3/4)' completed success)" "$(job 'linux-tests (4/4)' completed success)" "$(job macos-tests in_progress)" "$(job windows queued)"
}
# the stage red: linux-tests (3/4) failed at 10:20, (1/4) at 10:25 (listed first), (2/4) still running
stage_red() {
    jobs_of "${1:-5}" "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed failure 2026-11-09T10:25:00Z)" "$(job 'linux-tests (2/4)' in_progress)" \
        "$(job 'linux-tests (3/4)' completed failure 2026-11-09T10:20:00Z)" "$(job 'linux-tests (4/4)' completed success)" "$(job macos-tests in_progress)"
}
STAGE_REASON='#1 waits: main push run https://github.com/o/r/actions/runs/5 of #42 has not passed lint-typecheck and linux-tests yet'
new_world stage-open 1
state 1
stage_on; stage_run; stage_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$STAGE_REASON" "$W/out" && [ "$(q "$S" 's.prs[0].result.kind')" = ci ] && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && grep -q '^api repos/{owner}/{repo}/actions/runs/5/jobs' "$GHD/log" \
    && ok "stage: the push run of #42 in progress, linux-tests (2/4) still running -> the code PR waits for CI, the reason names the run and #42" || bad "stage open: exit $rc: $(cat "$W/out")"
new_world stage-off 1
state 1
stage_run; stage_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ! grep -q '/jobs' "$GHD/log" \
    && ok "stage: without workflow.main_stage_jobs a push run in progress is passed over as before, no job read, merged" || bad "stage off: exit $rc: $(cat "$W/out")"
new_world stage-green 1
state 1
stage_on; stage_run; stage_green
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ! grep -q 'main red\|has not passed' "$W/out" \
    && ok "stage: lint-typecheck and every linux-tests green, macOS and Windows still running -> merged" || bad "stage green: exit $rc: $(cat "$W/out")"
# a skipped job of the stage passes beside a green job of the same entry
new_world stage-skipped 1
state 1
stage_on; stage_run
jobs_of 5 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' completed skipped)" "$(job macos-tests in_progress)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ok "stage: one linux-tests job green, another skipped -> passed, merged" || bad "stage skipped: exit $rc: $(cat "$W/out")"
# a stage with no green job of an entry (linux-tests skipped as a whole, listed under its bare name: a commit the scope gives
# no tests, or a failed job changes) neither passes nor covers an older run: the older run decides
new_world stage-none-red 1
state 1
stage_on; two_runs
jobs_of 6 "$(job changes completed success)" "$(job lint-typecheck completed success)" "$(job linux-tests completed skipped)" "$(job macos-tests in_progress)"
stage_red 5
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q "^#1 waits: main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z)" "$W/out" \
    && ok "stage: linux-tests skipped as a whole in the newer run gives no verdict, the older run's red stage makes main red" || bad "stage none red: exit $rc: $(cat "$W/out")"
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q "^#1 waits: main red since ${C5:0:8} (#42" "$W/out" \
    && ok "stage: land --check says the same over the skipped stage -> not ready, exit 1" || bad "stage none red check: exit $rc: $(cat "$W/out")"
# changes failed and both stage jobs skipped in the newer run 6: still in progress it holds code PRs until its verdict;
# finished green it covers nothing, and the older run's open stage holds them
for newer in running finished; do
    new_world "stage-none-open-$newer" 1
    state 1
    stage_on; two_runs
    [ "$newer" = finished ] && main_runs "$(mrun 6 "$C6" completed success 1 "$NOW")" "$(mrun 5 "$C5" in_progress "" 1 "$NOW")" "$(base_run)"
    jobs_of 6 "$(job changes completed failure)" "$(job lint-typecheck completed skipped)" "$(job linux-tests completed skipped)"
    stage_open 5
    if [ "$newer" = running ]; then want='#1 waits: main push run https://github.com/o/r/actions/runs/6 of #43 has not passed lint-typecheck and linux-tests yet'; else want="$STAGE_REASON"; fi
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$want" "$W/out" && [ "$(q "$S" 's.prs[0].result.kind')" = ci ] \
        && ok "stage: changes failed, both stage jobs skipped in the newer run $newer -> the code PR waits for CI (${want##*runs/})" || bad "stage none open $newer: exit $rc: $(cat "$W/out")"
done
# the only push run of code above the green one finished cancelled: its stage never passed, the code PR waits (unverified:
# nothing moves until someone reruns it)
new_world stage-run-cancelled 1
state 1
stage_on; stage_run
main_runs "$(mrun 5 "$C5" completed cancelled 1 "$NOW" "$NOW")" "$(base_run)"
jobs_of 5 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' completed cancelled)"
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/sleep.log" ] && [ "$(q "$S" 's.prs[0].result.kind')" = waits ] \
    && grep -qxF '#1 waits: main push run https://github.com/o/r/actions/runs/5 of #42 was cancelled before lint-typecheck and linux-tests passed — unverified, rerun it' "$W/out" \
    && ok "stage: the push run of #42 finished cancelled before its stage passed -> the code PR waits (unverified), no further pass" || bad "stage run cancelled: exit $rc: $(cat "$W/out")"
# a run just created: no job of the stage listed yet, or only changes -> the PR waits
for listed_jobs in none changes; do
    new_world "stage-early-$listed_jobs" 1
    state 1
    stage_on; stage_run
    if [ "$listed_jobs" = none ]; then jobs_of 5; else jobs_of 5 "$(job changes in_progress)"; fi
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$STAGE_REASON" "$W/out" && [ "$(q "$S" 's.prs[0].result.kind')" = ci ] \
        && ok "stage: a run with $listed_jobs of its jobs listed yet -> the code PR waits for CI" || bad "stage early $listed_jobs: exit $rc: $(cat "$W/out")"
done
# a cancelled job of the stage does not pass it: the PR waits
new_world stage-cancelled 1
state 1
stage_on; stage_run
jobs_of 5 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/4)' completed success)" "$(job 'linux-tests (2/4)' completed cancelled)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$STAGE_REASON" "$W/out" && ok "stage: a cancelled linux-tests job -> the stage has not passed, the PR waits" || bad "stage cancelled: exit $rc: $(cat "$W/out")"
# a red job of the stage while the run goes on: main is red now, the culprit is #42, since the first red job finished
new_world stage-red 1
gate_state stage-red
state 1
stage_on; stage_run; stage_red
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] \
    && grep -qxF "#1 waits: main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z), run https://github.com/o/r/actions/runs/5 — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42" "$W/out" \
    && grep -qxF "main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z) — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42" "$W/out" \
    && [ "$(q "$MR" 's.pr')" = 42 ] && [ "$(q "$MR" 's.since')" = 2026-11-09T10:20:00Z ] \
    && ok "stage: linux-tests red while the run goes on -> main red, culprit #42, 1 h from the first red job, the marker written" || bad "stage red: exit $rc: $(cat "$W/out")"
# the run finished red later: the hour still runs from the first red job of its stage, not from the end of the run
main_runs "$(mrun 5 "$C5" completed failure 1 "$NOW" 2026-11-09T10:55:00Z)" "$(base_run)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z) — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42" "$W/out" \
    && [ "$(q "$MR" 's.since')" = 2026-11-09T10:20:00Z ] \
    && ok "stage: the red run finished at 10:55 -> main red since 10:20 still, the first red job of its stage" || bad "stage red finished: exit $rc: $(cat "$W/out")"
# A push to main runs the macOS jobs of its newest commit only (worfy's ci.yml): GitHub cancels the
# waiting macOS job of an older push when a newer push comes, and that run ends cancelled, its stage passed. Commits C5
# (#42) and C6 (#43) have such runs between the green run 1 and the red run 7 of C7 (#44): a red macOS job of run 7 may be
# the code of any of the three, so the line names them all; a red job of the stage is C7's own, as before.
superseded_runs() {
    main_push c5.txt; C5="$TIP"; main_push c6.txt; C6="$TIP"; main_push c7.txt; C7="$TIP"
    main_runs "$(mrun 7 "$C7" completed failure 1 2026-11-09T10:00:00Z 2026-11-09T10:50:00Z)" "$(mrun 6 "$C6" completed cancelled 1 2026-11-09T09:50:00Z 2026-11-09T10:30:00Z)" \
        "$(mrun 5 "$C5" completed cancelled 1 2026-11-09T09:40:00Z 2026-11-09T10:20:00Z)" "$(base_run)"
    printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"; printf '[{"number":43,"merge_commit_sha":"%s"}]' "$C6" >"$GHD/pulls-$C6"
    printf '[{"number":44,"merge_commit_sha":"%s"}]' "$C7" >"$GHD/pulls-$C7"
    for id in 1 5 6; do
        jobs_of "$id" "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed "$([ "$id" = 1 ] && echo success || echo cancelled)")"
    done
}
new_world stage-superseded 1
gate_state stage-superseded
state 1
stage_on; superseded_runs
jobs_of 7 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed failure 2026-11-09T10:45:00Z)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
SUPERSEDED_LINE="main red since ${C7:0:8} (#44, 2026-11-09T10:50:00Z; or #42 and #43 before it, whose push runs were cancelled) — code PRs wait; fix forward until 2026-11-09T11:50:00Z, then revert the culprit among #42, #43 and #44"
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$SUPERSEDED_LINE" "$W/out" \
    && grep -qxF "#1 waits: main red since ${C7:0:8} (#44, 2026-11-09T10:50:00Z; or #42 and #43 before it, whose push runs were cancelled), run https://github.com/o/r/actions/runs/7 — code PRs wait; fix forward until 2026-11-09T11:50:00Z, then revert the culprit among #42, #43 and #44" "$W/out" \
    && [ "$(q "$MR" 's.pr')" = 44 ] && [ "$(q "$MR" 's.line')" = "$SUPERSEDED_LINE" ] \
    && ok "stage: macos-e2e red in run 7 of #44, the runs of #42 and #43 between it and the green one cancelled -> the line names all three, the marker keeps #44" || bad "stage superseded: exit $rc: $(cat "$W/out")"
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -qF "main red since ${C7:0:8} (#44, 2026-11-09T10:50:00Z; or #42 and #43 before it, whose push runs were cancelled)" "$W/out" \
    && ok "stage: land --check names the same three PRs -> not ready, exit 1" || bad "stage superseded check: exit $rc: $(cat "$W/out")"
new_world stage-superseded-stage-red 1
state 1
stage_on; superseded_runs
jobs_of 7 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed failure 2026-11-09T10:25:00Z)" "$(job 'macos-e2e (1/3)' completed success)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "main red since ${C7:0:8} (#44, 2026-11-09T10:25:00Z) — code PRs wait; fix forward until 2026-11-09T11:25:00Z, then revert #44" "$W/out" \
    && ok "stage: linux-tests red in run 7 of #44, whose stage passed in the cancelled runs of #42 and #43 -> the culprit is #44 alone" || bad "stage superseded stage red: exit $rc: $(cat "$W/out")"
# Red A, cancelled B, red C: run 5 of C5 (#42) is the first red run after the green run 1, so #42 is the culprit. The
# cancelled run 6 of C6 (#43) lies between the two red runs, above the culprit, not below it: #43 is no suspect.
new_world stage-red-cancelled-red 1
gate_state stage-red-cancelled-red
state 1
stage_on
main_push c5.txt; C5="$TIP"; main_push c6.txt; C6="$TIP"; main_push c7.txt; C7="$TIP"
main_runs "$(mrun 7 "$C7" completed failure 1 2026-11-09T10:00:00Z 2026-11-09T10:50:00Z)" "$(mrun 6 "$C6" completed cancelled 1 2026-11-09T09:50:00Z 2026-11-09T10:30:00Z)" \
    "$(mrun 5 "$C5" completed failure 1 2026-11-09T09:40:00Z 2026-11-09T10:20:00Z)" "$(base_run)"
printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"; printf '[{"number":43,"merge_commit_sha":"%s"}]' "$C6" >"$GHD/pulls-$C6"
printf '[{"number":44,"merge_commit_sha":"%s"}]' "$C7" >"$GHD/pulls-$C7"
jobs_of 1 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed success)"
jobs_of 5 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed failure 2026-11-09T10:15:00Z)"
jobs_of 6 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed cancelled)"
jobs_of 7 "$(job lint-typecheck completed success)" "$(job 'linux-tests (1/3)' completed success)" "$(job 'macos-e2e (1/3)' completed failure 2026-11-09T10:45:00Z)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
RED_CANCELLED_RED_LINE="main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z) — code PRs wait; fix forward until 2026-11-09T11:20:00Z, then revert #42"
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$RED_CANCELLED_RED_LINE" "$W/out" && ! grep -qF '#43' "$W/out" \
    && [ "$(q "$MR" 's.pr')" = 42 ] && [ "$(q "$MR" 's.line')" = "$RED_CANCELLED_RED_LINE" ] \
    && ok "stage: red run 5 of #42, cancelled run 6 of #43, red run 7 of #44 -> the culprit is #42 alone, no 'or #43'" || bad "stage red cancelled red: exit $rc: $(cat "$W/out")"
# --watch: the red run in progress is the culprit, not a newer run that may bring a green verdict: no further pass
new_world stage-red-watch 1
state 1
stage_on; stage_run; stage_red
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/sleep.log" ] && [ "$(q "$S" 's.prs[0].result.kind')" = waits ] \
    && grep -q "^#1 waits: main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z)" "$W/out" \
    && ok "stage: --watch, a red stage job in the run in progress -> the red reason, waits, no further pass" || bad "stage red watch: exit $rc sleeps $(wc -l <"$GHD/sleep.log" 2>/dev/null): $(cat "$W/out")"
# a red stage job in the newer run 6 in progress; the jobs of the older run 5 in progress cannot be read: still red by #43
new_world stage-red-older-unread 1
state 1
stage_on; two_runs; stage_red 6; : >"$GHD/jobs-fail-5"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q "^#1 waits: main red since ${C6:0:8} (#43, 2026-11-09T10:20:00Z)" "$W/out" \
    && grep -q "push run 5 (in progress): its jobs cannot be read" "$W/state.log" \
    && ok "stage: the jobs of an older run in progress cannot be read below a red one -> main red by #43 still, logged" || bad "stage red older unread: exit $rc: $(cat "$W/out")"
# a PR with documents only and a PR marked main_fix do not wait for the stage, nor for a stage land cannot read
# (bad-field: the stand-in profile prints the field unchecked; the real bin/profile refuses such a profile, exit 1, and
# then every PR waits — profile.test.sh)
new_world stage-docs 1
docs_pr 2
state 1 2
edit 's.docs_only=process.env.DOCS_ONLY'
stage_on; stage_run; stage_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merged_of 2)" = 1 ] && [ "$(merged_of 1)" = 0 ] && grep -qxF "$STAGE_REASON" "$W/out" \
    && ok "stage: a PR with documents only merges while the stage runs, the code PR waits" || bad "stage docs: exit $rc: $(cat "$W/out")"
for unreadable in jobs-fail bad-field; do
    new_world "stage-docs-$unreadable" 1
    docs_pr 2
    state 2
    edit 's.docs_only=process.env.DOCS_ONLY'
    stage_on; stage_run
    if [ "$unreadable" = jobs-fail ]; then : >"$GHD/jobs-fail"; else echo '{"workflow":{"main_stage_jobs":[]}}' >"$GHD/profile.json"; fi
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$(merged_of 2)" = 1 ] && grep -q '^#2 merged ' "$W/out" \
        && ok "stage: $unreadable -> a PR with documents only still merges" || bad "stage docs $unreadable: exit $rc: $(cat "$W/out")"
done
new_world stage-fix 1
state 1
edit 's.prs[0].main_fix=true'
stage_on; stage_run; stage_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ok "stage: a PR marked main_fix merges while the stage runs" || bad "stage main_fix: exit $rc: $(cat "$W/out")"
# the push run of a commit with documents only gives no wait: its jobs are not read
new_world stage-docsrun 1
state 1
stage_on
mkdir -p "$W/seed/.scratch/e/issues" && echo note >"$W/seed/.scratch/e/issues/09.md" && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m docs && git -C "$W/seed" push -q origin main
docs_sha="$(git -C "$W/seed" rev-parse HEAD)"
main_runs "$(mrun 5 "$docs_sha" in_progress "" 1 "$NOW")" "$(base_run)"; stage_open
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ! grep -q 'runs/5/jobs' "$GHD/log" \
    && ok "stage: the push run of a documents-only commit in progress is not waited for, its jobs not read" || bad "stage docs run: exit $rc: $(cat "$W/out")"
# a newer push run whose stage passed covers an older one still in its stage (main holds both merges)
new_world stage-newer 1
state 1
stage_on; two_runs; stage_green 6; stage_open 5
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ! grep -q 'runs/5/jobs' "$GHD/log" \
    && ok "stage: a newer push run past its stage covers an older one still in it -> merged, the older one's jobs not read" || bad "stage newer: exit $rc: $(cat "$W/out")"
# the newest push run still in its stage holds code PRs, whether the older one passed or is in its stage too
for older in green open; do
    new_world "stage-older-$older" 1
    state 1
    stage_on; two_runs; stage_open 6; "stage_$older" 5
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF '#1 waits: main push run https://github.com/o/r/actions/runs/6 of #43 has not passed lint-typecheck and linux-tests yet' "$W/out" \
        && ok "stage: the newest push run (#43) still in its stage holds code PRs, the older one $older" || bad "stage older $older: exit $rc: $(cat "$W/out")"
done
# two code PRs in one pass: the second waits for the push run of the first one's merge, which has not started yet
new_world stage-two 1 2
state 1 2
stage_on; main_runs "$(base_run)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
m1="$(q "$S" 's.prs[0].result.sha')"
[ "$rc" = 3 ] && [ "$(merged_of 1)" = 1 ] && [ "$(merged_of 2)" = 0 ] && grep -qxF "#2 waits: main push run of #1 (${m1:0:8}) has not started yet" "$W/out" \
    && [ "$(q "$S" 's.prs[1].result.kind')" = ci ] \
    && ok "stage: two code PRs in one pass -> #1 merges, #2 waits for the push run of #1's merge" || bad "stage two: exit $rc: $(cat "$W/out")"
# the tip of main is code with no push run yet (merged by someone else): code PRs wait; no run 30 min after the commit — unverified
new_world stage-norun 1
state 1
stage_on; main_push c5.txt; main_runs "$(base_run)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: main push run of ${TIP:0:8} has not started yet" "$W/out" && [ "$(q "$S" 's.prs[0].result.kind')" = ci ] \
    && ok "stage: the tip of main is code with no push run yet -> the code PR waits for CI" || bad "stage no run: exit $rc: $(cat "$W/out")"
new_world stage-norun-old 1
state 1
stage_on; main_push c5.txt 2026-11-09T10:00:00Z; main_runs "$(base_run)"
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/sleep.log" ] && [ "$(q "$S" 's.prs[0].result.kind')" = waits ] \
    && grep -qxF "#1 waits: main push run of ${TIP:0:8} has not started in 30 min — unverified, look at the CI of main" "$W/out" \
    && ok "stage: no push run 30 min after the tip's commit -> waits (unverified), no further pass" || bad "stage no run old: exit $rc: $(cat "$W/out")"
# main_docs: a commit with documents only (inside the tickets root) on main of the origin; its SHA in $DOC
main_docs() {
    mkdir -p "$W/seed/.scratch/e/issues" && echo note >>"$W/seed/.scratch/e/issues/09.md" && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m docs && git -C "$W/seed" push -q origin main
    DOC="$(git -C "$W/seed" rev-parse HEAD)"
}
# a commit with documents only above a commit of code with no run, the documents commit with a finished run or none: the
# code commit's run is still awaited
for docrun in with without; do
    new_world "stage-norun-under-docs-$docrun" 1
    state 1
    stage_on; main_push c5.txt; code="$TIP"; main_docs
    if [ "$docrun" = with ]; then main_runs "$(mrun 6 "$DOC" completed success 1 "$NOW")" "$(base_run)"; else main_runs "$(base_run)"; fi
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: main push run of ${code:0:8} has not started yet" "$W/out" \
        && ok "stage: a documents commit $docrun a run above a code commit with no run -> the code PR waits for the code commit's run" || bad "stage norun under docs $docrun: exit $rc: $(cat "$W/out")"
done
# a code commit with a run above a code commit with none: that run checks both, no wait for the one below
new_world stage-norun-covered 1
state 1
stage_on; main_push c5.txt; main_push c6.txt; C6="$TIP"
main_runs "$(mrun 6 "$C6" completed success 1 "$NOW")" "$(base_run)"; stage_green 6
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ok "stage: a code commit with a green run above one with no run -> covered, merged" || bad "stage norun covered: exit $rc: $(cat "$W/out")"
# --watch: no PR is listed for the runless tip at first; once GitHub lists #42 and its run is red, the reason names #42
new_world stage-norun-later 1
state 1
stage_on; main_push c5.txt; C5="$TIP"; main_runs "$(base_run)"; mkdir "$GHD/on-sleep"
printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/on-sleep/pulls-$C5"
printf '[%s,%s]\n' "$(mrun 5 "$C5" completed failure 1 "$NOW" 2026-11-09T10:55:00Z)" "$(base_run)" >"$GHD/on-sleep/main-runs"
stage_red 5 && mv "$GHD/jobs-5" "$GHD/on-sleep/jobs-5"
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q "^#1 waits: main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z)" "$W/out" \
    && ok "stage: --watch, no PR listed for the commit at first, #42 later -> the red reason names #42 (no PR is not kept)" || bad "stage norun later: exit $rc: $(cat "$W/out")"
# a code commit with no run older than the oldest run listed is beyond the runs: no wait for it
new_world stage-norun-beyond 1
state 1
stage_on; main_push c5.txt 2026-11-01T00:00:00Z; main_runs "$(base_run)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ok "stage: a runless code commit older than the oldest run listed -> beyond the runs, merged" || bad "stage norun beyond: exit $rc: $(cat "$W/out")"
# a finished green run whose stage was skipped as a whole (a commit counted as code that the CI scope gives no tests: here
# HANDOFF.md, with no docs_only rule) or that lists no stage job gives no verdict: the red stage below it holds, for land
# and for land --check alike
for finished in skipped nojobs; do
    new_world "stage-finished-$finished" 1
    state 1
    stage_on; main_push c5.txt; C5="$TIP"; main_push HANDOFF.md; C6="$TIP"
    main_runs "$(mrun 6 "$C6" completed success 1 "$NOW")" "$(mrun 5 "$C5" in_progress "" 1 2026-11-09T10:00:00Z)" "$(base_run)"
    printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"
    if [ "$finished" = skipped ]; then jobs_of 6 "$(job changes completed success)" "$(job lint-typecheck completed success)" "$(job linux-tests completed skipped)"; fi
    stage_red 5
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q "^#1 waits: main red since ${C5:0:8} (#42, 2026-11-09T10:20:00Z)" "$W/out" \
        && ok "stage: a finished green run with its stage $finished gives no verdict -> main red by the run below" || bad "stage finished $finished: exit $rc: $(cat "$W/out")"
    echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
    echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -q "^#1 waits: main red since ${C5:0:8} (#42" "$W/out" \
        && ok "stage: land --check agrees over the finished run with its stage $finished -> not ready, exit 1" || bad "stage finished $finished check: exit $rc: $(cat "$W/out")"
done
# a code commit C5 with no run under HANDOFF.md, whose finished green run skipped the stage: land (docs_only calls it
# documents) and land --check (no docs_only: code, but its run gives no verdict) both go past it to C5 and wait
new_world stage-norun-under-silent 1
state 1
edit 's.docs_only=process.env.DOCS_ONLY'
stage_on; main_push c5.txt; C5="$TIP"; main_push HANDOFF.md
main_runs "$(mrun 6 "$TIP" completed success 1 "$NOW")" "$(base_run)"
jobs_of 6 "$(job changes completed success)" "$(job lint-typecheck completed success)" "$(job linux-tests completed skipped)"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: main push run of ${C5:0:8} has not started yet" "$W/out" \
    && ok "stage: a runless code commit under a documents commit with a green run -> land waits for its run" || bad "stage norun under silent: exit $rc: $(cat "$W/out")"
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && [ "$(cat "$W/out")" = "#1 waits: main push run of ${C5:0:8} has not started yet" ] \
    && ok "stage: land --check agrees: past the run that skipped its stage to the runless code commit -> not ready, exit 1" || bad "stage norun under silent check: exit $rc: $(cat "$W/out")"
# the jobs of a finished red run cannot be read: still red, since the end of the run, logged
new_world stage-red-nojobs 1
state 1
stage_on; main_push c5.txt; C5="$TIP"
main_runs "$(mrun 5 "$C5" completed failure 1 "$NOW" 2026-11-09T10:55:00Z)" "$(base_run)"
printf '[{"number":42,"merge_commit_sha":"%s"}]' "$C5" >"$GHD/pulls-$C5"; : >"$GHD/jobs-fail"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "main red since ${C5:0:8} (#42, 2026-11-09T10:55:00Z) — code PRs wait; fix forward until 2026-11-09T11:55:00Z, then revert #42" "$W/out" \
    && grep -q "push run 5: the time of its red stage job is not known" "$W/state.log" \
    && ok "stage: the jobs of a finished red run cannot be read -> red since the end of the run, logged" || bad "stage red no jobs: exit $rc: $(cat "$W/out")"
# --watch: the push run of #1's merge comes with a red stage; the PR of that merge is named by land's own merge (the
# commit's PRs gh lists hold none here), not "no PR" from the first reading
new_world stage-watch-culprit 1 2
gate_state stage-watch-culprit
state 1 2
stage_on; main_runs "$(base_run)"; mkdir "$GHD/on-sleep"
printf '[%s,%s]\n' "$(mrun 7 @main@ completed failure 1 "$NOW" 2026-11-09T10:55:00Z)" "$(base_run)" >"$GHD/on-sleep/main-runs"
stage_red 7 && mv "$GHD/jobs-7" "$GHD/on-sleep/jobs-7"
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
m1="$(q "$S" 's.prs[0].result.sha')"
[ "$(merged_of 1)" = 1 ] && [ "$(merged_of 2)" = 0 ] && grep -q "^#2 waits: main red since ${m1:0:8} (#1, 2026-11-09T10:20:00Z)" "$W/out" && [ "$(q "$MR" 's.pr')" = 1 ] \
    && ok "stage: --watch, the run of #1's merge turns red -> the reason and the marker name #1" || bad "stage watch culprit: exit $rc: $(cat "$W/out")"
# --watch passes again while the stage runs and merges once it is green
new_world stage-watch 1
state 1
stage_on; stage_run; stage_open
mkdir "$GHD/on-sleep"; stage_green && mv "$GHD/jobs-5" "$GHD/on-sleep/jobs-5"; stage_open
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && [ "$(cat "$GHD/sleep.log")" = 300 ] \
    && ok "stage: --watch waits 300 s while the stage runs, merges on the next pass" || bad "stage watch: exit $rc sleeps $(cat "$GHD/sleep.log" 2>/dev/null): $(cat "$W/out")"
# a stage not finished 30 min after the run started: unverified, --watch stops waiting for it
new_world stage-stuck 1
state 1
stage_on; stage_run 2026-11-09T10:00:00Z; stage_open
"$LAND" "$S" --docs now --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/sleep.log" ] && [ "$(q "$S" 's.prs[0].result.kind')" = waits ] \
    && grep -qxF '#1 waits: main push run https://github.com/o/r/actions/runs/5 of #42: stage did not finish in 30 min — lint-typecheck and linux-tests have not passed; unverified, look at the run' "$W/out" \
    && ok "stage: not finished 30 min after the run started -> waits (unverified), no further pass" || bad "stage stuck: exit $rc: $(cat "$W/out")"
# gh cannot read the jobs, or the profile names the stage wrong: a code PR waits (unverified), never merges
new_world stage-ghfail 1
state 1
stage_on; stage_run; : >"$GHD/jobs-fail"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF '#1 waits: the jobs of the push run https://github.com/o/r/actions/runs/5: gh exit 1: HTTP 502: Bad Gateway' "$W/out" \
    && ok "stage: gh cannot read the jobs -> waits (unverified), not merged" || bad "stage gh fail: exit $rc: $(cat "$W/out")"
n=0
for bad_field in '"lint-typecheck"' '[]' '[" linux-tests"]' '["linux-tests",""]'; do
    n=$((n + 1))
    new_world "stage-badfield-$n" 1
    state 1
    echo "{\"workflow\":{\"main_stage_jobs\":$bad_field}}" >"$GHD/profile.json"; stage_run; stage_open
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qF "#1 waits: the profile's workflow.main_stage_jobs is $bad_field, not a list of job names" "$W/out" \
        && ok "stage: workflow.main_stage_jobs $bad_field -> waits (unverified), not merged" || bad "stage bad field $bad_field: exit $rc: $(cat "$W/out")"
done
# land --check answers the same: the stage running, the code PR is not ready
new_world stage-check 1
stage_on; stage_run; stage_open
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && [ "$(cat "$W/out")" = "${STAGE_REASON}" ] \
    && ok "stage: land --check -> exit 1, the code PR waits for the stage" || bad "stage check: exit $rc: $(cat "$W/out")"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
