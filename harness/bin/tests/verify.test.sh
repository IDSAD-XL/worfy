#!/usr/bin/env bash
# Tests of harness/bin/verify: one answer about the gate check of the worktree as it is now.
#   - green and current after a green run (exit 0), from the worktree root, a subfolder and in one line;
#   - `worktree`: the root of the tree the answer is about (-C, else the current folder), whatever folder
#     verify runs in; null outside git;
#   - stale after an edit of an untracked or a tracked file and after a commit (exit 3), and green
#     again once the edit is undone;
#   - interrupted after a run killed by SIGKILL, whose start marker is newer than the green verdict
#     file still in place, and after a run stopped by SIGINT, which removed that file (exit 3);
#   - red (exit 2), unverified, none (nothing ran) and missing (no file, outside git) — exit 3;
#   - red after a red `full` and a green or an unverified `fast` on the same commit, until a green `full` or a commit;
#   - made-up state files: a start marker of another run from the same second, an older one, a
#     verdict without run and tree (an older gate), of another worktree or of another profile;
#   - verify writes nothing; usage errors exit 3.
# The gate runs here on fixture repositories with a stand-in package manager, in a temporary registry
# and state folder (the world of the gate verdict tests, hooks/tests/gate-verdict-world.sh): never on
# a real project.
# Run: bash harness/bin/tests/verify.test.sh; exit code 0 means everything passed.
# HARNESS_DIR runs the test on another copy of the Harness (for example, a copy with a mutant).
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
HARNESS="${HARNESS_DIR:-$(cd "$HERE/../.." && { pwd -W 2>/dev/null || pwd; })}"
HOOKS_DIR="$HARNESS/hooks"
. "$HERE/../../hooks/tests/gate-verdict-world.sh"
VERIFY="$HARNESS/bin/verify"

# v <folder> [args…]: runs verify --json -C <folder> [args…]; sets $vout (stdout) and $vrc.
v() { local dir="$1"; shift; vout="$(node "$VERIFY" --json -C "$dir" "$@" 2>/dev/null)"; vrc=$?; }
# answer <description> <exit code> <jq condition> [jq args…]: the last answer has that exit code,
# exactly the keys of the contract, and the condition holds.
answer() {
    local d="$1" want="$2" cond="$3"; shift 3
    if [ "$vrc" -eq "$want" ] && printf '%s\n' "$vout" | jq -e "$@" '
        (keys == ["at", "cached", "current", "head", "outcome", "profile", "reason", "run", "steps", "worktree"])
        and (.outcome | IN("green", "red", "unverified", "none", "interrupted", "stale", "missing"))
        and (.current | type == "boolean") and (.steps | type == "array") and (.cached | type == "array")
        and ('"$cond"')' >/dev/null 2>&1; then
        ok "$d"
    else
        bad "$d (exit $vrc, expected $want; answer: ${vout:0:500})"
    fi
}
gate() { out="$(cd "$1" && GATE_SCOPE=all node "$GATE" "${2:-fast}" </dev/null 2>&1)"; rc=$?; }
VR="$STATE/verdict-$(tag "$R").json"
SR="$STATE/started-$(tag "$R").json"
statesum() { (cd "$STATE" && find . -type f | sort && find . -type f -exec cat {} + 2>/dev/null) | cksum; }

# --- 1. missing: no run yet, a folder outside git --------------------------------------------------
v "$Q"
answer "no verdict file and no start marker -> missing, exit 3" 3 '.outcome == "missing" and .current == false and .run == null and .at == null and .profile == null and .worktree == $wt' --arg wt "$Q"
v "$T"
answer "a folder outside git -> missing, exit 3" 3 '.outcome == "missing" and .current == false and .worktree == null and (.reason | type == "string")'

# --- 2. green and current -------------------------------------------------------------------------
mode ok; touched
gate "$R"
[ "$rc" -eq 0 ] || bad "the green run before verify: rc=$rc, out: ${out:0:300}"
v "$R"
answer "a green run, then verify -> green, current, exit 0, the run and head of the verdict" 0 \
    '.outcome == "green" and .current == true and .run == $run and .head == $head and .profile == "fast" and .reason == null
     and (.steps | length == 1 and .[0].step == "t/.:check" and .[0].exit == 0)' \
    --arg run "$(jqr .run "$VR")" --arg head "$HEAD_R"
