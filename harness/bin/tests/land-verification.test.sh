#!/usr/bin/env bash
# Tests of harness/bin/land on what a PR may change and when it may merge at all: a draft
# waits; a PR that changes a verification path (lib/verification-paths.cjs and the profile's verification.paths) merges
# only when the trail of its ticket — the ticket of its branch by tickets.branch, read at the tip of the base branch,
# never at the PR's fork point — names that path; a PR with no ticket waits for the owner; a PR that adds a verification
# path to a trail is named as such; an entry of the trail that predates its verification path waits for the owner's mark;
# the line of a merged PR names its verification paths; the CI check is the profile's
# workflow.ci_check, and a state file naming another is refused; `land --check <N>` answers for one PR with no state file.
# The world is land-world.sh's: a bare origin, a clone as the checkout, node stubs for gh and bin/profile. No network, no
# real gh, no model. Split from land.test.sh by theme, so each file stays inside the per-file time limit of
# test/harness-scripts-suite.ts.
# Run: bash harness/bin/tests/land-verification.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
# The gate registry and state folder of the marker of a red main branch (main-red-<key>.json), as in land.test.sh: one
# entry, key land-test, matches every world under $T.
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
mkdir -p "$T/gate-state"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json" CLAUDE_GATE_STATE="$TN/gate-state"
MR="$T/gate-state/main-red-land-test.json"

# pr_file <N> <path> <text>: the head of PR N gets <path> with <text> (a new commit on it).
pr_file() {
    git -C "$W/seed" fetch -q origin "refs/pull/$1/head" && git -C "$W/seed" checkout -q --detach FETCH_HEAD
    mkdir -p "$(dirname "$W/seed/$2")" && printf '%s\n' "$3" >"$W/seed/$2"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "pr $1: $2" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/$1/head"
    git -C "$W/seed" checkout -q main
}
# main_file <path> <text>: the main branch of the origin gets <path> with <text>, after every PR forked off it.
main_file() {
    git -C "$W/seed" checkout -q main && git -C "$W/seed" pull -q --ff-only origin main
    mkdir -p "$(dirname "$W/seed/$1")" && printf '%s\n' "$2" >"$W/seed/$1"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "main: $1" && git -C "$W/seed" push -q origin main
}
# ticket_text <path>…: a ticket file whose trail ("## Where in the code") names each path in backticks.
ticket_text() {
    printf '# 01: a ticket\n\nStatus: claimed\n\n## Where in the code\n\n'
    for p in "$@"; do printf -- '- `%s` — line `:12`, the function `ready()`\n' "$p"; done
    printf '\n## Tests\n\n- `AGENTS.md`\n'
}
# pr_link <N> <path> <target>: the head of PR N gets <path> as a symbolic link to <target>, written as git stores one
# (mode 120000, the target as its blob), so it is a link on every system, Git Bash on Windows included.
pr_link() {
    git -C "$W/seed" fetch -q origin "refs/pull/$1/head" && git -C "$W/seed" checkout -q --detach FETCH_HEAD
    local blob; blob="$(printf '%s' "$3" | git -C "$W/seed" hash-object -w --stdin)"
    git -C "$W/seed" update-index --add --cacheinfo "120000,$blob,$2" && git -C "$W/seed" commit -q -m "pr $1: link $2" \
        && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/$1/head"
    git -C "$W/seed" reset -q --hard && git -C "$W/seed" checkout -q -f main
}
# pr_gitlink <N> <path>: the head of PR N gets <path> as a submodule entry (mode 160000), whose files git puts under <path>/.
pr_gitlink() {
    git -C "$W/seed" fetch -q origin "refs/pull/$1/head" && git -C "$W/seed" checkout -q --detach FETCH_HEAD
    git -C "$W/seed" update-index --add --cacheinfo "160000,$(git -C "$W/seed" rev-parse HEAD),$2" && git -C "$W/seed" commit -q -m "pr $1: submodule $2" \
        && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/$1/head"
    git -C "$W/seed" reset -q --hard && git -C "$W/seed" checkout -q -f main
}
# entry_pr <owner state> [base] [merged_at as JSON]: ENTRY is the merge of PR 50, whose head has this owner status
H50="$(printf '5%.0s' $(seq 1 40))"
entry_pr() {
    printf '[{"number":50,"merged_at":%s,"base":{"ref":"%s"},"head":{"sha":"%s"}}]\n' "${3:-\"2026-11-10T12:00:00Z\"}" "${2:-main}" "$H50" >"$GHD/pulls-$ENTRY"
    printf '{"review":"success","owner":"%s"}\n' "$1" >"$GHD/status-$H50.json"
}
TICKET=.scratch/e/issues/01-a-ticket.md
VP=CLAUDE.md

# --- a draft waits, even with a green CI and review (red on the old code: it merged a draft) ---------------------------
new_world draft 1
state 1
echo '{"isDraft":true}' >"$GHD/pr-1.json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx '#1 waits: draft' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "draft: green CI and review, but a draft -> '#1 waits: draft', not merged" || bad "draft: exit $rc: $(cat "$W/out")"

# --- a verification path the trail at the tip of main does not name waits ------------------------------------------
new_world outside 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 1 "$VP" "the rules"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "outside the trail: the PR changes $VP, the trail names f1.txt -> waits, the path in the reason" || bad "outside: exit $rc: $(cat "$W/out")"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = false ] && [ "$(q "$W/out" 's.predates')" = null ] \
    && ok "outside the trail: land --verification -> no mark to give" || bad "outside verification: exit $rc: $(cat "$W/out" "$W/err")"
# the PR writes the path into its own trail: no permission, the trail is read at the tip of main
pr_file 1 "$TICKET" "$(ticket_text f1.txt "$VP")"
rm -f "$GHD/log"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "own trail: the PR adds $VP to its own trail -> still waits (the trail of main counts, not the PR's)" || bad "own trail: exit $rc: $(cat "$W/out")"

# --- the trail extended on main after the branch was cut: the fork point holds the old trail, the PR merges -----------
new_world extended 1
main_file "$TICKET" "$(ticket_text f1.txt)"
git -C "$W/seed" fetch -q origin refs/pull/1/head && git -C "$W/seed" checkout -q --detach FETCH_HEAD && git -C "$W/seed" rebase -q main \
    && git -C "$W/seed" push -q -f origin HEAD:refs/pull/1/head && git -C "$W/seed" checkout -q main
