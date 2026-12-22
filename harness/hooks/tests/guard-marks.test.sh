#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 4: a subagent's `ticket mark` and any agent session's `profile-set` of the fields the
# merge condition depends on are refused; every refusal goes through deny(), which appends a JSON line to
# $WORFY_GUARD_LOG when it is set. The verification paths went on 2026-12-07: a subagent writes a
# CI workflow, a check script or a file the old `verification.paths` of its profile named like any other file, on a
# ticket branch, on a branch that names no ticket and in a review tree alike. Split from the former
# guard-verification.test.sh, whose other cases went with the rule.
# Run: bash harness/hooks/tests/guard-marks.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME (registry and profiles), CLAUDE_CONFIG_DIR and the repository are temporary. At the end the test
# compares the real ~/.claude (the Harness parts) and ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
REAL_HOME="$HOME"
. "$HARNESS/bin/tests/real-home.sh"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
# node_path: C:/… in Git Bash on Windows, the spelling git prints and node reads; elsewhere pwd -P (no /var symlink).
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
GW=.github/workflows
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN WORFY_GUARD_LOG
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/vp"

# R — the main checkout of a Full project on main; W — a worktree of it on the branch of ticket ep 07, whose trail names
# neither the workflow file nor the check script; N — on a branch that names no ticket; D — a detached review tree.
R="$T/repo"; W="$R/.claude/worktrees/07"; N="$R/.claude/worktrees/misc"; D="$R/.claude/worktrees/review-x"
git init -q -b main "$R"
git -C "$R" config core.autocrlf false
mkdir -p "$R/.scratch/ep/issues" "$R/$GW" "$R/tools" "$R/src"
printf '# 07: x\n\nStatus: claimed\n\n## Where in code\n\n- `src/a.ts`\n\n## Done when\n\n- [ ] x\n' >"$R/.scratch/ep/issues/07-x.md"
printf 'on: push\n' >"$R/$GW/ci.yml"
printf 'x\n' >"$R/tools/check-run.mjs"
printf 'export const a = 1\n' >"$R/src/a.ts"
printf '.claude/\n' >"$R/.gitignore"
git -C "$R" add -A && git -C "$R" commit -q -m init
git -C "$R" update-ref refs/remotes/origin/main HEAD
git -C "$R" worktree add -q -b ep/07 "$W" main
git -C "$R" worktree add -q -b misc "$N" main
git -C "$R" worktree add -q --detach "$D" main

# The profile still carries the removed field verification.paths: it is read, and the field means nothing.
TICKETS='"tickets":{"root":".scratch/","path":".scratch/<epic>/issues/NN-*.md","branch":"<epic>/<NN>","trail_section":"## Where in code"}'
printf '{"repos":[{"key":"vp","match":"%s","profile":"vp","pm":"npm","root":{},"workspace":{}}]}\n' "$R" >"$HARNESS_HOME/gate/config.json"
printf '{"schema":2,"name":"vp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"},"verification":{"paths":["tools/check-*.mjs"]}}\n' \
    "$TICKETS" "$R/.claude/worktrees" >"$HARNESS_HOME/projects/vp/profile.json"

IMPL='"agent_type":"worfy:implementer","agent_id":"a4010b9effb32dff6"'
REVIEWER='"agent_type":"worfy:reviewer","agent_id":"b5010b9effb32dff7"'
CODEX_IMPL='"turn_id":"turn-1","agent_type":"worfy-implementer","agent_id":"01a19fd3-agent"'