mkdir -p "$R/sub/deeper"
v "$R/sub/deeper"
answer "from a subfolder of the worktree -> the same green, current" 0 '.outcome == "green" and .current == true'
v "$R" --profile fast
answer "--profile fast, the verdict is of fast -> green, current" 0 '.outcome == "green" and .current == true'
v "$R" --profile full
answer "--profile full, the verdict is of fast -> stale, exit 3" 3 '.outcome == "stale" and .current == false and (.reason | contains("profile"))'
line="$(cd "$R" && node "$VERIFY" 2>&1)"; lrc=$?
if [ "$lrc" -eq 0 ] && [ "$(printf '%s\n' "$line" | wc -l | tr -d ' ')" = 1 ] && [[ "$line" == "[verify] green (fast): "* ]]; then ok "without --json: one line «[verify] green (fast): …», exit 0"
else bad "without --json: exit $lrc, out: $line"; fi
# The answer names its tree. R is green here, Q has no verdict: from the folder of one, -C <the other> answers about the
# other, and without -C a green, current answer about R is told from one about Q by `worktree` alone.
from() { local dir="$1"; shift; vout="$(cd "$dir" && node "$VERIFY" --json "$@" 2>/dev/null)"; vrc=$?; }   # from <folder> [args…]
from "$Q" -C "$R"
answer "in another tree, -C <R> -> the green of R, worktree R" 0 '.outcome == "green" and .current == true and .worktree == $wt' --arg wt "$R"
from "$R" -C "$Q"
answer "in R (green), -C <another tree> -> that tree's missing, its worktree" 3 '.outcome == "missing" and .worktree == $wt' --arg wt "$Q"
from "$R"
answer "in R without -C -> worktree R" 0 '.outcome == "green" and .worktree == $wt' --arg wt "$R"
from "$R" -C "$T"
answer "in R (green), -C <a folder outside git> -> missing, worktree null" 3 '.outcome == "missing" and .current == false and .worktree == null'
from "$R" -C "$T/no-such-folder"
answer "in R (green), -C <no such folder> -> missing, worktree null" 3 '.outcome == "missing" and .current == false and .worktree == null'
from "$Q" -C "$R/sub/deeper"
answer "-C <a subfolder of R> -> worktree is the root of R, not the subfolder" 0 '.outcome == "green" and .worktree == $wt' --arg wt "$R"
before="$(statesum)" status_before="$(git -C "$R" status --porcelain)"
v "$R"; v "$R" --profile full; (cd "$R" && node "$VERIFY" >/dev/null 2>&1)
if [ "$(statesum)" = "$before" ] && [ "$(git -C "$R" status --porcelain)" = "$status_before" ]; then ok "verify writes nothing: the state folder and the worktree are as they were"
else bad "verify changed the state folder or the worktree"; fi

