#!/usr/bin/env bash
# Tests of harness/bin/land on the base branch of a PR: only what reaches the main branch closes a ticket. A PR into another
# branch (a stacked PR) waits and `land --check` does not call it ready; a base changed between two readings, right before
# the merge or during it does not mark the ticket done; a PR GitHub shows as merged into another branch counts only once
# its change is on the main branch, through the squash merge of the PR of that branch too; `land --main-branch` names the
# base a PR must have; a main branch named release/2.0 is compared whole; the documents PR of the docs queue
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

# --- a stack merged from its top: PR 2 into the branch of PR 1, then PR 1 squashed into main ---------------------------------
# stack <name> <N>…: PR N goes into the branch of PR N-1 (e/00 is the branch of PR 1), and PR 1 into main
stack() {
    local n; base_world "$@"; shift
    for n in "$@"; do
        git -C "$W/origin.git" update-ref "refs/heads/s/$n" "refs/pull/$n/head"
        echo "{\"headRefName\":\"s/$n\",\"baseRefName\":\"$([ "$n" = 1 ] && echo main || echo "s/$((n - 1))")\"}" >"$GHD/pr-$n.json"
    done
}
# up <N>: PR N is squashed into the branch below it, as GitHub does; the PR of that branch has the commit in its head
up() {
    gh pr merge "$1" --squash --match-head-commit "$(head_of "$1")" && git -C "$W/origin.git" update-ref "refs/pull/$(($1 - 1))/head" "refs/heads/s/$(($1 - 1))"
}
stack squashed 1 2 && up 2
state 2
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#2 waits: it is merged into s/1, not into main: its ticket stays open until #1 brings s/1 to main' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' && not_closed \
    && ok "stack: PR 2 is in the branch of the open PR 1 -> it waits for PR 1, by name" || bad "stack open: exit $rc: $(cat "$W/out")"
state 1 2
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && on_branch main f2.txt && [ -z "$(git -C "$W/origin.git" branch --contains "$(git -C "$W/origin.git" rev-parse s/1)" --list main)" ] \
    && grep -q '^#2 merged ' "$W/out" && grep -q '^done e 02 --pr 2' "$GHD/ticket.log" && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    && ok "stack: PR 1 squashed into main -> PR 2 counts, its ticket is done" || bad "stack squashed: exit $rc: $(cat "$W/out")"
