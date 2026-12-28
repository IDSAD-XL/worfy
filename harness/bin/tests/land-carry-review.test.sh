#!/usr/bin/env bash
# Tests of `land --carry-review <N> --from <old head> --to <new head>` and of the block of skills/gate-queue that calls it: a
# PR the queue rebased gets the `review` mark of the head before the rebase only when that head had `review` success, the
# PR's diff outside the tickets root is the same on both heads and the new head has no mark of its own. With the mark
# `land --check`, which the guard hook asks before `gh pr merge`, says ready; without it the PR waits for a review.
# The world is land-world.sh's: a bare origin with PR refs, a clone as the checkout, node stubs for gh and bin/profile.
# gh is always the stub: no network, no real gh, no credential.
# Run: bash harness/bin/tests/land-carry-review.test.sh; exit code 0 — everything passed.
# GATE_QUEUE_FILE — check another copy of the skill.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
GQ="${GATE_QUEUE_FILE:-$HERE/../../skills/gate-queue/SKILL.md}"
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
mkdir -p "$T/gate-state"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json" CLAUDE_GATE_STATE="$TN/gate-state"

# rebased <name> [<extra file> <text>]: a world whose PR 1 was at $OLD, main moved, and the PR was rebased and pushed as
# $NEW; with an extra file its change is not the same any more. $NEW has a green CI check and no mark, $OLD has review
# success (the stub's answer for a commit without a file).
rebased() {
    new_world "$1" 1
    OLD="$(head_of 1)"
    printf 'moved\n' >"$W/seed/moved.txt" && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m moved && git -C "$W/seed" push -q origin main
    git -C "$W/seed" checkout -q -B feature "$OLD" && git -C "$W/seed" rebase -q main
    if [ -n "${2:-}" ]; then
        mkdir -p "$(dirname "$W/seed/$2")" && printf '%s\n' "$3" >"$W/seed/$2" && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m extra
    fi
    git -C "$W/seed" push -q -f origin feature:refs/pull/1/head && git -C "$W/seed" checkout -q main
    NEW="$(head_of 1)"
    echo '{}' >"$GHD/status-$NEW.json"
    echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$NEW"
    echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$NEW"
}
carry() { "$LAND" --carry-review 1 --from "$OLD" --to "$NEW" -C "$(tn "$W/repo")" "$@" >"$W/out" 2>"$W/err"; rc=$?; }
said() { cat "$W/out" "$W/err"; }
posted() { [ -e "$GHD/posted" ]; }

# --- the block of the skill, as written -------------------------------------------------------------------------------
BLOCK="$(awk '/^```bash/{inb=1; buf=""; next} /^```/{if(inb && index(buf,"--carry-review")) printf "%s", buf; inb=0; next} inb{buf=buf $0 "\n"}' "$GQ")"
[ -n "$BLOCK" ] && ok "gate-queue: a block carries the review mark" || bad "gate-queue: no block with --carry-review in $GQ"
SHELLS=(bash zsh)
# Git Bash on Windows has no zsh; elsewhere a missing zsh fails the zsh cases
case "$(uname -s)" in MINGW* | MSYS*) command -v zsh >/dev/null 2>&1 || SHELLS=(bash) ;; esac
for sh in "${SHELLS[@]}"; do
    rebased "same-$sh"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/before" 2>&1; rc=$?
    [ "$rc" = 1 ] && [ "$OLD" != "$NEW" ] && grep -qx "#1 waits: review is missing on ${NEW:0:8}" "$W/before" \
        && ok "$sh: a rebased PR waits for its review mark: the guard refuses its merge" || bad "$sh: before the carry: exit $rc: $(cat "$W/before")"
    b="${BLOCK//<N>/1}"; b="${b//<head>/$OLD}"; b="${b//<new head>/$NEW}"; b="${b//<repo>/$(tn "$W/repo")}"
    CLAUDE_PLUGIN_ROOT="$(tn "$HERE")/../.." "$sh" -c "$b" >"$W/out" 2>"$W/err"
    [ "$(cat "$W/out")" = "#1 review is success on $NEW"$'\n'"EXIT=0" ] \
        && [ "$(cat "$GHD/posted")" = "$NEW review success carried from ${OLD:0:8}: the PR diff outside .scratch is unchanged" ] \
        && ok "$sh: the block: the same change on the new head -> the mark is carried, one status, exit 0" || bad "$sh: the block: $(said) posted [$(cat "$GHD/posted" 2>&1)]"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/after" 2>&1; rc=$?
    [ "$rc" = 0 ] && [ "$(cat "$W/after")" = "#1 ready" ] && ok "$sh: after the block land --check says ready: the guard lets the merge through" || bad "$sh: after the carry: exit $rc: $(cat "$W/after")"
