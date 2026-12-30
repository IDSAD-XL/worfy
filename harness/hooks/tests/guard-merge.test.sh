#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 6: a PR merges only through bin/land, and nothing writes the history of the main
# branch past it. In a project with a profile, in any permission mode and from any Session (the main one, a Subagent,
# Codex): `gh pr merge <N>` goes on only when `land --check <N>` answers ready (exit 0); a wait (1) is refused with
# land's reason, no answer (2, a timeout, no land) with "run land". A PR whose base is not the main branch (a night
# branch) is not land's. Always refused: `gh pr merge --admin` and `--auto`, a merge through the REST API or GraphQL,
# auto-merge, a push into the main branch or its removal, a force push without a lease, `--mirror`, `--all`,
# `--branches`, `--prune`; a push with a lease into a PR's branch goes on. A commit status review, check/* or deploy
# written by `gh api …/statuses` is refused too; so is a request body the guard cannot read.
# With workflow.merge null (people merge) every merge of an agent is refused; with workflow.ci batch a Subagent's; in a
# folder no profile covers, and on a machine with no gate registry at all, the section is silent; a registry that cannot
# be read refuses as a profile that cannot be read. A scheduled run on Codex (WORFY_SCHEDULED_RUN=1) is refused every git push,
# `gh pr create` and other write to GitHub, in any folder; Claude Code and Autopilot (WORFY_UNATTENDED alone) push as before. Commands after the shell's keywords (if/then, do, { }, !, a function
# body) are judged as themselves.
# land and gh are stand-ins (CLAUDE_LAND_BIN, CLAUDE_GUARD_GH): the test checks what the guard asks them and what it does
# with each answer. CLAUDE_GUARD_HOOK_MS and CLAUDE_GUARD_MERGE_THROW (tests only) reach the no-time and failure paths.
# Each rule has a check of its own: a copy of the hooks (HOOKS_DIR) with one rule taken out fails at least one.
# Run: bash harness/hooks/tests/guard-merge.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME (registry and profiles), CLAUDE_CONFIG_DIR and the repositories are temporary; no network, no
# GitHub. At the end the test compares the real ~/.claude (the Harness parts) and ~/.claude/worfy-harness with a
# snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
REAL_HOME="$HOME"
. "$HARNESS/bin/tests/real-home.sh"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN CLAUDE_LAND_BIN \
    CLAUDE_GUARD_LAND_MS CLAUDE_GUARD_HOOK_MS CLAUDE_GUARD_MERGE_THROW CLAUDE_GUARD_GH WORFY_GUARD_LOG WORFY_UNATTENDED WORFY_SCHEDULED_RUN EVAL_HARNESS_HOME
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$T/elsewhere"

# R — the main checkout of a Full project on main (its GitHub repository acme/shop); W — a worktree of it on the branch
# of a PR, feature. P — a project whose people merge (workflow.merge null); B — a project with CI after the merge
# (workflow.ci batch); X — a registered repository whose profile is not JSON. $T/elsewhere is in no project.
R="$T/repo"; W="$R/.claude/worktrees/05"; P="$T/people"; B="$T/batch"; X="$T/broken"
for r in "$R" "$P" "$B" "$X"; do
    git init -q -b main "$r" && printf 'x\n' >"$r/a.ts" && printf '.claude/\n' >"$r/.gitignore"
    git -C "$r" add -A && git -C "$r" commit -q -m init && git -C "$r" update-ref refs/remotes/origin/main HEAD
done
# The remote names acme/shop on a made-up host: the guard matches a repository by owner and name, and no test file keeps a
# github.com remote next to a push (test/unit/no-github-git.test.ts). Nothing here reaches the network.
git -C "$R" remote add origin git@git.example.test:acme/shop.git
git -C "$R" worktree add -q -b feature "$W" main
# The PR's branch tracks main, as a branch cut from origin/main does: a push with no refspec goes to main only when
# push.default says to push to the upstream.
git -C "$W" branch -q --set-upstream-to=origin/main
for p in vp pp bp xp; do mkdir -p "$HARNESS_HOME/projects/$p"; done
cat >"$HARNESS_HOME/gate/config.json" <<EOF
{"repos":[
 {"key":"vp","match":"$R","profile":"vp","pm":"npm","root":{},"workspace":{}},
 {"key":"pp","match":"$P","profile":"pp","pm":"npm","root":{},"workspace":{}},
 {"key":"bp","match":"$B","profile":"bp","pm":"npm","root":{},"workspace":{}},
 {"key":"xp","match":"$X","profile":"xp","pm":"npm","root":{},"workspace":{}}
]}
EOF
profile() { # <name> <worktree root> <workflow JSON>
    printf '{"schema":2,"name":"%s","mode":"full","attribution":"on","worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"},"workflow":%s}\n' \
        "$1" "$2" "$3" >"$HARNESS_HOME/projects/$1/profile.json"
}
profile vp "$R/.claude/worktrees" '{"merge":"orchestrator","ci":"pr","ci_check":"ci-ok"}'
profile pp "$T/pwt" '{"merge":null,"ci":"pr","ci_check":"ci-ok"}'
profile bp "$T/bwt" '{"merge":"orchestrator","ci":"batch","ci_batch_run":"true"}'
printf '{"schema":2,' >"$HARNESS_HOME/projects/xp/profile.json"

# The stand-in of bin/land: it appends its arguments to $T/land.log, prints LAND_LINE and exits with LAND_CODE; with
# LAND_SLEEP_MS it first waits that long (a land that does not answer in time).
LAND="$T/land-stand-in.mjs"
cat >"$LAND" <<'EOF'
import fs from "node:fs"
fs.appendFileSync(process.env.LAND_LOG, process.argv.slice(2).join(" ") + "\n")
const end = () => {
    if (process.env.LAND_LINE) process.stdout.write(process.env.LAND_LINE + "\n")
    process.exit(Number(process.env.LAND_CODE || 0))
}
const ms = Number(process.env.LAND_SLEEP_MS || 0)
if (ms > 0) setTimeout(end, ms)
else end()
EOF
export CLAUDE_LAND_BIN="$LAND" LAND_LOG="$T/land.log"
# The stand-in of gh for the one read the guard makes itself, the base branch of a PR (`gh pr view <N> --json
# baseRefName`): it appends its arguments to $T/gh.log, prints GH_BASE (main by default) and exits with GH_CODE.
GHS="$T/gh-stand-in.mjs"
cat >"$GHS" <<'EOF'
import fs from "node:fs"
fs.appendFileSync(process.env.GH_LOG, process.argv.slice(2).join(" ") + "\n")
process.stdout.write((process.env.GH_BASE ?? "main") + "\n")
process.exit(Number(process.env.GH_CODE || 0))
EOF
export CLAUDE_GUARD_GH="$GHS" GH_LOG="$T/gh.log"

IMPL='"agent_type":"worfy:implementer","agent_id":"a4010b9effb32dff6"'
CODEX='"turn_id":"turn-1"'
# decide <json> → "deny: <reason>", "ask: <reason>" or "allow"; the guard runs with the variables of E on top
E=()
decide() {
    local out
    out="$(printf '%s' "$1" | env ${E[@]+"${E[@]}"} node "$GUARD")"
    if [ -z "$out" ]; then echo allow
    else printf '%s: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecision')" "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
expect() { # <description> <allow|deny> <json> [substring of the reason]; the answer stays in $got
    got="$(decide "$3")"
    if [[ "$got" == "$2"* ]] && { [ -z "${4:-}" ] || [[ "$got" == *"$4"* ]]; }; then ok "$1"
    else bad "$1: want $2${4:+ ($4)}, got: ${got:0:400}"; fi
}
LOG="$T/guard.jsonl"
# rule <description> <id> <json> [substring of the reason]: refused, and the refusal's log line names the rule <id>
rule() {
    : >"$LOG"
    got="$(WORFY_GUARD_LOG="$LOG" decide "$3")"
    local logged; logged="$(jq -r '.rule' "$LOG" 2>/dev/null | head -1)"
    if [[ "$got" == deny* ]] && [ "$logged" = "$2" ] && { [ -z "${4:-}" ] || [[ "$got" == *"$4"* ]]; }; then ok "$1"
    else bad "$1: want deny by $2${4:+ ($4)}, got: ${got:0:300} (logged rule: ${logged:-none})"; fi
}
q() { jq -Rn --arg v "$1" '$v'; }   # a JSON string
# The command goes to jq as it is: Git Bash would rewrite a command that starts with /usr/… into a Windows path.
bash_() { printf '{"tool_name":"Bash","tool_input":{"command":%s},"cwd":%s,"permission_mode":"%s"%s}' "$(MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1 q "$1")" "$(q "${2:-$R}")" "${MODE:-bypassPermissions}" "${3:+,$3}"; }
# What land was asked, with forward slashes: a registered checkout comes as node resolves it, D:\… on Windows.
asked() { [ -f "$LAND_LOG" ] && tr '\\' '/' <"$LAND_LOG"; }
fresh() { rm -f "$LAND_LOG"; }
SHA=0123456789abcdef0123456789abcdef01234567

# --- the first failing test of the ticket -------------------------------------------------------------------------
fresh
rule "gh pr merge 1 --admin in a Full project -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin')" "--admin"
[ -z "$(asked)" ] && ok "--admin: land is not even asked" || bad "--admin: land was asked: $(asked)"

