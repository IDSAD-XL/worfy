#!/usr/bin/env bash
# The Stop hook stop.mjs under Claude Code across one red-then-green cycle of the gate, in a
# registered worktree: a red gate run holds the turn (exit 2, the reason on stderr), and a later
# green run lets it end (exit 0, nothing said). The other tests check each half on its own: the red
# marker that holds a turn (harness-home.test.sh, gate-notverified.test.sh) and the green run that
# removes the marker (gate-verdict.test.sh); here the gate itself writes and removes it between two
# Stops of one session, as a session that fixes its work goes through it. The same guarantee on
# Codex is checked by the parity test of the app repository, on its fake app-server.
# Also: a red `full`, which a green `fast` on the same commit does not clear and a green `full` or a green run on another
# commit does; the way out a run that checked nothing names, which is never the scope it had already; the command the Stop
# names on Windows, for PowerShell and for Git Bash; red work that was thrown away (the gate has nothing to run and names the way out, GATE_SCOPE=all, as the
# Stop does), and a state folder where the count of the blocks cannot be written (no Stop is held without end, and a
# note is said only on a Stop no hook brought about).
# Run: bash harness/hooks/tests/stop-gate-cycle.test.sh; exit code 0 means every check passed.
#
# The registry, the gate state, the worktree and HOME are temporary (CLAUDE_GATE_CONFIG,
# CLAUDE_GATE_STATE): the test does not touch the live registry or markers.
set -u
# Git Bash on Windows: `pwd -W` prints C:/…, the spelling git prints and node reads.
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) WIN=1 ;; *) WIN=0 ;; esac
HOOKS="${HOOKS_DIR:-$(cd "$(dirname "$0")/.." && { pwd -W 2>/dev/null || pwd; })}"   # HOOKS_DIR runs the test on another copy of the hooks
GATE="$HOOKS/gate.mjs"
STOP="$HOOKS/stop.mjs"
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
# The session comes from the hook JSON; the session the test was started from does not count.
unset CLAUDE_CODE_SESSION_ID CLAUDE_SESSION_ID GATE_SCOPE HARNESS_HOME CLAUDE_PROFILE_BIN
T="$(mktemp -d)" || exit 1
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

export HOME="$T/home" USERPROFILE="$T/home"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export CLAUDE_GATE_STATE="$T/state" CLAUDE_GATE_CONFIG="$T/config.json"
R="$T/reg"
mkdir -p "$T/home" "$T/state" "$R"
# The gate runs "$PM run check"; the script passes or fails by the first line of status.txt in the
# worktree, which the "session" edits; "deep", a script of `full` alone, by deep.txt.
# On Windows a .cmd: node starts nothing else there without an interpreter.
if [ "$WIN" -eq 1 ]; then
    PM="$T/fakepm.cmd"
    printf '@echo off\r\nset f=status.txt\r\nif "%%~2"=="deep" set f=deep.txt\r\nset /p m=<"%s/%%f%%"\r\nif "%%m%%"=="ok" exit /b 0\r\necho Tests 1 failed\r\nexit /b 1\r\n' "$R" >"$PM"
else
    PM="$T/fakepm"
    printf '#!/bin/sh\nf=status.txt; [ "$2" = deep ] && f=deep.txt\n[ "$(head -n 1 "%s/$f")" = ok ] && exit 0\necho "Tests 1 failed"\nexit 1\n' "$R" >"$PM"
    chmod +x "$PM"
fi
printf '{"repos":[{"key":"t","match":"%s","pm":"%s","root":{"fast":["check"],"full":["check","deep"]},"workspace":{}}]}\n' "$R" "$PM" >"$CLAUDE_GATE_CONFIG"
echo ok >"$R/status.txt"; echo ok >"$R/deep.txt"
# The gate runs the scripts a package declares: the root package has "check".
echo '{ "name": "fixture", "scripts": { "check": "true", "deep": "true" } }' >"$R/package.json"
git -C "$R" init -q && git -C "$R" add status.txt deep.txt package.json && git -C "$R" commit -q -m init

