#!/usr/bin/env bash
# Tests of `harness/bin/profile-set --move` cut off half-way: a move killed at each step leaves a marker (the Product
# Session folder docs/product, at another path in the Workflow folder, among its files), `--read` prints interrupted, and
# the next move rolls it back, or closes it when the profile was written, around a commit a person made since. A marker
# that cannot be read says what to do; one another process has open is written once it is free. The world is
# profile-set-move-world.sh's.
# Run: bash harness/bin/tests/profile-set-move-recover.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/profile-set-move-world.sh"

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

# Another process has the marker open for a moment (Windows: rename answers EPERM): the move waits and goes on.
. "$HERE/busy-rename.sh"
busy_rename 5 demo/.move-in-progress.json "$T/busy.log" run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
check "a busy marker: the move exits 0" [ $? -eq 0 ]
check "a busy marker: tried again until it is written" [ "$(busy_tries "$T/busy.log")" -ge 6 ]
mode_is "a busy marker: Silent mode, no marker left" silent absent "$MARKER"

finish