# --- gh pr merge <N>: land --check decides --------------------------------------------------------------------------
fresh
E=(LAND_CODE=0 "LAND_LINE=#1 ready")
expect "gh pr merge 1, land --check exit 0 -> allow" allow "$(bash_ 'gh pr merge 1 --squash')"
[ "$(asked)" = "--check 1 -C $R" ] && ok "the guard asks land --check 1 -C <the project's checkout>" || bad "land was asked: [$(asked)]"
fresh
expect "gh pr merge 1 from the PR's worktree, land exit 0 -> allow, land asked from that tree" allow "$(bash_ 'gh pr merge 1 --squash --match-head-commit '"$SHA" "$W")"
[ "$(asked)" = "--check 1 -C $W" ] && ok "land --check -C <the folder the command runs in>" || bad "land was asked: [$(asked)]"
E=(LAND_CODE=1 "LAND_LINE=#1 waits: draft")
rule "gh pr merge 1, land --check exit 1 -> deny with land's reason" merge-outside-land "$(bash_ 'gh pr merge 1 --squash')" "#1 waits: draft"
[[ "$got" == *"not ready"* && "$got" != *"run land"* ]] && ok "exit 1: the refusal says not ready, not run land" || bad "exit 1: ${got:0:300}"
E=(LAND_CODE=2 "LAND_LINE=#1 unverified: git fetch origin main (exit 128): no network")
rule "gh pr merge 1, land --check exit 2 -> deny, run land" merge-outside-land "$(bash_ 'gh pr merge 1')" "run land"
[[ "$got" == *"no network"* ]] && ok "exit 2: the refusal carries land's line" || bad "exit 2: ${got:0:300}"
E=(LAND_CODE=2 "LAND_LINE=#1 unverified: the profile names no workflow.ci_check, the CI check a merge waits for")
rule "gh pr merge 1, land exit 2 for a profile with no workflow.ci_check -> deny naming the fix" merge-outside-land "$(bash_ 'gh pr merge 1')" "profile_propose"
[[ "$got" == *"Edit profile"* && "$got" == *"profile-set"* && "$got" != *"--expect <fingerprint>"* ]] \
    && ok "no workflow.ci_check: the hint names the Edit profile form and profile-set, not terminal commands" || bad "no workflow.ci_check hint: ${got:0:600}"
E=(LAND_CODE=0 "LAND_LINE=#1 ready" LAND_SLEEP_MS=8000 CLAUDE_GUARD_LAND_MS=1500)
started=$(date +%s)
rule "gh pr merge 1, land --check does not answer in time -> deny, run land" merge-outside-land "$(bash_ 'gh pr merge 1')" "run land"
[ $(( $(date +%s) - started )) -lt 7 ] && ok "the guard stops waiting for land at its budget" || bad "the guard waited $(( $(date +%s) - started )) s for land"
E=(CLAUDE_LAND_BIN="$T/no-such-land.mjs")
rule "gh pr merge 1, no land to ask -> deny, run land" merge-outside-land "$(bash_ 'gh pr merge 1')" "run land"
# CLAUDE_GUARD_HOOK_MS (tests only) shortens the hook's own time: none left for land -> refused before land runs
E=(LAND_CODE=0 "LAND_LINE=#1 ready" CLAUDE_GUARD_HOOK_MS=1)
fresh
rule "gh pr merge 1, no time left in the hook -> deny, land not run" merge-outside-land "$(bash_ 'gh pr merge 1')" "no time was left"
[ -z "$(asked)" ] && ok "no time left: land is not run" || bad "land was asked: $(asked)"
# CLAUDE_GUARD_MERGE_THROW (tests only) makes the section fail: a merge is refused, any other command goes on
E=(LAND_CODE=0 CLAUDE_GUARD_MERGE_THROW=1)
rule "the section fails: gh pr merge 1 -> deny (fails closed)" merge-outside-land "$(bash_ 'gh pr merge 1')" "The guard failed"
expect "the section fails: git status -> allow" allow "$(bash_ 'git status')"
E=(LAND_CODE=0)
rule "an option of env nobody knows before gh pr merge 1 -> deny (fails closed)" merge-outside-land "$(bash_ 'env -Z X gh pr merge 1')" "the words after env cannot be read"
expect "an option of env nobody knows before git status -> allow" allow "$(bash_ 'env -Z X git status')"
fresh
rule "gh pr merge with no PR number (the current branch) -> deny" merge-outside-land "$(bash_ 'gh pr merge --squash' "$W")" "by its number"
rule "gh pr merge <a branch name> -> deny" merge-outside-land "$(bash_ 'gh pr merge feature --squash')" "by its number"
rule "gh pr merge \$N (a number the guard cannot read) -> deny" merge-outside-land "$(bash_ 'gh pr merge "$N" --squash')" "by its number"
[ -z "$(asked)" ] && ok "a merge with no number: land is not asked" || bad "land was asked: $(asked)"
fresh
expect "gh pr merge <the PR's URL> -> land asked for its number" allow "$(bash_ 'gh pr merge https://github.com/acme/shop/pull/12 --squash' "$T/elsewhere")"
[ "$(asked)" = "--check 12 -C $R" ] && ok "a URL of acme/shop: land --check 12 -C <its registered checkout>" || bad "land was asked: [$(asked)]"
fresh
rm -f "$GH_LOG"
expect "gh pr merge 3 -R acme/shop from a folder in no project -> land asked in acme/shop's checkout" allow "$(bash_ 'gh pr merge 3 -R acme/shop --squash' "$T/elsewhere")"
[ "$(asked)" = "--check 3 -C $R" ] && ok "-R acme/shop: land --check 3 -C <its checkout>" || bad "land was asked: [$(asked)]"
grep -q -- '^pr view 3 --json baseRefName .* -R acme/shop$' "$GH_LOG" 2>/dev/null && ok "-R acme/shop: the base is read from that repository" || bad "gh was asked: $(cat "$GH_LOG" 2>/dev/null)"
# land reads the PR of the checkout it is asked in: PR 5 of a repository no checkout has is not PR 5 of this one
fresh
GHOST=github.com # apart from the names: no test file keeps the address of a repository there next to a push
for r in other/repo "$GHOST/other/repo" '"$SOME_REPO"'; do
    rule "gh pr merge 5 -R $r, no registered checkout has it -> deny" merge-outside-land "$(bash_ "gh pr merge 5 -R $r --squash")" "no remote of a registered checkout"
done
rule "gh pr merge <the URL of a PR of another repository> -> deny" merge-outside-land "$(bash_ 'gh pr merge https://github.com/other/repo/pull/5 --squash')" "no remote of a registered checkout"
[ -z "$(asked)" ] && ok "another repository: land is not asked about the PR of this one" || bad "land was asked: $(asked)"
for r in "$GHOST/acme/shop" "https://$GHOST/acme/shop" '"$X"'; do
    expect "gh pr merge 5 -R $r, this project -> land asked" allow "$(bash_ "X=acme/shop; gh pr merge 5 -R $r --squash")"
done
expect "gh pr merge 5 -R other/repo from a folder in no project -> allow, not the guard's" allow "$(bash_ 'gh pr merge 5 -R other/repo --squash' "$T/elsewhere")"
rule "git push and gh pr merge in one command -> deny: land checked the head before the push" merge-outside-land \
    "$(bash_ 'git push origin HEAD:feature && gh pr merge 1 --squash' "$W")" "separate commands"
fresh
expect "gh pr merge --disable-auto merges nothing -> allow, land not asked" allow "$(bash_ 'gh pr merge 1 --disable-auto')"
[ -z "$(asked)" ] && ok "--disable-auto: land not asked" || bad "land was asked: $(asked)"
expect "gh pr merge --help -> allow" allow "$(bash_ 'gh pr merge --help')"
[ -z "$(asked)" ] && ok "--help: land not asked" || bad "land was asked: $(asked)"

# --- a PR into another branch (a night branch): land is not asked; the always-refused rules hold -----------------------
fresh
rm -f "$GH_LOG"
E=(LAND_CODE=1 "LAND_LINE=#5 waits: review is missing" GH_BASE=overnight/2026-11-29)
expect "gh pr merge 5, the PR's base is a night branch -> allow, land not asked" allow "$(bash_ 'gh pr merge 5 --squash --delete-branch' "$W")"
[ -z "$(asked)" ] && ok "night branch: land is not asked" || bad "land was asked: $(asked)"
grep -q '^pr view 5 --json baseRefName' "$GH_LOG" 2>/dev/null && ok "the guard read the PR's base with gh pr view" || bad "gh was asked: $(cat "$GH_LOG" 2>/dev/null)"
rule "night branch: gh pr merge 5 --admin -> deny" merge-flag "$(bash_ 'gh pr merge 5 --admin' "$W")"
rule "night branch: gh pr merge 5 --auto -> deny" merge-flag "$(bash_ 'gh pr merge 5 --auto --squash' "$W")"
E=(LAND_CODE=1 "LAND_LINE=#5 waits: review is missing" GH_BASE=main)
rule "gh pr merge 5, the PR's base is main -> land asked, deny" merge-outside-land "$(bash_ 'gh pr merge 5 --squash' "$W")" "#5 waits"
E=(LAND_CODE=1 "LAND_LINE=#5 waits: review is missing" GH_BASE=overnight/x GH_CODE=1)
rule "gh pr merge 5, gh cannot tell the base -> land asked, deny" merge-outside-land "$(bash_ 'gh pr merge 5 --squash' "$W")" "#5 waits"
E=(LAND_CODE=0)

