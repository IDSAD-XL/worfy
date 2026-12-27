#!/usr/bin/env bash
# Tests of `harness/bin/profile-set --move` beyond the plain move (profile-set-move.test.sh has that): where the
# Workflow folder may not be (reached through a link into the repository, made inside another repository),
# the refusals of a detached HEAD and of a file already at the new place, the folder of a spec template outside
# tickets.root, a file the receiving side's .gitignore ignores (moved with `git add -f` and named), git run with
# the caller's config (GIT_CONFIG_GLOBAL kept, so a rollback writes the bytes the caller's git expects), and a
# move killed at each step: the marker it leaves (the Product Session folder docs/product, at another path in the
# Workflow folder, among its files), `--read` printing interrupted, the next move rolling it back
# (or closing it when the profile was written), around whatever a person wrote or committed since, or a refusal that
# names what stands in the way and keeps the marker, system
# files (.DS_Store, Thumbs.db) left on either side, which stop nothing, and a side that takes no change (a locked
# index, a folder without the right to write), where a refused move leaves no copy.
# Run: bash harness/bin/tests/profile-set-move-recover.test.sh; exit code 0 — everything passed.
#
# Everything runs in a temporary HOME and HARNESS_HOME; gh is always a node stand-in ($PROFILE_SET_GH) that
# prints an empty list, with no credential. The real ~/.claude and ~/.claude/worfy-harness are compared
# before and after (real-home.sh).
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
SET="$BIN/profile-set"
PROFILE="$BIN/profile"
pass=0
fail=0
. "$(dirname "$0")/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME")"

ok() {
    pass=$((pass + 1))
    echo "ok   $1"
}
# bad <name> [<more>]: a failed check; <more> is what this check knows beyond the two parts every FAIL line has.
bad() {
    fail=$((fail + 1))
    # On the FAIL line itself: a runner of these tests prints only the FAIL lines and the last 20 lines.
    local status="" said=""
    [ -n "${R:-}" ] && [ -d "$R" ] && status="$(git -C "$R" status --porcelain --untracked-files=all 2>&1 | head -5 | tr '\n' ' ')"
    [ -s "${T:-}/err" ] && said="$(head -c 300 "$T/err" | tr '\n' ' ')"
    echo "FAIL $1${2:+ [$2]} [status: ${status}] [stderr: ${said}]"
    return 0
}
check() {
    local name="$1"
    shift
    if "$@"; then ok "$name"; else bad "$name"; fi
}

T="$(mktemp -d)"
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
H="$T/home"
HH="$T/hh"
R="$T/r/demo"
mkdir -p "$H" "$HH/gate" "$HH/projects/demo" "$R" "$T/ghcfg"

g() { git -c user.name=t -c user.email=t@t -c init.defaultBranch=main "$@"; }

# A Full mode project: tickets, a spec template outside tickets.root, the state file, ADRs with a picture.
g -C "$R" init -q
mkdir -p "$R/.scratch/epic-a/issues" "$R/plans/epic-a" "$R/docs/adr" "$R/docs/product" "$R/src"
printf '# 01 — one\n\nStatus: open\n' >"$R/.scratch/epic-a/issues/01-one.md"
printf '# spec\n' >"$R/plans/epic-a/spec.md"
printf '# state\nline two\n' >"$R/HANDOFF.md"
printf '# 0001 — a decision\n' >"$R/docs/adr/0001-a.md"
printf 'not really a png\n' >"$R/docs/adr/d.png"
# The Product Session folder: docs/product in the repository, product in the Workflow folder.
printf '# map\n' >"$R/docs/product/map.md"
# A file whose bytes on disk are not what git stores (eol=crlf: CRLF on disk, LF in the blob), and a symlink: a copy
# of each holds the bytes of the original, which git's view of the copy (hash-object) does not match.
printf 'docs/adr/crlf.md text eol=crlf\n' >"$R/.gitattributes"
printf '# crlf\r\nline two\r\n' >"$R/docs/adr/crlf.md"
ln -s 0001-a.md "$R/docs/adr/link.md"
printf 'code\n' >"$R/src/a.txt"
g -C "$R" add -A
g -C "$R" commit -q -m init
g -C "$R" config user.name t
g -C "$R" config user.email t@t

cat >"$HH/gate/config.json" <<EOF
{"repos":[{"key":"demo","match":"$R","profile":"demo"}]}
EOF
cat >"$HH/projects/demo/profile.json" <<'EOF'
{
  "schema": 2,
  "name": "demo",
  "mode": "full",
  "tickets": { "root": ".scratch", "path": ".scratch/<epic>/issues/NN-*.md", "spec": "plans/<epic>/spec.md", "branch": "<epic>/<NN>" },
  "workflow": { "folder": null },
  "docs": { "adr_dir": "docs/adr", "handoff": { "path": "HANDOFF.md" } }
}
EOF
printf '/*\n!/.gitignore\n!/projects/\n/projects/*/workflow/\n!/gate/\n/gate/*\n!/gate/config.json\n' >"$HH/.gitignore"
g -C "$HH" init -q
g -C "$HH" add -A
g -C "$HH" commit -q -m init
PJ="$HH/projects/demo/profile.json"
WF="$HH/projects/demo/workflow"
MARKER="$HH/projects/demo/.move-in-progress.json"

