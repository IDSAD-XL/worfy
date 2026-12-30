#!/usr/bin/env bash
# Tests of what `harness/bin/profile-set --move` refuses and what it takes along, with no move cut off by a kill in most of
# them: where the Workflow folder may not be (reached through a link into the repository, made inside another repository),
# a detached HEAD, a file already at the new place, a GIT_DIR of a surrounding hook, the lock of a long move, the caller's
# git config (GIT_CONFIG_GLOBAL kept, so a rollback writes the bytes the caller's git expects), a side that takes no change
# (a locked index, a folder without the right to write), where no copy stays, and files git ignores: tickets tracked all
# the same, and one the receiving side's .gitignore names (moved with `git add -f`, named). The world is
# profile-set-move-world.sh's.
# Run: bash harness/bin/tests/profile-set-move-refuse.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/profile-set-move-world.sh"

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

# --- tickets git ignores ------------------------------------------------------------------------------------------
workflow_folder_there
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

finish