pr_file 1 "$VP" "the rules"
main_file "$TICKET" "$(ticket_text f1.txt "$VP")"
# $VP is a default of the Harness, with no day on a list: the entry counts by the owner's mark of the PR that added it
ENTRY="$(git -C "$W/seed" rev-parse main)" && entry_pr success
state 1
fork="$(git -C "$W/origin.git" merge-base refs/pull/1/head refs/heads/main)"
old_trail="$(git -C "$W/origin.git" show "$fork:$TICKET")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
m1="$(q "$S" 's.prs[0].result.sha')"
[[ "$old_trail" != *"$VP"* ]] && [ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -qx "#1 merged $m1 — verification paths: $VP (trail of e 01)" "$W/out" \
    && ok "extended trail: the fork point's trail lacks $VP, main's names it -> merged, the line names the path and the trail" || bad "extended: old trail has it=$([[ "$old_trail" == *"$VP"* ]] && echo yes) exit $rc: $(cat "$W/out")"

# --- a PR that adds a verification path to a trail waits for the owner's mark (commit status owner on its head) -------
# (red on the land before the owner's mark: it merged such a PR at once)
new_world extends 1 2
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 2 .scratch/e/issues/03-other.md "$(ticket_text f3.txt tools/check-x.mjs)"
state 2
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#2 waits: the owner's mark: verification paths added to the trail of e 03" "$W/out" \
    && ok "trail extension: a PR adds tools/check-x.mjs (a path of the profile) to a trail, no owner mark -> waits for it" || bad "extends no mark: exit $rc: $(cat "$W/out")"
grep -q -- '--json' "$GHD/profile.log" && ok "trail extension: the verification paths come from the profile (bin/profile --json)" || bad "extends: profile calls $(cat "$GHD/profile.log")"
# the owner's mark pending (asked, not given) or on another commit allows nothing
echo '{"review":"success","owner":"pending"}' >"$GHD/status-$(head_of 2).json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#2 waits: the owner's mark: verification paths added to the trail of e 03" "$W/out" \
    && ok "trail extension: owner pending on the head -> still waits" || bad "extends pending: exit $rc: $(cat "$W/out")"
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(git -C "$W/seed" rev-parse main).json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && ok "trail extension: owner success on another commit, not the head -> still waits" || bad "extends other commit: exit $rc: $(cat "$W/out")"
# with owner success on the head it merges, and its line names the trail it extends
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 2).json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
m2="$(q "$S" 's.prs[0].result.sha')"
[ "$rc" = 0 ] && [ "$(merged_of 2)" = 1 ] && grep -qx "#2 merged $m2 — verification paths: added to the trail of .scratch/e/issues/03-other.md: tools/check-x.mjs" "$W/out" \
    && ok "trail extension: owner success on the head -> merged, the line names it" || bad "extends with mark: exit $rc: $(cat "$W/out")"
[ ! -e "$GHD/posted" ] && ok "trail extension: land writes no owner status itself" || bad "extends: land posted $(cat "$GHD/posted")"
# Which added trail entries need the mark is fail-closed (the owner's decision of 2026-11-29): a folder, any glob or brace
# always does, whatever it could reach; a plain path when it is a verification path or a folder above one. (Red on the
# land of review round 3, which compared globs: `.github{**,}`, `{**,x}.yml` and `src/` merged without the mark; red on
# the land of review round 4: `.claude`, `.github` and `.github/workflows` merged without it.)
for wide in ".github/" ".github/*/ci.yml" "**/*.yml" "{src,.github/workflows}/ci.yml" "{.github/**,src}" ".github{**,}" "{**,x}.yml" "src/" ".github/actions/setup/action.yml" ".claude" ".github" ".github/workflows"; do
    new_world "extends-wide-$(printf '%s' "$wide" | tr -c 'a-z' 'x')" 1 2
    main_file "$TICKET" "$(ticket_text f1.txt)"
    pr_file 2 .scratch/e/issues/03-other.md "$(ticket_text f3.txt "$wide")"
    state 2
    "$LAND" "$S" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#2 waits: the owner's mark: verification paths added to the trail of e 03" "$W/out" \
        && ok "trail extension: the entry $wide (a folder, a glob, or a verification path) -> waits for the owner's mark" || bad "extends $wide: exit $rc: $(cat "$W/out")"
done
# a literal path that is no verification path needs no mark
new_world extends-plain 1 2
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 2 .scratch/e/issues/03-other.md "$(ticket_text f3.txt docs/x.md src/a.ts)"
state 2
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 2)" = 1 ] && ! grep -q "owner's mark" "$W/out" \
    && ok "trail extension: the literal paths docs/x.md and src/a.ts are no verification paths -> merged without the mark" || bad "extends plain: exit $rc: $(cat "$W/out")"
# a folder above a verification path in a trail lets the next PR make it a link or a submodule: PR 2 adds it to the
# trail of e 01 and PR 1 then changes it — PR 2 waits for the mark, so the trail never names it and PR 1 waits too
for chain in "link .claude" "gitlink .github"; do
    kind="${chain%% *}" dir="${chain#* }"
    new_world "extends-then-$kind" 1 2
    main_file "$TICKET" "$(ticket_text f1.txt)"
    # PR 2 forks off the tip of main, which has the ticket file, so its squash has no conflict there
    git -C "$W/seed" push -q -f origin "main:refs/pull/2/head"
    pr_file 2 "$TICKET" "$(ticket_text f1.txt "$dir")"
    if [ "$kind" = link ]; then pr_file 1 docs/x/settings.json '{"hooks":{}}'; pr_link 1 "$dir" docs/x; else pr_gitlink 1 "$dir"; fi
    state 2 1
    "$LAND" "$S" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#2 waits: the owner's mark: verification paths added to the trail of e 01" "$W/out" \
        && grep -qx "#1 waits: verification paths outside the trail of e 01: $dir" "$W/out" \
        && ok "trail extension: PR 2 adds $dir to the trail, PR 1 makes it a $kind -> both wait" || bad "extends then $kind: exit $rc: $(cat "$W/out")"
    # the next land reads the trail at the new tip of main: had PR 2 merged, PR 1 would merge now
    "$LAND" "$S" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merged_of 1)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $dir" "$W/out" \
        && ok "trail extension: the next land run still holds the $kind at $dir" || bad "extends then $kind, run 2: exit $rc: $(cat "$W/out")"
done

# --- a PR without a ticket that changes a verification path waits for the owner -------------------------------------
new_world noticket 1
main_file "$TICKET" "$(ticket_text f1.txt "$VP")"
pr_file 1 "$VP" "the rules"
echo '{"headRefName":"fix-ci-by-hand"}' >"$GHD/pr-1.json"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths, and the PR has no ticket (the branch fix-ci-by-hand is not <epic>/<NN>): $VP — the owner decides" "$W/out" \
    && ok "no ticket: the branch is not <epic>/<NN>, the PR changes $VP -> waits for the owner" || bad "no ticket: exit $rc: $(cat "$W/out")"
# the owner's mark on its head lets it through: the button of worfy is the owner's decision
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 1).json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q "^#1 merged [0-9a-f]\{40\} — verification paths: $VP (no ticket, the owner's mark)$" "$W/out" \
    && ok "no ticket: owner success on the head -> merged, the line names the mark" || bad "no ticket with mark: exit $rc: $(cat "$W/out")"