# --- 3. stale: an edit, a commit; undone, green again ------------------------------------------------
cp "$R/n.txt" "$T/n.txt.saved"
echo "an edit" >>"$R/n.txt"
v "$R"
answer "an untracked file edited after the green run -> stale, exit 3" 3 '.outcome == "stale" and .current == false and (.reason | contains("changed"))'
cp "$T/n.txt.saved" "$R/n.txt"
v "$R"
answer "the edit undone -> green, current, exit 0 again" 0 '.outcome == "green" and .current == true'
echo '{ "name": "fixture", "scripts": { "check": "true" }, "edited": true }' >"$R/package.json"
v "$R"
answer "a tracked file edited after the green run -> stale, exit 3" 3 '.outcome == "stale"'
git -C "$R" checkout -q -- package.json
v "$R"
answer "the tracked file restored -> green, current" 0 '.outcome == "green" and .current == true'
echo new >"$R/new.txt"
v "$R"
answer "a new untracked file -> stale" 3 '.outcome == "stale"'
mv "$R/new.txt" "$T/new.txt"
git -C "$R" -c user.email=t@t -c user.name=t commit -q --allow-empty -m another
v "$R"
answer "a commit after the green run (HEAD moved) -> stale" 3 '.outcome == "stale"'
git -C "$R" reset -q --soft HEAD~1
v "$R"
answer "HEAD back where the run saw it -> green, current" 0 '.outcome == "green" and .current == true'
# An untracked entry the fingerprint cannot read as a file: a nested git repository that is not ignored
# (git lists it as `lib/`, and its files are not in the outer diff) or a file without read permission.
# Its content cannot be fingerprinted, so no verdict about such a worktree is current: an edit inside
# it must never leave a green, current answer.
mkdir -p "$R/lib"
git -C "$R/lib" init -q
echo one >"$R/lib/x.js"
gate "$R"
[ "$rc" -eq 0 ] || bad "the green run with a nested repository: rc=$rc, out: ${out:0:300}"
echo two >"$R/lib/x.js"
v "$R"
answer "a nested git repository edited after the green run -> not current, exit 3" 3 '.current == false and .outcome != "green"'
mv "$R/lib" "$T/lib.moved"
if [ "$WIN" -eq 0 ] && [ "$(id -u)" != 0 ]; then
    echo secret >"$R/locked.txt"
    chmod 000 "$R/locked.txt"
    gate "$R"
    [ "$rc" -eq 0 ] || bad "the green run with an unreadable file: rc=$rc, out: ${out:0:300}"
    v "$R"
    answer "an untracked file nobody can read -> not current, exit 3" 3 '.current == false and .outcome != "green"'
    chmod 600 "$R/locked.txt"
    mv "$R/locked.txt" "$T/locked.moved"
else echo "skip the unreadable file: no file mode on Windows, root reads everything"; fi
gate "$R"
v "$R"
answer "the entries moved out, a new run -> green, current again" 0 '.outcome == "green" and .current == true'
# An untracked symbolic link goes in by its target, as git records a link, and is never followed: a
# broken one does not keep the worktree from a current verdict, and a new target makes the verdict stale.
if [ "$WIN" -eq 0 ]; then
    ln -s no-such-target "$R/dangling"
    gate "$R"
    [ "$rc" -eq 0 ] || bad "the green run with a broken link: rc=$rc, out: ${out:0:300}"
    v "$R"
    answer "an untracked broken symbolic link -> green, current after a gate run" 0 '.outcome == "green" and .current == true'
    ln -sfn other-target "$R/dangling"
    v "$R"
    answer "the link given another target after the run -> not current, exit 3" 3 '.current == false and .outcome != "green"'
    mv "$R/dangling" "$T/dangling.moved"
    gate "$R"
else echo "skip the symbolic links: Git Bash makes copies, not links, by default"; fi

