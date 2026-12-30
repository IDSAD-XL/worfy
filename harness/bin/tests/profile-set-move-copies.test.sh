#!/usr/bin/env bash
# Tests of the copies of a `harness/bin/profile-set --move` cut off before their commit: the next move takes them for its
# own only when they hold the bytes of the originals. A symlink, a file with eol=crlf, a file at another path
# (docs/product), each as it was copied and changed by a person. The world is profile-set-move-world.sh's.
# Run: bash harness/bin/tests/profile-set-move-copies.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/profile-set-move-world.sh"

workflow_folder_there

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

finish
