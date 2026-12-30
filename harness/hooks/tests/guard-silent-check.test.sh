#!/usr/bin/env bash
# Tests of hooks/guard.mjs, section 3: bin/silent-check does not answer in time, fails or answers an unknown code,
# by a stand-in for it. The machine is guard-silent-world.sh.
# Run: bash harness/hooks/tests/guard-silent-check.test.sh; exit code 0 means everything passed.
set -u
. "$(cd "$(dirname "$0")" && pwd)/guard-silent-world.sh"

# --- the check does not answer in time, fails or answers an unknown code ---------------------------
# A stand-in for bin/silent-check (CLAUDE_SILENT_CHECK_BIN): each call appends a line to $STUB_LOG and takes
# the next step of $STUB_PLAN (the last step repeats): `sleep` — hangs until the guard stops it; `traces` —
# exit 1 with a finding; `profile` / `root` — exit 2 with the reason bin/silent-check gives when the profile or
# the tickets root is not read; `kill` — killed by a signal; `many` — exit 1 with 120 findings; `slow` — exit 0
# after 1 s; a number — that exit code, nothing printed.
# One try lasts $TRY_MS here. Where only timeouts happen, 0.5 s is enough: the stand-in that hangs sleeps far
# longer than any try, and each such try is waited out in full. Such a case checks only what the guard prints,
# never the stand-in's log, so its result does not depend on how fast the stand-in starts. Where a stand-in must answer inside a try, a try lasts 5 s, so a node start on a loaded machine never
# runs out of it; where a timeout comes first and the retry must answer, 3 s (each case waits out one try or
# two). The default try is checked once, at the end of the section.
STUB="$T/silent-check-stub.cjs"
cat >"$STUB" <<'EOF'
const fs = require("node:fs")
const log = process.env.STUB_LOG
const n = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0
fs.appendFileSync(log, `call ${Date.now()}\n`)
const plan = (process.env.STUB_PLAN || "0").split(",")
const step = plan[Math.min(n, plan.length - 1)]
if (step === "sleep") {
    // Also until the guard is gone: a guard that was killed stops nothing.
    const guard = process.ppid, end = Date.now() + 120000
    while (Date.now() < end) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
        try {
            process.kill(guard, 0)
        } catch {
            break
        }
    }
    process.exit(0)
}
if (step === "slow") {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
    process.exit(0)
}
if (step === "traces") {
    process.stdout.write('stdin:1: ticket number "Ticket 05"\n')
    process.exit(1)
}
if (step === "profile") {
    process.stderr.write("silent-check: profile not read (exit 1): profile.json: unexpected end of JSON input\n")
    process.exit(2)
}
if (step === "root") {
    process.stderr.write("silent-check: tickets root not read (exit 1): ticket: no tickets root\n")
    process.exit(2)
}
if (step === "kill") process.kill(process.pid, "SIGKILL")
if (step === "many") {
    for (let i = 1; i <= 120; i++) process.stdout.write(`stdin:${i}: marker "item ${i}"\n`)
    process.exit(1)
}
process.exit(Number(step))
EOF
TRY_MS=500
# The time in ms. Bash 5 has the clock built in (EPOCHREALTIME, in seconds with a dot under LANG=C.UTF-8); an
# older bash asks node, whose start (up to seconds on a loaded Windows runner) then counts in what is measured.
now_ms() {
    if [[ "${EPOCHREALTIME:-}" =~ ^([0-9]+)[.,]([0-9]{3}) ]]; then echo "${BASH_REMATCH[1]}${BASH_REMATCH[2]}"
    else node -e 'process.stdout.write(String(Date.now()))'; fi
}
# guard, with the time its answer began (now_ms) on a line before the answer: the moment the hook decided, before its
# node exits and before jq reads the answer. An answer of allow is empty, so its time is the hook's exit; `$(…)` then
# drops the newline after the time, and no line after it means allow.
guard_timed() {
    local out at
    out="$(jq -n --arg c "$2" --arg d "$1" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' | node "$GUARD" |
        { IFS= read -r -n 1 c; now_ms; echo; printf '%s' "$c"; cat; })"
    at="${out%%$'\n'*}"
    if [[ "$out" == *$'\n'* ]]; then out="${out#*$'\n'}"; else out=""; fi
    echo "$at"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