# three high: PR 3 is in PR 2, PR 2 in PR 1
stack deep 1 2 3 && up 3 && up 2
state 3
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#3 waits: .* until #1 brings' "$W/out" && not_closed && ok "stack of three: PR 3 waits for the open PR 1" || bad "stack of three open: exit $rc: $(cat "$W/out")"
state 1 2 3
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(grep -c '^#[123] merged ' "$W/out")" = 3 ] && ok "stack of three: PR 1 squashed into main -> all three count" || bad "stack of three: exit $rc: $(cat "$W/out")"
# the branch of PR 1 rebased after PR 2 went into it: the commit of PR 2 has another id there
stack rebased 1 2 && up 2
git clone -q "$W/origin.git" "$W/rebase" 2>/dev/null
git -C "$W/rebase" commit -q --allow-empty -m "main moves" && git -C "$W/rebase" push -q origin HEAD:main
git -C "$W/rebase" checkout -q s/1 && git -C "$W/rebase" rebase -q origin/main && git -C "$W/rebase" push -q -f origin s/1 HEAD:refs/pull/1/head
state 1 2
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#2 merged ' "$W/out" && ok "stack: the branch of PR 1 rebased before its merge -> PR 2 counts by its change" || bad "stack rebased: exit $rc: $(cat "$W/out")"
# PR 2 in the branch of PR 1 and what happens to it there: rework <name> <step>… makes the stack, runs the steps on that branch,
# pushes it and lands PR 1 and PR 2. revert takes the newest commit back, rebase moves the branch onto a new main, push
# pushes what there is by now (an old commit the origin never had cannot be fetched), rename gives f2.txt another name;
# say:<text> makes a commit with that message of what the step before it left in the index, @2 in it is the commit of PR 2, @short the start of its SHA;
# merged:<N> makes the newest commit the merge of PR N. For the next say, fill:<file>:<word> writes 40 lines of that word,
# move:<file>:<file> renames (over what is there), take:<file> removes, join:<file>:<file> appends the first to the second and
# removes it, blank:<file> leaves an empty line, crlf:<file> turns the newlines and line:<file>:<value> writes one long line
# with that value in the middle. EDITS: a file of main PR 2 edits besides.
rework() {
    local r x n two; stack "$1" 1 2; r="$W/rework"; shift
    if [ -n "${EDITS:-}" ]; then
        git -C "$W/seed" checkout -q pr2 && echo more >>"$W/seed/$EDITS" && git -C "$W/seed" commit -q -a -m "pr 2 edits"
        git -C "$W/seed" push -q origin pr2:refs/pull/2/head pr2:s/2
    fi
    up 2
    git clone -q "$W/origin.git" "$r" 2>/dev/null
    git -C "$r" commit -q --allow-empty -m "main moves" && git -C "$r" push -q origin HEAD:main
    git -C "$r" checkout -q s/1 && two="$(git -C "$r" rev-parse HEAD)"
    for x in "$@" push; do
        case "$x" in
        revert) git -C "$r" revert --no-edit HEAD >/dev/null ;;
        rebase) git -C "$r" rebase -q origin/main ;;
        remove) git -C "$r" rm -q f2.txt && git -C "$r" commit -q -m "without f2" ;;
        rename) git -C "$r" mv f2.txt g2.txt && git -C "$r" commit -q -m "f2 is g2" ;;
        undo) git -C "$r" revert --no-commit HEAD ;;
        drop) git -C "$r" rm -q g2.txt && git -C "$r" commit -q -m "without g2" ;;
        change:*) echo more >>"$r/${x#change:}" && git -C "$r" add -A ;;
        fill:*) x="${x#fill:}"; for ((n = 0; n < 40; n++)); do echo "${x#*:} $n ${x#*:}"; done >"$r/${x%%:*}" && git -C "$r" add -A ;;
        move:*) x="${x#move:}"; git -C "$r" mv -f "${x%%:*}" "${x#*:}" ;;
        take:*) git -C "$r" rm -q "${x#take:}" ;;
        join:*) x="${x#join:}"; cat "$r/${x%%:*}" >>"$r/${x#*:}" && git -C "$r" rm -q -f "${x%%:*}" && git -C "$r" add -A ;;
        blank:*) echo >"$r/${x#blank:}" && git -C "$r" add -A ;;
        crlf:*) x="${x#crlf:}"; while IFS= read -r n; do printf '%s\r\n' "$n"; done <"$r/$x" >"$W/crlf" && cp "$W/crlf" "$r/$x" && git -C "$r" add -A ;;
        line:*) x="${x#line:}"; for ((n = 0; n < 60; n++)); do printf '{"id":%d,"value":%s},' "$n" "$([ "$n" = 30 ] && echo "${x#*:}" || echo 0)"; done >"$r/${x%%:*}" && git -C "$r" add -A ;;
        say:*) x="${x#say:}"; x="${x//@2/$two}"; git -C "$r" commit -q --allow-empty -m "${x//@short/${two:0:10}}" ;;
        merged:*) echo "{\"state\":\"MERGED\",\"mergeCommit\":{\"oid\":\"$(git -C "$r" rev-parse HEAD)\"}}" >"$GHD/pr-${x#merged:}.json"
            git -C "$W/origin.git" update-ref "refs/pull/${x#merged:}/head" "$two" ;;
        push) git -C "$r" push -q -f origin s/1 HEAD:refs/pull/1/head ;;
        esac
    done
    state 1 2
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
}
gone() { # <what happened> [kept: the file of PR 2 is on main, without its change]
    [ "$rc" = 2 ] && [ "$(merged_of 1)" = 1 ] && { [ "${2:-}" = kept ] || ! on_branch main f2.txt; } && grep -q '^#2 waits: it is merged into s/1, not into main: neither its commit' "$W/out" && ! grep -q '^done e 02' "$GHD/ticket.log" 2>/dev/null \
        && ok "stack: $1 -> red, the ticket of PR 2 stays open" || bad "stack, $1: exit $rc: $(cat "$W/out")"
}
back() { # <what happened> [<the file of PR 2 on main>]
    [ "$rc" = 0 ] && on_branch main "${2:-f2.txt}" && grep -q '^#2 merged ' "$W/out" && ok "stack: $1 -> PR 2 counts" || bad "stack, $1: exit $rc: $(cat "$W/out")"
}
rework reverted revert; gone "PR 2 reverted in the branch of PR 1"
rework reapplied revert revert; back "the revert of PR 2 reverted"
rework thrice revert revert revert; gone "PR 2 reverted, brought back and reverted again"
rework rebase-revert rebase revert; gone "the branch rebased, then PR 2 reverted"
rework revert-rebase revert rebase; gone "PR 2 reverted, then the branch rebased"
rework reapplied-rebase revert revert push rebase; back "the revert of PR 2 reverted, then the branch rebased"
rework removed remove; gone "the files of PR 2 removed with no word of a revert"
# a revert that names a commit nobody can fetch (the branch was rebased before a push): its own change tells
NOBODY=1234567890123456789012345678901234567890
rework unread revert revert rebase; back "a revert of the revert names a commit nobody has, and its change is the way back"
rework unread-gone undo "say:Revert it

