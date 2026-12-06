#!/usr/bin/env bash
# Tests of bin/machine-check: what the Harness needs on this machine, with the lines of the app's
# first-run screen. The tools are stand-ins (/bin/sh scripts that use shell built-ins only) in a folder
# that is the only one on the PATH: a tool left out is not installed, and no real gh, claude or network
# is ever reached. On Windows each stand-in is a <tool>.cmd that runs the script with Git Bash, as
# machine-check finds and starts npm's claude.cmd there.
#   - every tool there and gh signed in: exit 0, every row ok, the "Ready" line;
#   - without jq: exit 1, the jq row fails with the install command (on Windows jq only warns, as on the
#     first-run screen, and the exit is 0);
#   - gh not signed in: exit 1, the "GitHub accounts" row fails with `gh auth login`; GitHub did not
#     answer in time: exit 1, the row is unknown;
#   - Claude Code older than the one the Harness is checked on, or missing: exit 1, with `claude update`
#     for the older one; node older than 22: exit 1;
#   - the runs write nothing: not into HOME, the work folder, the temporary folder, bin/ or the real home;
#   - an argument it does not know: exit 2.
# Run: bash harness/bin/tests/machine-check.test.sh; exit code 0 means everything passed.
# BIN_DIR points it at another copy of bin/ (a mutant of the script).
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
MC="$BIN/machine-check"
REAL_HOME="$HOME"
. "$(dirname "$0")/real-home.sh"
T="$(mktemp -d)"; T="$(cd "$T" && pwd -P)"
finished=0
trap 'rm -rf "$T"; [ "$finished" = 1 ] || { echo "FAIL the test stopped before its end"; exit 1; }' EXIT
on_windows() { command -v cygpath >/dev/null 2>&1; }
# A path as node and cmd.exe read it: C:\… on Windows; unchanged elsewhere.
winpath() { cygpath -w "$1" 2>/dev/null || printf '%s' "$1"; }
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

NODE="$(command -v node)"
BASH_BIN="$(command -v bash)"
mkdir -p "$T/stubs" "$T/home" "$T/work" "$T/tmp"

# stub <name> <body> — the stand-in <name>: a /bin/sh script with <body>, its arguments in "$@".
stub() {
    printf '#!/bin/sh\n%s\n' "$2" >"$T/stubs/$1"
    chmod +x "$T/stubs/$1"
}
stub claude 'case "$1" in --version) printf "%s (Claude Code)\n" "${FAKE_CLAUDE_VERSION:-2.1.332}"; exit 0 ;; esac
printf "claude stand-in: unsupported: %s\n" "$*" >&2; exit 2'
stub git 'case "$1" in --version) printf "git version 2.47.0\n"; exit 0 ;; esac
printf "git stand-in: unsupported: %s\n" "$*" >&2; exit 2'
stub gh 'case "$1 $2" in
  "--version "*) printf "gh version 2.62.0 (2024-11-14)\n"; exit 0 ;;
  "auth status")
    if [ -n "${FAKE_GH_TIMEOUT:-}" ]; then
      printf "github.com\n  X Timeout trying to log in to github.com account %s (keyring)\n  - Active account: true\n" "$FAKE_GH_TIMEOUT"
      exit 1
    fi
    if [ -n "${FAKE_GH_ACCOUNT:-}" ]; then
      printf "github.com\n  ✓ Logged in to github.com account %s (keyring)\n  - Active account: true\n" "$FAKE_GH_ACCOUNT"
      exit 0
    fi
    printf "You are not logged into any GitHub hosts. To log in, run: gh auth login\n" >&2
    exit 1 ;;
esac
printf "gh stand-in: unsupported: %s\n" "$*" >&2; exit 2'
stub node 'case "$1" in --version) printf "v%s\n" "${FAKE_NODE_VERSION:-24.0.0}"; exit 0 ;; esac
printf "node stand-in: unsupported: %s\n" "$*" >&2; exit 2'
stub jq 'case "$1" in --version) printf "jq-1.7.1\n"; exit 0 ;; esac
printf "jq stand-in: unsupported: %s\n" "$*" >&2; exit 2'

# tools <name>... — a new folder of stand-ins, the only one on the PATH of the next run; sets $tools.
n=0
tools() {
    n=$((n + 1)); tools="$T/bin-$n"; mkdir -p "$tools"
    local name
    for name in "$@"; do
        if on_windows; then
            printf '@"%s" "%s" %%*\r\n' "$(winpath "$BASH_BIN")" "$(winpath "$T/stubs/$name")" >"$tools/$name.cmd"
        else
            ln -s "$T/stubs/$name" "$tools/$name"
        fi
    done
}
ALL="claude git gh node jq"

# run <VAR=value>... — machine-check with the stand-ins of $tools on the PATH and HOME, the temporary
# folder and the work folder under $T; stdout -> $T/out, stderr -> $T/err, sets rc.
run() {
    # Git Bash on Windows is named for the Git Bash row: the bash this test runs in.
    local gitbash=""
    on_windows && gitbash="$(winpath "$BASH_BIN")"
    (cd "$T/work" && env HOME="$T/home" USERPROFILE="$T/home" TMPDIR="$T/tmp" TEMP="$T/tmp" TMP="$T/tmp" \
        CLAUDE_CODE_GIT_BASH_PATH="$gitbash" FAKE_GH_ACCOUNT=alice "$@" PATH="$tools" \
        "$NODE" "$(winpath "$MC")") >"$T/out" 2>"$T/err"
    rc=$?
}
has() { grep -qF -- "$1" "$T/out"; }
show() { sed 's/^/      /' "$T/out" "$T/err" | head -n 20; }