# --- 4. interrupted: a run that began after the green verdict and wrote none -------------------------
# The run is of profile full, so the cache of the fast green has no entry for it and the script runs;
# the content is the one of the green verdict, so only the start marker tells the two apart. The gate
# runs in a process group of its own (set -m), the script (wait0) writes its name to $T/started and
# waits; the signal goes to the group. Not on Windows: a .cmd file and node there take no such signal.
# killed <KILL | INT>: starts that run, waits for its script, sends the signal; sets $rc.
HANG_S=30
killed() {
    local pid end
    rm -f "$T/started"
    set -m
    (cd "$R" && export GATE_SCOPE=all && exec node "$GATE" full) </dev/null >"$T/killed.out" 2>&1 &
    pid=$!
    set +m
    end=$((SECONDS + HANG_S))
    until [ -s "$T/started" ] || ! kill -0 "$pid" 2>/dev/null || [ "$SECONDS" -ge "$end" ]; do sleep 0.05; done
    [ -s "$T/started" ] || bad "killed $1: the script of the run did not start within $HANG_S s ($(head -c 300 "$T/killed.out"))"
    kill -s "$1" -- "-$pid" 2>/dev/null
    wait "$pid"; rc=$?
}
if [ "$WIN" -eq 1 ]; then echo "skip the killed runs: Windows has no SIGKILL or SIGINT for a .cmd file"; else
    green_run="$(jqr .run "$VR")"
    mode wait0
    killed KILL
    v "$R"
    answer "a run killed by SIGKILL after its start marker -> interrupted, exit 3, the green verdict file still in place" 3 \
        '.outcome == "interrupted" and .current == false and .run == $old and (.reason | contains($new))' \
        --arg old "$green_run" --arg new "$(jqr .run "$SR")"
    if [ "$rc" -eq 137 ] && [ "$(jqr .outcome "$VR" 2>/dev/null)" = green ] && [ "$(jqr .run "$VR")" = "$green_run" ] && [ "$(jqr .run "$SR")" != "$green_run" ]; then
        ok "SIGKILL: the gate ended with 137, the old green file is in place, the start marker names the new run"
    else bad "SIGKILL: rc=$rc, verdict: $(head -c 200 "$VR" 2>/dev/null), marker: $(cat "$SR" 2>/dev/null)"; fi
    # A gate killed by SIGKILL cannot remove the temporary output file of its script (.run-…); a later
    # gate removes such files after a week (removeOld in gate.mjs). It is cleared here for finish.
    find "$STATE" -maxdepth 1 -type f -name '.run-*' -delete
    v "$R" --profile fast
    answer "the same, asked for the profile of the green verdict -> still interrupted" 3 '.outcome == "interrupted"'
    if [[ "$(cd "$R" && node "$VERIFY" 2>&1)" == "[verify] interrupted (fast): "* ]]; then ok "without --json: «[verify] interrupted (fast): …»"
    else bad "without --json after SIGKILL: $(cd "$R" && node "$VERIFY" 2>&1)"; fi
    mode ok
    gate "$R"
    v "$R"
    answer "a complete green run after the killed one -> green, current again" 0 '.outcome == "green" and .current == true'
    mode wait0
    killed INT
    v "$R"
    answer "a run stopped by SIGINT after its start marker -> interrupted, exit 3" 3 \
        '.outcome == "interrupted" and .current == false and .run == null and (.reason | contains($new))' --arg new "$(jqr .run "$SR")"
    if [ "$rc" -eq 130 ] && [ ! -e "$VR" ] && [ -s "$SR" ]; then ok "SIGINT: the gate ended with 130, removed the verdict file, left its start marker"
    else bad "SIGINT: rc=$rc, verdict file: $(head -c 200 "$VR" 2>/dev/null), marker: $(cat "$SR" 2>/dev/null)"; fi
    mode ok
    gate "$R"
fi

# --- 5. Made-up start markers and verdict files --------------------------------------------------------
mode ok; touched
gate "$R"
cp "$VR" "$T/verdict.saved"
cp "$SR" "$T/started.saved"
# A run that began in the same second as the verdict was written, and wrote none.
jq -c --arg at "$(jqr .at "$VR")" '{run: "1-0000000a", at: $at}' "$T/started.saved" >"$SR"
v "$R"
answer "a start marker of another run from the same second as the verdict -> interrupted" 3 '.outcome == "interrupted" and .current == false'
# A marker older than the verdict, of another run: no run began after it, but this verdict has no
# marker of its own either (as after gate.sh, or a marker that could not be written).
jq -c '{run: "1-0000000b", at: "2000-01-01T00:00:00Z"}' "$T/started.saved" >"$SR"
v "$R"
answer "an older start marker of another run -> green, not current, exit 3" 3 '.outcome == "green" and .current == false and (.reason | contains("start marker"))'
if [[ "$(cd "$R" && node "$VERIFY" 2>&1)" == "[verify] green, not current (fast): "* ]]; then ok "without --json: «[verify] green, not current (fast): …»"
else bad "without --json, green not current: $(cd "$R" && node "$VERIFY" 2>&1)"; fi
mv "$SR" "$T/started.moved"
v "$R"
answer "no start marker at all -> green, not current, exit 3" 3 '.outcome == "green" and .current == false'
cp "$T/started.saved" "$SR"
v "$R"
answer "the marker of the run back -> green, current" 0 '.outcome == "green" and .current == true'
# An older gate wrote neither run nor tree, nor a start marker.
jq -c 'del(.run, .tree)' "$T/verdict.saved" >"$VR"
mv "$SR" "$T/started.moved"
v "$R"
answer "a verdict file without run and tree, no start marker (an older gate) -> stale, exit 3" 3 '.outcome == "stale" and (.reason | contains("fingerprint"))'
cp "$T/started.saved" "$SR"
jq -c '.worktree = "/elsewhere"' "$T/verdict.saved" >"$VR"
v "$R"
answer "a verdict file of another worktree -> stale" 3 '.outcome == "stale" and (.reason | contains("/elsewhere")) and .worktree == $wt' --arg wt "$R"
jq -c '.tree = null' "$T/verdict.saved" >"$VR"
v "$R"
answer "a verdict file with tree null -> stale" 3 '.outcome == "stale"'
cp "$T/verdict.saved" "$VR"

