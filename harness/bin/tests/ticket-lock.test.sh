#!/usr/bin/env bash
# Tests of two harness/bin/ticket commands on one ticket file, and of a claim of a closed ticket: a command that finds the
# lock <ticket file>.lock held waits and then reads what the other wrote; eight Evidence lines written at one time are all
# there; the lock of a killed command holds nobody; show and -n do not wait; nothing is left next to the ticket; a claim of
# a done ticket is refused without --force.
# Run: bash harness/bin/tests/ticket-lock.test.sh; exit code 0 — everything passed.
# No gh, no profile registry: the tickets root is given with --root, HOME is temporary.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && { pwd -W 2>/dev/null || pwd; })"
BIN="${BIN_DIR:-$HARNESS/bin}"   # BIN_DIR — run the test against another copy of the tools
T="$(mktemp -d)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
export HOME="$T/home" USERPROFILE="$T/home" HARNESS_HOME="$T/hh"
E="$T/root/ep/issues"; F="$E/01-x.md"
mkdir -p "$HOME" "$HARNESS_HOME" "$E"
tk() { (cd "$T" && node "$BIN/ticket" "$@" --root "$T/root"); }
SHA=0123456789abcdef0123456789abcdef01234567
evidence() { tk evidence ep 01 "$1" test-run pass --ref "run $1 exit 0" --platform linux --sha "$SHA" >"$T/ev-$1" 2>&1; echo $? >"$T/rc-$1"; }
fresh() {
    printf '%s\n' '# 01' '' "Status: $1 2026-12-28T00:00Z" 'Branch: ep/01' '' '## Done when' '' >"$F"
    for i in 1 2 3 4 5 6 7 8; do echo "- [ ] item $i" >>"$F"; done
}
clean() { [ "$(ls -A "$E")" = 01-x.md ]; }

# --- another command holds the lock: it has read the file and writes its line only when it is told --------------------
# It is the real lock of lib/write-lock.cjs, held by a node of its own.
cat >"$T/holder.cjs" <<'JS'
const fs = require("fs")
const [lib, file, dir] = process.argv.slice(2)
const text = fs.readFileSync(file, "utf8")
require(lib).takeWriteLock(`${file}.lock`)
fs.writeFileSync(`${dir}/held`, "")
while (!fs.existsSync(`${dir}/go`)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
fs.writeFileSync(file, text.replace("Branch: ep/01", "PR: #7\nBranch: ep/01"))
JS
fresh claimed
node "$T/holder.cjs" "$HARNESS/lib/write-lock.cjs" "$F" "$T" & holder=$!
for _ in $(seq 1 200); do [ -e "$T/held" ] && break; sleep 0.05; done
out="$(tk show ep 01 2>&1)"; rc=$?
[ "$rc" = 0 ] && [[ "$out" == *"Status: claimed"* ]] && ok "the file held by another command: show reads it at once" || bad "show while held: exit $rc: $out"
out="$(tk done ep 01 -n 2>/dev/null)"; rc=$?
[ "$rc" = 0 ] && [[ "$out" == *"file not touched"* ]] && ok "the file held by another command: -n does not wait" || bad "-n while held: exit $rc: $out"
evidence 1 & second=$!
# Time for a command that takes no lock to end; one that does waits however long this is.
for _ in $(seq 1 40); do [ -e "$T/rc-1" ] && break; sleep 0.05; done
: >"$T/go"
wait "$holder"; wait "$second"
[ "$(cat "$T/rc-1")" = 0 ] && grep -qx 'PR: #7' "$F" && grep -q 'run 1 exit 0' "$F" \
    && ok "a command that waited for another reads what it wrote: both lines are in the ticket" || bad "two writers: exit $(cat "$T/rc-1"): $(cat "$T/ev-1"); $(tr '\n' '|' <"$F")"
clean && ok "no lock and no temporary file is left" || bad "left in the folder: $(ls -A "$E" | tr '\n' ' ')"

# --- eight commands at one time ----------------------------------------------------------------------------------------
fresh claimed
rm -f "$T"/rc-*
for i in 1 2 3 4 5 6 7 8; do evidence "$i" & done
wait
lost=""
for i in 1 2 3 4 5 6 7 8; do [ "$(cat "$T/rc-$i")" = 0 ] && grep -q "run $i exit 0" "$F" || lost="$lost $i:$(cat "$T/rc-$i")"; done
[ -z "$lost" ] && clean && ok "eight Evidence lines written at one time are all there" || bad "eight at one time, lost:$lost; folder: $(ls -A "$E" | tr '\n' ' ')"

# --- a command was killed with the lock in its hands: its process is gone ------------------------------------------------
fresh claimed
mkdir "$F.lock"; printf '%s-0123456789abcdef' "$(node -e 'process.stdout.write(String(process.pid))')" >"$F.lock/owner"
out="$(tk pr ep 01 '#9' 2>&1)"; rc=$?
[ "$rc" = 0 ] && grep -qx 'PR: #9' "$F" && clean && ok "the lock of a command that is gone is taken over" || bad "dead owner: exit $rc: $out; folder: $(ls -A "$E" | tr '\n' ' ')"

# --- a claim of a closed ticket ------------------------------------------------------------------------------------------
fresh done; before="$(cat "$F")"
for branch in fix/other ep/01; do
    out="$(tk claim ep 01 --branch "$branch" 2>&1)"; rc=$?
    [ "$rc" = 1 ] && [ "$(cat "$F")" = "$before" ] && [[ "$out" == *"the ticket is closed"*"--force"* ]] && ok "claim of a done ticket by $branch: exit 1, nothing written, --force named" \
        || bad "claim of done by $branch: exit $rc: $out"
done
tk claim ep 01 --branch fix/other --force >/dev/null 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^Status: claimed ' "$F" && grep -qx 'Branch: fix/other' "$F" && clean && ok "claim of a done ticket with --force: claimed" || bad "claim --force: exit $rc: $(tr '\n' '|' <"$F")"

echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