# When the stand-in was first called, in ms (the line `call <ms>` it writes), else $1.
first_call_ms() { local at; at="$(awk 'NR == 1 { print $2 }' "$STUB_LOG" 2>/dev/null)"; [[ "$at" =~ ^[0-9]+$ ]] && echo "$at" || echo "$1"; }
calls() { [ -f "$STUB_LOG" ] && grep -c . "$STUB_LOG" || echo 0; }
use_stub() { # <plan>
    export STUB_LOG="$T/stub-$RANDOM-$RANDOM.log" STUB_PLAN="$1" CLAUDE_SILENT_CHECK_BIN="$STUB" CLAUDE_SILENT_CHECK_TIMEOUT_MS="$TRY_MS"
}
no_stub() { unset STUB_LOG STUB_PLAN CLAUDE_SILENT_CHECK_BIN CLAUDE_SILENT_CHECK_TIMEOUT_MS; }
# stub <plan> <description> <allow|deny> <command> [substring of the reason] [calls wanted]
stub() {
    use_stub "$1"
    expect "$2" "$3" "$R" "$4" "${5:-}"
    if [ -n "${6:-}" ]; then
        local n; n="$(calls)"
        [ "$n" = "$6" ] && ok "$2: silent-check called $6 time(s)" || bad "$2: silent-check called $n time(s), want $6"
    fi
    no_stub
}
CLEAN='git commit -m "Fix the withdraw button state"'
# The tries are counted from the refusal, which names the length of each try, not from the stand-in's log: a
# stand-in that starts slower than a 0.5 s try is killed before it writes its log line.
stub sleep "timeout twice -> deny with the reason" deny "$CLEAN" 'did not finish'
TRY_S="$((TRY_MS / 1000)).$((TRY_MS % 1000 / 100)) s"
# The two tries share one budget of two tries (guard.mjs): the second gets what is left of it, a full try on a quiet
# machine, less when killing the first and starting the second took longer (0.4 s under the load of the whole suite;
# under 50 ms it prints as 0 s).
[[ "$got" == *"did not finish in $TRY_S and then 0."[0-5]" s,"* || "$got" == *"did not finish in $TRY_S and then 0 s,"* ]] && ok "timeout twice: the refusal names a try of $TRY_S, then the rest of the budget" \
    || bad "timeout twice: the refusal does not name a try of $TRY_S, then the rest of the budget: ${got:0:400}"
for want in '`git commit` was not run' 'Run the same command again' 'silent-check -C '; do
    [[ "$got" == *"$want"* ]] && ok "timeout twice: the refusal says: $want" || bad "timeout twice: no \"$want\" in: ${got:0:400}"
done
[[ "$got" != *"carries traces of the workflow"* ]] && ok "timeout twice: the refusal does not claim traces" || bad "timeout twice claims traces: ${got:0:300}"
TRY_MS=5000
# The budget is shared, not a try each: the first of two checks answers after 1 s and its node start, so the tries of
# the second add up to at most the 9 s left (9.1 s with the rounding of each to tenths), where a full try each would
# print 5 s and then 5 s. On a busy machine the first check takes longer and the second gets less, one try, or none
# ("in the time left"). The refusal is about the second check, `git commit`.
stub slow,sleep "two checks, the first takes 1 s -> the second gets what is left" deny "git -C $FR checkout -b fix/x && git commit -m 'Fix y'" '`git commit` was not run'
left_ok=0
if [[ "$got" == *"did not finish in the time left,"* ]]; then
    left_ok=1
