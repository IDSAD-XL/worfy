#!/usr/bin/env bash
# The cost of the tool-call hooks of the Harness: 100 tool calls of a Subagent in a worktree
# of a registered project, half of them Read, Grep and Glob, each run through the PreToolUse and PostToolUse hooks of
# hooks.json as Claude Code picks them by their matchers (none or "*" — every tool; letters, digits, _ and | — an
# exact list; anything else — a regular expression). It counts the processes the hooks start — node by a --require
# in NODE_OPTIONS, which every node of the tree inherits, and git by a stand-in on EVAL_GIT — and the CPU time of the
# whole tree of processes (the `times` of this shell, children included, less a run with no call).
# It prints one line: `hook-cost: <calls> calls, <n> processes (node <a>: <by script>; git <b>), CPU <s> s, <ms> ms`.
# HOOK_COST_HARNESS measures another copy of the Harness (a checkout of the base branch): the "before" of the ticket.
# Checks: Read, Grep and Glob start no process; bin/profile runs at most once per folder of the run (the hook cache).
# On Windows node cannot start the git stand-in and `times` does not see the CPU of native processes: the git count
# and the CPU are left out there.
# Run: bash harness/hooks/tests/hook-cost.test.sh; exit code 0 means every check passed.
#
# HOME, HARNESS_HOME (registry, profile, the gate state with the call logs and the cache), CLAUDE_CONFIG_DIR and the
# repository are temporary. At the end the test compares the real ~/.claude (the Harness parts) and
# ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HERE="$(cd "$(dirname "$0")/../.." && pwd)"
HARNESS="${HOOK_COST_HARNESS:-$HERE}"
REAL_HOME="$HOME"
. "$HERE/bin/tests/real-home.sh"
. "$HERE/bin/tests/gh-stand-in.sh" # node_path
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
WINDOWS=""; case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) WINDOWS=1 ;; esac

export HOME="$T/home" USERPROFILE="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_GATE_STATE CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN CLAUDE_LAND_BIN \
    CLAUDE_GATE_RESOLVE WORFY_GUARD_LOG CLAUDE_HOOK_CACHE EVAL_HARNESS_HOME GIT_DIR GIT_WORK_TREE
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/cp" "$T/bin"

# R — a registered Full project; W — its worktree on the branch of ticket ep 07.
R="$T/repo"; W="$R/.claude/worktrees/07"
git init -q -b main "$R"
mkdir -p "$R/.scratch/ep/issues" "$R/src" "$R/.github/workflows"
printf '# 07: x\n\nStatus: claimed\n\n## Where in code\n\n- `src/a.ts`\n\n## Done when\n\n- [ ] x\n' >"$R/.scratch/ep/issues/07-x.md"
for n in a b c d e; do printf 'export const %s = 1\n' "$n" >"$R/src/$n.ts"; done
printf 'on: push\n' >"$R/.github/workflows/"ci.yml
printf '.claude/\n' >"$R/.gitignore"
git -C "$R" add -A && git -C "$R" commit -q -m init
git -C "$R" update-ref refs/remotes/origin/main HEAD
git -C "$R" worktree add -q -b ep/07 "$W" main
printf '{"repos":[{"key":"cp","match":"%s","profile":"cp","pm":"npm","root":{},"workspace":{}}]}\n' "$R" >"$HARNESS_HOME/gate/config.json"
printf '{"schema":2,"name":"cp","mode":"full","tickets":{"root":".scratch/","path":".scratch/<epic>/issues/NN-*.md","branch":"<epic>/<NN>","trail_section":"## Where in code"},"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"}}\n' \
    "$R/.claude/worktrees" >"$HARNESS_HOME/projects/cp/profile.json"

# The counters: a line per node process (the script it runs) and per git call.
COUNT="$T/count.log"
printf 'require("fs").appendFileSync(%s, "node " + require("path").basename(process.argv[1] || "-") + "\\n")\n' "$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$COUNT")" >"$T/bin/count.cjs"
if [ -z "$WINDOWS" ]; then
    printf '#!/bin/sh\nprintf "git %%s\\n" "$1" >>"%s"\nexec "%s" "$@"\n' "$COUNT" "$(command -v git)" >"$T/bin/git"
    chmod +x "$T/bin/git"
fi