# a path outside the trail of the PR's own ticket is not the owner's to allow: it goes into the trail
new_world outside-owner 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 1 "$VP" "the rules"
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 1).json"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "outside the trail: owner success on the head changes nothing -> waits" || bad "outside with mark: exit $rc: $(cat "$W/out")"
# a PR without a ticket that changes no verification path merges as before
new_world noticket-plain 1
echo '{"headRefName":"fix-typo"}' >"$GHD/pr-1.json"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" \
    && ok "no ticket, no verification path: merged, the line names nothing" || bad "no ticket plain: exit $rc: $(cat "$W/out")"

# --- the CI check is the profile's workflow.ci_check: a state file naming another is refused ---------------------------
new_world cicheck 1
state 1
echo '{"workflow":{"ci":"pr","ci_check":"ci-summary"}}' >"$GHD/profile.json"
"$LAND" "$S" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && [ "$(merges)" = 0 ] && grep -q '"ci_check" is "ci-ok", but the profile'"'"'s workflow.ci_check is "ci-summary"' "$W/err" \
    && ok "ci_check: the state file names ci-ok, the profile ci-summary -> refused, exit 1, nothing merged" || bad "ci_check: exit $rc: $(cat "$W/out" "$W/err")"

# --- land --check <N>: the condition of one PR, no state file -----------------------------------------------------
new_world check 1
run_id=4242
echo "[{\"id\":1,\"name\":\"ci-ok\",\"status\":\"completed\",\"conclusion\":\"success\",\"started_at\":\"2026-10-28T10:00:00Z\",\"details_url\":\"https://github.com/o/r/actions/runs/$run_id/job/1\"}]" >"$GHD/checks-$(head_of 1)"
echo "[{\"databaseId\":$run_id,\"status\":\"completed\",\"conclusion\":\"success\",\"workflowName\":\"CI\"}]" >"$GHD/runs-$(head_of 1)"
start=$(node -p 'Date.now()')
(cd "$W/repo" && "$LAND" --check 1 >"$W/out" 2>"$W/err"); rc=$?
took=$(( $(node -p 'Date.now()') - start ))
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] && [ "$(merges)" = 0 ] && [ ! -e "$W/state.json" ] \
    && ok "check: a green PR -> exit 0, '#1 ready', nothing merged, no state file (${took} ms)" || bad "check ready: exit $rc: $(cat "$W/out" "$W/err")"
grep -q -- "--workflow CI --branch main --event push" "$GHD/log" \
    && ok "check: the main branch is read in the workflow of the ci-ok run (CI)" || bad "check: main runs read $(grep 'run list' "$GHD/log")"
echo "$took" >"$T/check-ms"
echo '{"isDraft":true}' >"$GHD/pr-1.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && [ "$(cat "$W/out")" = "#1 waits: draft" ] && ok "check: a draft -> exit 1, the reason on one line" || bad "check draft: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/pr-1.json" && echo '{"review":"pending"}' >"$GHD/status-$(head_of 1).json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && [ "$(wc -l <"$W/out" | tr -d ' ')" = 1 ] && grep -qx "#1 waits: review is pending on $(head_of 1 | cut -c1-8)" "$W/out" \
    && ok "check: review pending -> exit 1, one line" || bad "check review: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/status-$(head_of 1).json" && touch "$GHD/gh-down"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && [ "$(wc -l <"$W/out" | tr -d ' ')" = 1 ] && grep -q '^#1 unverified: gh pr view 1: gh exit 1' "$W/out" \
    && ok "check: gh does not answer -> exit 2, cannot say" || bad "check gh down: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/gh-down" && echo 3 >"$GHD/profile-rc"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: no profile' "$W/out" && ok "check: no profile -> exit 2" || bad "check no profile: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-rc"
# the Pipeline's Checks: check/windows missing on the head waits
echo '{"_resolved":{"checkout":"'"$(tn "$W/repo")"'","mode":"full","pipeline":[{"kind":"ci"},{"kind":"check","name":"windows"}]}}' >"$GHD/profile.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -qx "#1 waits: check/windows is missing on $(head_of 1 | cut -c1-8)" "$W/out" \
    && ok "check: the Pipeline's Check windows has no mark -> exit 1" || bad "check pipeline: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile.json"
# a verification path outside the trail -> exit 1 with the paths
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 1 "$VP" "the rules"
echo "[{\"id\":1,\"name\":\"ci-ok\",\"status\":\"completed\",\"conclusion\":\"success\",\"started_at\":\"2026-10-28T10:00:00Z\",\"details_url\":\"https://github.com/o/r/actions/runs/$run_id/job/1\"}]" >"$GHD/checks-$(head_of 1)"
echo "[{\"databaseId\":$run_id,\"status\":\"completed\",\"conclusion\":\"success\",\"workflowName\":\"CI\"}]" >"$GHD/runs-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "check: a verification path outside the trail -> exit 1, the path named" || bad "check outside: exit $rc: $(cat "$W/out" "$W/err")"

# --- land --check of a PR with documents only: ready on the CI check alone, as land's own documents PR -----------------
# docs_only of --check is null: documents are the paths inside the tickets root (.scratch).
new_world check_docs 1
git -C "$W/seed" checkout -q --detach main && mkdir -p "$W/seed/.scratch/e/issues" && printf '# 09: a note\n' >"$W/seed/.scratch/e/issues/09-note.md" \
    && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "docs only" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/1/head" && git -C "$W/seed" checkout -q main
green_ci() {
    echo "[{\"id\":1,\"name\":\"ci-ok\",\"status\":\"completed\",\"conclusion\":\"success\",\"started_at\":\"2026-10-28T10:00:00Z\",\"details_url\":\"https://github.com/o/r/actions/runs/4242/job/1\"}]" >"$GHD/checks-$(head_of 1)"
    echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
}
green_ci
echo '{"review":"pending"}' >"$GHD/status-$(head_of 1).json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && grep -qx '#1 ready — documents only: ready on ci-ok alone, with no review mark (as the documents PR of land)' "$W/out" && [ "$(merges)" = 0 ] \
    && ok "check: a PR with documents only, review pending -> exit 0, ready on the CI check alone" || bad "check docs only: exit $rc: $(cat "$W/out" "$W/err")"
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"failure","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: ci-ok' "$W/out" && ok "check: documents only with a red CI check -> exit 1, it waits" || bad "check docs red ci: exit $rc: $(cat "$W/out" "$W/err")"
# documents only, but the PR adds a verification path to a ticket's trail: the owner's mark still counts
new_world check_docs_trail 1
main_file "$TICKET" "$(ticket_text f1.txt)"
git -C "$W/seed" checkout -q --detach main && ticket_text f1.txt "$VP" >"$W/seed/$TICKET" \
    && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "trail gains $VP" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/1/head" && git -C "$W/seed" checkout -q main
green_ci
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q "^#1 waits: the owner's mark: verification paths added to the trail of e 01" "$W/out" \
    && ok "check: documents only that add a verification path to a trail -> exit 1, waits for the owner's mark" || bad "check docs trail: exit $rc: $(cat "$W/out" "$W/err")"