This reverts commit $NOBODY."; gone "a revert names a commit nobody has, and its change takes PR 2 out"
rework unread-other change:base.txt "say:Revert another change

This reverts commit $NOBODY."; back "a revert of a commit nobody has, in files PR 2 does not touch"
unread_revert() {
    [ "$rc" = 3 ] && grep -q "^#2 waits: whether a change merged into another branch is on main cannot be told: the commit [0-9a-f]* reverts .*$1.*close the ticket by hand" "$W/out" && ! grep -q '^done e 02' "$GHD/ticket.log" 2>/dev/null \
        && ok "stack: $2 -> unverified, with the way out" || bad "stack, $2: exit $rc: $(cat "$W/out")"
}
rework unread-part change:f2.txt "say:Revert a part

This reverts commit $NOBODY."; unread_revert 12345678 "a revert of a commit nobody has changes the file of PR 2 another way"
rework unread-both "say:Two at once

This reverts commit @2.

This reverts commit $NOBODY."; unread_revert 12345678 "one commit takes PR 2 back and a commit nobody has"
# the words of a revert: at the start of a line, by a short SHA, and as GitHub's Revert button writes them into a PR
rework quoted "say:The log says: This reverts commit @2."; back "the words of a revert quoted inside a line"
rework short change:f2.txt "say:Revert it