elif [[ "$got" =~ did\ not\ finish\ in\ ([0-9]+)(\.([0-9]))?\ s(\ and\ then\ ([0-9]+)(\.([0-9]))?\ s)?, ]]; then
    tenths=$((BASH_REMATCH[1] * 10 + ${BASH_REMATCH[3]:-0} + ${BASH_REMATCH[5]:-0} * 10 + ${BASH_REMATCH[7]:-0}))
    [ "$tenths" -le 91 ] && left_ok=1
fi
[ "$left_ok" = 1 ] && ok "two checks, the first takes 1 s: the second gets only the rest of the budget" \
    || bad "two checks, the first takes 1 s: the tries of the second add up to more than the rest: ${got:0:400}"
stub profile "exit 2, the profile is not read -> allow, as before" allow "$CLEAN" '' 1
stub root "exit 2, the tickets root is not read -> deny with the error" deny "$CLEAN" 'tickets root not read'
stub 3 "an unknown exit code -> deny with the reason" deny "$CLEAN" 'exit 3'
stub 3 "a failure on a PR text: the refusal names gh pr create" deny 'gh pr create --title "Fix" --body "Keeps state"' '`gh pr create` was not run'
stub 1 "exit 1 with nothing found printed (a crash) -> deny as a failure, not as traces" deny "$CLEAN" 'failed (exit 1)'
# The stand-in exits without reading its stdin. A text larger than a pipe buffer cannot be written in full, so
# the write gets EPIPE every time, not only when the exit wins a race with a small write; the exit code is
# still the verdict.
node -e 'process.stdout.write("Fix the withdraw button state.\n".repeat(32768))' >"$T/big-msg.txt"
BIG="git commit -F $T/big-msg.txt"
stub 3 "a text the check does not read, unknown exit code -> deny with exit 3, not EPIPE" deny "$BIG" 'failed (exit 3)'
[[ "$got" != *EPIPE* && "$got" != *"(EOF"* ]] && ok "a text the check does not read: the refusal names neither EPIPE nor EOF" \
    || bad "a text the check does not read names the write error: ${got:0:300}"
stub 0 "a text the check does not read, exit 0 -> allow" allow "$BIG" '' 1
# The same write error as each platform reports it, on every platform: EPIPE on macOS and Linux, EOF on Windows
# (libuv's name for ERROR_BROKEN_PIPE). A preloaded script replaces spawnSync in the guard's process, for the
# silent-check call only, with a result of FAKE_SPAWN="<error code>:<exit code>|<signal>|null".
FAKE="$T/fake-spawn.cjs"
cat >"$FAKE" <<'EOF'
const cp = require("node:child_process")
const real = cp.spawnSync
cp.spawnSync = (cmd, args, opts) => {
    if (!Array.isArray(args) || args[0] !== process.env.CLAUDE_SILENT_CHECK_BIN) return real(cmd, args, opts)
    const [code, end] = process.env.FAKE_SPAWN.split(":")
    const status = /^\d+$/.test(end) ? Number(end) : null
    const signal = /^SIG/.test(end) ? end : null
    const error = Object.assign(new Error(`spawnSync ${cmd} ${code}`), { code, syscall: "spawnSync " + cmd })
    return { pid: 1, output: [null, "", ""], stdout: "", stderr: "", status, signal, error }
}
require("node:module").syncBuiltinESMExports()
EOF
fake() { # <error code>:<end> <description> <allow|deny> [substring of the reason]
    got="$(jq -n --arg c "$CLEAN" --arg d "$R" '{tool_name: "Bash", tool_input: {command: $c}, cwd: $d}' \
        | CLAUDE_SILENT_CHECK_BIN="$STUB" FAKE_SPAWN="$1" node --require "$FAKE" "$GUARD")"
    if [ -z "$got" ]; then got=allow; else got="deny: $(printf '%s' "$got" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
    if [[ "$got" == "$3"* ]] && { [ -z "${4:-}" ] || [[ "$got" == *"$4"* ]]; }; then ok "$2"
    else bad "$2: want $3${4:+ ($4)}, got: ${got:0:400}"; fi
}
fake EOF:0 "EOF (Windows) with exit 0 -> allow" allow
fake EOF:3 "EOF (Windows) with exit 3 -> deny with exit 3" deny 'failed (exit 3)'
fake EOF:SIGKILL "EOF (Windows) with a signal -> deny with the signal" deny 'signal SIGKILL'
fake EOF:null "EOF with no exit code and no signal -> deny with the error" deny 'failed (EOF: '
fake EPIPE:0 "EPIPE (macOS, Linux) with exit 0 -> allow" allow
fake EPIPE:null "EPIPE with no exit code and no signal -> deny with the error" deny 'failed (EPIPE: '
fake ENOENT:0 "another error with exit 0 -> deny with the error" deny 'failed (ENOENT: '
case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) stub kill "killed by a signal -> deny" deny "$CLEAN" 'was not run' ;; # no POSIX signals
    *)
        stub kill "killed by a signal -> deny with the signal" deny "$CLEAN" 'signal SIGKILL'
        stub kill "a text the check does not read, killed by a signal -> deny with the signal" deny "$BIG" 'signal SIGKILL'
        ;;