new_world check_mixed 1
pr_file 1 ".scratch/e/issues/09-note.md" "# 09: a note"
green_ci
echo '{"review":"pending"}' >"$GHD/status-$(head_of 1).json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -qx "#1 waits: review is pending on $(head_of 1 | cut -c1-8)" "$W/out" \
    && ok "check: a PR with code and documents, review pending -> exit 1, it waits for review" || bad "check mixed: exit $rc: $(cat "$W/out" "$W/err")"

# the tickets root of the profile: a PR with documents in it is ready with review pending, one outside it is code
# docs_case <world> <path> <profile.json>: PR 1 changes <path> alone, review pending
docs_case() {
    new_world "$1" 1
    git -C "$W/seed" checkout -q --detach main && mkdir -p "$(dirname "$W/seed/$2")" && printf '# 09: a note\n' >"$W/seed/$2" \
        && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "docs only" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/1/head" && git -C "$W/seed" checkout -q main
    green_ci
    echo '{"review":"pending"}' >"$GHD/status-$(head_of 1).json"
    printf '%s\n' "$3" >"$GHD/profile.json"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
}
docs_case root_in work/tickets/e/issues/09-note.md '{"tickets":{"root":"work/tickets"}}'
[ "$rc" = 0 ] && grep -q '^#1 ready — documents only' "$W/out" \
    && ok "check: tickets.root work/tickets, a PR with documents there -> exit 0, documents only" || bad "check root in: exit $rc: $(cat "$W/out" "$W/err")"
docs_case root_out .scratch/e/issues/09-note.md '{"tickets":{"root":"work/tickets"}}'
[ "$rc" = 1 ] && grep -qx "#1 waits: review is pending on $(head_of 1 | cut -c1-8)" "$W/out" \
    && ok "check: tickets.root work/tickets, a PR in .scratch -> exit 1, code, it waits for review" || bad "check root out: exit $rc: $(cat "$W/out" "$W/err")"
docs_case root_silent .scratch/e/issues/09-note.md "{\"_resolved\":{\"mode\":\"silent\",\"workflow_folder\":\"$TN/wf\"}}"
[ "$rc" = 1 ] && grep -qx "#1 waits: review is pending on $(head_of 1 | cut -c1-8)" "$W/out" \
    && ok "check: Silent mode, a PR in .scratch -> exit 1, no documents in the repository, it waits for review" || bad "check silent: exit $rc: $(cat "$W/out" "$W/err")"

# --- land --verification <N>: what the owner's mark of one PR is about, for the view of the PR in worfy -----------------
# It fetches nothing (red on the land of review round 1, which fetched the base branch and the PR's head): the checkout
# is read as the last fetch left it, so a head that is not in it is not known yet.
new_world verification 1 2
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 2 .scratch/e/issues/03-other.md "$(ticket_text f3.txt tools/check-x.mjs)"
refs_before="$(git -C "$W/repo" for-each-ref --format='%(refname) %(objectname)')"
"$LAND" --verification 2 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = false ] && [ "$(q "$W/out" 's.unknown')" = "the head $(head_of 2 | cut -c1-8) is not in this checkout yet" ] \
    && ! git -C "$W/repo" cat-file -e "$(head_of 2)^{commit}" 2>/dev/null && [ "$(git -C "$W/repo" for-each-ref --format='%(refname) %(objectname)')" = "$refs_before" ] \
    && [ ! -e "$W/repo/.git/FETCH_HEAD" ] \
    && ok "verification: a head not in the checkout -> not known yet, needsOwner false; no ref, object or FETCH_HEAD fetched" || bad "verification unknown: exit $rc: $(cat "$W/out" "$W/err")"
# what the app's periodic fetch of the main branch and the PR's own branch leave in the checkout
git -C "$W/repo" fetch -q origin "+refs/heads/main:refs/remotes/origin/main" "+refs/pull/2/head:refs/remotes/origin/pr-2" && rm -f "$W/repo/.git/FETCH_HEAD"
# no CI check is read: a red CI does not hide what the mark is about
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"failure","started_at":"2026-10-28T10:00:00Z"}]' >"$GHD/checks-$(head_of 2)"
"$LAND" --verification 2 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = true ] && [ "$(q "$W/out" 's.owner')" = null ] && [ "$(q "$W/out" 's.head')" = "$(head_of 2)" ] \
    && [ "$(q "$W/out" 's.added')" = '[{"file":".scratch/e/issues/03-other.md","ticket":"e 03","paths":["tools/check-x.mjs"]}]' ] && [ "$(q "$W/out" 's.noTicket')" = null ] \
    && ok "verification: a trail extension -> needsOwner, the ticket and the paths, owner null, one JSON line" || bad "verification extends: exit $rc: $(cat "$W/out" "$W/err")"
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 2).json"
"$LAND" --verification 2 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.owner')" = success ] && [ "$(q "$W/out" 's.needsOwner')" = true ] \
    && ok "verification: the owner status on the head is named" || bad "verification owner: exit $rc: $(cat "$W/out" "$W/err")"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = false ] && [ "$(q "$W/out" 's.added')" = '[]' ] \
    && ok "verification: a PR of plain files -> needsOwner false" || bad "verification plain: exit $rc: $(cat "$W/out" "$W/err")"
pr_file 1 "$VP" "the rules"
git -C "$W/repo" fetch -q origin "+refs/pull/1/head:refs/remotes/origin/pr-1" && rm -f "$W/repo/.git/FETCH_HEAD"
echo '{"headRefName":"fix-ci-by-hand"}' >"$GHD/pr-1.json"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = true ] && [ "$(q "$W/out" 's.noTicket.paths')" = "[\"$VP\"]" ] \
    && ok "verification: no ticket and a verification path -> needsOwner, noTicket names the paths" || bad "verification no ticket: exit $rc: $(cat "$W/out" "$W/err")"
[ ! -e "$GHD/posted" ] && ! grep -q 'pr merge' "$GHD/log" && [ ! -e "$W/state.json" ] \
    && ok "verification: writes nothing — no status, no merge, no state file" || bad "verification wrote: $(cat "$GHD/posted" 2>/dev/null)"
touch "$GHD/gh-down"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '"error":"gh pr view 1: gh exit 1' "$W/out" && ok "verification: gh does not answer -> exit 2 with the reason" || bad "verification gh down: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/gh-down"
# a folder with no profile has no land to wait for a mark: needsOwner false, not an error
echo 3 >"$GHD/profile-rc"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = false ] && [ "$(q "$W/out" 's.error')" = undefined ] \
    && ok "verification: no profile (bin/profile exit 3) -> needsOwner false, exit 0" || bad "verification no profile: exit $rc: $(cat "$W/out" "$W/err")"
echo 1 >"$GHD/profile-rc"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '"error":"the profile could not be read' "$W/out" && ok "verification: a profile that cannot be read (exit 1) -> exit 2 with the reason" || bad "verification profile broken: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-rc"
"$LAND" --verification x >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q 'usage: land --verification' "$W/err" && ok "verification: a wrong number -> exit 2, usage" || bad "verification usage: exit $rc"

