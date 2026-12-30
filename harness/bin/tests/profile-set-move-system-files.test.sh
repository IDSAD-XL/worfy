#!/usr/bin/env bash
# Tests of `harness/bin/profile-set --move` over a move cut off half-way and the files a system makes by itself, .DS_Store and
# Thumbs.db, on either side: they stop nothing, unless one stands where a moved file was. And a file where a folder of the
# moved files was. The world is profile-set-move-world.sh's.
# Run: bash harness/bin/tests/profile-set-move-system-files.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/profile-set-move-world.sh"

workflow_folder_there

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

# A file (or a link) where a folder of the moved files was.
kill_at profile
printf 'a file\n' >"$R/.scratch"
refused "a file where the tickets folder was" "(.scratch)"
check "a file where the tickets folder was: kept" grep -q "a file" "$R/.scratch"
rm -f "$R/.scratch"
recover_then_back "that file removed by hand, the folder back"

finish
