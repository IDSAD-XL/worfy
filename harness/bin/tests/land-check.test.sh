#!/usr/bin/env bash
# Tests of harness/bin/land on when a PR may merge at all and on `land --check <N>`, which answers for one PR with no
# state file: a draft waits; a PR that changes a workflow file of CI merges like any other, with no
# owner's mark; the CI check is the profile's workflow.ci_check, and a state file naming another is refused; land --check
# reads the CI check, the review and Check marks, the Code story, the main branch, a conflict and documents only; the
# base branch and the tickets root come from the profile (lib/tickets-place.cjs, with ticketOfBranch, the ticket a branch
# names). These cases lived in land-verification.test.sh until the verification paths were removed
# (2026-12-07): its cases of the paths, the trail and the owner's mark went with them, the rest moved here.
# The world is land-world.sh's: a bare origin, a clone as the checkout, node stubs for gh and bin/profile. No network, no
# real gh, no model. Split from land.test.sh by theme, so each file stays inside the per-file time limit of
# test/harness-scripts-suite.ts.
# Run: bash harness/bin/tests/land-check.test.sh; exit code 0 — everything passed.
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
# green_ci [N]: the ci-ok check of the head of PR N (1 by default) is green, in the run 4242 of the workflow CI.
green_ci() {
    echo "[{\"id\":1,\"name\":\"ci-ok\",\"status\":\"completed\",\"conclusion\":\"success\",\"started_at\":\"2026-10-28T10:00:00Z\",\"details_url\":\"https://github.com/o/r/actions/runs/4242/job/1\"}]" >"$GHD/checks-$(head_of "${1:-1}")"
    echo '[{"databaseId":4242,"status":"completed","conclusion":"success","workflowName":"CI"}]' >"$GHD/runs-$(head_of "${1:-1}")"
}

# --- a draft waits, even with a green CI and review (red on the old code: it merged a draft) ---------------------------
new_world draft 1
state 1
echo '{"isDraft":true}' >"$GHD/pr-1.json"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -qx '#1 waits: draft' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "draft: green CI and review, but a draft -> '#1 waits: draft', not merged" || bad "draft: exit $rc: $(cat "$W/out")"

# --- a file of CI merges like any other: no owner's mark, no trail (the verification paths are gone, 2026-12-07) -------
# (red on the land that waited for the commit status owner: the PR names no ticket and changes a workflow file)
CI_FILE=.github/workflows; CI_FILE="$CI_FILE/ci.yml"
new_world ci-file 1
pr_file 1 "$CI_FILE" "on: push"
echo '{"headRefName":"fix-ci-by-hand"}' >"$GHD/pr-1.json"
state 1
edit 'delete s.prs[0].epic;delete s.prs[0].ticket'
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" && [ ! -e "$GHD/posted" ] \
    && ok "CI file: a PR with no ticket changes $CI_FILE, no owner status -> merged, the line names nothing more" || bad "CI file: exit $rc: $(cat "$W/out")"
new_world ci-file-check 1
pr_file 1 "$CI_FILE" "on: push"
echo '{"headRefName":"fix-ci-by-hand"}' >"$GHD/pr-1.json"
green_ci
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] \
    && ok "CI file: land --check of the same PR -> exit 0, '#1 ready'" || bad "CI file check: exit $rc: $(cat "$W/out" "$W/err")"

# a PR without a ticket merges as before
new_world noticket-plain 1
echo '{"headRefName":"fix-typo"}' >"$GHD/pr-1.json"
state 1
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" \
    && ok "no ticket: merged, the line names nothing" || bad "no ticket plain: exit $rc: $(cat "$W/out")"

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
green_ci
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
"$LAND" --check x >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q 'usage: land --check' "$W/err" && ok "check: a wrong number -> exit 2, usage" || bad "check usage: exit $rc: $(cat "$W/out" "$W/err")"
"$LAND" --verification 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q 'usage: land <state.json>' "$W/err" && ! grep -q -- '--verification' "$W/err" \
    && ok "check: --verification is no mode of land any more -> exit 1, the usage names no such mode" || bad "verification gone: exit $rc: $(cat "$W/out" "$W/err")"

# --- land --check of a PR with documents only: ready on the CI check alone, as land's own documents PR -----------------
# docs_only of --check is null: documents are the paths inside the tickets root (.scratch).
new_world check_docs 1
git -C "$W/seed" checkout -q --detach main && mkdir -p "$W/seed/.scratch/e/issues" && printf '# 09: a note\n' >"$W/seed/.scratch/e/issues/09-note.md" \
    && git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "docs only" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/1/head" && git -C "$W/seed" checkout -q main
green_ci
echo '{"review":"pending"}' >"$GHD/status-$(head_of 1).json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && grep -qx '#1 ready — documents only: ready on ci-ok alone, with no review mark (as the documents PR of land)' "$W/out" && [ "$(merges)" = 0 ] \
    && ok "check: a PR with documents only, review pending -> exit 0, ready on the CI check alone" || bad "check docs only: exit $rc: $(cat "$W/out" "$W/err")"
echo '[{"id":1,"name":"ci-ok","status":"completed","conclusion":"failure","started_at":"2026-10-28T10:00:00Z","details_url":"https://github.com/o/r/actions/runs/4242/job/1"}]' >"$GHD/checks-$(head_of 1)"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: ci-ok' "$W/out" && ok "check: documents only with a red CI check -> exit 1, it waits" || bad "check docs red ci: exit $rc: $(cat "$W/out" "$W/err")"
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

# --- drafts read late, the CI check of the state file, the profile unreadable ---------------------------------------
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