# --- always refused: --admin, --auto, REST, GraphQL ------------------------------------------------------------------
E=(LAND_CODE=0 "LAND_LINE=#1 ready")
rule "gh pr merge 1 --auto (land would say ready) -> deny" merge-flag "$(bash_ 'gh pr merge 1 --auto --squash')" "--auto"
rule "gh pr merge --admin before the number -> deny" merge-flag "$(bash_ 'gh pr merge --admin 1')"
rule "gh pr merge 1 --admin=true -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin=true')"
# any value but false turns the flag on: 1 and t are spellings of true, not a way around the refusal
rule "gh pr merge 1 --admin=1 -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin=1')" "--admin"
rule "gh pr merge 1 --auto=t --squash -> deny" merge-flag "$(bash_ 'gh pr merge 1 --auto=t --squash')" "--auto"
rule "gh api -X PUT repos/o/r/pulls/1/merge -> deny" merge-api "$(bash_ 'gh api -X PUT repos/o/r/pulls/1/merge')"
rule "gh api --method=put …/pulls/1/merge -f merge_method=squash -> deny" merge-api "$(bash_ 'gh api --method=put repos/acme/shop/pulls/1/merge -f merge_method=squash')"
rule "gh api …/pulls/1/merge with a field (gh's POST) -> deny" merge-api "$(bash_ 'gh api repos/{owner}/{repo}/pulls/1/merge -f merge_method=squash')"
expect "gh api repos/o/r/pulls/1/merge, a read (is it merged?) -> allow" allow "$(bash_ 'gh api repos/o/r/pulls/1/merge')"
rule "gh api -X POST repos/o/r/merges (a branch merged into another) -> deny" merge-api "$(bash_ 'gh api -X POST repos/o/r/merges -f base=main -f head=feature')"
rule "GraphQL mergePullRequest -> deny" merge-api "$(bash_ "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }'")"
rule "GraphQL enqueuePullRequest (the merge queue) -> deny" merge-api "$(bash_ "gh api graphql -f query='mutation { enqueuePullRequest(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }'")" "enqueuePullRequest"
rule "GraphQL mergeBranch -> deny" merge-api "$(bash_ "gh api graphql -f query='mutation { mergeBranch(input: {repositoryId: \"R_1\", base: \"main\", head: \"feature\"}) { clientMutationId } }'")" "mergeBranch"
rule "GraphQL enablePullRequestAutoMerge -> deny" merge-api "$(bash_ "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }'")"
printf '{"query":"mutation { mergePullRequest(input: {pullRequestId: \\"PR_1\\"}) { clientMutationId } }"}\n' >"$T/merge.json"
rule "GraphQL mergePullRequest from an --input file -> deny" merge-api "$(bash_ "gh api graphql --input $T/merge.json")"
printf 'mutation { enablePullRequestAutoMerge(input: {pullRequestId: "PR_1"}) { clientMutationId } }\n' >"$T/auto.graphql"
rule "GraphQL enablePullRequestAutoMerge from -F query=@file -> deny" merge-api "$(bash_ "gh api graphql -F query=@$T/auto.graphql")"
rule "GraphQL mergePullRequest from a heredoc -> deny" merge-api "$(bash_ $'gh api graphql -F query=@- <<\'EOF\'\nmutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { clientMutationId } }\nEOF')"
expect "GraphQL query that reads -> allow" allow "$(bash_ "gh api graphql -f query='query { repository(owner: \"acme\", name: \"shop\") { pullRequest(number: 1) { mergeable } } }'")"
expect "GraphQL query with variables it declares (\$n: Int!) -> allow" allow "$(bash_ "gh api graphql -F n=1 -f query='query(\$n: Int!) { repository(owner: \"acme\", name: \"shop\") { pullRequest(number: \$n) { mergeable } } }'")"
# a request body the guard cannot read is refused: from a pipe, from a variable it cannot resolve, from a file the same
# command writes or that is not there
rule "GraphQL --input - from a pipe -> deny" merge-api "$(bash_ "cat $T/merge.json | gh api graphql --input -")" "cannot read"
rule "GraphQL -F query=@- from a pipe -> deny" merge-api "$(bash_ "cat $T/auto.graphql | gh api graphql -F query=@-")" "cannot read"
rule "GraphQL --input - from a pipe, a heredoc of another command with a read -> deny (the pipe feeds gh, not the heredoc)" merge-api \
    "$(bash_ $'cat > notes.txt <<\'EOF\'\nquery { viewer { login } }\nEOF\ncat '"$T"$'/merge.json | gh api graphql --input -' "$W")" "cannot read"
rule "GraphQL -f query=\"\$Q\", Q set earlier in the command -> deny by the mutation" merge-api \
    "$(bash_ "Q='mutation { mergePullRequest(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }'; gh api graphql -f query=\"\$Q\"")" "mergePullRequest"
rule "GraphQL -f query=\"\$Q\", a variable the command does not set -> deny" merge-api "$(bash_ 'gh api graphql -f query="$Q"')" "cannot read"
rule "GraphQL -f query=\"mutation { \$M }\" (a shell variable inside) -> deny" merge-api "$(bash_ 'gh api graphql -f query="mutation { $M }"')" "cannot read"
expect "GraphQL -f query=\"\$Q\", Q a read set earlier -> allow" allow "$(bash_ "Q='query { viewer { login } }'; gh api graphql -f query=\"\$Q\"")"
printf 'query { viewer { login } }\n' >"$T/read.graphql"
expect "GraphQL -F query=@<a file with a read> -> allow" allow "$(bash_ "gh api graphql -F query=@$T/read.graphql")"
rule "GraphQL -F query=@<a file the same command writes first> -> deny" merge-api \
    "$(bash_ "echo 'mutation { mergePullRequest(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }' > $T/read.graphql && gh api graphql -F query=@$T/read.graphql")" "cannot read"
rule "GraphQL -F query=@<a file that is not there> -> deny" merge-api "$(bash_ "gh api graphql -F query=@$T/no-such.graphql")" "cannot read"
rule "GraphQL -F query=@/dev/stdin from a pipe -> deny" merge-api "$(bash_ "echo 'mutation { mergePullRequest(input: {pullRequestId: \"PR_1\"}) { clientMutationId } }' | gh api graphql -F query=@/dev/stdin")" "cannot read"
rule "GraphQL --input /dev/fd/0 -> deny" merge-api "$(bash_ "cat $T/merge.json | gh api graphql --input /dev/fd/0")" "cannot read"
rule "GraphQL --input <(…) (a process substitution) -> deny" merge-api "$(bash_ "gh api graphql --input <(cat $T/merge.json)")" "cannot read"
: >"$T/empty.graphql"
rule "GraphQL -F query=@<an empty file> -> deny" merge-api "$(bash_ "gh api graphql -F query=@$T/empty.graphql")" "cannot read"
rule "GraphQL -f query=\"\$(cat …)\" (a command substitution) -> deny" merge-api "$(bash_ "gh api graphql -f query=\"\$(cat $T/auto.graphql)\"")" "cannot read"
rule "GraphQL -f query='mutation { \${M} }' (a braced shell variable) -> deny" merge-api "$(bash_ 'gh api graphql -f query="mutation { ${M} }"')" "cannot read"

