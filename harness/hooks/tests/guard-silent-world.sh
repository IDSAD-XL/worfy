# The common part of the tests of hooks/guard.mjs, section 3, sourced by guard-silent.test.sh and guard-silent-*.test.sh
# after `set -u`: the temporary home, registry, profiles and repositories, guard(), expect() and finish(), the end of
# every part. Not a test of its own (no .test.sh).
#
# HOME, HARNESS_HOME (registry and profiles), CLAUDE_CONFIG_DIR, the Workflow folder and the
# repositories are temporary. At the end each part compares the real ~/.claude (the Harness parts) and
# ~/.claude/worfy-harness with a snapshot taken before the run.
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
REAL_HOME="$HOME"
. "$HARNESS/bin/tests/real-home.sh"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
# node_path: C:/… in Git Bash on Windows, the spelling git prints and node reads; the registry's "match" must be
# in that spelling, or the guard does not find the project (/tmp/… is C:\tmp\… to node). Elsewhere: pwd -P.
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/sp" "$HARNESS_HOME/projects/fp"

R="$T/repo"; FR="$T/full"; WF="$T/wf"; NR="$T/new-repo"
for r in "$R" "$FR"; do
    git init -q -b main "$r" && echo 'export const a = 1' >"$r/a.ts" && git -C "$r" add -A && git -C "$r" commit -q -m init
done
git init -q -b main "$NR" && echo 'export const b = 2' >"$NR/b.ts"   # no commits yet
mkdir -p "$WF/.scratch/checkout-flow/issues"
printf '# 05 — x\n\nStatus: open\n' >"$WF/.scratch/checkout-flow/issues/05-x.md"
git -C "$WF" init -q -b main && git -C "$WF" add -A && git -C "$WF" commit -q -m init
cat >"$HARNESS_HOME/gate/config.json" <<EOF
{"repos":[
 {"key":"sp","match":"$R","profile":"sp","pm":"npm","root":{},"workspace":{}},
 {"key":"fp","match":"$FR","profile":"fp","pm":"npm","root":{},"workspace":{}},
 {"key":"sn","match":"$NR","profile":"sp","pm":"npm","root":{},"workspace":{}}
]}
EOF
printf '{"schema":2,"name":"sp","mode":"silent","attribution":"off","workflow":{"folder":"%s"},"tickets":{"root":".scratch/"}}\n' "$WF" \
    >"$HARNESS_HOME/projects/sp/profile.json"
printf '{"schema":2,"name":"fp","mode":"full","attribution":"on","tickets":{"root":".scratch/"}}\n' >"$HARNESS_HOME/projects/fp/profile.json"
mkdir -p "$FR/.scratch/checkout-flow/issues"   # the same epic name in the Full project

# guard <cwd> <command> → prints "deny: <reason>" or "allow"
guard() {
    local out
    # Git Bash on Windows rewrites an argument that looks like a POSIX path (`:/`): the command must reach jq as written
    out="$(MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1 jq -n --arg c "$2" --arg d "$1" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' | node "$GUARD")"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
expect() { # <description> <allow|deny> <cwd> <command> [substring of the reason]; the answer stays in $got
    got="$(guard "$3" "$4")"
    if [[ "$got" == "$2"* ]] && { [ -z "${5:-}" ] || [[ "$got" == *"$5"* ]]; }; then ok "$1"
    else bad "$1: want $2${5:+ ($5)}, got: ${got:0:400}"; fi
}

HD=$'git commit -m "$(cat <<\'EOF\'\nFix the button\n\nTicket 05\nEOF\n)"'
HD_CLEAN=$'git commit -m "$(cat <<\'EOF\'\nFix the button\n\nIt\'s safe now.\nEOF\n)"'
BODY_FILE=$'gh pr create --title "Fix" --body-file - <<\'EOF\'\nWhy: ADR-0042\nEOF'
printf 'Fix\n\nsee HANDOFF\n' >"$T/msg.txt"
REPLY='gh api --method POST repos/o/r/pulls/7/comments/11/replies -f body='

# S and F: the Silent and the Full repository, both under a home folder the shell can name.
home_repositories() {
S="$HOME/s"; F="$HOME/f"
for r in "$S" "$F"; do git init -q -b main "$r" && echo 'export const d = 4' >"$r/d.ts" && git -C "$r" add -A && git -C "$r" commit -q -m init; done
node -e 'const fs = require("fs"), [f, s, full] = process.argv.slice(1), c = JSON.parse(fs.readFileSync(f, "utf8"))
c.repos.push({ key: "s1", match: s, profile: "sp", pm: "npm", root: {}, workspace: {} }, { key: "f1", match: full, profile: "fp", pm: "npm", root: {}, workspace: {} })
fs.writeFileSync(f, JSON.stringify(c))' "$HARNESS_HOME/gate/config.json" "$S" "$F"
mkdir -p "$S/sub" "$T/none"
}

# The last line of every part: the real home as it was, and the count.
finish() {
    local after
    after="$(real_home_snapshot "$REAL_HOME" "$T")"
    [ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
        || bad "the real home changed: $(diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") | head -5)"
    echo "passed $pass, failed $fail"
    [ "$fail" -eq 0 ]
}
