#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 2 (a pipe that eats the exit code), section 7 (EnterWorktree from a subagent) and
# section 8 (an implementer that polls CI). Section 2 judges each simple command: a check that is itself a stage before a
# `|` with no pipefail set earlier is refused, and so is a check inside a group piped as a whole unless its output goes
# to a file and the next command reads `$?`; a saved exit code, a `|` inside quotes and a check word among the arguments
# of a command that only reads pass, and so do both forms the refusal offers. A substitution, a shell's -c script and
# eval's words are judged as lines of their own. The sample (guard-pipe-sample.jsonl: commands the old section refused,
# every 35th of a month's refusals, each labelled by hand) is replayed: every command labelled deny is refused, every one
# labelled allow passes, and at most 15 % are refused. Section 7: a subagent in its worktree or at the repository root is
# told the next step, the main Session passes. Section 8: worfy:implementer (by agent_id) and worfy-implementer (Codex)
# are refused gh run watch and a loop over gh pr checks, gh run view or gh pr view; one look, the main Session and other
# agents pass. Every refusal is logged under its rule id (WORFY_GUARD_LOG).
# Each rule has a check of its own: a copy of the hooks (HOOKS_DIR) with one rule taken out fails at least one.
# Run: bash harness/hooks/tests/guard-pipe.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME, CLAUDE_CONFIG_DIR and the repository are temporary; no network. At the end the test compares the
# real ~/.claude (the Harness parts) and ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
SAMPLE="$HARNESS/hooks/tests/guard-pipe-sample.jsonl"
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
    CLAUDE_GUARD_HOOK_MS WORFY_GUARD_LOG WORFY_UNATTENDED EVAL_HARNESS_HOME
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$T/elsewhere"
# R — a main checkout (a .git folder) in no registered project; W — a folder under its .claude/worktrees, as a worktree
# of the Harness layout is (section 7 reads the path, not git).
R="$T/repo"; W="$R/.claude/worktrees/ds-01"
git init -q -b main "$R"
mkdir -p "$W/src"
printf 'gitdir: %s\n' "$R/.git/worktrees/ds-01" >"$W/.git"