# --- the history of the main branch --------------------------------------------------------------------------------
rule "git push origin HEAD:main -> deny" push-main "$(bash_ 'git push origin HEAD:main' "$W")" "main"
rule "git push origin feature:refs/heads/main -> deny" push-main "$(bash_ 'git push origin feature:refs/heads/main' "$W")"
rule "git push origin main -> deny" push-main "$(bash_ 'git push origin main')"
rule "git push origin :main (its removal) -> deny" push-main "$(bash_ 'git push origin :main' "$W")" "removes main"
rule "git push origin --delete main -> deny" push-main "$(bash_ 'git push origin --delete main' "$W")" "removes main"
rule "git push -d origin main -> deny" push-main "$(bash_ 'git push -d origin main' "$W")" "removes main"
rule "gh api -X PATCH …/git/refs/heads/main (the REST push) -> deny" push-main "$(bash_ "gh api -X PATCH repos/acme/shop/git/refs/heads/main -f sha=$SHA -F force=true")" "moves or removes main"
rule "gh api -X DELETE …/git/refs/heads/main -> deny" push-main "$(bash_ 'gh api -X DELETE repos/acme/shop/git/refs/heads/main')"
expect "gh api -X DELETE …/git/refs/heads/feature (a PR's branch) -> allow" allow "$(bash_ 'gh api -X DELETE repos/acme/shop/git/refs/heads/feature')"
expect "gh api …/git/refs/heads/main, a read -> allow" allow "$(bash_ 'gh api repos/acme/shop/git/refs/heads/main')"
rule "git push with no refspec on main -> deny" push-main "$(bash_ 'git push')"
rule "git push origin HEAD on main -> deny" push-main "$(bash_ 'git push origin HEAD')"
rule "git push origin @ on main (@ is HEAD) -> deny" push-main "$(bash_ 'git push origin @')"
rule "git -C <the checkout on main> push origin HEAD from elsewhere -> deny" push-main "$(bash_ "git -C $R push origin HEAD" "$T/elsewhere")"
rule "cd <the checkout on main> && git push -> deny" push-main "$(bash_ "cd $R && git push" "$W")"
rule "pushd <the checkout on main> && git push -> deny" push-main "$(bash_ "pushd $R && git push" "$W")"
rule "a cd inside ( … ) ends with it -> deny" push-main "$(bash_ "(cd $T/elsewhere; ls); git push origin main")"
expect "cd out of the project, then a push -> allow, not the guard's" allow "$(bash_ "cd $T/elsewhere && git push origin main")"
# worktree.base by every spelling the worfy app reads (baseBranch of lib/tickets-place.cjs): the branch it calls main is
# closed, and a branch whose name ends alike is not.
cp "$HARNESS_HOME/projects/vp/profile.json" "$T/vp.saved"
base() { jq --arg b "$1" '.worktree.base = $b' "$T/vp.saved" >"$HARNESS_HOME/projects/vp/profile.json"; }
while read -r b closed open; do
    base "$b"
    rule "worktree.base $b: git push origin HEAD:$closed -> deny" push-main "$(bash_ "git push origin HEAD:$closed" "$W")" "$closed"
    expect "worktree.base $b: git push origin HEAD:$open -> allow" allow "$(bash_ "git push origin HEAD:$open" "$W")"
done <<'CASES'
origin/develop develop topic
develop develop topic
refs/heads/develop develop topic
refs/remotes/origin/develop develop topic
feature/main feature/main feature/other
origin/feature/main feature/main feature/other
refs/heads/feature/main feature/main main-2
release/2.0 release/2.0 2.0
CASES
git -C "$R" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
base origin/HEAD
rule "worktree.base origin/HEAD: a push into the branch it points to -> deny" push-main "$(bash_ 'git push origin HEAD:main' "$W")"
git -C "$R" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk
rule "worktree.base origin/HEAD: a push into its branch from a folder the command makes first -> deny" push-main "$(bash_ 'mkdir -p made && cd made && git push origin HEAD:trunk' "$W")"
git -C "$R" symbolic-ref -d refs/remotes/origin/HEAD
rule "worktree.base origin/HEAD that points nowhere: main -> deny" push-main "$(bash_ 'git push origin HEAD:main' "$W")"
git -C "$R" remote add up git@git.example.test:acme/up.git
base up/dev
for b in dev up/dev; do rule "worktree.base up/dev with a remote up: git push up HEAD:$b -> deny" push-main "$(bash_ "git push up HEAD:$b" "$W")"; done
rule "worktree.base up/dev: a push from a folder the command makes first -> deny" push-main "$(bash_ "mkdir -p made && cd made && git push up HEAD:dev" "$W")"
git -C "$R" remote remove up
base release/2.0
rule "worktree.base release/2.0: the REST push into it -> deny" push-main "$(bash_ "gh api -X PATCH repos/acme/shop/git/refs/heads/release/2.0 -f sha=$SHA")"
E=(LAND_CODE=1 "LAND_LINE=#5 waits: review is missing" GH_BASE=release/2.0)
rule "worktree.base release/2.0: gh pr merge of a PR into it -> land asked, deny" merge-outside-land "$(bash_ 'gh pr merge 5 --squash' "$W")" "#5 waits"
E=()
cp "$T/vp.saved" "$HARNESS_HOME/projects/vp/profile.json"
rule "git -c push.default=upstream push, a branch whose upstream is main -> deny" push-main \
    "$(bash_ 'git -c push.default=upstream push' "$W")"
rule "git push, push.default matching (main among the branches it pushes) -> deny" push-main "$(bash_ 'git -c push.default=matching push origin' "$W")"
rule "git push --force-with-lease=main:<sha> origin HEAD:main (a lease into main) -> deny" push-main "$(bash_ "git push --force-with-lease=main:$SHA origin HEAD:main" "$W")"
rule "git push origin 'refs/heads/*:refs/heads/*' (a pattern that takes main) -> deny" push-main "$(bash_ "git push origin 'refs/heads/*:refs/heads/*'" "$W")"
rule "git push --force -> deny" push-force "$(bash_ 'git push --force' "$W")" "lease"
rule "git push -f origin HEAD:feature -> deny" push-force "$(bash_ 'git push -f origin HEAD:feature' "$W")"
rule "git push -uf origin feature (a cluster) -> deny" push-force "$(bash_ 'git push -uf origin feature' "$W")"
rule "git push origin +HEAD:feature -> deny" push-force "$(bash_ 'git push origin +HEAD:feature' "$W")"
rule "git push --force --force-with-lease=feature:<sha> (force wins) -> deny" push-force "$(bash_ "git push --force --force-with-lease=feature:$SHA origin HEAD:feature" "$W")"
rule "git push --mirror -> deny" push-all "$(bash_ 'git push --mirror origin' "$W")"
rule "git push --all -> deny" push-all "$(bash_ 'git push --all origin' "$W")"
rule "git push --prune (removes branches on the remote) -> deny" push-all "$(bash_ 'git push --prune origin HEAD:feature' "$W")"
rule "git push --branches -> deny" push-all "$(bash_ 'git push --branches origin' "$W")"
rule "git push --push-option=ci.skip origin HEAD:main (a value after =) -> deny" push-main "$(bash_ 'git push --push-option=ci.skip origin HEAD:main' "$W")"
for a in --mirr --al --bra --pru; do
    rule "git push $a origin (an abbreviation git takes) -> deny" push-all "$(bash_ "git push $a origin" "$W")"
done
rule "git push --del origin main (--delete abbreviated) -> deny" push-main "$(bash_ 'git push --del origin main' "$W")" "removes main"
expect "git push --force-w=feature:abc123 origin HEAD:feature (--force-with-lease abbreviated) -> allow" allow "$(bash_ 'git push --force-w=feature:abc123 origin HEAD:feature' "$W")"
expect "git push --tags from main (tags only) -> allow" allow "$(bash_ 'git push --tags')"
expect "git push origin --tags from main -> allow" allow "$(bash_ 'git push origin --tags')"
rule "git push --follow-tags from main (the branch and its tags) -> deny" push-main "$(bash_ 'git push --follow-tags')"
expect "git push --force-with-lease=feature:abc123 origin HEAD:feature -> allow" allow "$(bash_ 'git push --force-with-lease=feature:abc123 origin HEAD:feature' "$W")"
expect "git push --force-with-lease origin feature -> allow" allow "$(bash_ 'git push --force-with-lease origin feature' "$W")"
expect "git push -u origin HEAD on the PR's branch -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W")"
expect "git push with no refspec on the PR's branch -> allow" allow "$(bash_ 'git push' "$W")"
expect "git push origin --delete feature (a PR's branch) -> allow" allow "$(bash_ 'git push origin --delete feature' "$W")"
expect "git push origin v1.0 (a tag) -> allow" allow "$(bash_ 'git push origin v1.0' "$W")"
expect "git push origin HEAD:\"\$(git branch --show-current)\" on the PR's branch -> allow" allow "$(bash_ 'git push origin HEAD:"$(git branch --show-current)"' "$W")"
rule "git push origin HEAD:\"\$(git branch --show-current)\" on main -> deny" push-main "$(bash_ 'git push origin HEAD:"$(git branch --show-current)"')"
rule "B=main; git push origin HEAD:\$B (a variable the command sets) -> deny" push-main "$(bash_ 'B=main; git push origin HEAD:$B' "$W")"

# --- commit statuses the merge condition reads -----------------------------------------------------------------------
for c in review check/windows deploy; do
    rule "gh api …/statuses/<sha> -f context=$c -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=$c")" "$c"
done
rule "gh api -X POST …/statuses/<sha> -F context=deploy, the main Session in a manual mode -> deny" status-marks \
    "$(MODE=default bash_ "gh api -X POST repos/{owner}/{repo}/statuses/$SHA -F state=success -F context=deploy")"
rule "statuses -f context=review from a Subagent -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=review" "$W" "$IMPL")"
printf '{"state":"success","context":"review"}\n' >"$T/review.json"
rule "statuses --input <a payload with context review> -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input $T/review.json")"
rule "statuses --input - from a heredoc, context review -> deny" status-marks "$(bash_ $'gh api repos/acme/shop/statuses/'"$SHA"$' --input - <<\'EOF\'\n{"state":"success","context":"review"}\nEOF')"
rule "statuses -f context=\$CTX (a context the guard cannot read) -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=\$CTX")"
rule "statuses --input <a file that does not exist> -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input $T/no-such.json")"
rule "jq … | gh api …/statuses --input - (a payload from a pipe) -> deny" status-marks \
    "$(bash_ "jq -n '{state: \"success\", context: \"review\"}' | gh api repos/acme/shop/statuses/$SHA --input -")" "cannot read"