GH="$T/gh-stand-in.mjs"
# It refuses to answer under a GIT_DIR: gh runs git, and an inherited GIT_DIR points it at another repository.
# With GH_SLEEP_MS it answers that much later, as a slow network would.
printf 'if (process.env.GIT_DIR) { process.stderr.write("GIT_DIR is set\\n"); process.exit(1) }\nif (process.env.GH_SLEEP_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.GH_SLEEP_MS))\nprocess.stdout.write("[]")\n' >"$GH"
run() {
    env -u CLAUDE_GATE_CONFIG -u CLAUDE_PROFILES_DIR -u EVAL_HARNESS_HOME -u GITHUB_TOKEN -u GH_ENTERPRISE_TOKEN -u GITHUB_ENTERPRISE_TOKEN \
        HOME="$H" USERPROFILE="$H" HARNESS_HOME="$HH" PROFILE_SET_GH="$GH" GH_TOKEN=invalid GH_CONFIG_DIR="$T/ghcfg" "$@"
}
json_get() { node -e 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"))[process.argv[1]]; process.stdout.write(v===undefined?"undefined":v===null?"null":typeof v==="string"?v:JSON.stringify(v))' "$1"; }
fp() { run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get fingerprint; }
clean() { for d; do [ -z "$(git -C "$d" status --porcelain --untracked-files=all)" ] || return 1; done; }
present() { for f; do [ -e "$f" ] || return 1; done; }
absent() { for f; do [ ! -e "$f" ] || return 1; done; }
count() { git -C "$1" rev-list --count HEAD; }
# mode_is <name> <full|silent> [command…]: bin/profile answers that mode, and the command, when given, succeeds.
# The FAIL line says what bin/profile answered, its exit code (128+N: ended by the signal N, of which bash says
# nothing in a command substitution) and its stderr; [stderr: …] there is of the command before.
mode_is() {
    local name="$1" want="$2" got code rest=0 more
    shift 2
    got="$(run "$PROFILE" -C "$R" --field mode 2>"$T/mode-err")"
    code=$?
    if [ $# -gt 0 ]; then "$@" || rest=$?; fi
    if [ "$got" = "$want" ] && [ "$rest" -eq 0 ]; then
        ok "$name"
        return 0
    fi
    more="profile answered '$(printf '%s' "$got" | head -c 100 | tr '\n' ' ')', exit $code, stderr '$(head -c 300 "$T/mode-err" | tr '\n' ' ')'"
    [ $# -gt 0 ] && more="$more; $1: exit $rest"
    bad "$name" "$more"
}
# back_to_full <label>: the project moved back to Full mode, so the next case starts as the first did.
back_to_full() {
    run "$SET" -C "$R" --expect "$(fp)" --move full >/dev/null 2>"$T/err"
    mode_is "$1: moved back to Full mode" full
}

# --- refusals of the Workflow folder's place ---------------------------------------------------------------
check "no move under way: --read has no interrupted" [ "$(run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get interrupted)" = undefined ]
FP="$(fp)"
repo_head="$(git -C "$R" rev-parse HEAD)"

# A link (a junction on Windows, which needs no rights) to the repository: the folder under it is inside it.
node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$R" "$T/link"
run "$SET" -C "$R" --expect "$FP" --move silent --folder "$T/link/wf" >"$T/out" 2>"$T/err"
check "a folder reached through a link into the repository: exit 1" [ $? -eq 1 ]
check "through a link: the reason" grep -q "outside the project's repository" "$T/err"
check "through a link: nothing made in the repository" absent "$R/wf"
check "through a link: the repository clean" clean "$R"

mkdir -p "$T/other"
g -C "$T/other" init -q
g -C "$T/other" commit -q --allow-empty -m init
run "$SET" -C "$R" --expect "$FP" --move silent --folder "$T/other/sub/wf" >/dev/null 2>"$T/err"
check "a missing folder inside another repository: exit 1" [ $? -eq 1 ]
check "inside another repository: the reason names it" grep -q "would be made inside the git repository" "$T/err"
check "inside another repository: nothing made" absent "$T/other/sub"
mkdir -p "$T/other/empty"
run "$SET" -C "$R" --expect "$FP" --move silent --folder "$T/other/empty" >/dev/null 2>"$T/err"
check "an empty folder inside another repository: exit 1" [ $? -eq 1 ]
check "an empty folder inside another repository: no git init there" absent "$T/other/empty/.git"

g -C "$R" checkout -q --detach
run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
check "a detached HEAD in the repository: exit 1" [ $? -eq 1 ]
check "a detached HEAD: the reason" grep -q "detached HEAD" "$T/err"
g -C "$R" checkout -q main
check "a detached HEAD: no Workflow folder made" absent "$WF"

g -C "$R" config status.showUntrackedFiles no
printf 'new\n' >"$R/src/untracked.txt"
run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
check "an untracked file hidden by status.showUntrackedFiles=no: exit 1" [ $? -eq 1 ]
check "an untracked file hidden by the config: the reason" grep -q "the repository has uncommitted changes" "$T/err"
rm -f "$R/src/untracked.txt"
g -C "$R" config --unset status.showUntrackedFiles

mkdir -p "$T/pre"
g -C "$T/pre" init -q
printf 'theirs\n' >"$T/pre/HANDOFF.md"
g -C "$T/pre" add -A
g -C "$T/pre" commit -q -m init
run "$SET" -C "$R" --expect "$FP" --move silent --folder "$T/pre" >/dev/null 2>"$T/err"
check "a file already at the new place: exit 1" [ $? -eq 1 ]
check "already at the new place: the reason names it" grep -q "HANDOFF.md is already in the Workflow folder" "$T/err"
check "already at the new place: their file untouched" [ "$(cat "$T/pre/HANDOFF.md")" = theirs ]
# The Product Session folder already at its place in the Workflow folder, product/ (not docs/product).
mkdir -p "$T/pre2/product"
g -C "$T/pre2" init -q
printf 'theirs\n' >"$T/pre2/product/map.md"
g -C "$T/pre2" add -A
g -C "$T/pre2" commit -q -m init
run "$SET" -C "$R" --expect "$FP" --move silent --folder "$T/pre2" >/dev/null 2>"$T/err"
check "product/ already in the Workflow folder: exit 1" [ $? -eq 1 ]
check "product/ already in the Workflow folder: the reason names it" grep -q "product is already in the Workflow folder" "$T/err"
check "product/ already in the Workflow folder: their file untouched" [ "$(cat "$T/pre2/product/map.md")" = theirs ]
check "the refusals: no commit in the repository" [ "$(git -C "$R" rev-parse HEAD)" = "$repo_head" ]
mode_is "the refusals: still Full mode" full

# --- a GIT_DIR inherited from a surrounding git hook --------------------------------------------------------------
g -C "$R" remote add origin https://example.invalid/demo.git
# (Its own repository's: one of another repository already stops bin/profile from finding the project.)
GIT_DIR="$R/.git" PROFILE_SET_MOVE_FAIL_AT=copy run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
check "an inherited GIT_DIR: gh asked without it, the move went on to its failure at copy" grep -q "failed at copy" "$T/err"
mode_is "an inherited GIT_DIR: the repository clean, still Full mode" full clean "$R"

# --- the lock of a long move stays fresh ---------------------------------------------------------------------------
# A move blocked longer than the lock's stale limit (gh slow to answer): another writer meanwhile finds the lock
# live (exit 6), not stale. With a 2 s limit, the keeper touches the owner file every 0.5 s.
title_fp="$(run "$SET" -C "$R" --field title --read | json_get fingerprint)"
PROFILE_SET_LOCK_STALE_MS=2000 GH_SLEEP_MS=7000 PROFILE_SET_MOVE_FAIL_AT=copy run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err-slow" &
slow=$!
sleep 4
PROFILE_SET_LOCK_STALE_MS=2000 PROFILE_SET_LOCK_WAIT_MS=500 run "$SET" -C "$R" --field title --expect "$title_fp" --set '{"title":"Other"}' >/dev/null 2>"$T/err"
check "a long move: another writer finds its lock live (exit 6)" [ $? -eq 6 ]
wait "$slow"
check "a long move: it went on to its failure at copy" grep -q "failed at copy" "$T/err-slow"
check "a long move: no keeper left on the lock" absent "$HH/projects/demo/.profile-set.lock"

# --- git with the caller's config ----------------------------------------------------------------------------
# HOME's config asks for CRLF, GIT_CONFIG_GLOBAL (the caller's) does not: a rollback must write what the caller's
# git reads as unchanged. Dropping GIT_CONFIG_* made git read another config than the caller's (Windows CI).
printf '[core]\n\tautocrlf = true\n' >"$H/.gitconfig"
: >"$T/plain.gitconfig"
GIT_CONFIG_GLOBAL="$T/plain.gitconfig" PROFILE_SET_MOVE_FAIL_AT=profile run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
check "the caller's git config: the failed move exits 1" [ $? -eq 1 ]
check "the caller's git config: the restored state file has no CR" bash -c "! grep -q \$'\\r' '$R/HANDOFF.md'"
check "the caller's git config: the repository clean to the caller" env GIT_CONFIG_GLOBAL="$T/plain.gitconfig" bash -c "[ -z \"\$(git -C '$R' status --porcelain --untracked-files=all)\" ]"
rm -f "$H/.gitconfig"

# --- a move killed at each step, rolled back by the next one --------------------------------------------------
for at in copy to-commit from-commit profile; do
    FP="$(fp)"
    # The first kill is in a Workflow folder the move makes; the later ones in the one the moves back left.
    wf_before=0
    [ -d "$WF/.git" ] && wf_before="$(count "$WF")"
    PROFILE_SET_MOVE_KILL_AT="$at" run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
    check "killed at $at: exit 137" [ $? -eq 137 ]
    check "killed at $at: the marker left" present "$MARKER"
    mode_is "killed at $at: still Full mode" full
    check "killed at $at: --read prints interrupted" [ "$(run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get interrupted)" = true ]
    check "killed at $at: no lock left" absent "$HH/projects/demo/.profile-set.lock"
    out="$(run "$SET" -C "$R" --expect "$FP" --move silent 2>"$T/err")"
    check "killed at $at: the next move exits 0" [ $? -eq 0 ]
    check "killed at $at: the next move rolled it back first" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
    mode_is "killed at $at: Silent mode now" silent
    check "killed at $at: the marker gone" absent "$MARKER"
    check "killed at $at: the files in the Workflow folder, once" present "$WF/HANDOFF.md" "$WF/plans/epic-a/spec.md" "$WF/.scratch/epic-a/issues/01-one.md"
    check "killed at $at: one commit more in the Workflow folder" [ "$(count "$WF")" -eq $((wf_before + 1)) ]
    check "killed at $at: none left in the repository" absent "$R/HANDOFF.md" "$R/plans" "$R/.scratch"
    check "killed at $at: the Product Session folder at <Workflow folder>/product, once" present "$WF/product/map.md"
    check "killed at $at: no docs/product on either side" absent "$R/docs/product" "$WF/docs/product"
    check "killed at $at: both sides clean" clean "$R" "$WF"
    back_to_full "killed at $at"
done
check "the spec folder outside tickets.root moved back too" present "$R/plans/epic-a/spec.md"
check "the Product Session folder moved back to docs/product too" present "$R/docs/product/map.md"

# Copies whose bytes git would write otherwise (a symlink, an eol=crlf file) are the move's own copies: a kill
# before their commit is rolled back. One changed byte (the size the same) is a person's change and refuses.
kill_at_plain() {
    PROFILE_SET_MOVE_KILL_AT="$1" run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
    check "killed at $1 with a symlink and an eol=crlf file: exit 137" [ $? -eq 137 ]
}
kill_at_plain to-commit
check "the copies: the eol=crlf file has its CRLF bytes" cmp -s "$R/docs/adr/crlf.md" "$WF/docs/adr/crlf.md"
if [ -L "$R/docs/adr/link.md" ]; then check "the copies: the symlink copied as a symlink" [ -L "$WF/docs/adr/link.md" ]; fi
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
check "a symlink and an eol=crlf file in the copies: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "a symlink and an eol=crlf file"
kill_at_plain to-commit
printf '# crlX\r\nline two\r\n' >"$WF/docs/adr/crlf.md"
run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
check "one byte of a copy changed: the next move exits 1" [ $? -eq 1 ]
check "one byte of a copy changed: the reason names it" grep -q "docs/adr/crlf.md" "$T/err"
check "one byte of a copy changed: the marker kept" present "$MARKER"
cp "$R/docs/adr/crlf.md" "$WF/docs/adr/crlf.md"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
check "the byte put back by hand: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "the byte put back by hand"
# A copy of the Product Session folder is compared with its original under the other path: docs/product/map.md
# with product/map.md. An edit of it is a person's change.
kill_at_plain to-commit
printf '# maX\n' >"$WF/product/map.md"
run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
check "a copy in product/ changed: the next move exits 1" [ $? -eq 1 ]
check "a copy in product/ changed: the reason names it" grep -q "copies changed since the move (product/map.md)" "$T/err"
cp "$R/docs/product/map.md" "$WF/product/map.md"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
check "the copy in product/ put back by hand: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
check "the copy in product/ put back by hand: the folder at product/ once" present "$WF/product/map.md"
back_to_full "the copy in product/ put back by hand"
# The symlink of a copy replaced by a file with its target's bytes: not the move's copy (links are never followed).
if [ -L "$R/docs/adr/link.md" ]; then
    kill_at_plain to-commit
    rm -f "$WF/docs/adr/link.md"
    cp "$R/docs/adr/0001-a.md" "$WF/docs/adr/link.md"
    run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
    check "a symlink of a copy made a plain file: the next move exits 1" [ $? -eq 1 ]
    check "a symlink of a copy made a plain file: the reason names it" grep -q "docs/adr/link.md" "$T/err"
    rm -f "$WF/docs/adr/link.md"
    ln -s 0001-a.md "$WF/docs/adr/link.md"
    out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
    check "the symlink put back by hand: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
    back_to_full "the symlink put back by hand"
fi

# Killed once the profile was written: the next move only closes it.
FP="$(fp)"
PROFILE_SET_MOVE_KILL_AT=done run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
check "killed after the profile was written: exit 137" [ $? -eq 137 ]
mode_is "killed after the profile was written: Silent mode, the marker left" silent present "$MARKER"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move full 2>"$T/err")"
check "killed after the profile was written: the next move exits 0" [ $? -eq 0 ]
check "killed after the profile was written: closed, not rolled back" [ "$(json_get moved <<<"$out" | json_get recovered)" = finished ]
files_back() { present "$R/HANDOFF.md" && absent "$MARKER"; }
mode_is "killed after the profile was written: Full mode, the files back" full files_back

# A person's commit on the side the files left stops nothing: it stays, and the next move goes on.
FP="$(fp)"
PROFILE_SET_MOVE_KILL_AT=from-commit run "$SET" -C "$R" --expect "$FP" --move silent >/dev/null 2>"$T/err"
printf 'more\n' >>"$R/src/a.txt"
g -C "$R" commit -q -am "a person's commit"
out="$(run "$SET" -C "$R" --expect "$FP" --move silent 2>"$T/err")"
check "a person's commit since the kill: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
check "a person's commit since the kill: it stays" grep -q "a person's commit" <<<"$(git -C "$R" log --format=%s -2)"
check "a person's commit since the kill: and what it holds" grep -q more "$R/src/a.txt"
back_to_full "a person's commit since the kill"

# --- a person's change after a kill: in the way, it is refused and nothing is touched; else the files come back ------------------------------------
# kill_at <step> [args…]: a move to Silent mode killed at that step.
kill_at() {
    local at="$1"
    shift
    PROFILE_SET_MOVE_KILL_AT="$at" run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >/dev/null 2>"$T/err"
    check "killed at $at for the next case: exit 137" [ $? -eq 137 ]
}
# refused <label> <text the reason names> [args…]: the next move refuses, the marker stays, still Full mode.
refused() {
    local label="$1" text="$2"
    shift 2
    run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >"$T/out" 2>"$T/err"
    check "$label: the next move exits 1" [ $? -eq 1 ]
    check "$label: the reason names it" grep -qF "$text" "$T/err"
    check "$label: what is left is on stdout" [ "$(json_get leftover <"$T/out")" != undefined ]
    check "$label: the marker kept" present "$MARKER"
    mode_is "$label: still Full mode" full
}

# back_then_refused <label> <text the reason names> [args…]: the next move puts the killed one back, says so, and then
# refuses for the person's change; the marker is gone, still Full mode. CAME: what it says of the files instead of "back".
back_then_refused() {
    local label="$1" text="$2"
    shift 2
    run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >"$T/out" 2>"$T/err"
    check "$label: the next move exits 1" [ $? -eq 1 ]
    # On Windows the message has the path with "\", and $R has it with "/".
    tr '\\' '/' <"$T/err" >"$T/err-slashes"
    check "$label: says what became of the files" grep -qF "was rolled back first: ${CAME:-its files are back in $R}" "$T/err-slashes"
    check "$label: the reason names it" grep -qF "$text" "$T/err"
    check "$label: the files back" present "$R/HANDOFF.md" "$R/.scratch/epic-a/issues/01-one.md" "$R/docs/adr/0001-a.md"
    check "$label: the marker gone" absent "$MARKER"
    mode_is "$label: still Full mode" full
}
# move_then_back <label>: with that change taken away the move goes on; then back to Full mode.
move_then_back() {
    run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
    check "$1: the next move moves" [ $? -eq 0 ]
    back_to_full "$1"
}
# recover_then_back <label>: the next move rolls the killed one back and moves; then back to Full mode.
recover_then_back() {
    out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
    check "$1: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
    back_to_full "$1"
}

# A Workflow folder of one's own, with a file of its own and a .gitignore.
mkdir -p "$T/g1"
g -C "$T/g1" init -q
printf 'mine\n' >"$T/g1/README.md"
printf '*.log\n' >"$T/g1/.gitignore"
g -C "$T/g1" add -A
g -C "$T/g1" commit -q -m init
g1_head="$(git -C "$T/g1" rev-parse HEAD)"

# The side the files came to, both sides committed: a person's new ticket file there.
kill_at profile --folder "$T/g1"
printf '# 02 — new\n' >"$T/g1/.scratch/epic-a/issues/02-new.md"
back_then_refused "a new file where the files came to" "the Workflow folder has uncommitted changes" --folder "$T/g1"
check "a new file where the files came to: the file kept" present "$T/g1/.scratch/epic-a/issues/02-new.md"
rm -rf "$T/g1/.scratch"
kill_at profile --folder "$T/g1"
# A file git does not see (ignored there) is not the move's either: the rollback deletes the move's files by name,
# never a folder whole, so it stays; the new move then finds .scratch there and refuses.
printf 'notes\n' >"$T/g1/.scratch/notes.log"
run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" >"$T/out" 2>"$T/err"
check "an ignored file of a person: the next move rolled back, then refused" grep -q "is already in the Workflow folder" "$T/err"
check "an ignored file of a person: the marker gone" absent "$MARKER"
check "an ignored file of a person: it stays" present "$T/g1/.scratch/notes.log" "$T/g1/README.md"
check "an ignored file of a person: the move's files gone from there" absent "$T/g1/.scratch/epic-a" "$T/g1/HANDOFF.md" "$T/g1/docs"
check "an ignored file of a person: that side at its own commit, clean" bash -c "[ \"\$(git -C '$T/g1' rev-parse HEAD)\" = '$g1_head' ] && [ -z \"\$(git -C '$T/g1' status --porcelain --untracked-files=all)\" ]"
check "an ignored file of a person: the files back in the repository, clean" bash -c "[ -e '$R/HANDOFF.md' ] && [ -z \"\$(git -C '$R' status --porcelain --untracked-files=all)\" ]"
rm -f "$T/g1/.scratch/notes.log"
rmdir "$T/g1/.scratch"

# The side the files came to, committed there only: a person's edit of a moved file.
kill_at from-commit --folder "$T/g1"
printf 'edited\n' >>"$T/g1/HANDOFF.md"
refused "an edit where the files came to (committed)" "HANDOFF.md" --folder "$T/g1"
check "an edit where the files came to (committed): the edit kept" grep -q edited "$T/g1/HANDOFF.md"
g -C "$T/g1" checkout -q -- HANDOFF.md
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" 2>"$T/err")"
check "the edit undone by hand: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "the edit undone by hand"

# The move's own commit there, amended by a person with another file: not the move's commit any more.
kill_at from-commit --folder "$T/g1"
printf 'extra\n' >"$T/g1/extra.txt"
g -C "$T/g1" add extra.txt
g -C "$T/g1" commit -q --amend --no-edit
amended="$(git -C "$T/g1" rev-parse HEAD)"
run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" >"$T/out" 2>"$T/err"
check "the move's commit amended with another file: the next move exits 1" [ $? -eq 1 ]
check "the move's commit amended with another file: rolled back, and the commit to make named" grep -q "the move was rolled back; the copies are out of .* run git -C .* commit -m 'Take the copies of the workflow files out'" "$T/err"
check "the move's commit amended with another file: the person's commit stays" [ "$(git -C "$T/g1" rev-parse HEAD)" = "$amended" ]
check "the move's commit amended with another file: the copies gone, the other file there" bash -c "[ ! -e '$T/g1/HANDOFF.md' ] && [ -e '$T/g1/extra.txt' ]"
check "the move's commit amended with another file: the marker gone" absent "$MARKER"
g -C "$T/g1" commit -q -m 'Take the copies of the workflow files out'
run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" >/dev/null 2>"$T/err"
check "that commit made: the next move moves" [ $? -eq 0 ]
back_to_full "that commit made"

# The copies cannot be unstaged there (another git holds the index): they are not deleted either, the marker stays,
# and once that git is done the next move finishes the rollback.
kill_at from-commit --folder "$T/g1"
: >"$T/g1/.git/index.lock"
run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" >"$T/out" 2>"$T/err"
check "the index there held by another git: exit 1" [ $? -eq 1 ]
check "the index there held: what is left is on stdout" [ "$(json_get leftover <"$T/out")" != undefined ]
check "the index there held: the copies not deleted" present "$T/g1/HANDOFF.md" "$T/g1/.scratch/epic-a/issues/01-one.md"
check "the index there held: the marker kept" present "$MARKER"
rm -f "$T/g1/.git/index.lock"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/g1" 2>"$T/err")"
check "the index free again: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "the index free again"

# The side the files came to, before its commit: a person's edit of a copy.
kill_at to-commit
printf 'edited\n' >>"$WF/HANDOFF.md"
refused "an edit of a copy not yet committed" "HANDOFF.md"
check "an edit of a copy not yet committed: the edit kept" grep -q edited "$WF/HANDOFF.md"
cp "$R/HANDOFF.md" "$WF/HANDOFF.md"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
check "the copy put back by hand: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "the copy put back by hand"

# The side the files left, not yet committed there: a person's edit of another file.
kill_at to-commit
printf 'more\n' >>"$R/src/a.txt"
CAME="the move had deleted nothing in $R yet" back_then_refused "an edit where the files left (before its commit)" "the repository has uncommitted changes"
check "an edit where the files left: the edit kept" grep -q more "$R/src/a.txt"
g -C "$R" checkout -q -- src/a.txt
move_then_back "that edit undone by hand"

# The side the files left, committed there: a person's new file.
kill_at profile
printf 'new\n' >"$R/new.txt"
back_then_refused "a new file where the files left (committed)" "the repository has uncommitted changes"
check "a new file where the files left: it stays" present "$R/new.txt"
rm -f "$R/new.txt"
move_then_back "that file removed by hand"

# The repository's last commit rewritten under the marker, on the same branch: the files stand there, nothing is in the way.
kill_at to-commit
base="$(git -C "$R" rev-parse HEAD)"
g -C "$R" commit -q --amend --allow-empty -m "rewritten"
recover_then_back "the last commit rewritten"

# System files (.DS_Store, Thumbs.db) are nobody's change: ones already on both sides, and ones that appear after the
# kill, untracked or ignored, stay where they are, and the rollback goes on. The Workflow folder is a new one here.
mkdir -p "$T/sys"
printf 'finder\n' >"$T/sys/.DS_Store"
for at in copy to-commit from-commit profile; do
    kill_at "$at" --folder "$T/sys"
    printf 'finder\n' >"$R/docs/.DS_Store"
    mkdir -p "$T/sys/.scratch"
    printf 'explorer\n' >"$T/sys/.scratch/Thumbs.db"
    out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/sys" 2>"$T/err")"
    check "system files, killed at $at: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
    check "system files, killed at $at: they stay" present "$R/docs/.DS_Store" "$T/sys/.DS_Store" "$T/sys/.scratch/Thumbs.db"
    check "system files, killed at $at: in no commit" [ -z "$(git -C "$T/sys" ls-files | grep -e DS_Store -e Thumbs)" ]
    back_to_full "system files, killed at $at"
    check "system files, killed at $at: the files back over the folders they left" present "$R/.scratch/epic-a/issues/01-one.md" "$R/docs/adr/0001-a.md"
done
rm -f "$R/docs/.DS_Store"
# A kill before `git init` of a folder that held only a .DS_Store (the repository made there taken away by hand).
mkdir -p "$T/sys0"
printf 'finder\n' >"$T/sys0/.DS_Store"
kill_at copy --folder "$T/sys0"
rm -rf "$T/sys0/.git"
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/sys0" 2>"$T/err")"
check "a .DS_Store, killed before git init: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
back_to_full "a .DS_Store, killed before git init"
# A system file git tracked is the move's: a new one in its place is not written over.
printf 'tracked\n' >"$R/docs/adr/Thumbs.db"
g -C "$R" add -f docs/adr/Thumbs.db
g -C "$R" commit -q -m thumbs
kill_at profile
mkdir -p "$R/docs/adr"
printf 'new\n' >"$R/docs/adr/Thumbs.db"
back_then_refused "a new system file where a moved one was" "the repository has uncommitted changes"
check "a new system file where a moved one was: kept" grep -q new "$R/docs/adr/Thumbs.db"
g -C "$R" checkout -q -- docs/adr/Thumbs.db
move_then_back "that system file put back by hand"

# Tickets git ignores and tracks all the same (`git add -f`): git status is silent on a new file at the place of a
# moved one. Written after the kill it is a person's: not written over.
printf '/.scratch\n' >"$R/.gitignore"
g -C "$R" add .gitignore
g -C "$R" commit -q -m "ignore the tickets"
ONE=".scratch/epic-a/issues/01-one.md"
kill_at profile
mkdir -p "$R/.scratch/epic-a/issues"
printf 'written anew\n' >"$R/$ONE"
check "an ignored new file where a moved one was: git status is silent" clean "$R"
back_then_refused "an ignored new file where a moved one was" "the repository has uncommitted changes"
check "an ignored new file where a moved one was: kept" grep -q "written anew" "$R/$ONE"
g -C "$R" checkout -q -- "$ONE"
move_then_back "that new file put back by hand"
# Killed between the removal and its commit: the files are gone from git's index, and one is written anew. The kill comes
# before the removal, so the removal and what the marker says of it are made here.
kill_at from-commit
check "killed before the removal: the marker says it had not begun" grep -q '"removing": false' "$MARKER"
sed 's/"removing": false/"removing": true/' "$MARKER" >"$T/marker" && mv "$T/marker" "$MARKER"
g -C "$R" rm -r -q -- .scratch
mkdir -p "$R/.scratch/epic-a/issues"
printf 'written anew\n' >"$R/$ONE"
back_then_refused "an ignored new file before the commit of the removal" "the repository has uncommitted changes"
check "an ignored new file before the commit of the removal: kept" grep -q "written anew" "$R/$ONE"
g -C "$R" checkout -q -- "$ONE"
move_then_back "that new file put back by hand, before the commit"
# A file (or a link) where a folder of the moved files was.
kill_at profile
printf 'a file\n' >"$R/.scratch"
refused "a file where the tickets folder was" "(.scratch)"
check "a file where the tickets folder was: kept" grep -q "a file" "$R/.scratch"
rm -f "$R/.scratch"
recover_then_back "that file removed by hand, the folder back"

# A marker that cannot be read: refused with what to do.
printf '{"to":' >"$MARKER"
run "$SET" -C "$R" --expect "$(fp)" --move silent >"$T/out" 2>"$T/err"
check "a broken marker: exit 1" [ $? -eq 1 ]
check "a broken marker: the reason says it cannot be read" grep -q "cannot be read" "$T/err"
check "a broken marker: and to delete it by hand" grep -q "then delete the marker" "$T/err"
check "a broken marker: --read prints interrupted" [ "$(run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get interrupted)" = true ]
printf '{"to":"silent","rels":[]}\n' >"$MARKER"
run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
check "a marker of another shape: refused with what to do" grep -q "cannot be read (it is not the marker of a move).*then delete the marker" "$T/err"
rm -f "$MARKER"
check "no move left under way" absent "$MARKER"

# --- a side that takes no change: nothing of the move stays there --------------------------------------------------
mkdir -p "$T/held/docs"
g -C "$T/held" init -q
printf 'mine\n' >"$T/held/docs/own.txt"
g -C "$T/held" add -A
g -C "$T/held" commit -q -m init
repo_head="$(git -C "$R" rev-parse HEAD)"
held_head="$(git -C "$T/held" rev-parse HEAD)"
# refused_whole <name>: the last move (its exit code in $code) was refused, and both sides are as they were.
refused_whole() {
    check "$1: refused" [ "$code" -eq 1 ]
    check "$1: said to be rolled back, with no exception" grep -q "the move was rolled back [^,]" "$T/err"
    check "$1: no copy stays, tracked or not" clean "$R" "$T/held"
    check "$1: both sides at the commit they were at" [ "$(git -C "$R" rev-parse HEAD) $(git -C "$T/held" rev-parse HEAD)" = "$repo_head $held_head" ]
    check "$1: the files are in the repository" present "$R/docs/adr/0001-a.md" "$R/HANDOFF.md"
    check "$1: no marker is left" absent "$MARKER"
}
# A lock another git left: the copies are written, and git takes none of them, nor takes one back.
: >"$T/held/.git/index.lock"
run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/held" >"$T/out" 2>"$T/err"
code=$?
rm -f "$T/held/.git/index.lock"
refused_whole "a locked index in the Workflow folder"
# Folders that may not be written. Windows and root write there all the same: nothing to test then.
no_write() { chmod a-w "$1" && ! { : >"$1/probe"; } 2>/dev/null; }
if no_write "$T/held/.git"; then
    run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/held" >"$T/out" 2>"$T/err"
    code=$?
    chmod u+w "$T/held/.git"
    refused_whole "a Workflow folder git may not write in"
    no_write "$T/held"
    run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/held" >"$T/out" 2>"$T/err"
    code=$?
    chmod u+w "$T/held"
    refused_whole "a Workflow folder that takes no file"
    # git rm takes the files it can and is content: this one would stay, untracked, beside the moved ones.
    no_write "$R/docs/adr"
    run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/held" >"$T/out" 2>"$T/err"
    code=$?
    chmod u+w "$R/docs/adr"
    refused_whole "a folder of the repository that gives no file away"
    check "a folder of the repository that gives no file away: the reason names a file" grep -q "docs/adr/0001-a.md" "$T/err"
else
    chmod u+w "$T/held/.git"
    rm -f "$T/held/.git/probe"
    echo "skip folders that may not be written: this system or user writes there"
fi

# --- a file the receiving side's .gitignore ignores -------------------------------------------------------------
mkdir -p "$T/own"
g -C "$T/own" init -q
printf '*.png\n' >"$T/own/.gitignore"
g -C "$T/own" add -A
g -C "$T/own" commit -q -m init
out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent --folder "$T/own" 2>"$T/err")"
check "an ignored file: the move exits 0" [ $? -eq 0 ]
check "an ignored file: named in the report" [ "$(json_get moved <<<"$out" | json_get ignored)" = '["docs/adr/d.png"]' ]
check "an ignored file: committed in the Workflow folder all the same" [ -n "$(git -C "$T/own" ls-files docs/adr/d.png)" ]
check "an ignored file: gone from the repository" absent "$R/docs/adr/d.png"
check "an ignored file: both sides clean" clean "$R" "$T/own"

home_after="$(real_home_snapshot "$REAL_HOME")"
check "the real ~/.claude and ~/.claude/worfy-harness are unchanged" [ "$home_before" = "$home_after" ]
[ "$home_before" = "$home_after" ] || real_home_diff "$home_before" "$home_after"

echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