# A Stop of Claude Code: no turn_id, a transcript named after the session (hooks/codex-input.mjs).
stop_input="{\"session_id\":\"cycle-1\",\"transcript_path\":\"$T/cycle-1.jsonl\",\"cwd\":\"$R\",\"hook_event_name\":\"Stop\",\"stop_hook_active\":false}"
stop() { (cd "$R" && printf '%s' "$stop_input" | node "$STOP" >"$T/out" 2>"$T/err"); rc=$?; }

# --- 1. The session breaks its work: the gate is red, the Stop holds the turn with the reason --------
echo bad >"$R/status.txt"
out="$(cd "$R" && printf '{"session_id":"cycle-1"}' | GATE_SCOPE=all node "$GATE" fast 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && ok "red work: gate fast exits 2" || bad "red work: gate fast exit $rc, out: ${out:0:300}"
stop
if [ "$rc" -eq 2 ] && [[ "$(cat "$T/err")" == "The quality gate is red"* && "$(cat "$T/err")" != *"project's rules"* ]] && [ ! -s "$T/out" ]; then
    ok "red gate: Stop exits 2 with the reason on stderr, the turn goes on"
else bad "red gate: Stop exit $rc, stdout: $(head -c 200 "$T/out"), stderr: $(head -c 300 "$T/err")"; fi

# --- 2. The session fixes it: the gate is green, the next Stop lets the turn end, saying nothing -----
echo ok >"$R/status.txt"
out="$(cd "$R" && printf '{"session_id":"cycle-1"}' | GATE_SCOPE=all node "$GATE" fast 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"[gate] green"* ]] && ok "fixed work: gate fast is green" || bad "fixed work: gate fast exit $rc, out: ${out:0:300}"
stop
if [ "$rc" -eq 0 ] && [ ! -s "$T/out" ] && [ ! -s "$T/err" ]; then ok "green gate: Stop exits 0 and says nothing, the turn ends"
else bad "green gate: Stop exit $rc, stdout: $(head -c 200 "$T/out"), stderr: $(head -c 300 "$T/err")"; fi

# --- 3. Red work thrown away: nothing differs from the base, so the gate checks nothing, and red stays -----
git -C "$R" update-ref refs/remotes/origin/main HEAD
gate_fast() { out="$(cd "$R" && printf '{"session_id":"cycle-1"}' | node "$GATE" fast 2>&1)"; rc=$?; }
echo bad >"$R/status.txt"; gate_fast; red=$rc
git -C "$R" checkout -q -- status.txt; gate_fast
if [ "$red" -eq 2 ] && [ "$rc" -eq 0 ] && [[ "$out" == *"[gate] warning: this worktree is still red"*"GATE_SCOPE=all"*"[gate] nothing ran (fast): no changes"* ]]; then
    ok "the red work thrown away: nothing ran, and the gate names the run that clears red"
else bad "thrown away: red $red, then exit $rc: ${out:0:400}"; fi
stop
[ "$rc" -eq 2 ] && [[ "$(cat "$T/err")" == *'`GATE_SCOPE=all`'* ]] && ok "the red work thrown away: the Stop names GATE_SCOPE=all" || bad "thrown away: Stop exit $rc, stderr: $(head -c 500 "$T/err")"
out="$(cd "$R" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"
stop
[ "$rc" -eq 0 ] && [ ! -s "$T/out" ] && ok "after that run the Stop lets the turn end" || bad "after GATE_SCOPE=all: Stop exit $rc, gate: ${out:0:300}"
gate_fast
[[ "$out" == *"[gate] nothing ran"* ]] && [[ "$out" != *"still red"* ]] && ok "no red marker: nothing ran, with no word of red" || bad "no red marker: ${out:0:300}"