rule "statuses --input - < <a payload with context review> -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input - < $T/review.json")" "review"
printf '{"state":"success","context":"lint/extra"}\n' >"$T/lint.json"
expect "statuses --input - < <a payload with a project's own context> -> allow" allow "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input - < $T/lint.json")"
rule "statuses -f context=lint --input - with review from a pipe -> deny (the body is sent, the field is not)" status-marks \
    "$(bash_ "jq -n '{state: \"success\", context: \"review\"}' | gh api repos/acme/shop/statuses/$SHA -f context=lint --input -")" "cannot read"
rule "statuses -f context=lint --input <a payload with review> -> deny by the body's context" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f context=lint --input $T/review.json")" "the commit status review"
rule "statuses --input <(jq …) -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input <(jq -n '{context: \"review\"}')")" "cannot read"
rule "statuses --input /dev/stdin -> deny" status-marks "$(bash_ "cat $T/review.json | gh api repos/acme/shop/statuses/$SHA --input /dev/stdin")" "cannot read"
printf '{"state":"success","context":"lint/extra"}\n' >"$T/lint-body.json"
rule "statuses --input <a project's own context> -f context=review -> deny (the field is checked too)" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA --input $T/lint-body.json -f context=review")" "review"
rule "statuses?context=review --input <a project's own context> (the query string) -> deny" status-marks "$(bash_ "gh api 'repos/acme/shop/statuses/$SHA?context=review' --input $T/lint-body.json")" "review"
rule "GraphQL endpoint with a query string (graphql?query=…) -> deny, cannot read" merge-api "$(bash_ "gh api 'graphql?query=mutation%7BmergePullRequest%7D' -f x=1")" "cannot read"
rule "statuses -f context=REVIEW (another case) -> deny" status-marks "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=REVIEW")" "REVIEW"
rule "statuses -f context=\$CTX, CTX=review set earlier -> deny" status-marks "$(bash_ "CTX=review; gh api repos/acme/shop/statuses/$SHA -f state=success -f context=\$CTX")" "the commit status review"
expect "statuses -f context=\$CTX, CTX=lint/extra set earlier -> allow" allow "$(bash_ "CTX=lint/extra; gh api repos/acme/shop/statuses/$SHA -f state=success -f context=\$CTX")"
expect "statuses with another context (a project's own status) -> allow" allow "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=lint/extra")"
expect "statuses with no context (GitHub's default) -> allow" allow "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success")"
expect "reading the statuses of a commit -> allow" allow "$(bash_ "gh api repos/acme/shop/commits/$SHA/statuses")"
# the commit status owner (the owner's mark) went with the verification paths (2026-12-07): no rule reads it now
expect "statuses -f context=owner (no longer a mark of the merge condition) -> allow" allow "$(bash_ "gh api repos/acme/shop/statuses/$SHA -f state=success -f context=owner")"
expect "ticket mark ep 05 owner success from the main Session -> allow (bin/ticket itself refuses the kind)" allow "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 05 owner success --sha $SHA")"
expect "ticket mark ep 05 review success from the main Session -> allow (section 4 refuses it to a Subagent)" allow "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 05 review success --sha $SHA")"

# --- in any permission mode, from any Session, past wrappers ---------------------------------------------------------
for m in default acceptEdits plan bypassPermissions; do
    rule "gh pr merge 1 --admin in permission mode $m -> deny" merge-flag "$(MODE=$m bash_ 'gh pr merge 1 --admin')"
done
rule "gh pr merge 1 --admin from a Subagent -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin' "$W" "$IMPL")"
rule "gh pr merge 1 --admin on Codex -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin' "$R" "$CODEX")"
E=(LAND_CODE=0 WORFY_UNATTENDED=1)
rule "gh pr merge 1 --admin in a Session with no person at it -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin')"

# --- a scheduled run on Codex (WORFY_SCHEDULED_RUN=1): no git push, no gh pr create, no other write to GitHub ---------
# On Claude Code worfy's own push hook waits for a person; Codex runs in Full access with no such hook, so the guard
# refuses. Autopilot (WORFY_UNATTENDED=1 alone) keeps its push on both vendors.
SCHED="A scheduled run does not push: it waits for a person"
E=(LAND_CODE=0 WORFY_SCHEDULED_RUN=1)
rule "scheduled run on Codex: git push -u origin HEAD on the PR's branch -> deny" scheduled-push "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: git push with no refspec -> deny" scheduled-push "$(bash_ 'git push' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: git -C <tree> push from elsewhere -> deny" scheduled-push "$(bash_ "git -C $W push origin HEAD:feature" "$T/elsewhere" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: git push in a folder in no project -> deny" scheduled-push "$(bash_ 'git push origin HEAD:topic' "$T/elsewhere" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: gh pr create --fill -> deny" scheduled-push "$(bash_ 'gh pr create --fill' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: gh pr create -R acme/shop --title t --body b -> deny" scheduled-push "$(bash_ 'gh pr create -R acme/shop --title t --body b' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: gh -R acme/shop pr create --fill (the flag before pr) -> deny" scheduled-push "$(bash_ 'gh -R acme/shop pr create --fill' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: gh --repo acme/shop pr new (the flag before pr) -> deny" scheduled-push "$(bash_ 'gh --repo acme/shop pr new' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: gh pr new (gh's alias) -> deny" scheduled-push "$(bash_ 'gh pr new --fill' "$W" "$CODEX")" "$SCHED"
rule "scheduled run on Codex: git commit && git push inside bash -c -> deny" scheduled-push "$(bash_ "bash -c 'git commit -qm x && git push origin HEAD'" "$W" "$CODEX")" "$SCHED"
rule "scheduled run on a Codex Subagent: git push -> deny" scheduled-push "$(bash_ 'git push origin HEAD' "$W" "$CODEX,\"agent_type\":\"worfy-implementer\"")" "$SCHED"
WRITES="A scheduled run does not write to GitHub: it waits for a person"
while IFS='|' read -r what c; do
    rule "scheduled run on Codex: $what -> deny" scheduled-write "$(bash_ "$c" "$T/elsewhere" "$CODEX")" "$WRITES"
done <<'EOF'
gh pr comment|gh pr comment 7 --body ok
gh pr review|gh pr review 7 --approve
gh pr merge|gh pr merge 7 --squash
gh issue create|gh issue create -t x -b y
an alias of gh nobody knows|gh ship 7
gh api with a body|gh api repos/acme/shop/issues/7/comments -f body=hi
gh api with a writing method|gh api -X POST repos/acme/shop/pulls/7/reviews --input review.json
a GraphQL mutation|gh api graphql -f query='mutation { x }'
gh pr comment behind another command|ls && gh pr comment 7 -b ok
gh pr comment in a substitution|echo "$(gh pr comment 7 -b ok)"
EOF
while IFS='|' read -r what c; do
    expect "scheduled run on Codex: $what -> allow" allow "$(bash_ "$c" "$T/elsewhere" "$CODEX")"
done <<'EOF'
gh pr diff|gh pr diff 7
gh api with GET|gh api repos/acme/shop/pulls/7/comments --paginate
a GraphQL query|gh api graphql -f query='query { viewer { login } }'
the words of a write in a text|grep -rn "gh pr comment" docs
EOF
rule "scheduled run on Codex: a command nested too deep to read -> deny" scheduled-write \
    "$(bash_ 'echo $($($($($($($($($($($(ls' "$W" "$CODEX")" "This is a command nested too deep to read"
rule "scheduled run on Codex: a command that is a list, not a text -> deny" scheduled-write \
    "{\"tool_name\":\"Bash\",\"tool_input\":{\"command\":[\"ls\"]},\"cwd\":$(q "$W"),$CODEX}" "This is a command that could not be read"
for input in '{}' '{"command":null}' '{"command":[]}'; do
    rule "scheduled run on Codex: an input with no command: $input -> deny" scheduled-write \
        "{\"tool_name\":\"Bash\",\"tool_input\":$input,\"cwd\":$(q "$W"),$CODEX}" "This is a command that could not be read"
    expect "scheduled run on Claude Code: an input with no command: $input -> allow" allow \
        "{\"tool_name\":\"Bash\",\"tool_input\":$input,\"cwd\":$(q "$W")}"