# The driver: the calls, each through the hooks hooks.json picks for it, one after the other.
cat >"$T/drive.js" <<'EOF'
const { spawnSync } = require("child_process")
const fs = require("fs")
const path = require("path")
const [harness, W, calls] = process.argv.slice(2)
const hooks = JSON.parse(fs.readFileSync(path.join(harness, "hooks", "hooks.json"), "utf8")).hooks
const match = (m, name) => (m === undefined || m === "" || m === "*" ? true : /^[A-Za-z0-9_|]+$/.test(m) ? m.split("|").includes(name) : new RegExp(m).test(name))
const agent = { session_id: "cost-1", agent_id: "a0cost", agent_type: "worfy:implementer", transcript_path: path.join(W, "t.jsonl"), cwd: W }
const kinds = [
    ["Read", { file_path: `${W}/src/a.ts` }],
    ["Grep", { pattern: "export", path: `${W}/src` }],
    ["Bash", { command: "ls src" }],
    ["Edit", { file_path: `${W}/src/b.ts`, old_string: "1", new_string: "1" }],
    ["Glob", { pattern: "src/*.ts" }],
    ["Bash", { command: "set -o pipefail; git status --short | head -5" }],
    ["Read", { file_path: `${W}/src/c.ts` }],
    ["Write", { file_path: `${W}/src/d.ts`, content: "export const d = 1\n" }],
    ["Grep", { pattern: "const", path: `${W}/src` }],
    ["Bash", { command: "echo x > out.txt" }],
]
const n = Number(calls)
let processes = 0
for (let k = 0; k < n; k++) {
    const [tool, input] = kinds[k % kinds.length]
    for (const event of ["PreToolUse", "PostToolUse"]) {
        const payload = JSON.stringify({ ...agent, hook_event_name: event, tool_name: tool, tool_input: input, ...(event === "PostToolUse" ? { tool_response: {}, tool_use_id: `t${k}` } : {}) })
        for (const g of hooks[event] || [])
            if (match(g.matcher, tool))
                for (const h of g.hooks) {
                    const m = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"(.*)$/.exec(h.command)
                    if (!m) throw new Error(`not a node hook: ${h.command}`)
                    spawnSync(process.execPath, [path.join(harness, m[1]), ...m[2].trim().split(/\s+/).filter(Boolean)], { input: payload, cwd: W, stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, CLAUDE_PLUGIN_ROOT: harness } })
                    processes++
                }
    }
}
console.log(processes)
EOF

# cpu <calls>: the CPU seconds of a run of the driver with that many calls, its processes in $COUNT.
measure() {
    : >"$COUNT"
    local started ended
    started="$(node -e 'console.log(Date.now())')"
    (
        export NODE_OPTIONS="--require $(node_path "$T/bin/count.cjs")"
        [ -n "$WINDOWS" ] || export EVAL_GIT="$T/bin/git"
        node "$T/drive.js" "$(node_path "$HARNESS")" "$W" "$1" >/dev/null
        times
    ) >"$T/times.txt"
    ended="$(node -e 'console.log(Date.now())')"
    wall=$((ended - started))
    # `times`: the shell's own line, then its children's: <m>m<s>s <m>m<s>s (user, system).
    cpu="$(sed -n 2p "$T/times.txt" | node -e '
        const t = require("fs").readFileSync(0, "utf8").trim().split(/\s+/).map((x) => { const m = /^(\d+)m([\d.]+)s$/.exec(x); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN })
        console.log(t.length === 2 && t.every(Number.isFinite) ? (t[0] + t[1]).toFixed(2) : "?")')"
}
measure 0
base_cpu="$cpu"
measure 100
node_by="$(grep '^node ' "$COUNT" | sort | uniq -c | sort -rn | awk '{ printf "%s%s %s", sep, $3, $1; sep = ", " }')"
nodes="$(grep -c '^node ' "$COUNT" || true)"
gits="$(grep -c '^git ' "$COUNT" || true)"
profiles="$(grep -c '^node profile$' "$COUNT" || true)"
if [ -n "$WINDOWS" ]; then gits="?"; cpu_net="?"
else cpu_net="$(node -e 'const [a, b] = process.argv.slice(1).map(Number); console.log(Number.isFinite(a) && Number.isFinite(b) ? (a - b).toFixed(2) : "?")' "$cpu" "$base_cpu")"; fi
total=$((nodes + ${gits/\?/0}))
echo "hook-cost: 100 calls, $total processes (node $nodes: $node_by; git $gits), CPU $cpu_net s, $wall ms"

# The Read, Grep and Glob calls alone: 50 of them, no process.
cat >"$T/reads.js" <<'EOF'
const fs = require("fs")
const path = require("path")
const hooks = JSON.parse(fs.readFileSync(path.join(process.argv[2], "hooks", "hooks.json"), "utf8")).hooks
const match = (m, name) => (m === undefined || m === "" || m === "*" ? true : /^[A-Za-z0-9_|]+$/.test(m) ? m.split("|").includes(name) : new RegExp(m).test(name))
let n = 0
for (const tool of ["Read", "Grep", "Glob"]) for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) for (const g of hooks[event] || []) if (match(g.matcher, tool)) n += g.hooks.length
console.log(n)
EOF
reads="$(node "$T/reads.js" "$(node_path "$HARNESS")")"
[ "$reads" = 0 ] && ok "Read, Grep and Glob start no hook process" || bad "Read, Grep and Glob start $reads hook processes"
[ "$profiles" -le 2 ] && ok "bin/profile ran $profiles times in 100 calls (the hook cache keeps its answer)" || bad "bin/profile ran $profiles times in 100 calls"

after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(real_home_diff "$before" "$after")"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