esac
stub 0 "exit 0 -> allow at once, one call" allow "$CLEAN" '' 1
stub many "120 findings -> the refusal shows 50 and counts the rest" deny "$CLEAN" '… 70 more lines'
[[ "$got" == *'"item 50"'* && "$got" != *'"item 51"'* ]] && ok "120 findings: lines after the 50th are left out" \
    || bad "120 findings: the cap does not hold: ${got: -300}"
export CLAUDE_SILENT_CHECK_BIN="$T/no-such-silent-check"
expect "silent-check does not exist -> deny with the reason" deny "$R" "$CLEAN" 'could not start'
unset CLAUDE_SILENT_CHECK_BIN

# gh api that only reads never asks the check: a stand-in that finds traces in anything would refuse it otherwise.
# A heredoc next to a read, and a field named body on a GET (gh sends it as a query parameter), are no text to publish.
stub traces "gh api POST …/replies asks the check" deny "${REPLY}'Done'" 'ticket number' 1
for c in $'gh api repos/o/r/pulls/7/comments >c.json && cat <<\'EOF\'\nnotes\nEOF' 'gh api /repos/o/r/pulls/7/comments --paginate --jq ".[].body"' \
         'gh api -X GET repos/o/r/issues/7/comments -f per_page=100 -f body=x' 'gh api --method DELETE repos/o/r/issues/comments/12' \
         'gh api -XGET repos/o/r/issues/7/comments -f body=x' 'gh api -iX GET repos/o/r/issues/7/comments -f body=x' \
         "gh api graphql -f query='query { repository(owner: \"o\", name: \"r\") { pullRequest(number: 7) { title } } }'"; do
    d="${c%%$'\n'*}"
    stub traces "gh api read: ${d:0:60}… -> allow, no check" allow "$c" '' 0
done