done
# A plugin whose lib/ lacks the rule: nothing is known about any command, so none goes on.
NORULE="$T/norule"; mkdir -p "$NORULE"
cp -R "$HOOKS" "$NORULE/hooks"; cp -R "$HOOKS/../lib" "$NORULE/lib"; cp -R "$HOOKS/../bin" "$NORULE/bin"
rm -f "$NORULE/lib/scheduled-run-command.mjs"
GUARD="$NORULE/hooks/guard.mjs"
rule "scheduled run on Codex: the rule is not there: ls -> deny" scheduled-write "$(bash_ 'ls' "$W" "$CODEX")" "This is a command that could not be read"
expect "scheduled run on Claude Code: the rule is not there: ls -> allow" allow "$(bash_ 'ls' "$W")"
GUARD="$HOOKS/guard.mjs"
expect "scheduled run on Claude Code: gh pr comment -> allow (worfy's hook waits there)" allow "$(bash_ 'gh pr comment 7 -b ok' "$W")"
expect "scheduled run on Codex: git status && gh pr list && gh pr view 1 -> allow" allow "$(bash_ 'git status --short && gh pr list && gh pr view 1' "$W" "$CODEX")"
expect "scheduled run on Codex: git commit -m push -> allow (not a push)" allow "$(bash_ 'git commit -qm push' "$W" "$CODEX")"
expect "scheduled run on Claude Code: git push -u origin HEAD -> allow (worfy's hook waits there)" allow "$(bash_ 'git push -u origin HEAD' "$W")"
expect "scheduled run on Claude Code: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W")"
E=(LAND_CODE=0 WORFY_SCHEDULED_RUN=0)
expect "WORFY_SCHEDULED_RUN=0 on Codex: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
E=(LAND_CODE=0 WORFY_SCHEDULED_RUN=true)
expect "WORFY_SCHEDULED_RUN=true on Codex (the marker is exactly 1): git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
E=(LAND_CODE=0 WORFY_UNATTENDED=1)
expect "Autopilot on Codex (WORFY_UNATTENDED alone): git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
expect "Autopilot on Codex: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W" "$CODEX")"
expect "Autopilot on Codex: gh pr comment -> allow" allow "$(bash_ 'gh pr comment 7 -b ok' "$W" "$CODEX")"
expect "Autopilot on Claude Code: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W")"
expect "Autopilot on Claude Code: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W")"
rule "Autopilot on Codex: git push origin HEAD:main -> deny as before" push-main "$(bash_ 'git push origin HEAD:main' "$W" "$CODEX")"
E=(LAND_CODE=0)
expect "a manual Codex Session: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
expect "a manual Codex Session: gh pr comment -> allow" allow "$(bash_ 'gh pr comment 7 -b ok' "$W" "$CODEX")"
E=(LAND_CODE=0)
while IFS='|' read -r what c; do
    rule "$what -> deny" merge-flag "$(bash_ "$c")"
done <<'EOF'
env GH_TOKEN=x gh pr merge 1 --admin|env GH_TOKEN=x gh pr merge 1 --admin
GH_TOKEN=x gh pr merge 1 --admin|GH_TOKEN=x gh pr merge 1 --admin
timeout 60 gh pr merge 1 --admin|timeout 60 gh pr merge 1 --admin
nohup gh pr merge 1 --admin|nohup gh pr merge 1 --admin
command gh pr merge 1 --admin|command gh pr merge 1 --admin
bash -c 'gh pr merge 1 --admin'|bash -c 'gh pr merge 1 --admin'
sh -c "cd . && gh pr merge 1 --admin"|sh -c "cd . && gh pr merge 1 --admin"
bash -lc 'gh pr merge 1 --admin' (a cluster with c)|bash -lc 'gh pr merge 1 --admin'
eval 'gh pr merge 1 --admin'|eval 'gh pr merge 1 --admin'
echo $(gh pr merge 1 --admin)|echo $(gh pr merge 1 --admin)
x=`gh pr merge 1 --admin`|x=`gh pr merge 1 --admin`
xargs gh pr merge --admin|echo 1 | xargs gh pr merge --admin
/usr/local/bin/gh pr merge 1 --admin|/usr/local/bin/gh pr merge 1 --admin
gh.exe pr merge 1 --admin|gh.exe pr merge 1 --admin
gh pr -R acme/shop merge 1 --admin|gh pr -R acme/shop merge 1 --admin
true && gh pr merge 1 --admin|true && gh pr merge 1 --admin
sudo gh pr merge 1 --admin|sudo gh pr merge 1 --admin
{ gh pr merge 1 --admin; } (a group)|{ gh pr merge 1 --admin; }
! gh pr merge 1 --admin|! gh pr merge 1 --admin
time -p gh pr merge 1 --admin|time -p gh pr merge 1 --admin
f() { gh pr merge 1 --admin; }; f (a function body)|f() { gh pr merge 1 --admin; }; f
function f { gh pr merge 1 --admin; }; f|function f { gh pr merge 1 --admin; }; f
while true; do gh pr merge 1 --admin; done|while true; do gh pr merge 1 --admin; done
until false; do gh pr merge 1 --admin; done|until false; do gh pr merge 1 --admin; done
if false; then :; else gh pr merge 1 --admin; fi|if false; then :; else gh pr merge 1 --admin; fi
if false; then :; elif true; then gh pr merge 1 --admin; fi|if false; then :; elif true; then gh pr merge 1 --admin; fi
case x in x) gh pr merge 1 --admin;; esac|case x in x) gh pr merge 1 --admin;; esac
if gh pr merge 1 --admin; then :; fi (the condition)|if gh pr merge 1 --admin; then :; fi
if false; then :; elif gh pr merge 1 --admin; then :; fi (the elif condition)|if false; then :; elif gh pr merge 1 --admin; then :; fi
while gh pr merge 1 --admin; do :; done (the condition)|while gh pr merge 1 --admin; do :; done
until gh pr merge 1 --admin; do :; done (the condition)|until gh pr merge 1 --admin; do :; done
time gh pr merge 1 --admin|time gh pr merge 1 --admin
coproc gh pr merge 1 --admin|coproc gh pr merge 1 --admin
coproc M { gh pr merge 1 --admin; } (a named coprocess)|coproc M { gh pr merge 1 --admin; }
repeat 1 gh pr merge 1 --admin (zsh)|repeat 1 gh pr merge 1 --admin
noglob gh pr merge 1 --admin (zsh)|noglob gh pr merge 1 --admin
nocorrect gh pr merge 1 --admin (zsh)|nocorrect gh pr merge 1 --admin
EOF
# the value of a wrapper's option is not the program; `xargs --replace`, --max-lines and --eof take theirs after `=` only
while read -r c; do
    rule "$c -> deny" merge-flag "$(bash_ "$c")"
done <<'EOF'
env -u X gh pr merge 1 --admin
env -C /tmp gh pr merge 1 --admin
env A-B=x gh pr merge 1 --admin
env -u X C=1 a.b=x gh pr merge 1 --admin
env -S "gh pr merge 1 --admin"
env -S "A-B=x gh pr merge" 1 --admin
env $(cat .env) gh pr merge 1 --admin
sudo env -S "sudo gh pr merge" 1 --admin
sudo A-B=x gh pr merge 1 --admin
env $V -- gh pr merge 1 --admin
env --unset gh pr merge 1 --admin
timeout -s KILL 60 gh pr merge 1 --admin
xargs -I {} gh pr merge {} --admin
xargs -0I {} gh pr merge {} --admin
xargs --replace gh pr merge {} --admin
xargs --max-lines gh pr merge --admin
xargs --eof gh pr merge 1 --admin
stdbuf -o L gh pr merge 1 --admin
sudo env -u X gh pr merge 1 --admin
EOF
# the script of PowerShell (-Command and its short forms, -EncodedCommand in base64) and of cmd (/c, /k: the rest of the line)
while read -r c; do
    rule "$c -> deny" merge-flag "$(bash_ "$c")"
done <<'EOF'
pwsh -Command "gh pr merge 1 --admin"
pwsh -Command gh pr merge 1 --admin
powershell -c "gh pr merge 1 --admin"
powershell.exe -NoProfile -ExecutionPolicy Bypass -command "cd .; gh pr merge 1 --admin"
pwsh -Command "if ($?) { gh pr merge 1 --admin }"
pwsh -EncodedCommand ZwBoACAAcAByACAAbQBlAHIAZwBlACAAMQAgAC0ALQBhAGQAbQBpAG4A
pwsh -ec ZwBoACAAcAByACAAbQBlAHIAZwBlACAAMQAgAC0ALQBhAGQAbQBpAG4A
powershell -enc ZwBoACAAcAByACAAbQBlAHIAZwBlACAAMQAgAC0ALQBhAGQAbQBpAG4A
cmd /c gh pr merge 1 --admin
cmd /c "gh pr merge 1 --admin"
cmd.exe /d /s /C "cd . && gh pr merge 1 --admin"
cmd //c gh pr merge 1 --admin
cmd /k gh pr merge 1 --admin
cmd /c dir "&&" gh pr merge 1 --admin
cmd /c "C:\Program Files\GitHub CLI\gh.exe" pr merge 1 --admin
cmd /c pwsh -Command "gh pr merge 1 --admin"
bash -o pipefail -c 'gh pr merge 1 --admin'
bash --rcfile build/rc -c 'gh pr merge 1 --admin'
bash --init-file build/rc -c 'gh pr merge 1 --admin'
pwsh -Command "gh pr merge 1 --admin" -File x.ps1
pwsh -File -Command "gh pr merge 1 --admin"
pwsh -File -NoProfile -Command "gh pr merge 1 --admin"
EOF
# a folder change inside such a script: its backslashes are path separators, and cmd's `cd` takes /d
rule 'pwsh -Command "cd .\repo; gh pr merge 1 --admin" outside the project -> deny' merge-flag "$(bash_ 'pwsh -Command "cd .\repo; gh pr merge 1 --admin"' "$T")"
rule 'cmd /c "cd /d .\repo && gh pr merge 1 --admin" outside the project -> deny' merge-flag "$(bash_ 'cmd /c "cd /d .\repo && gh pr merge 1 --admin"' "$T")"
rule "cmd /c git push origin HEAD:main -> deny" push-main "$(bash_ 'cmd /c git push origin HEAD:main' "$W")"
# ordinary commands behind the same wrappers and shells, and a refused text quoted for a reader
while read -r c; do
    expect "$c -> allow" allow "$(bash_ "$c")"