# decide <json> → prints "deny: <reason>" or "allow"
decide() {
    local out
    out="$(printf '%s' "$1" | node "$GUARD")"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
expect() { # <description> <allow|deny> <json> [substring of the reason]; the answer stays in $got
    got="$(decide "$3")"
    if [[ "$got" == "$2"* ]] && { [ -z "${4:-}" ] || [[ "$got" == *"$4"* ]]; }; then ok "$1"
    else bad "$1: want $2${4:+ ($4)}, got: ${got:0:400}"; fi
}
q() { jq -Rn --arg v "$1" '$v'; }   # a JSON string
edit()  { printf '{"tool_name":"Edit","tool_input":{"file_path":%s,"old_string":"a","new_string":"b"},"cwd":%s%s}' "$(q "$1")" "$(q "$2")" "${3:+,$3}"; }
write() { printf '{"tool_name":"Write","tool_input":{"file_path":%s,"content":"x"},"cwd":%s%s}' "$(q "$1")" "$(q "$2")" "${3:+,$3}"; }
bash_() { printf '{"tool_name":"Bash","tool_input":{"command":%s},"cwd":%s%s}' "$(q "$1")" "$(q "$2")" "${3:+,$3}"; }
patch() { printf '{"tool_name":"apply_patch","tool_input":{"command":%s},"cwd":%s,%s}' "$(q "$1")" "$(q "$2")" "$CODEX_IMPL"; }

# --- the former verification paths: a subagent writes them like any other file ----------------------------------------
expect "a subagent of ep 07 edits $GW/ci.yml (not in its trail) -> allow" allow "$(edit "$W/$GW/ci.yml" "$W" "$IMPL")"
expect "a subagent of ep 07 writes a new $GW/new.yml -> allow" allow "$(write "$W/$GW/new.yml" "$W" "$IMPL")"
expect "a subagent edits tools/check-run.mjs (the profile's old verification.paths) -> allow" allow "$(edit "$W/tools/check-run.mjs" "$W" "$IMPL")"
expect "a subagent edits CLAUDE.md -> allow" allow "$(write "$W/CLAUDE.md" "$W" "$IMPL")"
expect "a subagent on a branch that names no ticket edits $GW/ci.yml -> allow" allow "$(edit "$N/$GW/ci.yml" "$N" "$IMPL")"
expect "a reviewer in a detached review tree edits $GW/ci.yml (a mutant) -> allow" allow "$(edit "$D/$GW/ci.yml" "$D" "$REVIEWER")"
expect "a subagent's shell command writes $GW/ci.yml -> allow" allow "$(bash_ "printf 'on: pull_request\n' > $GW/ci.yml" "$W" "$IMPL")"
expect "a subagent copies a folder over .github -> allow" allow "$(bash_ "cp -R tmpl/ .github" "$W" "$IMPL")"
expect "a subagent makes a symbolic link in the tree -> allow" allow "$(bash_ "ln -s ../docs .claude/x" "$W" "$IMPL")"
expect "apply_patch of Codex updates $GW/ci.yml -> allow" allow "$(patch $'*** Begin Patch\n*** Update File: '"$GW"$'/ci.yml\n@@\n-on: push\n+on: pull_request\n*** End Patch' "$W")"

# --- ticket mark and profile-set ------------------------------------------------------------------------------------
expect "ticket mark from a subagent -> deny" deny "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 07 review success --sha 0123456789abcdef0123456789abcdef01234567" "$W" "$IMPL")" "ticket mark"
expect "node bin/ticket mark from a Codex subagent -> deny" deny "$(bash_ "cd $R && node \"$HARNESS/bin/ticket\" mark ep 07 check/windows success --sha 01" "$W" "$CODEX_IMPL")" "ticket mark"
expect "ticket mark after then, from a subagent -> deny" deny "$(bash_ "if true; then \"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01; fi" "$W" "$IMPL")" "ticket mark"
expect "time -p ticket mark, from a subagent -> deny" deny "$(bash_ "time -p \"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL")" "ticket mark"
expect "ticket mark in a { } group, from a subagent -> deny" deny "$(bash_ "{ \"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01; }" "$W" "$IMPL")" "ticket mark"
expect "ticket mark behind env -u, from a subagent -> deny" deny "$(bash_ "env -u X \"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL")" "ticket mark"
expect "ticket mark by node behind timeout -s, from a subagent -> deny" deny "$(bash_ "timeout -s KILL 5 node \"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL")" "ticket mark"
expect "profile-set behind env -u -> deny" deny "$(bash_ "env -u X profile-set --field workflow.merge --expect x --set -" "$R")" "workflow.merge"
expect "ticket show behind env -u, from a subagent -> allow" allow "$(bash_ "env -u X \"$HARNESS/bin/ticket\" show ep 07" "$W" "$IMPL")"
expect "ticket mark --contexts from a subagent (prints only) -> allow" allow "$(bash_ "\"$HARNESS/bin/ticket\" mark --contexts" "$W" "$IMPL")"
expect "ticket mark from the main Session -> allow" allow "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 07 review pending --sha 01" "$R")"
expect "a heredoc body that names ticket mark is data -> allow" allow "$(bash_ $'cat > notes.md <<\'EOF\'\nticket mark ep 07 review success --sha 01\nEOF' "$W" "$IMPL")"
expect "ticket show from a subagent -> allow" allow "$(bash_ "\"$HARNESS/bin/ticket\" show ep 07" "$W" "$IMPL")"
expect "profile-set --field tickets.root (it decides which PR has documents only) from a subagent -> deny" deny "$(bash_ "\"$HARNESS/bin/profile-set\" --field tickets.root --expect x --set '{\"tickets.root\":\"src\"}'" "$W" "$IMPL")" "tickets.root"
expect "profile-set --field workflow.merge --set from the main Session -> deny" deny "$(bash_ "\"$HARNESS/bin/profile-set\" --field workflow.merge --expect null --set '{\"workflow.merge\":\"orchestrator\"}'" "$R")" "workflow.merge"
expect "profile-set --field workflow (the whole object) -> deny" deny "$(bash_ "profile-set --field workflow --expect x --set '{}'" "$R")" "profile-set would change workflow,"
expect "profile-set --field worktree (the whole object, worktree.base inside) -> deny" deny "$(bash_ "profile-set --field worktree --expect x --set '{}'" "$R")" "profile-set would change worktree,"
expect "profile-set --field workflow.ci_check -> deny" deny "$(bash_ "profile-set -C $R --field tickets.path --field workflow.ci_check --expect x --set -" "$R")" "workflow.ci_check"
expect "profile-set of the Pipeline (no --field) -> deny" deny "$(bash_ "profile-set --expect x --set '[]'" "$R")" "workflow.pipeline"
expect "profile-set --field workflow.pipeline -> deny" deny "$(bash_ "profile-set --field workflow.pipeline --expect x --set '{}'" "$R")" "workflow.pipeline"
got="$(decide "$(bash_ "profile-set --field workflow.merge --expect x --set -" "$R")")"
[[ "$got" == deny* ]] && [[ "$got" != *verification* ]] && ok "the refusal of profile-set names no verification field" || bad "profile-set refusal text: ${got:0:300}"
expect "profile-set --field verification.paths (a removed field) from a subagent -> allow" allow "$(bash_ "node \"$HARNESS/bin/profile-set\" --field verification.paths --expect x --set -" "$W" "$IMPL")"
expect "profile-set --field verification --reset -> allow" allow "$(bash_ "profile-set --field verification --expect x --reset" "$R")"
expect "profile-set of another field -> allow" allow "$(bash_ "profile-set --field tickets.path --expect x --set '{}'" "$R")"
expect "profile-set --read of a guarded field -> allow" allow "$(bash_ "profile-set --field workflow.merge --read" "$R")"
expect "profile-set --check of a guarded field -> allow" allow "$(bash_ "profile-set --field workflow.merge --check '{}'" "$R")"

