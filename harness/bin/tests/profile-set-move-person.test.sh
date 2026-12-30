#!/usr/bin/env bash
# Tests of `harness/bin/profile-set --move` over a move cut off half-way and what a person changed since: the change in the
# way is refused by name, nothing is touched and the marker stays; around any other the files come back first. The side the
# files came to: a file, an edit, an amended commit, a held index. The side they left: an edit, a file, a rewritten
# commit. The world is profile-set-move-world.sh's.
# Run: bash harness/bin/tests/profile-set-move-person.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/profile-set-move-world.sh"

workflow_folder_there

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

finish