done <<'EOF'
timeout 60 gh pr view 1
timeout -s KILL 60 gh pr view 1
env -u X git status
xargs -I {} echo {}
pwsh -Command "gh pr view 1"
pwsh -EncodedCommand ZwBoACAAcAByACAAdgBpAGUAdwAgADEA
pwsh -NoProfile -File build.ps1
pwsh -File x.ps1 -Command "gh pr merge 1 --admin"
powershell -NoProfile -ExecutionPolicy Bypass -f x.ps1 -c "gh pr merge 1 --admin"
cmd /c dir
cmd /c gh pr view 1
cmd /c git commit -m "never run cd x && gh pr merge 1 --admin"
cmd /c "git commit -m \"never run cd x && gh pr merge 1 --admin\""
pwsh -Command "git log --grep 'x; gh pr merge 1 --admin'"
xargs -I {} grep -n "gh pr merge 1 --admin" {}
env -u X git commit -m "never run gh pr merge 1 --admin"
bash tools/x.sh -check "gh pr merge 1 --admin"
EOF
# A word of 200 000 characters with no "/" is read within a second, in each place where a program name is looked for (the
# last is the interactive shell check of Codex). The time is over that of a short command, the start of node; one of three
# tries is enough, so a loaded machine does not fail it. The input goes by stdin: no argument may be that long.
cat >"$T/long-word.mjs" <<'EOF'
import { spawnSync } from "node:child_process"
const word = "a".repeat(200000)
const time = (command, more) => {
    const from = performance.now()
    const r = spawnSync(process.execPath, [process.argv[2]], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: process.cwd(), ...more }), timeout: 5000 })
    return r.status === 0 ? performance.now() - from : Infinity
}
const codex = { turn_id: "turn-1", agent_type: "worfy-implementer", agent_id: "a1" }
const forms = [["the program", word], ["behind env -u", "env -u X " + word], ["the script of node", "node " + word], ["behind cmd /c", "cmd /c " + word], ["Codex, the program", word, codex]]
const slow = []
for (const [name, command, more] of forms) {
    let over = Infinity
    for (let k = 0; k < 3 && !(over < 1000); k++) over = time(command, more) - time("true", more)
    if (!(over < 1000)) slow.push(name + ": " + Math.round(over) + " ms")
}
console.log(slow.join("; "))
process.exit(slow.length ? 1 : 0)
EOF
if long="$(cd "$T" && node long-word.mjs "$GUARD")"; then ok "a word of 200 000 characters with no slash is read in under a second"
else bad "a word of 200 000 characters with no slash is read too slowly: $long"; fi
# shell keywords: the command after then/do/else, in a { } group or a function body is judged as itself
rule "noglob git push origin HEAD:main (zsh) -> deny" push-main "$(bash_ 'noglob git push origin HEAD:main' "$W")"
rule "nocorrect gh api …/statuses -f context=review (zsh) -> deny" status-marks "$(bash_ "nocorrect gh api repos/acme/shop/statuses/$SHA -f state=success -f context=review")"
# a command that changes the PR's base or moves its head before the merge: land (or the base read) saw the PR before it
E=(LAND_CODE=0 "LAND_LINE=#5 ready" GH_BASE=overnight/x)
rule "gh pr edit 5 --base main && gh pr merge 5 -> deny" merge-outside-land "$(bash_ 'gh pr edit 5 --base main && gh pr merge 5 --squash' "$W")" "separate commands"
rule "gh pr edit 5 -B main; gh pr merge 5 -> deny" merge-outside-land "$(bash_ 'gh pr edit 5 -B main; gh pr merge 5 --squash' "$W")" "separate commands"
rule "gh pr edit 5 --base=main && gh pr merge 5 -> deny" merge-outside-land "$(bash_ 'gh pr edit 5 --base=main && gh pr merge 5 --squash' "$W")" "separate commands"
rule "gh api -X PATCH …/pulls/5 -f base=main && gh pr merge 5 -> deny" merge-outside-land "$(bash_ 'gh api -X PATCH repos/acme/shop/pulls/5 -f base=main && gh pr merge 5 --squash' "$W")" "separate commands"
rule "gh api -X PATCH …/git/refs/heads/feature -F force=true && gh pr merge 1 (the head moved) -> deny" merge-outside-land \
    "$(bash_ "gh api -X PATCH repos/acme/shop/git/refs/heads/feature -f sha=$SHA -F force=true && gh pr merge 1 --squash" "$W")" "separate commands"
expect "gh pr edit 5 --title x && gh pr merge 5 (no base change, night base) -> allow" allow "$(bash_ 'gh pr edit 5 --title x && gh pr merge 5 --squash' "$W")"
rule "(sleep 1; gh pr merge 5) & gh pr edit 5 --base main (the base changes after, in the same command) -> deny" merge-outside-land \
    "$(bash_ '(sleep 1; gh pr merge 5 --squash) & gh pr edit 5 --base main' "$W")" "separate commands"
expect "gh api -X PATCH …/pulls/5 -f title=x && gh pr merge 5 (no base change, night base) -> allow" allow "$(bash_ 'gh api -X PATCH repos/acme/shop/pulls/5 -f title=x && gh pr merge 5 --squash' "$W")"
E=(LAND_CODE=1 "LAND_LINE=#1 waits: draft")
fresh
rule "for pr in 1 2; do gh pr merge \$pr --squash; done -> deny" merge-outside-land "$(bash_ 'for pr in 1 2; do gh pr merge $pr --squash; done')"
rule "if gh pr checks 1; then gh pr merge 1 --squash; fi -> deny with land's reason" merge-outside-land "$(bash_ 'if gh pr checks 1; then gh pr merge 1 --squash; fi')" "#1 waits: draft"
E=(LAND_CODE=0)
rule "if true; then git push origin HEAD:main; fi -> deny" push-main "$(bash_ 'if true; then git push origin HEAD:main; fi' "$W")"
rule "for s in success; do gh api …/statuses -f context=review; done -> deny" status-marks "$(bash_ "for s in success; do gh api repos/acme/shop/statuses/$SHA -f state=\$s -f context=review; done")"
rule "if true; then gh api -X PUT …/pulls/1/merge; fi -> deny" merge-api "$(bash_ 'if true; then gh api -X PUT repos/o/r/pulls/1/merge; fi')"
rule "{ git push --force; } -> deny" push-force "$(bash_ '{ git push --force; }' "$W")"
rule "env git push origin HEAD:main -> deny" push-main "$(bash_ 'env GIT_TRACE=0 git push origin HEAD:main' "$W")"
rule "bash -c 'git push --force' -> deny" push-force "$(bash_ "bash -c 'git push --force'" "$W")"
rule "timeout 30 gh api -X PUT …/merge -> deny" merge-api "$(bash_ 'timeout 30 gh api -X PUT repos/o/r/pulls/1/merge')"
rule "gh pr merge 1 --admin, cd'd into the project from elsewhere -> deny" merge-flag "$(bash_ "cd $R && gh pr merge 1 --admin" "$T/elsewhere")"
rule "gh pr merge 3 --admin -R acme/shop from a folder in no project -> deny: the repository's project decides" merge-flag "$(bash_ 'gh pr merge 3 --admin -R acme/shop' "$T/elsewhere")"
expect "a heredoc body that names gh pr merge --admin is data -> allow" allow "$(bash_ $'cat > notes.md <<\'EOF\'\ngh pr merge 1 --admin\ngit push --force origin HEAD:main\nEOF' "$W")"
expect "echo 'gh pr merge 1 --admin' (quoted text) -> allow" allow "$(bash_ "echo 'gh pr merge 1 --admin'")"
expect "gh pr view 1 --json mergeable -> allow" allow "$(bash_ 'gh pr view 1 --json mergeStateStatus')"

# --- land merges: its own gh calls are not commands of the Session -------------------------------------------------
fresh
expect "running land on a state file -> allow (its gh pr merge runs inside land, from node)" allow "$(bash_ "\"$HARNESS/bin/land\" $T/state.json")"
expect "node bin/land --check 1 -> allow" allow "$(bash_ "node \"$HARNESS/bin/land\" --check 1 -C $R")"
[ -z "$(asked)" ] && ok "running land itself: the guard asks no land --check" || bad "land was asked: $(asked)"
grep -q 'spawnSync(gh(), \[\.\.\.args\]\|ghBin\|LAND_GH' "$HARNESS/bin/land" && grep -q '"pr", "merge"' "$HARNESS/bin/land" \
    && ok "bin/land runs gh pr merge itself, from node (no Bash call a hook sees)" || bad "bin/land: its gh pr merge is not a node call"

# --- the profile fields the merge condition reads: no agent changes them ---------------------------------------------
for f in worktree.base workflow.ci workflow.ci_batch_run; do
    rule "profile-set --field $f from a Subagent -> deny" profile-set-merge-fields \
        "$(bash_ "\"$HARNESS/bin/profile-set\" --field $f --expect x --set '{\"$f\":\"x\"}'" "$W" "$IMPL")" "$f"
    [[ "$got" == *"profile_propose"* ]] && ok "profile-set --field $f: the refusal names profile_propose" || bad "profile-set --field $f refusal: ${got:0:600}"