TRY_MS=3000
stub sleep,0 "timeout, then the retry answers 0 -> allow" allow "$CLEAN" '' 2
stub sleep,traces "timeout, then the retry finds traces -> deny with the traces" deny "$CLEAN" 'ticket number "Ticket 05"' 2
# Two checks in one command share the budget of two tries: the first check uses a try and its retry, the
# second gets only what is left of the budget, and no retry of its own.
use_stub sleep,0,sleep
# Counted from the stand-in's first start to the moment the hook's answer begins (guard_timed), not from before the
# hook to after it: the hook's own node start and exit and jq are not part of the budget. On a loaded Windows runner
# they took the 1.5 s to spare (FLAKY 4 times there, 2026-10-29). On the loaded PC the hook's exit and jq after the
# answer took up to 2.1 s, while the answer itself came 5.8-6.4 s after the first start (2026-10-30).
# The error this accepts: the hook's budget starts before it spawns the first stand-in (`deadline` in guard.mjs),
# and the stand-in writes its time only after its own node start, so that start drops out of what is measured too.
# A hook past its budget by less than one node start would pass. The fault this case is for, a second check with a
# try of its own, adds a whole try (3 s) and stays red. The limit is the same as before; a mutant in review was red
# by only 20-30 ms on the Mac, so a change here should be checked against one.
t0="$(now_ms)"; got="$(guard_timed "$R" 'git checkout -b fix/x && git commit -m "Fix y"')"
t1="${got%%$'\n'*}"; got="${got#*$'\n'}"
t0="$(first_call_ms "$t0")"; n="$(calls)"; no_stub
elapsed=$((t1 - t0))
[[ "$got" == deny*'`git commit` was not run'*"did not finish"* ]] && ok "two checks, one budget: the second check runs out of it -> deny" \
    || bad "two checks, one budget: ${got:0:300}"
[ "$n" = 3 ] && ok "two checks, one budget: silent-check called 3 times" || bad "two checks, one budget: silent-check called $n times, want 3"
[ "$elapsed" -lt $((2 * TRY_MS + TRY_MS / 2)) ] && ok "two checks, one budget: the hook ends within two tries ($elapsed ms)" \
    || bad "two checks, one budget: $elapsed ms, want less than $((2 * TRY_MS + TRY_MS / 2))"

# A Full project with attribution on: the real bin/silent-check behind a counting wrapper answers 0 at once —
# one call, no retry.
REAL_CHECK="$HARNESS/bin/silent-check"
command -v cygpath >/dev/null 2>&1 && REAL_CHECK="$(cygpath -m "$REAL_CHECK")"
cat >"$T/count-real.cjs" <<EOF
require("node:fs").appendFileSync(process.env.STUB_LOG, "call\n")
require("$REAL_CHECK")
EOF
export STUB_LOG="$T/count-real.log" CLAUDE_SILENT_CHECK_BIN="$T/count-real.cjs"
expect "full, attribution on: a commit with Ticket 05 -> allow through the real check" allow "$FR" 'git commit -m "Fix the button, Ticket 05"'
n="$(calls)"; [ "$n" = 1 ] && ok "full, attribution on: the real check is called once" || bad "full, attribution on: the real check called $n times"
unset STUB_LOG CLAUDE_SILENT_CHECK_BIN

# The default tries, both timing out: the whole hook ends within its own limit in hooks.json, otherwise Claude
# Code would stop the hook and run the command unchecked.
LIMIT_S="$(jq -r '.hooks.PreToolUse[] | .hooks[] | select(.command | test("guard\\.mjs")) | .timeout' "$HOOKS/hooks.json")"
export STUB_LOG="$T/limit.log" STUB_PLAN=sleep CLAUDE_SILENT_CHECK_BIN="$STUB"
t0="$(now_ms)"; got="$(guard "$R" "$CLEAN")"; t1="$(now_ms)"
unset STUB_LOG STUB_PLAN CLAUDE_SILENT_CHECK_BIN
elapsed=$((t1 - t0))
echo "     the hook with two default timeouts took $elapsed ms; its limit in hooks.json is ${LIMIT_S} s"
[[ "$got" == deny*"did not finish"* ]] && ok "default tries, both time out -> deny" || bad "default tries, both time out: ${got:0:300}"
[[ "$LIMIT_S" =~ ^[0-9]+$ ]] && [ "$elapsed" -lt $((LIMIT_S * 1000)) ] && ok "default tries, both time out: the hook ends within its limit" \
    || bad "default tries, both time out: $elapsed ms against a limit of '$LIMIT_S' s"

finish