# --- 3a. A run that took every package and checked nothing does not advise the scope it had --------------------------------
echo bad >"$R/status.txt"; gate_fast; red=$rc
cp "$CLAUDE_GATE_CONFIG" "$T/config.kept"
printf '{"repos":[{"key":"t","match":"%s","pm":"%s","root":{"fast":["nosuch"]},"workspace":{}}]}\n' "$R" "$PM" >"$CLAUDE_GATE_CONFIG"
out="$(cd "$R" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
[ "$red" -eq 2 ] && [ "$rc" -eq 0 ] && [[ "$out" == *"still red"*"this run took every package and found no script of the profile fast"*"[gate] nothing ran"* ]] && [[ "$out" != *"run the gate with"* ]] \
    && ok "GATE_SCOPE=all with nothing to run: the gate does not name GATE_SCOPE=all as the way out" || bad "all and nothing ran: red $red, exit $rc: ${out:0:500}"
cp "$T/config.kept" "$CLAUDE_GATE_CONFIG"

# --- 3b. A red full: a green fast on the same commit leaves it, a green full or another commit clears it -----------------
gate_full() { out="$(cd "$R" && printf '{"session_id":"cycle-1"}' | node "$GATE" full 2>&1)"; rc=$?; }
new_session() { stop_input="$(printf '%s' "$stop_input" | sed "s/\"session_id\":\"[^\"]*\"/\"session_id\":\"$1\"/")"; }
new_session cycle-2
echo ok >"$R/status.txt"; echo bad >"$R/deep.txt"; gate_full; red=$rc
gate_fast
[ "$red" -eq 2 ] && [ "$rc" -eq 0 ] && [[ "$out" == *"[gate] warning: this worktree is still red: the profile full failed on this commit"*"[gate] green (fast)"* ]] \
    && ok "a green fast after a red full on the same commit: the gate says the worktree is still red" || bad "red full, then fast: $red, then $rc: ${out:0:500}"
stop
[ "$rc" -eq 2 ] && [[ "$(cat "$T/err")" == *'gate.mjs" full '* ]] && [[ "$(cat "$T/err")" != *'gate.mjs" fast '* ]] && [[ "$(cat "$T/err")" =~ \(failed\ at\ [0-9TZ:-]+\) ]] \
    && ok "a green fast after a red full: the Stop holds the turn and names full" || bad "red full, then fast: Stop exit $rc, stderr: $(head -c 500 "$T/err")"
[[ "$(cat "$T/err")" == *"the way the project's rules say"*"not as a bare command"* ]] && ok "a red full: the Stop sends to the project's rules for how a full runs" || bad "red full: stderr: $(head -c 700 "$T/err")"
gate_fast; stop; second=$rc; gate_fast; stop
[ "$second" -eq 2 ] && [ "$rc" -eq 0 ] && ok "green fast runs over a red full do not start the count of the blocks again" || bad "the count over a red full: $second, then $rc"
# A red fast over it does not hide it: the green fast after that would clear a red of fast.
echo bad >"$R/status.txt"; gate_fast; red=$rc
echo ok >"$R/status.txt"; gate_fast
[ "$red" -eq 2 ] && [[ "$out" == *"still red"* ]] && ok "a red fast and a green one after it leave the red of full" || bad "red fast over a red full: $red, then ${out:0:400}"
git -C "$R" checkout -q -- deep.txt; gate_fast
[[ "$out" == *"still red"*"run the gate with the profile full and GATE_SCOPE=all"*"[gate] nothing ran"* ]] && ok "a red full thrown away: the way out is full with GATE_SCOPE=all" || bad "a red full thrown away: ${out:0:400}"
# `set /p` of the .cmd above ends a line at CR LF alone: with a bare LF it would take both lines for the first one.
[ "$WIN" -eq 1 ] && NL='\r\n' || NL='\n'
printf "ok${NL}more${NL}" >"$R/deep.txt"; gate_full; new_session cycle-3; stop
[ "$rc" -eq 0 ] && [ ! -s "$T/err" ] && ok "a green full clears the red of full" || bad "a green full: Stop exit $rc: ${out:0:300} $(head -c 300 "$T/err")"
echo bad >"$R/deep.txt"; gate_full; red=$rc
printf 'ok\nfixed\n' >"$R/deep.txt"; git -C "$R" commit -q -am fix; gate_fast; stop
[ "$red" -eq 2 ] && [[ "$out" == *"[gate] green (fast)"* ]] && [[ "$out" != *"still red"* ]] && [ "$rc" -eq 0 ] \
    && ok "a green fast on the next commit clears the red of full" || bad "the next commit: $red, Stop exit $rc: ${out:0:400}"