done
carry
[ "$rc" = 0 ] && [ "$(wc -l <"$GHD/posted" | tr -d ' ')" = 1 ] && ok "a second run: the mark is there, nothing more is written" || bad "second run: exit $rc: $(said)"

# --- what is not carried: exit 1, no status ---------------------------------------------------------------------------
not_carried() { # not_carried <name> <the reason>
    carry
    [ "$rc" = 1 ] && [ "$(wc -l <"$W/out" | tr -d ' ')" = 1 ] && grep -qF "#1 waits: $2" "$W/out" && ! posted \
        && ok "$1 -> not carried, exit 1" || bad "$1: exit $rc: $(said) posted [$(cat "$GHD/posted" 2>&1)]"
}
rebased other-change more.txt "one more line"
not_carried "the PR's change differs on the new head" "the head moved from ${OLD:0:8} to ${NEW:0:8} and the PR's change differs: the new head needs a review of its own"
for state in failure pending; do
    rebased "old-$state"; echo "{\"review\":\"$state\"}" >"$GHD/status-$OLD.json"
    not_carried "the head before the rebase had review $state" "review is missing on ${NEW:0:8}"
done
rebased old-none; echo '{}' >"$GHD/status-$OLD.json"
not_carried "the head before the rebase had no review" "review is missing on ${NEW:0:8}"
rebased new-failure; echo '{"review":"failure"}' >"$GHD/status-$NEW.json"
not_carried "the new head has a review of its own, failure" "review is failure on ${NEW:0:8}"
rebased closed; echo '{"state":"CLOSED"}' >"$GHD/pr-1.json"
not_carried "the PR is closed" "the PR is CLOSED"
# --to is not the head GitHub shows: the push is not seen yet, or the branch moved again
rebased not-head; NEW="$OLD"
not_carried "the head named is not the PR's head" "the PR's head is $(head_of 1 | cut -c1-8), not ${OLD:0:8}"
# the same head before and after (the main branch had not moved) and no mark on it: nothing to carry from
rebased same-head; OLD="$NEW"
not_carried "the rebase kept the head, and it has no mark" "review is missing on ${NEW:0:8}"
# only the review mark goes over: a Check mark of the old head stays there
rebased checks; echo '{"review":"success","check/windows":"success"}' >"$GHD/status-$OLD.json"
carry
[ "$rc" = 0 ] && [ "$(q "$GHD/status-$NEW.json" 'Object.keys(s).join(",")')" = review ] && ok "a Check mark of the old head is not carried" || bad "check marks: exit $rc: $(said)"

# --- land cannot say: exit 2, no status -------------------------------------------------------------------------------
rebased down; touch "$GHD/gh-down"; carry
[ "$rc" = 2 ] && grep -q '^#1 unverified: ' "$W/out" && ! posted && ok "gh does not answer -> exit 2" || bad "gh down: exit $rc: $(said)"
rebased refused; touch "$GHD/post-fail"; carry
[ "$rc" = 2 ] && grep -q "^#1 unverified: review could not be carried to ${NEW:0:8}: gh exit 1: HTTP 502" "$W/out" && ! posted && ok "GitHub refuses the write of the mark -> exit 2" || bad "refused write: exit $rc: $(said)"
rm -f "$GHD/post-fail"; carry
[ "$rc" = 0 ] && posted && ok "the same block once more, GitHub answers -> carried" || bad "after the refused write: exit $rc: $(said)"
rebased gone; OLD=1111111111111111111111111111111111111111; carry
[ "$rc" = 2 ] && grep -q "^#1 unverified: the head moved from 11111111 to ${NEW:0:8}, and git has not got both to compare" "$W/out" && ! posted && ok "a head git cannot fetch -> exit 2" || bad "a head not fetched: exit $rc: $(said)"
rebased batch; echo '{"workflow":{"ci":"batch"}}' >"$GHD/profile.json"; carry
[ "$rc" = 2 ] && grep -q '^#1 unverified: workflow.ci is "batch"' "$W/out" && ! posted && ok "workflow.ci batch -> exit 2, no mark" || bad "batch: exit $rc: $(said)"
rebased usage
usage_case() { # usage_case <name> <arguments>…
    local name="$1"; shift
    "$LAND" "$@" >"$W/out" 2>"$W/err"; rc=$?
    [ "$rc" = 2 ] && grep -q '^usage: land --carry-review <N> --from <old head> --to <new head>' "$W/err" && ! posted && ok "$name -> exit 2, the usage" || bad "$name: exit $rc: $(said)"
}
usage_case "no --to" --carry-review 1 --from "$OLD"
usage_case "a short SHA" --carry-review 1 --from "${OLD:0:8}" --to "$NEW"
usage_case "no number" --carry-review --from "$OLD" --to "$NEW"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || bad "the real home changed"
echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