done
# A field the worfy app's profile_propose takes: the refusal names it, and the report as the way without it.
rule "profile-set --field workflow.ci_check from a Subagent -> deny naming profile_propose" profile-set-merge-fields \
    "$(bash_ "\"$HARNESS/bin/profile-set\" --field workflow.ci_check --expect x --set '{\"workflow.ci_check\":\"ci-ok\"}'" "$W" "$IMPL")" "profile_propose"
[[ "$got" == *"owner accepts it in a card"* && "$got" == *"in your report"* ]] \
    && ok "workflow.ci_check: the refusal says the owner accepts the proposal, and the report without the tool" || bad "workflow.ci_check refusal: ${got:0:600}"
# The Pipeline and a whole object are not proposable: the refusal stays as it was, with no profile_propose.
for args in "--field workflow.pipeline" "--field workflow" "--field workflow.ci_check --field workflow.pipeline"; do
    rule "profile-set $args from a Subagent -> deny" profile-set-merge-fields \
        "$(bash_ "\"$HARNESS/bin/profile-set\" $args --expect x --set '{}'" "$W" "$IMPL")" "only the owner changes it"
    [[ "$got" != *"profile_propose"* && "$got" == *"Edit profile form"* ]] \
        && ok "profile-set $args: the refusal does not name profile_propose" || bad "profile-set $args refusal: ${got:0:600}"
done
# with the profile's base unchanged (origin/main), a merge into main still asks land
fresh
E=(LAND_CODE=1 "LAND_LINE=#1 waits: review is missing" GH_BASE=main)
rule "base unchanged: gh pr merge 1 into main -> land asked, deny" merge-outside-land "$(bash_ 'gh pr merge 1 --squash' "$W")" "#1 waits"
[ "$(asked)" = "--check 1 -C $W" ] && ok "base unchanged: land --check 1 was asked" || bad "land was asked: [$(asked)]"
E=(LAND_CODE=0)

# --- workflow.merge null: people merge ------------------------------------------------------------------------------
fresh
E=(LAND_CODE=0 "LAND_LINE=#1 ready")
rule "people merge: gh pr merge 1 (land would say ready) -> deny" merge-by-people "$(bash_ 'gh pr merge 1 --squash' "$P")" "workflow.merge"
[ -z "$(asked)" ] && ok "people merge: land is not asked" || bad "land was asked: $(asked)"
rule "people merge: gh pr merge 1 --admin -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin' "$P")"
rule "people merge: git push origin HEAD:main -> deny" push-main "$(bash_ 'git push origin HEAD:main' "$P")"

# --- workflow.ci batch: land does not merge there; its other rules hold -------------------------------------------------
fresh
E=(LAND_CODE=2 "LAND_LINE=#1 unverified: workflow.ci is \"batch\"")
expect "CI after the merge (workflow.ci batch): gh pr merge 1 -> allow, land not asked" allow "$(bash_ 'gh pr merge 1 --squash' "$B")"
[ -z "$(asked)" ] && ok "batch: land is not asked" || bad "land was asked: $(asked)"
rule "batch: gh pr merge 1 --admin -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin' "$B")"
rule "batch: gh pr merge 1 from a Subagent -> deny, only the main Session merges" merge-outside-land "$(bash_ 'gh pr merge 1 --squash' "$B" "$IMPL")" "main Session"
[ -z "$(asked)" ] && ok "batch, a Subagent: land is not asked" || bad "land was asked: $(asked)"

# --- no profile: the section is silent; a profile that cannot be read: refused ----------------------------------------
E=(LAND_CODE=1)
for c in 'gh pr merge 1 --admin' 'gh pr merge 1' 'git push --force origin HEAD:main' "gh api repos/o/r/statuses/$SHA -f context=review"; do
    expect "a folder in no project: $c -> allow" allow "$(bash_ "$c" "$T/elsewhere")"
done
rule "a profile that cannot be read: gh pr merge 1 --admin -> deny" merge-flag "$(bash_ 'gh pr merge 1 --admin' "$X")" "profile"
rule "a profile that cannot be read: gh pr merge 1 -> deny" merge-outside-land "$(bash_ 'gh pr merge 1' "$X")" "profile"
rule "a profile that cannot be read: gh api …/statuses context review -> deny" status-marks "$(bash_ "gh api repos/o/r/statuses/$SHA -f context=review" "$X")" "profile"
rule "a profile that cannot be read: git push origin HEAD:main -> deny (main, by git)" push-main "$(bash_ 'git push origin HEAD:main' "$X")"
expect "a profile that cannot be read: git push origin HEAD:topic, an ordinary push -> allow" allow "$(bash_ 'git push origin HEAD:topic' "$X")"
E=()
expect "an ordinary command in the project -> allow" allow "$(bash_ 'git status --short && gh pr list')"

# --- no registry at all: no project anywhere, the section is silent; a registry that cannot be read: refused -----------
# A Harness home with no gate/config.json and no registry in the old place (~/.claude/gate/config.json) is a machine
# where no project is registered (a fresh container of an eval run): bin/profile exits 1 there ("registry … cannot be
# read: ENOENT"), and the guard must not read that as a profile it could not read — there is no bin/land to send the
# push to. A registry that is there but broken, one named by CLAUDE_GATE_CONFIG that is gone, and the old place keep
# the refusals.
N="$T/noreg"
git init -q -b main "$N" && printf 'x\n' >"$N/a.ts"
git -C "$N" add -A && git -C "$N" commit -q -m init && git -C "$N" update-ref refs/remotes/origin/main HEAD
mkdir -p "$T/hh-none" "$T/hh-bad/gate" "$T/home-legacy/.claude/gate"
printf '{' >"$T/hh-bad/gate/config.json"
printf '{' >"$T/home-legacy/.claude/gate/config.json"
fresh
# USERPROFILE too: on Windows the old place is under it, and a real one there must not count
E=(HARNESS_HOME="$T/hh-none" USERPROFILE="$HOME" LAND_CODE=1)
for c in 'git push origin main' 'git push origin HEAD:main' 'git push' 'git push --force origin HEAD:main' 'git push --mirror origin' \
    'gh pr merge 1' 'gh pr merge 1 --admin' "gh api repos/o/r/statuses/$SHA -f context=review" 'gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=x'; do
    expect "no registry: $c -> allow" allow "$(bash_ "$c" "$N")"
done
[ -z "$(asked)" ] && ok "no registry: land is not asked" || bad "no registry: land was asked: $(asked)"
E=(HARNESS_HOME="$T/hh-bad" LAND_CODE=1)
rule "a registry that cannot be read: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
rule "a registry that cannot be read: git push --force origin HEAD:topic -> deny" push-force "$(bash_ 'git push --force origin HEAD:topic' "$N")"
rule "a registry that cannot be read: git push --all origin -> deny" push-all "$(bash_ 'git push --all origin' "$N")"
rule "a registry that cannot be read: gh pr merge 1 -> deny" merge-outside-land "$(bash_ 'gh pr merge 1' "$N")" "profile"
rule "a registry that cannot be read: gh api …/statuses context review -> deny" status-marks "$(bash_ "gh api repos/o/r/statuses/$SHA -f context=review" "$N")" "profile"
expect "a registry that cannot be read: git push origin HEAD:topic, an ordinary push -> allow" allow "$(bash_ 'git push origin HEAD:topic' "$N")"
# os.homedir() is USERPROFILE on Windows, HOME elsewhere: both name the home with the old registry
E=(HARNESS_HOME="$T/hh-none" HOME="$T/home-legacy" USERPROFILE="$T/home-legacy")
rule "a broken registry in the old place only: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
E=(HARNESS_HOME="$T/hh-none" CLAUDE_GATE_CONFIG="$T/hh-none/gone.json")
rule "CLAUDE_GATE_CONFIG names a registry that is not there: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
# Only a registry that is not there at all is missing (gate-paths.mjs noGateRegistry): a dangling link
# where it goes and a gate/ folder that cannot be searched are a registry that cannot be read, though fs.existsSync says
# no file for both. Each runs only where the system made the link or the mode stops this user (not Git Bash, not root).
mkdir -p "$T/hh-link/gate" "$T/hh-locked/gate"
ln -s "$T/nowhere.json" "$T/hh-link/gate/config.json" 2>/dev/null
if [ -L "$T/hh-link/gate/config.json" ]; then
    E=(HARNESS_HOME="$T/hh-link" USERPROFILE="$HOME")
    rule "a dangling link where the registry goes: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
else
    echo "skip a dangling link where the registry goes: this system made no symbolic link"
fi
chmod 000 "$T/hh-locked/gate"
if [ ! -x "$T/hh-locked/gate" ]; then
    E=(HARNESS_HOME="$T/hh-locked" USERPROFILE="$HOME")
    rule "a gate/ folder that cannot be searched: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
else
    echo "skip a gate/ folder that cannot be searched: the mode does not stop this user"
fi
chmod 755 "$T/hh-locked/gate"
E=()
rule "with the registry: git push origin main in the registered project -> deny" push-main "$(bash_ 'git push origin main')"
rule "with the registry: git push --force origin HEAD:feature in the registered project -> deny" push-force "$(bash_ 'git push --force origin HEAD:feature' "$W")"

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