# --- the refusal log --------------------------------------------------------------------------------------------------
LOG="$T/log/guard.jsonl"
mkdir -p "$T/log"
got="$(WORFY_GUARD_LOG="$LOG" decide "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL,\"session_id\":\"ses-9\"")")"
line="$(tail -n 1 "$LOG" 2>/dev/null)"
if [[ "$got" == deny* ]] && printf '%s' "$line" | jq -e '.rule == "ticket-mark-subagent" and .agent == "worfy:implementer" and .ticket == null and .tool == "Bash" and (.command | contains("ticket")) and .session == "ses-9" and (.time | test("^[0-9]{4}-"))' >/dev/null; then
    ok "WORFY_GUARD_LOG: a refusal appends a JSON line with the rule id, and ticket null"
else bad "WORFY_GUARD_LOG: want a JSON line of the rule ticket-mark-subagent, got: ${line:0:400}"; fi
WORFY_GUARD_LOG="$LOG" decide "$(bash_ 'profile-set --field workflow.merge --expect x --set -' "$R")" >/dev/null
[ "$(tail -n 1 "$LOG" | jq -r '.rule + " " + (.agent // "main") + " " + (.ticket // "-")')" = "profile-set-merge-fields main -" ] \
    && ok "WORFY_GUARD_LOG: the main Session's refusal names no agent and no ticket" || bad "WORFY_GUARD_LOG: main Session line: $(tail -n 1 "$LOG")"
WORFY_GUARD_LOG="$LOG" decide "$(bash_ 'git reset --hard' "$R")" >/dev/null
[ "$(tail -n 1 "$LOG" | jq -r .rule)" = "uncommitted-work" ] && ok "WORFY_GUARD_LOG: an older rule logs its id too" || bad "WORFY_GUARD_LOG: git reset line: $(tail -n 1 "$LOG")"
n="$(wc -l <"$LOG" | tr -d ' ')"
WORFY_GUARD_LOG="$LOG" decide "$(edit "$W/$GW/ci.yml" "$W" "$IMPL")" >/dev/null
[ "$(wc -l <"$LOG" | tr -d ' ')" = "$n" ] && ok "WORFY_GUARD_LOG: an allowed call writes nothing" || bad "WORFY_GUARD_LOG: an allowed call wrote a line"
decide "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL")" >/dev/null
[ -z "$(ls -A "$T/log" | grep -v '^guard.jsonl$')" ] && [ "$(wc -l <"$LOG" | tr -d ' ')" = "$n" ] \
    && ok "without WORFY_GUARD_LOG a refusal writes no file" || bad "without WORFY_GUARD_LOG a file was written"
got="$(WORFY_GUARD_LOG="$T/no-such-dir/x/guard.jsonl" decide "$(bash_ "\"$HARNESS/bin/ticket\" mark ep 07 review success --sha 01" "$W" "$IMPL")")"
[[ "$got" == deny* ]] && ok "WORFY_GUARD_LOG that cannot be written: the refusal still holds" || bad "unwritable WORFY_GUARD_LOG: ${got:0:300}"

# --- the matcher --------------------------------------------------------------------------------------------------
[ "$(jq -r '.hooks.PreToolUse[] | select(.hooks[].command | test("guard.mjs")) | .matcher' "$HOOKS/hooks.json")" = "Bash|Monitor|apply_patch|Edit|Write|MultiEdit|NotebookEdit|EnterWorktree" ] \
    && ok "hooks.json: guard.mjs runs on Bash, Monitor, apply_patch, the edit tools (section 5) and EnterWorktree" || bad "hooks.json: the matcher of guard.mjs is $(jq -c '.hooks.PreToolUse' "$HOOKS/hooks.json")"

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
