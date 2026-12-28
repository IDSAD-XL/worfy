#!/usr/bin/env bash
# Tests of harness/bin/land on the base branch of a PR: only what reaches the main branch closes a ticket. A PR into another
# branch (a stacked PR) waits and `land --check` does not call it ready; a base changed between two readings, right before
# the merge or during it does not mark the ticket done; a PR GitHub shows as merged into another branch counts only once
# its commit is on the main branch; a main branch named release/2.0 is compared whole; the documents PR of the docs queue
# is held to the same. The world is land-world.sh's: a bare origin, a clone as the checkout, node stubs for gh, ticket and
# bin/profile. No network, no real gh.
# Run: bash harness/bin/tests/land-base.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json"
# base_world <name> <N>…: a world with a gate state folder of its own and the branch e/00 beside main; Q — its docs queue
base_world() {
    new_world "$@"
    mkdir -p "$W/gate-state"; export CLAUDE_GATE_STATE="$(tn "$W/gate-state")"; Q="$W/gate-state/docs-queue-land-test.json"
    git -C "$W/origin.git" update-ref refs/heads/e/00 refs/heads/main
}
on_branch() { git -C "$W/origin.git" cat-file -e "$1:$2" 2>/dev/null; }
# the ticket of the PR is not closed: no call of ticket, nothing in the docs queue
not_closed() { [ ! -e "$GHD/ticket.log" ] && { [ ! -e "$Q" ] || [ "$(q "$Q" 's.prs.length')" = 0 ]; }; }
green_ci() {
    echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
    echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
}
check() { "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; }

# --- a stacked PR: green, reviewed, but into e/00 -----------------------------------------------------------------------
base_world stacked 1
echo '{"baseRefName":"e/00"}' >"$GHD/pr-1.json"
state 1; green_ci
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: its base is e/00, not main' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' && not_closed \
    && ok "stacked: base e/00 -> waits with the base named, nothing merged, the ticket stays open" || bad "stacked: exit $rc: $(cat "$W/out")"
check; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: its base is e/00, not main' "$W/out" && ok "stacked: land --check -> exit 1, not ready" || bad "stacked check: exit $rc: $(cat "$W/out" "$W/err")"
# retargeted to main it merges, from the same state file
echo '{"baseRefName":"main"}' >"$GHD/pr-1.json"
check; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] && ok "stacked: retargeted to main -> land --check says ready" || bad "retargeted check: exit $rc: $(cat "$W/out" "$W/err")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#1 merged ' "$W/out" && on_branch main f1.txt && ok "stacked: retargeted to main -> merged there" || bad "retargeted: exit $rc: $(cat "$W/out")"

# --- gh that names no base: land cannot say ------------------------------------------------------------------------------
base_world nobase 1
echo '{"baseRefName":""}' >"$GHD/pr-1.json"
state 1; green_ci
check; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: gh does not name the base branch' "$W/out" && ok "no base named: land --check -> exit 2, unverified" || bad "no base: exit $rc: $(cat "$W/out" "$W/err")"

# --- the base changed meanwhile: after the first reading (1), after the reading under the lock (2) -------------------------
for views in 1 2; do
    base_world "moved-$views" 1
    echo "$views e/00" >"$GHD/base-after-1"
    state 1
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: its base is e/00, not main' "$W/out" && not_closed \
        && ok "base changed after reading $views: not merged, the ticket stays open" || bad "base changed after reading $views: exit $rc merges $(merges): $(cat "$W/out")"
done
# merged into e/00 by someone else while land waits for the main-branch lock
base_world waited 1
state 1
mkdir "$LAND_TEST_LOCK"; : >"$GHD/unlock-on-sleep"; mkdir "$GHD/on-sleep"
echo "{\"baseRefName\":\"e/00\",\"state\":\"MERGED\",\"mergeCommit\":{\"oid\":\"$(git -C "$W/origin.git" commit-tree -m elsewhere "main^{tree}")\"}}" >"$GHD/on-sleep/pr-1.json"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: it is merged into e/00, not into main' "$W/out" && not_closed \
    && ok "merged into e/00 while land waits for the lock: red, the ticket stays open" || bad "merged while waiting: exit $rc merges $(merges): $(cat "$W/out")"