# The cases: [description, want (allow | the rule id a refusal is logged under), the hook input, a part of the reason,
# extra environment].
# MAIN — the main Session; SUB — a subagent; IMPL — worfy:implementer; CODEX_IMPL — worfy-implementer on Codex.
cat >"$T/cases.mjs" <<'EOF'
const P = "pipe-exit-code"
const IMPL = { agent_id: "a1", agent_type: "worfy:implementer" }
const CODEX_IMPL = { agent_id: "a1", agent_type: "worfy-implementer", turn_id: "t1" }
const REVIEWER = { agent_id: "a2", agent_type: "worfy:reviewer" }
const SUB = { agent_id: "a3", agent_type: "general-purpose" }
const AGENT_MAIN = { agent_type: "worfy:implementer" } // the main thread of a Session started with --agent
const bash = (command, extra = {}) => ({ tool_name: "Bash", tool_input: { command }, ...extra })
const enter = (cwd, extra = {}) => ({ tool_name: "EnterWorktree", tool_input: { name: "x" }, cwd, ...extra })
export default ({ R, W }) => [
    // --- section 2: the exit code is kept -> allow
    ["saved exit code: > log; echo EXIT=$?; grep log | tail", "allow", bash('pnpm test > out.log 2>&1; echo "EXIT=$?"; grep -E "Tests " out.log | tail -5')],
    ["saved exit code: lint && typecheck > log; echo; tail | grep", "allow", bash('pnpm lint > o.log 2>&1 && pnpm typecheck >> o.log 2>&1; echo "EXIT=$?"; tail -n 40 o.log | grep error')],
    ["saved exit code: &> log; rc=$?; head", "allow", bash("vitest run x &> o.log; rc=$?; head o.log | cut -c1-80")],
    ["saved exit code: 2>&1 > log on the next line", "allow", bash('node scripts/vitest-electron.mjs t.ts 2>&1 > o.log\necho "EXIT=$?"\ngrep FAIL o.log | head')],
    ["saved exit code: gh pr checks > file; grep file | head", "allow", bash('gh pr checks 12 > c.txt 2>&1; echo "EXIT=$?"; grep -v pass c.txt | head')],
    ["the check is the last stage of its pipe", "allow", bash("ls test/unit | wc -l; git diff --name-only | pnpm test")],
    ["a check after ||, no pipe", "allow", bash("pnpm test || echo failed")],
    ["a group piped with the check saved and $? read", "allow", bash('{ pnpm test > o.log 2>&1; echo "EXIT=$?"; } | tail -3')],
    ["a loop piped with the check saved and $? read", "allow", bash('for f in a b; do vitest run $f > $f.log 2>&1; echo "$f EXIT=$?"; done | tail -4')],
    // a | inside quotes
    ['| in quotes: pgrep -fl "vitest|pnpm test"', "allow", bash('pgrep -fl "vitest|pnpm test"')],
    ["| in quotes: gh pr checks --jq '…|…'", "allow", bash("gh pr checks 5 --json name,bucket --jq '.[] | select(.bucket != \"pass\") | .name'")],
    ["| in quotes: a commit message that names a check", "allow", bash('git commit -q -m "run pnpm test | tail in the doc"')],
    ["| in a heredoc body", "allow", bash("cat > notes.md <<'MD'\npnpm test | tail\nMD\ngit add notes.md")],
    // a check word in a command that only reads
    ["read: grep", "allow", bash('grep -n "pnpm test" package.json | head')],
    ["read: rg", "allow", bash("rg -n vitest src | head -5")],
    ["read: git grep", "allow", bash("git -C sub grep -n eslint | head")],
    ["read: sed -n", "allow", bash("sed -n 1,40p scripts/vitest-electron.mjs | grep argv")],
    ["read: cat", "allow", bash("cat vitest.config.ts | head -60")],
    ["read: ls", "allow", bash("ls node_modules/.bin/vitest node_modules/.bin/eslint | head")],
    ["read: ps", "allow", bash("ps aux | grep vitest | head -3")],
    ["read: pgrep", "allow", bash('pgrep -f "wt.*vitest" | head')],
    ["read: find without -exec", "allow", bash("find test -name '*vitest*' | head")],
    ["read: head", "allow", bash("head -40 scripts/vitest-electron.mjs | grep -n run")],
    ["read: tail", "allow", bash("tail -5 vitest.log | grep FAIL")],
    ["read: grep behind xargs", "allow", bash("git ls-files | xargs grep -l vitest | head")],
    // both forms of the refusal's text
    ["form 1: set -o pipefail; check 2>&1 | tail; echo EXIT", "allow", bash('set -o pipefail; pnpm test 2>&1 | tail -n 40; echo "EXIT=$?"')],
    ["form 2: check > file 2>&1; echo EXIT; tail file", "allow", bash('pnpm test > out.log 2>&1; echo "EXIT=$?"; tail -n 40 out.log')],
    ["pipefail: set -euo pipefail", "allow", bash("set -euo pipefail; vitest run x | grep y")],
    ["pipefail: zsh setopt PIPE_FAIL", "allow", bash("setopt PIPE_FAIL; eslint . | tail")],
    ["pipefail: carried into a substitution", "allow", bash('set -o pipefail; out=$(pnpm test 2>&1 | tail -3); echo "$? $out"')],
    ["pipefail: a shell's own -o pipefail", "allow", bash("bash -o pipefail -c 'pnpm test | tail'")],
    // --- section 2: a real check in a pipe without pipefail -> deny
    ["pnpm test | tail", P, bash("pnpm test | tail")],
    ["vitest run x | grep", P, bash("vitest run x | grep y")],
    ["gh pr checks 1 | grep", P, bash("gh pr checks 1 | grep fail")],
    ["the code read after the pipe", P, bash('pnpm lint 2>&1 | tail -5; echo "EXIT=$?"')],
    ["output to a file, then a pipe", P, bash("pnpm test > o.log 2>&1 | tail")],
    ["after cd &&", P, bash("cd x && pnpm typecheck 2>&1 | head")],
    ["after a read command that pipes (the old guard let it pass)", P, bash("grep -n x f | head; pnpm test | tail")],
    ["|& pipes stderr too", P, bash("pnpm test |& tail")],
    ["tee keeps the output, not the code", P, bash("pnpm test 2>&1 | tee o.log")],
    ["timeout wrapper", P, bash("timeout 300 pnpm test | tail")],
    ["assignment and node script", P, bash("ELECTRON_RUN_AS_NODE=1 node scripts/vitest-electron.mjs t.ts | tail")],
    ["pnpm exec eslint", P, bash("pnpm exec eslint . | head")],
    ["xargs runs the check", P, bash("ls t | xargs vitest run | tail")],
    ["find -exec runs the check", P, bash("find test -name '*.test.ts' -exec vitest run {} + | tail")],
    ["rg --pre runs a program", P, bash("rg --pre vitest x | head")],
    ["sed without -n is no read (its e flag runs the text)", P, bash("sed 's/x/pnpm test/e' f | head")],
    ["git grep -O runs a pager program", P, bash("git grep -O vitest | head")],
    ["second line", P, bash("pnpm lint\npnpm test | tail")],
    ["pipefail only after the pipe", P, bash("pnpm test | tail; set -o pipefail")],
    ["set +o pipefail is no pipefail", P, bash("set +o pipefail; pnpm test | tail")],
    ["a subshell piped", P, bash("(cd x; pnpm test) | tail")],
    ["a subshell piped, the check not its last command", P, bash("(pnpm test; echo done) | tail")],
    ["a group piped", P, bash("{ pnpm test; } | tail")],
    ["a group piped: output to a file, no $? read", P, bash("{ pnpm test > o.log 2>&1; } | tail")],
    ["a group piped: only stderr in a file", P, bash('{ pnpm test 2> err.log; echo "EXIT=$?"; } | tail')],
    ["a group piped: $? read, the output not in a file", P, bash('{ pnpm test; echo "EXIT=$?"; } | tail')],
    ["a group piped: $? read after &&", P, bash('{ pnpm test > o.log 2>&1 && echo "EXIT=$?"; } | tail')],
    ["a loop piped", P, bash("for f in a b; do vitest run $f; done | tail")],
    ["an if piped", P, bash("if true; then pnpm test; fi | tail")],
    ["inside a substitution", P, bash('out=$(pnpm test 2>&1 | tail -3); echo "$out"')],
    ["inside a quoted substitution", P, bash('echo "$(vitest run | grep x)"')],
    ["inside backquotes", P, bash("echo `pnpm lint | tail -1`")],
    ["a shell's -c script", P, bash("bash -c 'pnpm test | tail'")],
    ["a wrapped shell's -c script", P, bash("timeout 60 bash -c 'pnpm test | tail'")],
    ["zsh -lc script", P, bash('zsh -lc "gh pr checks 1 | grep x"')],
    ["eval", P, bash('eval "pnpm test | tail"')],
    ["pipefail of the line does not reach a new shell", P, bash("set -o pipefail; sh -c 'pnpm test | tail'")],
    // a failure inside the section: the rule it replaced decides
    ["failure: a check before the first | -> deny", P, bash("pnpm test | tail"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: grep before the first | -> allow", "allow", bash("grep -n vitest f | head; pnpm test > o.log"), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    ["failure: the same command without it -> allow", "allow", bash('pgrep -fl "vitest|pnpm test" | head')],
    ["failure: the same command with it -> deny", P, bash('pgrep -fl "vitest|pnpm test" | head'), "", { CLAUDE_GUARD_PIPE_THROW: "1" }],
    // --- section 7: EnterWorktree
    ["EnterWorktree: a subagent in its worktree", "enter-worktree", enter(W, SUB), `You were launched in your own worktree ${W}`],
    ["EnterWorktree: a subagent below its worktree", "enter-worktree", enter(`${W}/src`, IMPL), `own worktree ${W} (isolation "worktree"); work there`],
    ["EnterWorktree: a subagent at the repository root", "enter-worktree", enter(R, IMPL), 'A subagent at the repository root cannot enter a worktree'],
    ["EnterWorktree: the main Session at the root", "allow", enter(R)],
    ["EnterWorktree: the main Session in a worktree", "allow", enter(W)],
    ["EnterWorktree: --agent main thread (agent_type, no agent_id)", "allow", enter(R, AGENT_MAIN)],
    ["EnterWorktree: a subagent elsewhere", "allow", enter(`${R}/../elsewhere`, SUB)],
    // --- section 8: an implementer polls CI
    ["implementer: until over gh pr checks", "ci-poll-implementer", bash("until gh pr checks 5 --required > /dev/null 2>&1; do sleep 30; done", IMPL), "The orchestrator waits for CI (skill epic-wave). Finish at the open PR and report"],
    ["implementer: while over gh run view", "ci-poll-implementer", bash("while true; do gh run view 12 --json status; sleep 60; done", IMPL)],
    ["implementer: for over gh pr view", "ci-poll-implementer", bash("for i in $(seq 1 20); do gh pr view 5 --json mergeStateStatus; sleep 30; done", IMPL)],
    ["implementer: the poll in a substitution of the condition", "ci-poll-implementer", bash("n=0; until s=$(gh pr checks 9 --json name,bucket --jq '.[].bucket'); [ -n \"$s\" ]; do sleep 30; done", IMPL)],
    ["implementer: a loop in a shell's -c script", "ci-poll-implementer", bash("bash -c 'while :; do gh pr checks 5; sleep 9; done'", IMPL)],
    ["implementer: zsh repeat", "ci-poll-implementer", bash("repeat 10 { gh pr checks 5; sleep 30 }", IMPL)],
    ["implementer: gh run watch", "ci-poll-implementer", bash("gh run watch 12 --exit-status", IMPL)],
    ["implementer: gh pr checks --watch", "ci-poll-implementer", bash("gh pr checks 5 --watch", IMPL)],
    ["implementer: watch gh", "ci-poll-implementer", bash("watch -n 30 gh pr checks 5", IMPL)],
    ["implementer on Codex: gh run watch", "ci-poll-implementer", bash("gh run watch 12", CODEX_IMPL)],
    ["implementer: one gh pr view --json mergeStateStatus", "allow", bash("gh pr view 5 --json mergeStateStatus", IMPL)],
    ["implementer: one gh pr checks", "allow", bash("gh pr checks 5 > c.txt 2>&1; echo EXIT=$?", IMPL)],
    ["implementer: a loop closed before gh pr view", "allow", bash("for f in a b; do echo $f; done; gh pr view 5 --json state", IMPL)],
    ["implementer: a loop keyword as a plain word opens no loop", "allow", bash("echo waiting for review; gh pr view 5 --json state", IMPL)],
    ["implementer: a loop keyword in quotes opens no loop", "allow", bash('echo "; until"; gh pr view 5 --json state', IMPL)],
    ["implementer: the words in quotes", "allow", bash('echo "while true; do gh pr checks 1; done"; grep -n "gh run watch" notes.md', IMPL)],
    ["main Session: the loop", "allow", bash("while true; do gh pr checks 5; sleep 30; done")],
    ["main Session: gh run watch", "allow", bash("gh run watch 12")],
    ["reviewer: the loop", "allow", bash("until gh pr checks 5 > /dev/null; do sleep 30; done", REVIEWER)],
    ["--agent main thread: gh run watch", "allow", bash("gh run watch 12", AGENT_MAIN)],
]
EOF

# Runs every case through the guard; prints ok/FAIL lines, the sample's count and the totals.
cat >"$T/run.mjs" <<'EOF'
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
const [guard, casesFile, sample, R, W, T] = process.argv.slice(2)
const log = path.join(T, "guard.jsonl")
let pass = 0, fail = 0
const ok = (m) => { pass++; console.log(`ok   ${m}`) }
const bad = (m) => { fail++; console.log(`FAIL ${m}`) }
const decide = (input, env = {}) => {
    fs.writeFileSync(log, "")
    const r = spawnSync(process.execPath, [guard], {
        input: JSON.stringify({ cwd: `${T}/elsewhere`, permission_mode: "bypassPermissions", ...input }),
        encoding: "utf8",
        env: { ...process.env, WORFY_GUARD_LOG: log, ...env },
    })
    let out = {}
    try { out = JSON.parse(r.stdout || "{}").hookSpecificOutput ?? {} } catch {}
    const line = fs.readFileSync(log, "utf8").split("\n")[0]
    return { status: r.status, decision: out.permissionDecision ?? "allow", reason: out.permissionDecisionReason ?? "", rule: line ? JSON.parse(line).rule : null }
}
const cases = (await import(pathToFileURL(casesFile).href)).default({ R, W })
for (const [what, want, input, says, env] of cases) {
    const got = decide(input, env)
    const good = got.status === 0 && (want === "allow" ? got.decision === "allow" : got.decision === "deny" && got.rule === want && (!says || got.reason.includes(says)))
    if (good) ok(`${what} -> ${want}`)
    else bad(`${what}: want ${want}${says ? ` (${says})` : ""}, got ${got.decision} by ${got.rule} (exit ${got.status}): ${got.reason.slice(0, 300)}`)
}
// The sample: commands the old section refused, labelled by hand.
const lines = fs.readFileSync(sample, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
let refused = 0, wrong = 0
for (const [n, { command, want }] of lines.entries()) {
    const got = decide({ tool_name: "Bash", tool_input: { command } })
    if (got.decision === "deny") refused++
    const good = want === "deny" ? got.decision === "deny" && got.rule === "pipe-exit-code" : got.decision === "allow"
    if (!good) { wrong++; bad(`sample line ${n + 1}: want ${want}, got ${got.decision} by ${got.rule}: ${command.slice(0, 160)}`) }
}
const share = lines.length ? refused / lines.length : 1
lines.length >= 100 ? ok(`the sample holds ${lines.length} commands`) : bad(`the sample holds ${lines.length} commands, under 100`)
wrong === 0 ? ok(`every command of the sample is decided as labelled`) : bad(`${wrong} commands of the sample are decided against their label`)
share <= 0.15 ? ok(`the guard refuses ${refused} of ${lines.length} sample commands (${(share * 100).toFixed(1)} %), at most 15 %`)
    : bad(`the guard refuses ${refused} of ${lines.length} sample commands (${(share * 100).toFixed(1)} %), over 15 %`)
console.log(`node-passed ${pass} node-failed ${fail}`)
EOF

out="$(node "$T/run.mjs" "$GUARD" "$T/cases.mjs" "$SAMPLE" "$R" "$W" "$T" 2>&1)"; rc=$?
printf '%s\n' "$out" | grep -v '^node-'
np="$(printf '%s\n' "$out" | sed -n 's/^node-passed \([0-9]*\) node-failed \([0-9]*\)$/\1/p')"
nf="$(printf '%s\n' "$out" | sed -n 's/^node-passed \([0-9]*\) node-failed \([0-9]*\)$/\2/p')"
if [ "$rc" -ne 0 ] || [ -z "$np" ]; then bad "the case runner failed (exit $rc)"; else pass=$((pass + np)); fail=$((fail + nf)); fi

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
