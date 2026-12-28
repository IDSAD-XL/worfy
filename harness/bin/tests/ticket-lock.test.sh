#!/usr/bin/env bash
# Tests of two harness/bin/ticket commands on one ticket file (lib/ticket-lock.cjs), and of a claim of a closed ticket: a
# command that finds the lock held waits and then reads what the other wrote, also when one of them came by a symbolic link,
# and when an older copy of the Harness holds its lock <ticket file>.lock; eight Evidence lines written at one time are all
# there; the lock of a killed command holds nobody and is not where `git add` of the tickets takes it; show, -n and the
# matrix of `evidence` do not wait; migrate does not write over a line that came after it read the file; a Harness home that
# cannot be written does not stop a command, which still waits for a writer that holds its lock there; migrate names each file
# it could not lock and writes the others; a lock given back leaves no exit listener; nothing is left next to the ticket; a
# claim of a done ticket is refused without --force.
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

# --- another writer holds the lock: it has read the file and writes its line only when it is told --------------------
# holder <lock>: a node of its own with the lock in its hands. `ticket`: the lock of lib/ticket-lock.cjs, taken by the path
# $VIA; `beside`: the lock an older copy of the Harness takes, <ticket file>.lock.
cat >"$T/holder.cjs" <<'JS'
const fs = require("fs")
const [lib, kind, via, file, dir] = process.argv.slice(2)
const text = fs.readFileSync(file, "utf8")
if (kind === "beside") require(`${lib}/write-lock.cjs`).takeWriteLock(`${file}.lock`)
else require(`${lib}/ticket-lock.cjs`).takeTicketLock(via)
fs.writeFileSync(`${dir}/held`, "")
while (!fs.existsSync(`${dir}/go`)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
fs.writeFileSync(file, text.replace("Branch: ep/01", "PR: #7\nBranch: ep/01"))
JS
VIA="$F"
hold() {
    rm -f "$T/held" "$T/go" "$T"/rc-*
    node "$T/holder.cjs" "$HARNESS/lib" "$1" "$VIA" "$F" "$T" & holder=$!
    for _ in $(seq 1 200); do [ -e "$T/held" ] && break; sleep 0.05; done
}
# Time for a command that takes no lock to end; one that does waits however long this is.
settle() { for _ in $(seq 1 40); do [ -e "$1" ] && break; sleep 0.05; done; }
# A folder link of a tickets root, as the fix queue has links of files: on Windows a link of a file needs a right.
mkdir -p "$T/link/ep"
node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$E" "$T/link/ep/issues"
for kind in ticket link beside; do
    fresh claimed
    VIA="$F"; [ "$kind" = link ] && VIA="$T/link/ep/issues/01-x.md"
    hold "$kind"
    if [ "$kind" != beside ]; then clean && ok "$kind: a held lock is not in the tickets folder" || bad "$kind: in the tickets folder: $(ls -A "$E" | tr '\n' ' ')"; fi
    out="$(tk show ep 01 2>&1)"; rc=$?
    [ "$rc" = 0 ] && [[ "$out" == *"Status: claimed"* ]] && ok "$kind: show reads the held file at once" || bad "$kind: show while held: exit $rc: $out"
    out="$(tk done ep 01 -n 2>/dev/null)"; rc=$?
    [ "$rc" = 0 ] && [[ "$out" == *"file not touched"* ]] && ok "$kind: -n does not wait" || bad "$kind: -n while held: exit $rc: $out"
    out="$(tk evidence ep 01 2>&1)"; rc=$?
    [ "$rc" = 0 ] && [[ "$out" == *"0 of 8 verified"* ]] && ok "$kind: evidence without a line to write does not wait" || bad "$kind: the matrix while held: exit $rc: $out"
    evidence 1 & second=$!
    settle "$T/rc-1"
    : >"$T/go"
    wait "$holder"; wait "$second"
    [ "$(cat "$T/rc-1")" = 0 ] && grep -qx 'PR: #7' "$F" && grep -q 'run 1 exit 0' "$F" \
        && ok "$kind: a command that waited for another writer reads what it wrote: both lines are in the ticket" || bad "$kind: two writers: exit $(cat "$T/rc-1"): $(cat "$T/ev-1"); $(tr '\n' '|' <"$F")"
    clean && ok "$kind: no lock and no temporary file is left" || bad "$kind: left in the folder: $(ls -A "$E" | tr '\n' ' ')"
done
VIA="$F"

# --- migrate read the file, then another writer added a line -----------------------------------------------------------
fresh claimed; awk '{ sub(/^Status: claimed .*/, "**Status:** claimed"); print }' "$F" >"$T/old" && cp "$T/old" "$F"
hold ticket
{ tk migrate --epic ep >"$T/mig" 2>&1; echo $? >"$T/rc-mig"; } & second=$!
settle "$T/rc-mig"
: >"$T/go"
wait "$holder"; wait "$second"
[ "$(cat "$T/rc-mig")" = 1 ] && grep -q "changed since migrate read it" "$T/mig" && grep -qx 'PR: #7' "$F" && ok "migrate does not write over a line that came after it read the file" \
    || bad "migrate and another writer: exit $(cat "$T/rc-mig"): $(tail -n 3 "$T/mig"); $(tr '\n' '|' <"$F")"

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
[ "$rc" = 0 ] && grep -qx 'PR: #9' "$F" && clean && ok "the lock an older copy left next to the ticket is taken over and gone" || bad "dead owner: exit $rc: $out; folder: $(ls -A "$E" | tr '\n' ' ')"
# Killed as Ctrl+C ends a command: with no chance to give the lock back.
fresh claimed
git -C "$T/root" init -q && git -C "$T/root" add ep && hold ticket && kill -9 "$holder"; wait "$holder" 2>/dev/null
[ "$(git -C "$T/root" add -A . && git -C "$T/root" ls-files)" = ep/issues/01-x.md ] && ok "a killed command leaves no lock for git add in the tickets folder" || bad "git add took: $(git -C "$T/root" ls-files | tr '\n' ' ')"
[ -n "$(ls "$HARNESS_HOME/ticket-locks" 2>/dev/null)" ] && ok "the killed command's lock lies in the Harness home" || bad "no lock of the killed command in $HARNESS_HOME"
out="$(tk pr ep 01 '#9' 2>&1)"; rc=$?
[ "$rc" = 0 ] && grep -qx 'PR: #9' "$F" && [ -z "$(ls -A "$HARNESS_HOME/ticket-locks")" ] && ok "the lock of a killed command is taken over and gone" || bad "killed owner: exit $rc: $out; $(ls -A "$HARNESS_HOME/ticket-locks")"

# --- the Harness home cannot be written: the lock is taken next to the ticket -------------------------------------------
fresh claimed; : >"$T/file"
out="$(HARNESS_HOME="$T/file/hh" tk pr ep 01 '#9' 2>&1)"; rc=$?
[ "$rc" = 0 ] && grep -qx 'PR: #9' "$F" && clean && ok "a Harness home that cannot be written: the command writes, nothing is left" || bad "home not writable: exit $rc: $out; folder: $(ls -A "$E" | tr '\n' ' ')"
hold beside
{ HARNESS_HOME="$T/file/hh" tk evidence ep 01 1 test-run pass --ref "run 1 exit 0" --platform linux --sha "$SHA" >"$T/ev-1" 2>&1; echo $? >"$T/rc-1"; } & second=$!
settle "$T/rc-1"
: >"$T/go"
wait "$holder"; wait "$second"
[ "$(cat "$T/rc-1")" = 0 ] && grep -qx 'PR: #7' "$F" && grep -q 'run 1 exit 0' "$F" && ok "a Harness home that cannot be written: the lock next to the ticket is waited for" || bad "home not writable, two writers: $(cat "$T/ev-1"); $(tr '\n' '|' <"$F")"

# --- the locks in the Harness home can be read, not written: a lock another writer holds there counts --------------------
# A preload that refuses to make what NO_WRITE matches: rights of a folder stop neither root nor a user of Windows.
cat >"$T/refuse.cjs" <<'JS'
const fs = require("fs")
const no = new RegExp(process.env.NO_WRITE)
for (const name of ["mkdirSync", "writeFileSync"]) {
    const real = fs[name]
    fs[name] = (file, ...rest) => {
        if (no.test(String(file))) throw Object.assign(new Error(`EPERM: operation not permitted, ${file}`), { code: "EPERM" })
        return real(file, ...rest)
    }
}
JS
fresh claimed; hold ticket
{ NO_WRITE=ticket-locks NODE_OPTIONS="--require=$T/refuse.cjs" evidence 1; } & second=$!
settle "$T/rc-1"
: >"$T/go"
wait "$holder"; wait "$second"
[ "$(cat "$T/rc-1")" = 0 ] && grep -qx 'PR: #7' "$F" && grep -q 'run 1 exit 0' "$F" && clean \
    && ok "locks that can only be read: the writer that holds one there is waited for, both lines are in the ticket" || bad "read-only locks, two writers: exit $(cat "$T/rc-1"): $(cat "$T/ev-1"); $(tr '\n' '|' <"$F")"
fresh claimed; hold ticket; kill -9 "$holder"; wait "$holder" 2>/dev/null
[ -n "$(ls -A "$HARNESS_HOME/ticket-locks")" ] || bad "read-only locks: the killed holder left no lock"
NO_WRITE=ticket-locks NODE_OPTIONS="--require=$T/refuse.cjs" evidence 1
[ "$(cat "$T/rc-1")" = 0 ] && grep -q 'run 1 exit 0' "$F" && clean && ok "locks that can only be read: the lock of a killed command there holds nobody" || bad "read-only locks, dead owner: exit $(cat "$T/rc-1"): $(cat "$T/ev-1")"
tk pr ep 01 '#9' >/dev/null 2>&1

# The other writer comes between the look at its lock and the lock next to the ticket: it sees the second one and waits, so
# this writer has to give that back. Here it takes its lock at that very moment, and ends when it sees the other gone.
cat >"$T/between.cjs" <<'JS'
const fs = require("fs"), path = require("path")
const [lib, file] = process.argv.slice(2)
const { takeTicketLock } = require(`${lib}/ticket-lock.cjs`)
const { mkdirSync, rmSync } = fs
const seen = []
takeTicketLock(file).release()                       // the folder of the locks is there
fs.mkdirSync = (dir, ...rest) => { if (path.basename(path.dirname(String(dir))) === "ticket-locks") seen.push(path.basename(String(dir))); return mkdirSync(dir, ...rest) }
takeTicketLock(file).release()
const own = path.join(process.env.HARNESS_HOME, "ticket-locks", seen[0])
const beside = `${fs.realpathSync.native(file)}.lock`
let made = 0
fs.mkdirSync = (dir, ...rest) => {
    if (String(dir).includes("ticket-locks")) throw Object.assign(new Error("EPERM"), { code: "EPERM" })
    mkdirSync(dir, ...rest)
    if (dir === beside && ++made === 1) { mkdirSync(own); fs.writeFileSync(path.join(own, "owner"), `${process.pid}-other`) }
}
fs.rmSync = (dir, ...rest) => { rmSync(dir, ...rest); if (dir === beside) rmSync(own, { recursive: true, force: true }) }
const lock = takeTicketLock(file, { waitMs: 10_000 })
console.log(`taken ${made} times, ${lock ? "held" : "not held"}, the other's lock ${fs.existsSync(own) ? "is still there" : "gone"}`)
lock?.release()
fs.rmSync(own, { recursive: true, force: true })
JS
out="$(node "$T/between.cjs" "$HARNESS/lib" "$F" 2>&1)"
[ "$out" = "taken 2 times, held, the other's lock gone" ] && clean && ok "locks that can only be read: a writer that came in between goes first" || bad "came in between: $out"

# --- migrate cannot lock one of two files: it writes the other and names this one -----------------------------------------
fresh claimed; awk '{ sub(/^Status: claimed .*/, "**Status:** claimed"); print }' "$F" >"$T/old" && cp "$T/old" "$F" && cp "$T/old" "$E/02-y.md"
out="$(NO_WRITE='ticket-locks|02-y[.]md[.]lock' NODE_OPTIONS="--require=$T/refuse.cjs" tk migrate --epic ep 2>&1)"; rc=$?
[ "$rc" = 1 ] && grep -q '^Status: claimed' "$F" && cmp -s "$T/old" "$E/02-y.md" && [[ "$out" == *"1 of 2 files not written"*"02-y.md: cannot take the lock"* && "$out" != *"nothing written"* ]] \
    && ok "migrate: a file that cannot be locked is named, the other is written" || bad "migrate, one lock refused: exit $rc: $(printf '%s' "$out" | tail -n 4)"
rm -f "$E/02-y.md"

# --- a long process takes many locks: it keeps no exit listener of one it gave back ----------------------------------------
out="$(node -e '
const { takeTicketLock } = require(`${process.argv[1]}/ticket-lock.cjs`)
const before = process.listenerCount("exit")
const lock = takeTicketLock(process.argv[2])
const held = process.listenerCount("exit") - before
lock.release()
for (let i = 0; i < 3; i++) takeTicketLock(process.argv[2]).release()
console.log(`held ${held}, given back ${process.listenerCount("exit") - before}`)' "$HARNESS/lib" "$F" 2>&1)"
[ "$out" = "held 1, given back 0" ] && ok "a lock given back takes its exit listener with it" || bad "exit listeners: $out"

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