# --- review round 1 -----------------------------------------------------------------------------------------------
# a symbolic link .claude -> docs/x (with docs/x/settings.json) changes what .claude/** holds: it is a verification path
new_world link 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 1 docs/x/settings.json '{"hooks":{}}'
pr_link 1 .claude docs/x
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: .claude" "$W/out" \
    && ok "symlink: the PR adds a link .claude -> docs/x -> waits, .claude named" || bad "symlink .claude: exit $rc: $(cat "$W/out")"
# any symbolic link counts: no glob can tell what it reaches
new_world link-any 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_link 1 docs/link ../.github/workflows
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: docs/link" "$W/out" \
    && ok "symlink: any link the PR adds waits unless the trail names it" || bad "symlink any: exit $rc: $(cat "$W/out")"
# the trail names the link: it merges
main_file "$TICKET" "$(ticket_text f1.txt docs/link)"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q "^#1 merged [0-9a-f]\{40\} — verification paths: docs/link (trail of e 01)$" "$W/out" \
    && ok "symlink: a link the trail names merges, its line names it" || bad "symlink named: exit $rc: $(cat "$W/out")"

# a change at a parent folder of a verification glob: a submodule at tools/ puts its tools/check-* there
new_world parent 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_gitlink 1 tools
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: tools" "$W/out" \
    && ok "parent folder: a submodule at tools (above tools/check-*) -> waits, tools named" || bad "parent folder: exit $rc: $(cat "$W/out")"
# a regular file there hides no folder: it merges, and its line names no verification path
new_world parent-file 1
main_file "$TICKET" "$(ticket_text f1.txt)"
pr_file 1 tools "a plain file"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q "^#1 merged [0-9a-f]\{40\}$" "$W/out" \
    && ok "parent folder: a regular file tools is no folder above tools/check-* -> merged" || bad "parent file: exit $rc: $(cat "$W/out")"

# the ticket file missing at the tip of main, or there twice: the PR waits
new_world noticketfile 1
pr_file 1 "$VP" "the rules"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: verification paths outside the trail of e 01 (.scratch/e/issues/01-*.md is not in refs/remotes/origin/main): $VP" "$W/out" \
    && ok "ticket file: not at the tip of main -> waits, the reason says so" || bad "no ticket file: exit $rc: $(cat "$W/out")"
main_file "$TICKET" "$(ticket_text f1.txt "$VP")"
main_file .scratch/e/issues/01-a-copy.md "$(ticket_text f1.txt "$VP")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qF "#1 waits: verification paths outside the trail of e 01 (2 files in refs/remotes/origin/main: " "$W/out" \
    && ok "ticket file: two files of 01 at the tip of main -> waits" || bad "two ticket files: exit $rc: $(cat "$W/out")"

# a read-only item of the trail allows nothing
new_world readonly 1
main_file "$TICKET" "$(printf '# 01: a ticket\n\nStatus: claimed\n\n## Where in the code\n\n- `f1.txt`\n- Read only: `%s`\n' "$VP")"
pr_file 1 "$VP" "the rules"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "read only: the trail lists $VP as read only -> waits" || bad "read only: exit $rc: $(cat "$W/out")"
# the shape most tickets have: a plain read-only paragraph (the Russian words) with a continuation line of no indent
main_file "$TICKET" "$(printf '# 01: a ticket\n\nStatus: claimed\n\n## Where in the code\n\n- `f1.txt`\n\nТолько читать: `docs/a.md`,\n`%s`, `AGENTS.md`.\n' "$VP")"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: verification paths outside the trail of e 01: $VP" "$W/out" \
    && ok "read only: a plain paragraph 'Только читать:' allows nothing -> waits" || bad "read only paragraph: exit $rc: $(cat "$W/out")"

# a PR that turns into a draft between the first reading and the one under the main-branch lock
new_world draft-late 1
state 1
touch "$GHD/draft-after-1"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx '#1 waits: draft' "$W/out" \
    && ok "draft: a draft by the reading under the lock -> waits, not merged" || bad "draft late: exit $rc: $(cat "$W/out")"

# a draft whose CI still runs: the reason is the draft, not the CI it would wait for anyway
new_world draft-ci 1
state 1
echo '{"isDraft":true}' >"$GHD/pr-1.json"
echo '[{"id":2,"name":"ci-ok","status":"in_progress","conclusion":null,"started_at":"2026-10-28T10:00:00Z"}]' >"$GHD/checks-$(head_of 1)"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx '#1 waits: draft' "$W/out" \
    && ok "draft: a draft with ci-ok in progress -> '#1 waits: draft'" || bad "draft ci: exit $rc: $(cat "$W/out")"

# no workflow.ci_check in the profile: the state file's name stands, and the output says so
new_world nocicheck 1
state 1
echo '{"workflow":{"ci":"pr","ci_check":null}}' >"$GHD/profile.json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -qx "the CI check ci-ok is the state file's: the profile names no workflow.ci_check" "$W/out" \
    && ok "ci_check: none in the profile -> the state file's ci-ok, one output line says so" || bad "no ci_check: exit $rc: $(cat "$W/out")"

# the profile unreadable (exit 1): a PR without a ticket waits on it, never merges
new_world profile-broken 1
state 1
edit 'delete s.prs[0].epic;delete s.prs[0].ticket'
echo 1 >"$GHD/profile-rc"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: the profile could not be read: bin/profile exit 1' "$W/out" \
    && ok "profile: bin/profile exit 1 -> the PR waits, not read as no profile" || bad "profile broken: exit $rc: $(cat "$W/out")"