touch "$T/stamp"

# 1. Every tool, gh signed in.
tools $ALL
run
if [ "$rc" = 0 ] && has "ok      Claude Code in the terminal: 2.1.332" && has "ok      git: git version 2.47.0" \
    && has "ok      gh: gh version 2.62.0 (2024-11-14)" && has "ok      node: 24.0.0" && has "ok      jq: jq-1.7.1" \
    && has "ok      GitHub accounts: github.com: alice" && has "Ready: nothing is missing." && ! has "fail" \
    && ! has "warn"; then
    ok "every tool and gh signed in: exit 0, every row ok"
else bad "every tool and gh signed in: exit $rc"; show; fi
if on_windows; then
    if has "ok      Git Bash: $(winpath "$BASH_BIN")"; then ok "Windows: the Git Bash row names CLAUDE_CODE_GIT_BASH_PATH"
    else bad "Windows: no Git Bash row"; show; fi
elif has "Git Bash"; then bad "a Git Bash row off Windows"; show
else ok "no Git Bash row off Windows"; fi

# 2. Without jq.
tools claude git gh node
run
if on_windows; then
    if [ "$rc" = 0 ] && has "warn    jq: not found on the PATH" && has "run: winget install jqlang.jq"; then
        ok "Windows without jq: jq warns with winget install jqlang.jq, exit 0"
    else bad "Windows without jq: exit $rc"; show; fi
elif [ "$rc" = 1 ] && has "fail    jq: not found on the PATH" && has "worfy does not install it: run the command in a terminal" \
    && has "run: brew install jq" && has "Not ready: 1 check failed (jq)."; then
    ok "without jq: exit 1, the jq row fails with brew install jq"
else bad "without jq: exit $rc"; show; fi

# 3. gh not signed in.
tools $ALL
run FAKE_GH_ACCOUNT=
if [ "$rc" = 1 ] && has "fail    GitHub accounts: not signed in to any GitHub host" \
    && has "Sign in with gh auth login: you answer its questions yourself" && has "run: gh auth login" \
    && has "Not ready: 1 check failed (GitHub accounts)."; then
    ok "gh not signed in: exit 1, the GitHub accounts row fails with gh auth login"
else bad "gh not signed in: exit $rc"; show; fi

# 3b. GitHub did not answer in time: the row could not be checked, and that is not ready either.
run FAKE_GH_TIMEOUT=alice
if [ "$rc" = 1 ] && has "unknown GitHub accounts: Couldn't check: GitHub did not answer in time for alice" \
    && has "Not ready: 1 could not be checked (GitHub accounts)." && ! has "fail"; then
    ok "GitHub did not answer in time: exit 1, the GitHub accounts row unknown"
else bad "GitHub did not answer in time: exit $rc"; show; fi

# 4. An older Claude Code, and none.
run FAKE_CLAUDE_VERSION=2.1.300
if [ "$rc" = 1 ] && has "fail    Claude Code in the terminal: 2.1.300, older than 2.1.332 in worfy" && has "run: claude update"; then
    ok "Claude Code 2.1.300: exit 1 with claude update"
else bad "Claude Code 2.1.300: exit $rc"; show; fi
run FAKE_CLAUDE_VERSION=2.1.332
if [ "$rc" = 0 ]; then ok "Claude Code 2.1.332, the oldest the Harness is checked on: exit 0"
else bad "Claude Code 2.1.332: exit $rc"; show; fi
tools git gh node jq
run
if [ "$rc" = 1 ] && has "fail    Claude Code in the terminal: not found on the PATH" && has "claude.com/claude-code"; then
    ok "without Claude Code: exit 1, the row says where to get it"
else bad "without Claude Code: exit $rc"; show; fi

# 5. node older than 22.
tools $ALL
run FAKE_NODE_VERSION=20.11.0
if [ "$rc" = 1 ] && has "fail    node: 20.11.0, needs 22 or newer"; then ok "node 20: exit 1"
else bad "node 20: exit $rc"; show; fi

# 6. An argument it does not know.
(cd "$T/work" && "$NODE" "$(winpath "$MC")" --fix) >"$T/out" 2>"$T/err"; rc=$?
if [ "$rc" = 2 ] && grep -qF "usage: machine-check" "$T/err"; then ok "an unknown argument: exit 2 with the usage"
else bad "an unknown argument: exit $rc"; show; fi

# 7. Nothing written: not into HOME, the work folder, the temporary folder or bin/, nor into the real home.
written="$(find "$T/home" "$T/work" "$T/tmp" "$BIN" -newer "$T/stamp" 2>/dev/null)"
if [ -z "$written" ]; then ok "the runs wrote nothing into HOME, the work folder, the temporary folder or bin/"
else bad "the runs wrote:"; printf '%s\n' "$written" | head -n 10 | sed 's/^/      /'; fi
after="$(real_home_snapshot "$REAL_HOME" "$T")"
if [ "$before" = "$after" ]; then ok "the real home is untouched"
else bad "the real home changed:"; real_home_diff "$before" "$after"; fi

finished=1
echo "machine-check: $pass passed, $fail failed"
[ "$fail" = 0 ]