# the profile unreadable (exit 1): a code PR without a ticket waits on it, never merges — the reading of the main branch
# asks the profile for workflow.main_stage_jobs (stageJobs)
new_world profile-broken 1
state 1
edit 'delete s.prs[0].epic;delete s.prs[0].ticket'
echo 1 >"$GHD/profile-rc"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: the profile could not be read: bin/profile exit 1' "$W/out" \
    && ok "profile: bin/profile exit 1 -> the PR waits, not read as no profile" || bad "profile broken: exit $rc: $(cat "$W/out")"

# --- land --check: the profile unreadable or no JSON -> exit 2; the Code story of the branch's ticket; mergeable; closed
new_world check2 1
green_ci
echo 1 >"$GHD/profile-rc"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: the profile could not be read: bin/profile exit 1' "$W/out" && ok "check: bin/profile exit 1 -> exit 2" || bad "check profile 1: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-rc" && touch "$GHD/profile-garbage"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 2 ] && grep -q '^#1 unverified: the profile could not be read: bin/profile exit 0' "$W/out" && ok "check: bin/profile prints no JSON -> exit 2" || bad "check profile garbage: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile-garbage" && echo on >"$GHD/code-stories"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 1 ] && grep -q '^#1 waits: no Code story of ticket e 01: ' "$W/out" \
    && ok "check: code_stories.pr on, the branch's ticket e 01 has no story -> exit 1 (ticketOfBranch reaches the story check)" || bad "check story: exit $rc: $(cat "$W/out" "$W/err")"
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
# --- land --check: the base branch and the tickets root of the profile (lib/tickets-place.cjs) ------------------------
# base_case <worktree.base as JSON> <the JSON the refusal prints>: a base that names no branch cannot be told
base_case() {
    printf '{"worktree":{"base":%s}}\n' "$1" >"$GHD/profile.json"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
    [ "$rc" = 2 ] && [ "$(cat "$W/out")" = "#1 unverified: the base branch cannot be told: worktree.base is $2" ] \
        && ok "check: worktree.base $1 -> exit 2, the base branch cannot be told" || bad "check base $1: exit $rc: $(cat "$W/out" "$W/err")"
}
base_case '"origin/"' '"origin/"'
base_case '"/main"' '"/main"'
git -C "$W/repo" symbolic-ref -d refs/remotes/origin/HEAD 2>/dev/null
base_case null null
base_case '" "' null
git -C "$W/repo" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
echo '{"worktree":{"base":null}}' >"$GHD/profile.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] && ok "check: no worktree.base -> the branch origin/HEAD points to" || bad "check origin/HEAD: exit $rc: $(cat "$W/out" "$W/err")"
# every spelling of the main branch the worfy app takes; the remote feature is not there, so feature/main is a name
for base in main refs/heads/main origin/HEAD refs/remotes/origin/main; do
    printf '{"worktree":{"base":"%s"}}\n' "$base" >"$GHD/profile.json"
    "$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
    [ "$rc" = 0 ] && [ "$(cat "$W/out")" = "#1 ready" ] && ok "check: worktree.base $base is main of origin -> ready" || bad "check base $base: exit $rc: $(cat "$W/out" "$W/err")"
done
printf '{"worktree":{"base":"feature/main"}}\n' >"$GHD/profile.json"
"$LAND" --check 1 -C "$(tn "$W/repo")" >"$W/out" 2>"$W/err"; rc=$?
[ "$rc" != 0 ] && grep -q 'feature/main' "$W/out" "$W/err" && ! grep -q "from feature" "$W/out" "$W/err" \
    && ok "check: worktree.base feature/main is the branch feature/main of origin, no remote feature" || bad "check base feature/main: exit $rc: $(cat "$W/out" "$W/err")"
rm -f "$GHD/profile.json"
# the table of ticketsPlace: the tickets root inside the repository, or the folder outside git; and
# ticketOfBranch, the ticket a branch names by tickets.branch
cat >"$T/place.cjs" <<'EOF'
const path = require("node:path"), os = require("node:os")
const { ticketsPlace, ticketOfBranch } = require(process.argv[2])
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
const branches = [
    ["<epic>/<NN>", "acme-pay/231", { epic: "acme-pay", nn: "231" }],
    ["<epic>/<NN>-<slug>", "e/07-a-slug", { epic: "e", nn: "07" }],
    ["<epic>/<NN>", "e/07-a-slug", null],
    ["<epic>/<NN>", "fix-typo", null],
    ["<epic>/<NN>", "e/x1", null],
    ["<epic>/<NN>", "", null],
    ["<epic>/no-number", "e/no-number", null],
    [null, "e/01", null],
    ["t.<epic>/<NN>", "t.e/01", { epic: "e", nn: "01" }],
    ["t.<epic>/<NN>", "tXe/01", null],
    ["(<epic>)+<NN>", "(e)+01", { epic: "e", nn: "01" }],
    ["(<epic>)+<NN>", "e+01", null],
]
for (const [template, branch, want] of branches) {
    const got = ticketOfBranch(branch, template)
    if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`ticketOfBranch(${JSON.stringify(branch)}, ${JSON.stringify(template)}) = ${JSON.stringify(got)}`)
}
console.log(wrong.join("; ") || `${cases.length} places, ${branches.length} branches`)
process.exit(wrong.length ? 1 : 0)
EOF
out="$(node "$T/place.cjs" "$(tn "$HERE")/../../lib/tickets-place.cjs" 2>&1)" && ok "tickets-place: the tickets root inside the repository or the folder outside git, the ticket of a branch ($out)" || bad "tickets-place: $out"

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