# --- a trail entry older than its verification path -------------------------------------------------------------------
# The entry `scripts/ci/run.sh` came into the trail of e 01 while scripts/ci/** was not in verification.paths of the
# Profile, so land asked no owner's mark of the PR that brought it. Such an entry allows nothing without the owner's mark
# (red on the land before it: it merged the PR).
OLD=scripts/ci/run.sh
# list_is <verification.paths as JSON> [repositories as JSON]: the Profile, its _resolved as bin/profile prints it
ONE_REPO='[{"name":"w"}]'
list_is() { printf '{"verification":{"paths":%s},"_resolved":{"checkout":"%s","mode":"full","pipeline":[],"repos":%s}}\n' "$1" "$(tn "$W/repo")" "${2:-$ONE_REPO}" >"$GHD/profile.json"; }
# entry_is <trail path>…: main gets the ticket of e 01 with this trail; ENTRY is the commit
entry_is() { main_file "$TICKET" "$(ticket_text f1.txt "$@")"; ENTRY="$(git -C "$W/seed" rev-parse main)"; }
# old_entry <world> [entry]…: the entry (scripts/ci/run.sh without one) comes, then its verification path; PR 1 changes $OLD
old_entry() {
    new_world "$1" 1 2; shift
    entry_is "${@:-$OLD}"
    list_is '["tools/check-*","scripts/ci/**"]'
    pr_file 1 "$OLD" "echo hi"
    state 1
}
# in_checkout: what the app's periodic fetch leaves there for land --verification of PR 1
in_checkout() { git -C "$W/repo" fetch -q origin "+refs/heads/main:refs/remotes/origin/main" "+refs/pull/1/head:refs/remotes/origin/pr-1" && rm -f "$W/repo/.git/FETCH_HEAD"; }
PREDATES="#1 waits: verification path $OLD: trail entry of e 01 predates its verification path — the owner's mark"
MERGED_OLD="^#1 merged [0-9a-f]\{40\} — verification paths: $OLD (trail of e 01)$"
run_land() { "$LAND" "$S" >"$W/out" 2>&1; rc=$?; }
run_verification() { "$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?; }
waits_old() { [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "$PREDATES" "$W/out"; }
merged_old() { [ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q "$MERGED_OLD" "$W/out"; }
predates_is() { [ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = true ] && [ "$(q "$W/out" 's.predates')" = "{\"file\":\"$TICKET\",\"ticket\":\"e 01\",\"paths\":[\"$OLD\"],\"reason\":$1}" ]; }

old_entry old-entry
run_land
waits_old && ok "old entry: no PR of the commit that brought it -> waits for the mark" || bad "old entry: exit $rc: $(cat "$W/out")"
grep -q "$OLD of $TICKET: in the trail since ${ENTRY:0:8}, with no owner's mark" "$W/state.log" && ok "old entry: the log names the commit that brought the entry" || bad "old entry log: $(cat "$W/state.log")"
green_ci
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && [ "$(cat "$W/out")" = "$PREDATES" ] && ok "old entry: land --check -> exit 1 with the same reason" || bad "old entry check: exit $rc: $(cat "$W/out" "$W/err")"
in_checkout; run_verification
predates_is null && [ "$(q "$W/out" 's.added')" = '[]' ] && [ "$(q "$W/out" 's.noTicket')" = null ] && [ "$(q "$W/out" 's.owner')" = null ] \
    && ok "old entry: land --verification names it -> needsOwner, predates with the ticket and the path" || bad "old entry verification: exit $rc: $(cat "$W/out" "$W/err")"
echo '{"review":"success","owner":"pending"}' >"$GHD/status-$(head_of 1).json"
run_land
waits_old && ok "old entry: owner pending on the head -> still waits" || bad "old entry pending: exit $rc: $(cat "$W/out")"
run_verification
predates_is null && [ "$(q "$W/out" 's.owner')" = pending ] && ok "old entry: land --verification with owner pending still needs the mark" || bad "old entry verification pending: exit $rc: $(cat "$W/out" "$W/err")"
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 1).json"
: >"$GHD/log"; run_verification
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.owner')" = success ] && [ "$(q "$W/out" 's.predates')" = null ] && ! grep -q '/pulls' "$GHD/log" \
    && ok "old entry: with the mark on the head land --verification asks for no PR" || bad "old entry verification marked: exit $rc: $(cat "$W/out" "$W/err" "$GHD/log")"
run_land
merged_old && ok "old entry: owner success on the head -> merged" || bad "old entry marked: exit $rc: $(cat "$W/out")"

# the PR that brought the entry had the owner's mark: it counts, whatever came later
old_entry old-entry-pr
entry_pr pending
run_land
waits_old && ok "old entry: its PR had owner pending -> waits" || bad "old entry pr pending: exit $rc: $(cat "$W/out")"
entry_pr success release
run_land
waits_old && ok "old entry: the marked PR of the commit merged into another branch -> waits" || bad "old entry pr base: exit $rc: $(cat "$W/out")"
entry_pr success main null
run_land
waits_old && ok "old entry: the marked PR of the commit is not merged -> waits" || bad "old entry pr open: exit $rc: $(cat "$W/out")"
# two merged PRs of one commit, one of them with no mark
entry_pr success
H51="$(printf '6%.0s' $(seq 1 40))"
printf '[{"number":50,"merged_at":"x","base":{"ref":"main"},"head":{"sha":"%s"}},{"number":51,"merged_at":"x","base":{"ref":"main"},"head":{"sha":"%s"}}]\n' "$H50" "$H51" >"$GHD/pulls-$ENTRY"
run_land
waits_old && ok "old entry: one of two merged PRs of the commit has no mark -> waits" || bad "old entry two prs: exit $rc: $(cat "$W/out")"
# gh cannot say: the PR waits, land --check cannot say, land --verification offers the mark with the reason
: >"$GHD/pulls-fail"
run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q "^#1 waits: the PR of ${ENTRY:0:8}: gh exit 1: HTTP 502" "$W/out" \
    && ok "gh: it cannot say which PR brought the entry -> waits" || bad "old entry pulls fail: exit $rc: $(cat "$W/out")"
green_ci
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q "^#1 unverified: the PR of ${ENTRY:0:8}: gh exit 1" "$W/out" && ok "gh: land --check -> exit 2, cannot say" || bad "pulls fail check: exit $rc: $(cat "$W/out" "$W/err")"
in_checkout; run_verification
predates_is "\"the PR of ${ENTRY:0:8}: gh exit 1: HTTP 502: Bad Gateway\"" && ok "gh: land --verification -> exit 0, needsOwner with the reason" || bad "pulls fail verification: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/pulls-fail"
entry_pr success
run_land
merged_old && ok "old entry: its PR had the owner's mark -> merged without one on this head" || bad "old entry pr marked: exit $rc: $(cat "$W/out")"

# a PR that adds a verification path to a trail keeps its button while gh cannot date the entries of its own ticket
old_entry old-entry-added
pr_file 1 .scratch/e/issues/03-other.md "$(ticket_text f3.txt tools/check-x.mjs)"
: >"$GHD/pulls-fail"
in_checkout; run_verification
[ "$rc" = 0 ] && [ "$(q "$W/out" 's.needsOwner')" = true ] && [ "$(q "$W/out" 's.added[0].paths')" = '["tools/check-x.mjs"]' ] && [ "$(q "$W/out" 's.predates.paths')" = "[\"$OLD\"]" ] \
    && ok "gh: a PR that extends a trail keeps needsOwner and its line" || bad "added and pulls fail: exit $rc: $(cat "$W/out" "$W/err")"

# a "no" is asked once per reading and is not kept: 40 paths under one glob, and a second PR of the same ticket
old_entry old-entry-many 'scripts/**'
for i in $(seq 1 40); do mkdir -p "$W/seed/many/scripts/ci"; echo "$i" >"$W/seed/many/scripts/ci/f$i.sh"; done
git -C "$W/seed" fetch -q origin refs/pull/1/head && git -C "$W/seed" checkout -q --detach FETCH_HEAD && cp -r "$W/seed/many/scripts" "$W/seed/" && rm -rf "$W/seed/many"
git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m many && git -C "$W/seed" push -q -f origin HEAD:refs/pull/1/head && git -C "$W/seed" checkout -q main
pr_file 2 "$OLD" "echo two"
echo '{"headRefName":"e/01"}' >"$GHD/pr-2.json"
entry_pr pending
: >"$GHD/log"; run_land
grep -q "^#1 waits: verification path scripts/ci/f1.sh, .*: trail entry of e 01 predates" "$W/out" && [ "$(grep -c "commits/$ENTRY/pulls" "$GHD/log")" = 1 ] && [ "$(grep -c "commits/$H50/status" "$GHD/log")" = 1 ] \
    && ok "old entry: 41 paths under one glob -> one /pulls and one /status" || bad "many: exit $rc: $(cut -c1-200 "$W/out") $(grep -c pulls "$GHD/log")"
state 1 2; run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ "$(grep -c 'predates its verification path' "$W/out")" = 2 ] \
    && ok "old entry: two PRs of one ticket, its PR had owner pending -> both wait" || bad "two of one ticket: exit $rc: $(cut -c1-200 "$W/out")"

# one of two entries that name the path is confirmed: the path is
old_entry entry-two
entry_is "$OLD" 'scripts/**' && entry_pr success
run_land
merged_old && ok "two entries: the PR of the later one had the mark -> merged" || bad "entry two: exit $rc: $(cat "$W/out")"
# two verification paths, the entry of one is confirmed: the reason names the other alone
old_entry paths-two
entry_is "$OLD" tools/check-a.mjs && entry_pr success
pr_file 1 tools/check-a.mjs "x"
run_land
waits_old && ok "two paths: one by a marked PR, one old -> waits, the reason names only the old one" || bad "paths two: exit $rc: $(cat "$W/out")"
# a submodule at a folder above a verification path, by an old entry of that folder
old_entry old-entry-parent scripts/ci
list_is '["scripts/ci/gate/**"]'
git -C "$W/seed" push -q -f origin "main~1:refs/pull/1/head"; pr_gitlink 1 scripts/ci
run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: verification path scripts/ci: trail entry of e 01 predates its verification path — the owner's mark" "$W/out" \
    && ok "parent folder: a submodule at scripts/ci (above scripts/ci/gate/**) by an old entry -> waits" || bad "old parent: exit $rc: $(cat "$W/out")"

# the history of the entry cannot be read: the PR waits, land --check cannot say, land --verification offers the mark
old_entry old-entry-shallow
git -C "$W/seed" push -q -f origin "main:refs/pull/1/head" && pr_file 1 "$OLD" "echo hi"
git -C "$W/repo" fetch -q origin main && git -C "$W/repo" rev-parse FETCH_HEAD >"$W/repo/.git/shallow"
SHALLOW="the trail entries of e 01 cannot be dated: the history of $TICKET ends at ${ENTRY:0:8}: the clone is shallow"
run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: $SHALLOW" "$W/out" \
    && ok "history: a shallow clone -> waits, the reason says so" || bad "shallow: exit $rc: $(cat "$W/out")"
green_ci
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -qxF "#1 unverified: $SHALLOW" "$W/out" && ok "history: land --check -> exit 2, cannot say" || bad "shallow check: exit $rc: $(cat "$W/out" "$W/err")"
in_checkout; run_verification
predates_is "\"$SHALLOW\"" && ok "history: land --verification -> exit 0, needsOwner with the reason" || bad "shallow verification: exit $rc: $(cat "$W/out" "$W/err")"
echo '{"review":"success","owner":"success"}' >"$GHD/status-$(head_of 1).json"
run_land
merged_old && ok "history: owner success on the head of the PR lets it through" || bad "shallow marked: exit $rc: $(cat "$W/out")"
old_entry old-entry-blob
entry_is "$OLD" docs/x.md
git -C "$W/repo" fetch -q origin main
blob="$(git -C "$W/repo" rev-parse "$ENTRY~1:$TICKET")"
rm -f "$W/repo/.git/objects/${blob:0:2}/${blob:2}"
run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qxF "#1 waits: the trail entries of e 01 cannot be dated: a version of $TICKET at ${ENTRY:0:8} could not be read" "$W/out" \
    && ok "history: an older version of the ticket file is missing -> waits" || bad "missing blob: exit $rc: $(cat "$W/out")"

# a project of several repositories, or two clones of one, has the same rule
old_entry old-entry-repos
list_is '["tools/check-*","scripts/ci/**"]' '[{"name":"a"},{"name":"b"}]'
run_land
waits_old && ok "several repositories: the same rule -> waits" || bad "entry repos: exit $rc: $(cat "$W/out")"
# unchanged answers: a path that is no verification path asks no history, tickets outside the repository have none to read
old_entry entry-plain
list_is '["tools/check-*"]'
run_land
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" && ! grep -q '/pulls' "$GHD/log" \
    && ok "no verification path: the PR merges, no history asked" || bad "entry plain: exit $rc: $(cat "$W/out")"
old_entry old-entry-silent
mkdir -p "$W/tickets/e/issues" && ticket_text f1.txt "$OLD" >"$W/tickets/e/issues/01-a-ticket.md"
printf '%s' "$(tn "$W/tickets")" >"$GHD/tickets-root"
edit 's.tickets_root=null'
run_land
merged_old && ok "tickets outside the repository: the trail of the folder allows the path, as before" || bad "entry silent: exit $rc: $(cat "$W/out")"

# an entry main took out after the PR forked comes back with it when the PR moved the line: the squash has no conflict and
# keeps the moved line (red on the land that compared the trail with the fork point alone: it merged the PR)
moved() { printf '# 01: a ticket\n\nStatus: claimed\n\n## Where in the code\n\n%s- `f1.txt`\n- `f2.txt`\n- `f3.txt`\n- `f4.txt`\n- `f5.txt`\n%s\n## Tests\n\n- none\n' "$1" "$2"; }
E='- `tools/check-x.mjs`
'
new_world back 1 2
main_file "$TICKET" "$(moved "$E" '')"
git -C "$W/seed" push -q -f origin "main:refs/pull/2/head"
pr_file 2 "$TICKET" "$(moved '' "$E")"
main_file "$TICKET" "$(moved '' '')"
git -C "$W/seed" fetch -q origin refs/pull/2/head
merged_tree="$(git -C "$W/seed" merge-tree --write-tree main FETCH_HEAD)"
back="$(git -C "$W/seed" show "$merged_tree:$TICKET")"
state 2
run_land
[[ "$back" == *check-x* ]] && [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#2 waits: the owner's mark: verification paths added to the trail of e 01" "$W/out" \
    && ok "trail extension: an entry main took out and the PR carries back -> waits for the owner's mark" || bad "back: exit $rc: $(cat "$W/out") $back"
# an entry the PR adds while main gets it too: the PR still adds it (its fork point has none)
new_world both 1
main_file "$TICKET" "$(moved '' '')"
pr_file 1 "$TICKET" "$(moved "$E" '')"
main_file "$TICKET" "$(moved "$E" '')"
state 1
run_land
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx "#1 waits: the owner's mark: verification paths added to the trail of e 01" "$W/out" \
    && ok "trail extension: an entry the fork point has not got, though main has it now -> waits" || bad "both: exit $rc: $(cat "$W/out")"

# land --check: the profile unreadable or no JSON -> exit 2; the Code story of the branch's ticket; mergeable; a closed PR
new_world check2 1
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"success","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of 1)"
echo 1 >"$GHD/profile-rc"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: the profile could not be read: bin/profile exit 1' "$W/out" && ok "check: bin/profile exit 1 -> exit 2" || bad "check profile 1: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-rc" && touch "$GHD/profile-garbage"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: the profile could not be read: bin/profile exit 0' "$W/out" && ok "check: bin/profile prints no JSON -> exit 2" || bad "check profile garbage: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-garbage" && echo on >"$GHD/code-stories"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: no Code story of ticket e 01: ' "$W/out" \
    && ok "check: code_stories.pr on, the branch's ticket e 01 has no story -> exit 1 (the ticket reaches the story check)" || bad "check story: exit $rc: $(cat "$W/out" "$W/err")"
echo off >"$GHD/code-stories" && echo UNKNOWN >"$GHD/mergeable-1"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: mergeable UNKNOWN' "$W/out" && ok "check: mergeable UNKNOWN -> exit 1, not ready" || bad "check unknown: exit $rc: $(cat "$W/out" "$W/err")"
echo CONFLICTING >"$GHD/mergeable-1"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: conflict: rebase' "$W/out" && ok "check: a conflict -> exit 1" || bad "check conflict: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/mergeable-1" && echo '{"state":"CLOSED"}' >"$GHD/pr-1.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && [ "$(cat "$W/out")" = "#1 waits: the PR is CLOSED" ] && ok "check: a closed PR -> exit 1" || bad "check closed: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/pr-1.json"
# --- land --check: the base branch and the tickets root of the profile (lib/tickets-place.cjs, which the guard reads by) --
# base_case <worktree.base as JSON> <the JSON the refusal prints>: a base that is not <remote>/<branch> cannot be told
base_case() {
    printf '{"worktree":{"base":%s}}\n' "$1" >"$GHD/profile.json"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
    [ "$rc" = 2 ] && [ "$(cat "$W/out")" = "#1 unverified: the base branch cannot be told: worktree.base is $2" ] \
        && ok "check: worktree.base $1 -> exit 2, the base branch cannot be told" || bad "check base $1: exit $rc: $(cat "$W/out" "$W/err")"
}
base_case '"main"' '"main"'
base_case '"origin/"' '"origin/"'
base_case '"/main"' '"/main"'
git -C "$W/repo" symbolic-ref -d refs/remotes/origin/HEAD 2>/dev/null
base_case null null
base_case '" "' null
git -C "$W/repo" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
echo '{"worktree":{"base":null}}' >"$GHD/profile.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] && ok "check: no worktree.base -> the branch origin/HEAD points to" || bad "check origin/HEAD: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile.json"
# the table of ticketsPlace: the tickets root inside the repository, or the folder outside git
cat >"$T/place.cjs" <<'EOF'
const path = require("node:path"), os = require("node:os")
const { ticketsPlace, baseBranch } = require(process.argv[2])
const repo = path.resolve(os.tmpdir(), "place-repo"), wf = path.resolve(os.tmpdir(), "place-wf")
const full = (root) => ({ _resolved: { mode: "full" }, ...(root === undefined ? {} : { tickets: { root } }) })
const silent = (root, workflow_folder = wf) => ({ _resolved: { mode: "silent", workflow_folder }, tickets: { root } })
const inside = (p) => ({ inside: p, folder: null }), folder = (p) => ({ inside: null, folder: p })
const cases = [
    ["none", full(), inside(".scratch")],
    ["null", full(null), inside(".scratch")],
    ["blank", full(" "), inside(".scratch")],
    ["relative", full("work/tickets/"), inside("work/tickets")],
    ["absolute inside", full(path.join(repo, "work", "t")), inside("work/t")],
    ["absolute outside", full(path.join(wf, "t")), folder(path.join(wf, "t"))],
    ["the bare ~ in Full mode is a name", full("~"), inside("~")],
    ["a folder of the home", full("~/t"), folder(path.join(os.homedir(), "t"))],
    ["the repository itself", full("."), folder(repo)],
    ["above the repository", full("../t"), folder(path.resolve(repo, "../t"))],
    ["silent, relative", silent(".scratch/"), folder(path.join(wf, ".scratch"))],
    ["silent, none", silent(undefined), folder(path.join(wf, ".scratch"))],
    ["silent, absolute inside the repository", silent(path.join(repo, "t")), folder(path.join(repo, "t"))],
    ["silent, the home", silent("~"), folder(path.resolve(os.homedir()))],
    ["silent, no Workflow folder", silent("t", null), folder(path.join(repo, "t"))],
]
const wrong = cases.filter(([, p, want]) => JSON.stringify(ticketsPlace(p, repo)) !== JSON.stringify(want)).map(([n, p]) => `${n}: ${JSON.stringify(ticketsPlace(p, repo))}`)
const b = baseBranch({ worktree: { base: "up/rel/1" } }, () => { throw new Error("asked") })
if (JSON.stringify(b) !== '{"base":"up/rel/1","remote":"up","branch":"rel/1"}') wrong.push(`base ${JSON.stringify(b)}`)
console.log(wrong.join("; ") || `${cases.length} cases`)
process.exit(wrong.length ? 1 : 0)
EOF
out="$(node "$T/place.cjs" "$(tn "$HERE")/../../lib/tickets-place.cjs" 2>&1)" && ok "tickets-place: the tickets root inside the repository or the folder outside git, a branch name with / ($out)" || bad "tickets-place: $out"

# a red main branch: land --check writes no marker; a run of land on the same world does (so the check can fail)
C2="$(printf '2%.0s' $(seq 1 40))"
printf '[{"databaseId":2,"headSha":"%s","status":"completed","conclusion":"failure","attempt":1,"createdAt":"2026-11-09T10:00:00Z","updatedAt":"2026-11-09T10:30:00Z","url":"https://github.com/o/r/actions/runs/2"}]\n' "$C2" >"$GHD/main-runs"
rm -f "$MR"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: main red since 22222222' "$W/out" && [ ! -e "$MR" ] \
    && ok "check: main red -> exit 1, and no marker of the main branch written" || bad "check red main: exit $rc marker=$([ -e "$MR" ] && echo yes): $(cat "$W/out" "$W/err")"
state 1
"$LAND" "$S" >"$W/out" 2>&1
[ -e "$MR" ] && ok "check: the same red main makes a run of land write the marker" || bad "marker control: no $MR after land: $(cat "$W/out")"

# the real HOME is untouched
[ "$(real_home_snapshot "$HOME" "$T")" = "$home_before" ] && ok "the real HOME is untouched" || bad "the real HOME changed"
echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