git -C "$R" reset -q --hard refs/remotes/origin/main
new_session cycle-1

# --- 3c. The command the Stop names, by the system the agent is on --------------------------------------------------------
commands="$(node --input-type=module -e 'const s = await import(process.argv[1]); for (const p of ["win32", "darwin"]) { const c = s.gateCommand(String.raw`C:\h\gate.mjs`, "fast", p); console.log(`${p}: ${c.run} | ${c.wide}`) }' "$(node -p 'require("url").pathToFileURL(process.argv[1]).href' "$STOP")")"
[[ "$commands" == *'win32: `$null | node "C:/h/gate.mjs" fast; "EXIT=$LASTEXITCODE"` in PowerShell (in Git Bash `node "C:/h/gate.mjs" fast </dev/null; echo "EXIT=$?"`) | put `$env:GATE_SCOPE = "all"; ` before it in PowerShell'* ]] \
    && ok "Windows: the Stop names a command for PowerShell and one for Git Bash" || bad "Windows command: $commands"
[[ "$commands" == *'darwin: `node "'*' </dev/null; echo "EXIT=$?"` | put `GATE_SCOPE=all` before `node`'* && "$commands" != *darwin*PowerShell* ]] \
    && ok "other systems: one command, for a POSIX shell" || bad "POSIX command: $commands"

# --- 4. The count of the blocks cannot be written: a file stands where its folder should be ------------------
rm -rf "$T/state/stop-blocks"; : >"$T/state/stop-blocks"
first_input="$stop_input"; again_input="$(printf '%s' "$stop_input" | sed 's/"stop_hook_active":false/"stop_hook_active":true/')"
echo bad >"$R/status.txt"; gate_fast; red=$rc
stop
if [ "$red" -eq 2 ] && [ "$rc" -eq 0 ] && [[ "$(cat "$T/out")" == *"the turn is not held"* ]]; then ok "no count: red does not hold the turn, the model hears that the gate is red"
else bad "no count: gate $red, Stop exit $rc, stdout: $(head -c 300 "$T/out"), stderr: $(head -c 300 "$T/err")"; fi
stop_input="$again_input"; stop
[ "$rc" -eq 0 ] && [ ! -s "$T/out" ] && [ ! -s "$T/err" ] && ok "no count: the Stop after that note says nothing, the turn ends" || bad "no count, again: exit $rc, stdout: $(head -c 300 "$T/out")"
# a note of a worktree not verified has the same limit
stop_input="$first_input"; rm -f "$T/state/"red-*; echo "no docker" >"$T/state/unverified-t-$(node --input-type=module -e 'const p = await import(process.argv[1]); console.log(p.worktreeTag(p.worktreeRoot(process.argv[2])))' "$(node -p 'require("url").pathToFileURL(process.argv[1]).href' "$HOOKS/gate-paths.mjs")" "$R")"
stop
[ "$rc" -eq 0 ] && [[ "$(cat "$T/out")" == *"no docker"* ]] && ok "no count: a worktree not verified is named once" || bad "no count, unverified: exit $rc, stdout: $(head -c 300 "$T/out")"
stop_input="$again_input"; stop
[ "$rc" -eq 0 ] && [ ! -s "$T/out" ] && ok "no count: and not on the Stop that note brought about" || bad "no count, unverified again: exit $rc, stdout: $(head -c 300 "$T/out")"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
