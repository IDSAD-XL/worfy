#!/usr/bin/env bash
# Tests of the page logic of harness/bin/epic-board, which builds one HTML page of all epics and tickets:
# main is the base, live branches not merged into main add marks to its tickets.
#   - a blocker whose number the epic does not have keeps the ticket blocked ("blocker NN not found",
#     data-ready="0"): a typo in "Blocked by" must not make the ticket look unblocked;
#   - an epic is closed only when every one of its tickets is done; one done ticket of two is /implement;
#   - a branch already merged into main gives no "… in branch <name>" mark, even where main has moved on
#     and its status of the ticket now differs; a live branch not merged into main does.
# Run: bash harness/bin/tests/epic-board.test.sh; exit code 0 means everything passed.
#
# Everything lives in a temporary directory: HOME, HARNESS_HOME with its own registry and a Full mode
# profile, CLAUDE_CONFIG_DIR and the fixture repository. At the end the test compares the real ~/.claude
# (the Harness parts) and ~/.claude/worfy-harness with a snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
REAL_HOME="$HOME"
. "$(dirname "$0")/real-home.sh"
# Git Bash on Windows: `pwd -W` prints C:/…, the spelling git prints and node reads; the registry's
# `match` written with /tmp/… would match nothing node sees. Elsewhere there is no -W.
T="$(mktemp -d)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# --- sandbox -------------------------------------------------------------------------
# USERPROFILE with HOME: a Node script on Windows takes the home folder from it, not from HOME.
export HOME="$T/home" USERPROFILE="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_SESSION_ID CLAUDE_CODE_SESSION_ID GATE_SCOPE EVAL_GIT EVAL_HARNESS_HOME
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/fp"

R="$T/repo"                    # the repository of the Full project fp
printf '{"repos":[{"key":"fp","match":"%s","profile":"fp","pm":"npm","root":{},"workspace":{}}]}\n' "$R" >"$HARNESS_HOME/gate/config.json"
printf '{"schema":2,"name":"fp","mode":"full","attribution":"on","tickets":{"root":".scratch/"}}\n' >"$HARNESS_HOME/projects/fp/profile.json"

g() { git -C "$R" -c core.autocrlf=false "$@"; }
tk() { # <epic> <file> <title> <status> <blocked by> — one ticket file
    mkdir -p "$R/.scratch/$1/issues"
    printf '# %s\n\nType: task\nStatus: %s\nBlocked by: %s\n' "$3" "$4" "$5" >"$R/.scratch/$1/issues/$2"
}

# --- fixture ---------------------------------------------------------------------------
# half:  01 done, 02 open and blocked by 09, a number the epic does not have.
# whole: 01 and 02 done.
# marks: two open tickets; merged-br changes 01 and is merged into main, then main changes 01 again;
#        live-br changes 02 and is not merged.
git init -q -b main "$R"
tk half  01-first.md  'Half first'   done '—'
tk half  02-second.md 'Half second'  open '09'
tk whole 01-first.md  'Whole first'  done '—'
tk whole 02-second.md 'Whole second' done '—'
tk marks 01-first.md  'Marks first'  open '—'
tk marks 02-second.md 'Marks second' open '—'
g add -A && g commit -q -m init
g checkout -q -b merged-br
tk marks 01-first.md 'Marks first' 'claimed 2026-01-02T10:00Z' '—'
g commit -q -am 'merged-br: claim marks 01'
g checkout -q main
g merge -q --no-ff -m 'merge merged-br' merged-br
tk marks 01-first.md 'Marks first' done '—'
g commit -q -am 'main: marks 01 done'
g checkout -q -b live-br
tk marks 02-second.md 'Marks second' 'claimed 2026-01-03T10:00Z' '—'
g commit -q -am 'live-br: claim marks 02'
g checkout -q main

OUT="$T/out/board.html"
out="$(cd "$R" && node "$BIN/epic-board" --no-open --out "$OUT" 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [ -s "$OUT" ]; then ok "epic-board --no-open --out writes the page (exit 0)"
else bad "epic-board: exit $rc, out: ${out:0:400}"; fi

# block <epic> [<NN>] — the HTML of one epic on the page, or of one ticket row in it; exit 1 when absent.
block() {
    node -e 'const [f, e, n] = process.argv.slice(1)
const h = require("fs").readFileSync(f, "utf8")
const ep = h.split("<details class=\"epic\"").find((s) => s.includes("<span class=\"ename\">" + e + "</span>"))
if (!ep) process.exit(1)
if (!n) { process.stdout.write(ep); process.exit(0) }
const t = ep.split("<div class=\"t ").find((s) => s.includes("<span class=\"num\">" + n + "</span>"))
if (!t) process.exit(1)
process.stdout.write("<div class=\"t " + t)' "$OUT" "$@"
}

# --- 1. a blocker the epic does not have keeps the ticket blocked ---------------------------
row="$(block half 02)"
if [[ "$row" == *'blocker 09 not found'* ]] && [[ "$row" == *'data-ready="0"'* ]] && [[ "$row" != *'unblocked'* ]]; then
    ok "a blocker number the epic does not have: \"blocker 09 not found\", data-ready=\"0\""
else bad "unknown blocker: row: ${row:0:400}"; fi

# --- 2. an epic is closed only when all its tickets are done --------------------------------
ep="$(block half)"
[[ "$ep" == *'<span class="stage">/implement</span>'* ]] && ok "one done ticket of two: the epic is /implement, not closed" \
    || bad "half done epic: ${ep:0:300}"
ep="$(block whole)"
[[ "$ep" == *'<span class="stage">closed</span>'* ]] && ok "every ticket done: the epic is closed" \
    || bad "all done epic: ${ep:0:300}"

# --- 3. marks come only from branches not merged into main ----------------------------------
row="$(block marks 01)"
[ -n "$row" ] && [[ "$row" != *'in branch merged-br'* ]] && ok "a branch merged into main gives no mark, though its status differs from main" \
    || bad "merged branch mark: row: ${row:0:400}"
row="$(block marks 02)"
[[ "$row" == *'in progress in branch live-br'* ]] && ok "a live branch not merged into main gives its mark" \
    || bad "live branch mark: row: ${row:0:400}"

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(real_home_diff "$before" "$after")"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