This reverts commit @short (squash #2, 2026-10-28)."; gone "a revert by a short SHA, some lines by hand" kept
rework button change:f2.txt "say:Revert \"squash #2\" (#5)

Reverts o/r#2"; gone "PR 2 reverted by the button of GitHub, some lines by hand" kept
rework button-twice change:f2.txt "say:Reverts o/r#2" merged:5 change:f2.txt "say:Reverts o/r#5"; back "the revert by the button reverted by the button"
rework button-unread change:f2.txt "say:Reverts o/r#77"; unread_revert '#77' "a revert of a PR gh does not know changes the file of PR 2"
# a file renamed on the way is the same file
rework renamed rename; back "the file of PR 2 renamed in the branch of PR 1" g2.txt
rework renamed-gone rename drop; gone "the file of PR 2 renamed, then removed with no word of a revert"
# another file at the place it left is not the file of PR 2
rework replaced remove fill:f2.txt:other say:other; gone "the file of PR 2 removed, then another file under its name" kept
rework replaced-edited remove fill:f2.txt:other say:other change:f2.txt say:more; gone "the file of PR 2 removed, another file under its name edited" kept
rework renamed-replaced rename fill:f2.txt:other say:other drop; gone "the file of PR 2 renamed and removed, another file under its first name" kept
rework renamed-beside rename fill:f2.txt:other say:other; back "the file of PR 2 renamed, another file under its first name" g2.txt
rework at-once fill:f2.txt:two say:longer move:f2.txt:g2.txt fill:f2.txt:other say:both drop; gone "renamed and replaced in one commit, then removed" kept
rework at-once-beside fill:f2.txt:two say:longer move:f2.txt:g2.txt fill:f2.txt:other say:both; back "renamed and replaced in one commit" g2.txt
rework overwritten fill:h2.txt:other say:h2 move:h2.txt:f2.txt say:over; gone "another file renamed over the file of PR 2" kept
# the same file again, whole or a little changed, is the file of PR 2
rework restored remove revert; back "the file of PR 2 removed and restored"
rework came-back fill:f2.txt:two say:longer remove fill:f2.txt:two change:f2.txt say:again; back "the file of PR 2 removed and written again with one line more"
rework moved-back rename move:g2.txt:f2.txt say:back; back "the file of PR 2 renamed and renamed back"
rework back-over fill:f2.txt:two say:longer rename fill:f2.txt:other say:other move:g2.txt:f2.txt say:back; back "the file of PR 2 renamed back over another file"
rework rewritten fill:f2.txt:two say:longer fill:f2.txt:other say:other; back "the file of PR 2 rewritten in its place"
rework joined fill:f2.txt:two say:longer fill:h2.txt:another-module say:h2 join:h2.txt:f2.txt say:joined; back "a larger file appended to the file of PR 2 and removed"
rework back-larger fill:f2.txt:two say:longer remove fill:f2.txt:two fill:h2.txt:another-module join:h2.txt:f2.txt say:back; back "the file of PR 2 removed and written again with twice as much after it"
rework first-back fill:f2.txt:two say:longer fill:f2.txt:other say:other remove fill:f2.txt:two say:back; back "the file of PR 2 rewritten, removed and written again as it was first"
rework late-back rename fill:g2.txt:two say:longer drop fill:f2.txt:two say:back; back "the file of PR 2 renamed, edited there, removed and written again under its first name"
rework blank-back fill:f2.txt:two say:longer blank:f2.txt say:blank remove fill:f2.txt:two say:back; back "the file of PR 2 emptied, removed and written again"
rework blank-replaced fill:f2.txt:two say:longer blank:f2.txt say:blank remove fill:f2.txt:other change:f2.txt blank:h2.txt join:h2.txt:f2.txt say:other; gone "the file of PR 2 emptied and removed, then another file with an empty line under its name" kept
rework crlf-back fill:f2.txt:two say:longer remove fill:f2.txt:two crlf:f2.txt say:back; back "the file of PR 2 removed and written again with CRLF"
rework line-back line:f2.txt:0 say:longer remove line:f2.txt:5 say:back; back "a file of one long line removed and written again with another value in it"
# a file renamed and mostly rewritten in one commit may be any file that commit adds
EDITS=base.txt rework rewritten-away take:base.txt fill:k.txt:new say:rewritten move:k.txt:m.txt say:moved change:m.txt "say:Revert it

This reverts commit $NOBODY."; unread_revert 12345678 "a revert of a commit nobody has changes a file of PR 2 renamed and rewritten in one commit"
EDITS=base.txt rework rewritten-beside take:base.txt fill:k.txt:new say:rewritten change:f1.txt "say:Revert it

This reverts commit $NOBODY."; back "a revert of a commit nobody has, beside a file of PR 2 renamed and rewritten"
# the branch of PR 1 comes to main with its commits, the revert among them
stack history 1 2 && up 2
git clone -q "$W/origin.git" "$W/rework" 2>/dev/null
git -C "$W/rework" checkout -q s/1 && git -C "$W/rework" revert --no-edit HEAD >/dev/null && git -C "$W/rework" push -q origin s/1 HEAD:main
echo '{"headRefName":"other"}' >"$GHD/pr-1.json"; state 2
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && not_closed && ok "stack: PR 2 and its revert in the history of main -> red" || bad "stack, history: exit $rc: $(cat "$W/out")"
# PR 1 is merged first and PR 2 goes into the branch left over: nothing of PR 2 is on main
stack late 1 2
state 1
"$LAND" "$S" --docs now >"$W/out" 2>&1
gh pr merge 2 --squash --match-head-commit "$(head_of 2)"
rm -f "$GHD/ticket.log"; state 2
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && ! on_branch main f2.txt && grep -q '^#2 waits: it is merged into s/1, not into main: neither its commit' "$W/out" && not_closed \
    && ok "stack: PR 2 merged into the branch of PR 1 after PR 1 -> red, the ticket stays open" || bad "stack late: exit $rc: $(cat "$W/out")"
: >"$GHD/pr-list-fail"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#2 waits: the PRs of s/1: gh exit 1: HTTP 502' "$W/out" && ok "stack: gh does not list the PRs of the branch -> unverified, not red" || bad "stack list fails: exit $rc: $(cat "$W/out")"

# --- merged elsewhere and on main meanwhile: the copy of main here is old, and the remote is not origin -----------------------
base_world stale 1
echo '{"baseRefName":"e/00"}' >"$GHD/pr-1.json"
gh pr merge 1 --squash --match-head-commit "$(head_of 1)"
git -C "$W/repo" remote rename origin up
git -C "$W/repo" update-ref refs/remotes/origin/main refs/remotes/up/main
git -C "$W/origin.git" update-ref refs/heads/main refs/heads/e/00
state 1; edit 's.remote="up"'
UP="$(git -C "$W/repo" remote get-url up)"
git -C "$W/repo" remote set-url up "$W/no-such.git"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#1 waits: it is merged into e/00, and whether its change is on main cannot be told: git fetch up main (exit ' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "merged elsewhere, main cannot be fetched -> unverified, not red" || bad "no fetch: exit $rc: $(cat "$W/out")"
git -C "$W/repo" remote set-url up "$UP"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
grep -q '^#1 merged ' "$W/out" && ok "merged elsewhere and on main of the remote up -> merged" || bad "remote up: exit $rc: $(cat "$W/out")"

# --- land --main-branch: the base of a PR, by the profile --------------------------------------------------------------------
base_world mainbranch 1
main_branch() {
    printf '{"worktree":{"base":%s}}\n' "$1" >"$GHD/profile.json"
    got="$("$LAND" --main-branch -C "$(tn "$W/repo")" 2>"$W/err")"; rc=$?
    [ "$got" = "$2" ] && [ "$rc" = "$([ -n "$2" ] && echo 0 || echo 2)" ] && { [ -n "$2" ] || grep -q 'the base branch cannot be told' "$W/err"; } \
        && ok "--main-branch: worktree.base $1 -> ${2:-exit 2, the reason on stderr}" || bad "--main-branch $1: exit $rc [$got] $(cat "$W/err")"
}
git -C "$W/repo" config remote.up.url "$W/origin.git"; git -C "$W/repo" config remote.up/team.url "$W/origin.git"
git -C "$W/repo" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk
main_branch '"origin/main"' main
main_branch '"origin/release/2.0"' release/2.0
main_branch '"main"' main
main_branch '"up/team/main"' main
main_branch '"origin/HEAD"' trunk
main_branch null trunk
main_branch '"origin/"' ""
# asked for its name alone, it needs no CI check in the profile and calls no gh
echo '{"workflow":{"ci":"batch","ci_check":null},"worktree":{"base":"origin/main"}}' >"$GHD/profile.json"; : >"$GHD/log"
[ "$("$LAND" --main-branch -C "$(tn "$W/repo")" 2>&1)" = main ] && [ ! -s "$GHD/log" ] && ok "--main-branch: with workflow.ci batch and no ci_check, with no call of gh" || bad "--main-branch batch: $(cat "$GHD/log")"
"$LAND" --main-branch 1 >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^usage: land --main-branch' "$W/out" && ok "--main-branch: another argument -> usage, exit 2" || bad "--main-branch usage: exit $rc: $(cat "$W/out")"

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