# --- 6. red, unverified, none ----------------------------------------------------------------------
mode bad; touched
gate "$R"
v "$R"
answer "a red run -> red, current, exit 2" 2 '.outcome == "red" and .current == true and .reason == null and (.steps[0].exit != 0)'
mode envbad; touched
gate "$R"
v "$R"
answer "environment unavailable -> unverified, exit 3, the reason of the gate" 3 '.outcome == "unverified" and .current == true and (.reason | contains("command not found"))'
mode ok
# Q has no change against its origin/main: the gate says «nothing ran», which is not green.
out="$(cd "$Q" && node "$GATE" fast </dev/null 2>&1)"; rc=$?
[[ "$out" == *"[gate] nothing ran (fast)"* ]] || bad "the run of Q was expected to run nothing: rc=$rc, out: ${out:0:300}"
v "$Q"
answer "nothing ran -> none, exit 3" 3 '.outcome == "none" and .current == true and (.reason | type == "string")'

# A red `full` holds over what `fast` says on the same commit, as for the Stop hook and the app.
mode bad; touched
gate "$R" full
mode ok
gate "$R"
[ "$rc" -eq 0 ] && [ "$(jqr .outcome "$VR")" = green ] || bad "the green fast after the red full: rc=$rc, out: ${out:0:300}"
v "$R"
answer "a green fast after a red full of the same commit -> red, current, exit 2, the reason names the full" 2 \
    '.outcome == "red" and .current == true and .profile == "fast" and (.reason | contains("the profile full failed on this commit"))'
v "$R" --profile fast
answer "the same, asked for fast alone -> red" 2 '.outcome == "red"'
line="$(cd "$R" && node "$VERIFY" 2>&1)"; lrc=$?
if [ "$lrc" -eq 2 ] && [[ "$line" == "[verify] red (fast): "*"the profile full failed on this commit"* ]]; then ok "without --json: one line that says why it is red"
else bad "without --json, red of a full: exit $lrc, out: $line"; fi
mode envbad; touched
gate "$R"
v "$R"
answer "a fast that could not verify, after a red full -> red" 2 '.outcome == "red"'
mode ok; touched
gate "$R" full
v "$R"
answer "a green full clears it -> green, current" 0 '.outcome == "green" and .current == true and .reason == null'
mode bad; touched
gate "$R" full
git -C "$R" -c user.email=t@t -c user.name=t commit -q --allow-empty -m 'after the red'
mode ok
gate "$R"
v "$R"
answer "a green fast on the next commit -> green, current" 0 '.outcome == "green" and .current == true'

# --- 7. Usage ---------------------------------------------------------------------------------------
err="$(node "$VERIFY" --bogus 2>&1 >/dev/null)"; erc=$?
if [ "$erc" -eq 3 ] && [[ "$err" == "usage: verify "* ]]; then ok "an unknown option -> the usage on stderr, exit 3"; else bad "an unknown option: exit $erc, stderr: $err"; fi
err="$(node "$VERIFY" -C 2>&1 >/dev/null)"; erc=$?
if [ "$erc" -eq 3 ]; then ok "-C without a path -> exit 3"; else bad "-C without a path: exit $erc"; fi
help="$(node "$VERIFY" --help 2>&1)"; erc=$?
if [ "$erc" -eq 0 ] && [[ "$help" == "usage: verify "* ]]; then ok "--help -> the usage, exit 0"; else bad "--help: exit $erc, out: $help"; fi

finish