# in the moment of the merge itself: GitHub merges into e/00, and land does not take it for a merge into main
base_world atmerge 1
echo e/00 >"$GHD/base-at-merge-1"
state 1
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && on_branch e/00 f1.txt && ! on_branch main f1.txt && grep -q '^#1 waits: it is merged into e/00, not into main' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=red' && not_closed \
    && ok "base changed during the merge: red, the ticket stays open" || bad "base at merge: exit $rc: $(cat "$W/out")"
# the next run reads the PR as merged elsewhere, and says the same
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(merges)" = 1 ] && grep -q '^#1 waits: it is merged into e/00, not into main' "$W/out" && not_closed \
    && ok "merged into e/00: the next run does not record it as merged" || bad "merged elsewhere: exit $rc: $(cat "$W/out")"
# e/00 reaches main with its commits: now the change is there, and the ticket is closed
git -C "$W/origin.git" update-ref refs/heads/main refs/heads/e/00
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#1 merged ' "$W/out" && grep -q '^done e 01 --pr 1' "$GHD/ticket.log" \
    && ok "merged into e/00, and e/00 is on main: merged, the ticket is done" || bad "merged through e/00: exit $rc: $(cat "$W/out")"

# --- a main branch with a slash in its name: origin/release/2.0 ------------------------------------------------------------
base_world release 1
git -C "$W/origin.git" update-ref refs/heads/release/2.0 refs/heads/main
echo '{"worktree":{"base":"origin/release/2.0"}}' >"$GHD/profile.json"
state 1; edit 's.branch="release/2.0"'; green_ci
check; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: its base is main, not release/2.0' "$W/out" && ok "release/2.0: a PR into main -> land --check waits" || bad "release check: exit $rc: $(cat "$W/out" "$W/err")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && ok "release/2.0: a PR into main is not merged" || bad "release main: exit $rc: $(cat "$W/out")"
echo '{"baseRefName":"release/2.0"}' >"$GHD/pr-1.json"
check; rc=$?
[ "$rc" = 0 ] && ok "release/2.0: a PR into it is ready" || bad "release ready: exit $rc: $(cat "$W/out" "$W/err")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && on_branch release/2.0 f1.txt && ! on_branch main f1.txt && ok "release/2.0: a PR into it is merged there" || bad "release merged: exit $rc: $(cat "$W/out")"

# --- the documents PR of the docs queue and of --docs now ------------------------------------------------------------------
base_world docsqueue 1
state 1
"$LAND" "$S" >"$W/out" 2>&1
echo '{"baseRefName":"e/00"}' >"$GHD/pr-900.json"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merged_of 900)" = 0 ] && grep -q '^#900 waits: its base is e/00, not main' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && ok "docs queue: a documents PR into e/00 waits, the entry stays" || bad "docs queue: exit $rc: $(cat "$W/out")"
SHA="$(git -C "$W/origin.git" commit-tree -m elsewhere "main^{tree}")"
echo "{\"baseRefName\":\"e/00\",\"state\":\"MERGED\",\"mergeCommit\":{\"oid\":\"$SHA\"}}" >"$GHD/pr-900.json"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^#900 waits: it is merged into e/00' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && ok "docs queue: a documents PR merged into e/00 does not empty the queue" || bad "docs queue merged elsewhere: exit $rc: $(cat "$W/out")"
base_world docsnow 1
echo "{\"baseRefName\":\"e/00\",\"state\":\"MERGED\",\"mergeCommit\":{\"oid\":\"$(git -C "$W/origin.git" commit-tree -m elsewhere "main^{tree}")\"}}" >"$GHD/pr-900.json"
state 1
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(q "$S" 's.docs[0].result.status')" = waits ] && ok "--docs now: a documents PR merged into e/00 is not recorded as merged" || bad "docs now: exit $rc: $(cat "$W/out")"

# the real HOME is untouched
[ "$(real_home_snapshot "$HOME" "$T")" = "$home_before" ] && ok "the real HOME is untouched" || bad "the real HOME changed"
echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
