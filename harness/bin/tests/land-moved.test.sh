#!/usr/bin/env bash
# Tests of what changes under the hands of harness/bin/land, and of an answer that says less than it seems to:
#   - `--docs-add`: a file saved again, committed or deleted while land waits for the main-branch lock, and one saved again
#     between the reading of its bytes and the reset of the checkout, and a git that cannot reset them — no edit is lost,
#     none is queued in an old form;
#   - `gh pr merge` that exits 0 and merges nothing (a merge queue), and a merge GitHub does not show at once;
#   - the carry of the `review` mark when the git settings of the person hide the PR's diff, when the change is one of
#     bytes that are no UTF-8 or of the very end of the diff, and when the PR has no diff outside the tickets root;
#   - a submodule moved beside documents, hidden by .gitmodules, is no change of documents only.
# The world is land.test.sh's (land-world.sh): a bare origin with PR refs, a clone as the orchestrator's checkout, node
# stubs for gh, ticket and the rest. gh is always the stub: no network, no real gh, no credential.
# Run: bash harness/bin/tests/land-moved.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
# The gate registry: one entry, key land-test, that matches every world under $T (as in land-docs-queue.test.sh);
# gate_state <name> gives a world a state folder of its own, and Q is its docs queue.
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json"
gate_state() { GATE_STATE="$T/gate-$1"; mkdir -p "$GATE_STATE"; export CLAUDE_GATE_STATE="$(tn "$GATE_STATE")"; Q="$GATE_STATE/docs-queue-land-test.json"; }
creates() { { grep '^pr create' "$GHD/log" 2>/dev/null || true; } | wc -l | tr -d ' '; }
# show_at <ref> <path>: the file at <ref> in the origin. Through node: Git Bash on Windows rewrites an argument `ref/x:.path` as a list of paths.
show_at() { node -e 'process.stdout.write(require("child_process").execFileSync("git", ["-C", process.argv[1], "show", `${process.argv[2]}:${process.argv[3]}`], { encoding: "utf8" }))' "$W/origin.git" "$1" "$2"; }
# the output on one line, so the FAIL line the suite shows carries all of it
one() { tr '\n' '|' <"$W/out"; }

# --- --docs-add: the file as it is under the lock ----------------------------------------------------------------------
X=.scratch/e/issues/05-x.md Y=.scratch/e/issues/06-y.md
# add_world <name>: a queue a run of land has written, and a checkout ($W/repo) with $X and $Y from the main branch. Its git
# keeps the line ends as they are: the cases compare the files byte by byte.
add_world() {
    gate_state "$1"
    new_world "$1" 1
    mkdir -p "$W/seed/.scratch/e/issues"
    printf 'L1\nL2\nL3\n' >"$W/seed/$X"
    printf 'M1\nM2\n' >"$W/seed/$Y"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m tickets && git -C "$W/seed" push -q origin main
    git -C "$W/repo" config core.autocrlf false
    git -C "$W/repo" pull -q --ff-only origin main
    S="$W/a.json"; state 1
    "$LAND" "$S" >/dev/null 2>&1
    export CHECKOUT="$W/repo"
}
# meanwhile <js>: what happens while land waits for the main-branch lock, taken here; the lock is released after it. The
# js has fs, R (the checkout) and git(…) in it.
meanwhile() {
    mkdir "$LAND_TEST_LOCK"
    printf '%s\n' 'import fs from "node:fs"' 'import { execFileSync } from "node:child_process"' 'const R = process.env.CHECKOUT' \
        'const git = (...args) => execFileSync("git", ["-C", R, ...args], { stdio: "ignore" })' "$1" \
        'fs.rmSync(process.env.LAND_TEST_LOCK, { recursive: true, force: true })' >"$STUBS/meanwhile.mjs"
}
# add <path>…: `land --docs-add` of them, the wait for the lock being what `meanwhile` said
add() { LAND_SLEEP="$STUBS/meanwhile.mjs" "$LAND" --docs-add "$@" --reason "a note" -C "$W/repo" >"$W/out" 2>&1; rc=$?; }
queued() { q "$Q" '(s.edits || []).map((e) => e.files.map((f) => f.path + "=" + Buffer.from(f.bytes, "base64").toString()).join("+")).join(";").replaceAll("\n", "|")'; }

add_world saved
printf 'L1\nfirst\nL3\n' >"$W/repo/$X"
meanwhile "fs.writeFileSync(R + '/$X', 'L1\nfirst\nsecond\n')"
add "$X"
[ "$rc" = 0 ] && [ "$(queued)" = "e/issues/05-x.md=L1|first|second|" ] && [ "$(cat "$W/repo/$X")" = "$(printf 'L1\nL2\nL3')" ] && [ ! -e "$LAND_TEST_LOCK" ] \
    && ok "docs-add: a file saved again while land waits for the lock -> the later text is queued, then the checkout is back to HEAD" \
    || bad "docs-add saved: exit $rc: $(one) queue $(queued) file $(tr '\n' '|' <"$W/repo/$X")"

# the first text is committed in the checkout meanwhile: the base is the file at the HEAD of now, not of before the wait
add_world committed
printf 'L1\nfirst\nL3\n' >"$W/repo/$X"
meanwhile "git('commit', '-q', '-a', '-m', 'first'); fs.writeFileSync(R + '/$X', 'L1\nfirst\nsecond\n')"
add "$X"
[ "$rc" = 0 ] && [ "$(queued)" = "e/issues/05-x.md=L1|first|second|" ] && [ "$(q "$Q" 'Buffer.from(s.edits[0].files[0].base, "base64").toString().replaceAll("\n", "|")')" = "L1|first|L3|" ] \
    && [ "$(cat "$W/repo/$X")" = "$(printf 'L1\nfirst\nL3')" ] \
    && ok "docs-add: HEAD moved while land waits -> the base is the file at the new HEAD" || bad "docs-add committed: exit $rc: $(one) queue $(queued) base $(q "$Q" 's.edits[0]')"

# gone meanwhile: refused with the reason, nothing queued, the other file left as it is, the lock released
add_world deleted
printf 'L1\nfirst\nL3\n' >"$W/repo/$X"; printf 'M1\nmine\n' >"$W/repo/$Y"
meanwhile "fs.rmSync(R + '/$X')"
add "$Y" "$X"
[ "$rc" = 1 ] && grep -q '05-x.md cannot be read (ENOENT)' "$W/out" && [ "$(queued)" = "" ] && [ "$(cat "$W/repo/$Y")" = "$(printf 'M1\nmine')" ] && [ ! -e "$LAND_TEST_LOCK" ] \
    && ok "docs-add: a file deleted while land waits -> exit 1 with the reason, nothing queued, the other file untouched" || bad "docs-add deleted: exit $rc: $(one) queue $(queued)"

# one file named twice is one file of the edit
add_world twice
printf 'L1\nfirst\nL3\n' >"$W/repo/$X"
"$LAND" --docs-add "$X" "./$X" --reason "a note" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(queued)" = "e/issues/05-x.md=L1|first|L3|" ] && [ "$(git -C "$W/repo" status --porcelain -- .scratch)" = "" ] \
    && ok "docs-add: one file named twice -> queued once, the checkout back to HEAD" || bad "docs-add twice: exit $rc: $(one) queue $(queued)"

# Another git holds the lock of the index: git resets nothing, so nothing is queued and every file is as it was
for held in "$X" .scratch/e/issues/09-n.md; do
    add_world "index-$(basename "$held" .md)"
    printf 'mine\n' >"$W/repo/$held"; printf 'M1\nmine\n' >"$W/repo/$Y"
    git -C "$W/repo" add "$held"
    printf 'mine\nstill\n' >"$W/repo/$held"
    : >"$W/repo/.git/index.lock"
    : >"$GHD/log"
    "$LAND" --docs-add "$Y" "$held" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -q '^land: --docs-add: git .* (exit 128): .*: nothing is queued and no file of the checkout is touched, run the command again$' "$W/out" && [ "$(queued)" = "" ] && [ "$(creates)" = 0 ] \
        && [ "$(cat "$W/repo/$held")" = "$(printf 'mine\nstill')" ] && [ "$(cat "$W/repo/$Y")" = "$(printf 'M1\nmine')" ] && [ ! -e "$LAND_TEST_LOCK" ] \
        && ok "docs-add: another git holds the index, $(basename "$held") -> exit 1, nothing queued, no file touched" || bad "docs-add index $held: exit $rc: $(one) queue $(queued) file $(cat "$W/repo/$held" 2>&1)"
    rm -f "$W/repo/.git/index.lock"
    "$LAND" --docs-add "$Y" "$held" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(show_at refs/pull/900/head "$held" | tr '\n' '|')" = "mine|still|" ] && [ "$(git -C "$W/repo" status --porcelain -- .scratch)" = "" ] \
        && ok "docs-add: ... the lock gone, the same command queues what $(basename "$held") holds" || bad "docs-add index again $held: exit $rc: $(one) holds $(show_at refs/pull/900/head "$held" | tr "\n" "|") status $(git -C "$W/repo" status --porcelain | tr '\n' '|')"
done

# Saved again after its bytes were read and before the reset. The moment is found by a git that saves $LATE, a file of
# the checkout, right after land hashed its bytes under the lock ($LATE_DO `gone` — removes it; $LATE_AT `rm` — once git took
# the new files out of the index); it also writes down whether the lock was held for each reset of the checkout.
if on_windows; then
    echo "skip a file saved between its reading and the reset: node on Windows starts no shell script as git"
else
    cat >"$STUBS/late-git" <<EOF
#!/bin/sh
real="$(command -v git)"
held=free; [ ! -e "\$LAND_TEST_LOCK" ] || held=held
case "\$1" in checkout | rm) printf '%s %s\n' "\$1" "\$held" >>"\$GHD/resets" ;; esac
if [ "\$1 \$held" = "\${LATE_AT:-hash-object} held" ] && [ -n "\${LATE:-}" ]; then
    case "\$*" in *"\$LATE")
        "\$real" "\$@"; code=\$?
        if [ "\${LATE_DO:-}" = gone ]; then rm -f "\$CHECKOUT/\$LATE"; else printf 'later\n' >>"\$CHECKOUT/\$LATE"; fi
        exit \$code ;;
    esac
fi
exec "\$real" "\$@"
EOF
    chmod +x "$STUBS/late-git"
    N=.scratch/e/issues/09-n.md
    add_world late
    printf 'L1\nfirst\nL3\n' >"$W/repo/$X"; printf '# 09\n' >"$W/repo/$N"
    git -C "$W/repo" add "$N"
    : >"$GHD/log"
    EVAL_GIT="$STUBS/late-git" LATE="$X" "$LAND" --docs-add "$X" "$N" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -qF "$X changed while it was being queued: nothing is queued and no file of the checkout is touched, run the command again" "$W/out" && [ "$(queued)" = "" ] \
        && [ "$(cat "$W/repo/$X")" = "$(printf 'L1\nfirst\nL3\nlater')" ] && [ "$(cat "$W/repo/$N")" = "# 09" ] && [ "$(creates)" = 0 ] && [ ! -e "$GHD/resets" ] && [ ! -e "$LAND_TEST_LOCK" ] \
        && ok "docs-add: a file saved after its bytes were read -> refused with the reason, nothing queued or reset" \
        || bad "docs-add late: exit $rc: $(one) queue $(queued) file $(tr '\n' '|' <"$W/repo/$X") resets $(cat "$GHD/resets" 2>/dev/null)"
    EVAL_GIT="$STUBS/late-git" LATE="$N" "$LAND" --docs-add "$X" "$N" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -qF "$N changed while it was being queued" "$W/out" && [ "$(queued)" = "" ] && [ "$(cat "$W/repo/$N")" = "$(printf '# 09\nlater')" ] \
        && [ "$(cat "$W/repo/$X")" = "$(printf 'L1\nfirst\nL3\nlater')" ] && [ ! -e "$GHD/resets" ] \
        && ok "docs-add: a new file saved after its bytes were read -> not removed, refused" || bad "docs-add late new: exit $rc: $(one) queue $(queued)"
    # removed instead: it is not put back from HEAD, and nothing is queued
    add_world late-gone
    printf 'L1\nfirst\nL3\n' >"$W/repo/$X"; printf 'M1\nmine\n' >"$W/repo/$Y"
    EVAL_GIT="$STUBS/late-git" LATE="$X" LATE_DO=gone "$LAND" --docs-add "$Y" "$X" --reason "a note" -C "$W/repo" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -qF "$X changed while it was being queued: nothing is queued" "$W/out" && [ "$(queued)" = "" ] && [ ! -e "$W/repo/$X" ] && [ "$(cat "$W/repo/$Y")" = "$(printf 'M1\nmine')" ] && [ ! -e "$GHD/resets" ] \
        && ok "docs-add: a file removed after its bytes were read -> refused, not put back, nothing queued" || bad "docs-add late gone: exit $rc: $(one) queue $(queued)"
    # a new file saved when the other one is reset already: it stays on disk, and the message says that the edit is queued
    add_world late-new
    printf 'L1\nfirst\nL3\n' >"$W/repo/$X"; printf '# 09\n' >"$W/repo/$N"
    : >"$GHD/log"
    EVAL_GIT="$STUBS/late-git" LATE="$N" LATE_AT=rm "$LAND" --docs-add "$X" "$N" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -qF "$N changed while it was being queued: the edit a1 is queued, but not every file of the checkout is back to HEAD" "$W/out" && grep -qF -- '--docs-drop a1' "$W/out" \
        && [ "$(queued)" = "e/issues/05-x.md=L1|first|L3|+e/issues/09-n.md=# 09|" ] && [ "$(cat "$W/repo/$N")" = "$(printf '# 09\nlater')" ] && [ "$(cat "$W/repo/$X")" = "$(printf 'L1\nL2\nL3')" ] && [ "$(creates)" = 0 ] && [ ! -e "$LAND_TEST_LOCK" ] \
        && ok "docs-add: a new file saved while the others are reset -> kept on disk, the message says the edit is queued" || bad "docs-add late reset: exit $rc: $(one) queue $(queued) file $(tr '\n' '|' <"$W/repo/$N")"
    # the first command again: both files queued with what they hold now, and the reset runs under the lock
    W="$T/late"; export GHD="$W/gh" GH_ORIGIN="$W/origin.git" LAND_TEST_LOCK="$W/repo/.git/main.lock" CHECKOUT="$W/repo"; gate_state late
    EVAL_GIT="$STUBS/late-git" "$LAND" --docs-add "$X" "$N" --reason "a note" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(show_at refs/pull/900/head "$X" | tr '\n' '|')" = "L1|first|L3|later|" ] \
        && [ "$(show_at refs/pull/900/head "$N" | tr '\n' '|')" = "# 09|later|" ] && [ "$(git -C "$W/repo" status --porcelain -- .scratch)" = "" ] \
        && [ "$(sort -u "$GHD/resets" | tr '\n' '|')" = "checkout held|rm held|" ] \
        && ok "docs-add: ... the command run again queues what the files hold now, and resets them under the lock" \
        || bad "docs-add again: exit $rc: $(one) resets $(tr '\n' '|' <"$GHD/resets") status $(git -C "$W/repo" status --porcelain | tr '\n' '|')"
fi

# --- gh pr merge exit 0 is no merge yet ----------------------------------------------------------------------------------
# a merge queue that is through after a few readings: the PR is merged in this run, with the merge commit
new_world queue-short 1
state 1
echo 2 >"$GHD/queue-1"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx "#1 merged $(git -C "$W/origin.git" log --format=%H --grep='^squash #1$' main)" "$W/out" && [ "$(tr '\n' ' ' <"$GHD/sleep.log")" = "10 10 " ] && [ "$(merges)" = 2 ] \
    && ok "merge queue: merged at the third reading, 10 s apart -> '#1 merged <sha>'" || bad "queue short: exit $rc: $(one) sleeps $(cat "$GHD/sleep.log" 2>/dev/null)"

# one that takes longer: the PR waits as for CI, its ticket stays open, the lock is free and the next PR goes on
new_world queue-long 1 2
gate_state queue-long
state 1 2
echo 1000 >"$GHD/queue-1"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#1 waits: gh pr merge exited 0, but the PR is not merged yet (it is OPEN): GitHub may hold it in a merge queue' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && [ "$(q "$S" 's.prs[0].result.status + ":" + s.prs[0].result.kind + ":" + ("queued" in s.prs[0])')" = "waits:ci:false" ] && ! grep -q 'docs queued: #1 ' "$W/out" \
    && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 2 ] && [ "$(wc -l <"$GHD/sleep.log" | tr -d ' ')" = 3 ] \
    && ok "merge queue: the PR still open after four readings -> it waits as for CI, its ticket is not queued as done" || bad "queue long: exit $rc: $(one) queue $(head -c 300 "$Q")"
grep -q '^#2 merged [0-9a-f]\{40\}$' "$W/out" && [ ! -e "$LAND_TEST_LOCK" ] && ok "merge queue: the next PR merges, the lock is released" || bad "queue long next: $(one)"
# the queue has merged it since: the next run records the merge and asks for no other one
echo 0 >"$GHD/queue-1"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" && [ "$(merged_of 1)" = 1 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = "2,1" ] \
    && ok "merge queue: a later run finds the PR merged -> recorded, its ticket queued" || bad "queue later: exit $rc: $(one)"
# --watch passes again on such a wait
new_world queue-watch 1
state 1
echo 6 >"$GHD/queue-1"
"$LAND" "$S" --watch --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" && grep -qx 300 "$GHD/sleep.log" && ok "merge queue: --watch waits for it as for CI" || bad "queue watch: exit $rc: $(one)"

# GitHub cannot be read right after the merge: asked again, never "merged unknown"
new_world blind 1
state 1
echo 2 >"$GHD/blind-1"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^#1 merged [0-9a-f]\{40\}$' "$W/out" && ok "merge: two failed readings after it -> the third gives the merge commit" || bad "blind: exit $rc: $(one)"
new_world blind-long 1
state 1
echo 4 >"$GHD/blind-1"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#1 waits: gh pr merge exited 0, but the PR is not merged yet (gh pr view 1: gh exit 1: HTTP 502' "$W/out" && [ "$(creates)" = 0 ] \
    && ok "merge: GitHub cannot be read after it -> the PR waits, no document says it is merged" || bad "blind long: exit $rc: $(one)"

# the documents PR in the merge queue: its entries stay in the docs queue until it is merged
new_world queue-docs 1
gate_state queue-docs
state 1
"$LAND" "$S" >/dev/null 2>&1
echo 1000 >"$GHD/queue-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#900 waits: gh pr merge exited 0, but the PR is not merged yet' "$W/out" && [ "$(q "$Q" 's.prs.length + ":" + s.docs.length')" = "1:1" ] \
    && ok "merge queue: the documents PR is in it -> the flush waits, the entry stays in the docs queue" || bad "queue docs: exit $rc: $(one) queue $(head -c 300 "$Q")"
echo 0 >"$GHD/queue-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs queue: flushed #1; pending 0' "$W/out" && [ "$(creates)" = 1 ] && ok "merge queue: ... merged since -> the next flush takes the entry out" || bad "queue docs later: exit $rc: $(one)"

# --- the review mark is carried by a diff that is really the same ----------------------------------------------------
# changed_world <name>: PR 1 verified at $old, then pushed with another text in f1.txt ($new), no review mark there
changed_world() {
    new_world "$1" 1
    old="$(head_of 1)"
    git -C "$W/seed" checkout -q pr1 && echo changed >"$W/seed/f1.txt" && git -C "$W/seed" commit -qam more && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head && git -C "$W/seed" checkout -q main
    new="$(head_of 1)"
    state "1:$old"
    echo '{}' >"$GHD/status-$new.json"
}
not_carried() { # <what>
    "$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/posted" ] && grep -q "^#1 waits: the head moved from .* and the PR's change differs" "$W/out" \
        && ok "review carry: $1 -> the changed head is seen as changed, no mark carried" || bad "review carry, $1: exit $rc: $(one) posted $(cat "$GHD/posted" 2>/dev/null)"
}
changed_world ext-diff
git -C "$W/repo" config diff.external true
not_carried "diff.external that prints nothing"
changed_world textconv
echo '*.txt diff=quiet' >"$W/repo/.git/info/attributes"
git -C "$W/repo" config diff.quiet.textconv true
not_carried "a textconv that prints nothing"
# a submodule moved to another commit, which diff.ignoreSubmodules hides
new_world submodule 1
link() { git -C "$W/seed" checkout -q pr1 && git -C "$W/seed" update-index --add --cacheinfo "160000,$1,sub" && git -C "$W/seed" commit -q -m "sub at $1" && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head; }
git -C "$W/seed" checkout -q main && git -C "$W/seed" update-index --add --cacheinfo "160000,$(git -C "$W/seed" rev-parse 'main^{tree}'),sub" \
    && git -C "$W/seed" commit -q -m sub && git -C "$W/seed" push -q origin main && git -C "$W/seed" checkout -q pr1 && git -C "$W/seed" rebase -q main
link "$(git -C "$W/seed" rev-parse main~1)"; old="$(head_of 1)"
link "$(git -C "$W/seed" rev-parse main)"; new="$(head_of 1)"
state "1:$old"
echo '{}' >"$GHD/status-$new.json"
git -C "$W/repo" config diff.ignoreSubmodules all
not_carried "a submodule moved, and diff.ignoreSubmodules that hides it"

# a change git shows as text, whose bytes read the same as UTF-8 (both are no UTF-8), and one at the very end of the diff
# bytes_world <name> <text of f1.txt when verified> <its text now>, for printf
bytes_world() {
    new_world "$1" 1
    git -C "$W/seed" config core.autocrlf false
    git -C "$W/seed" checkout -q pr1 && printf "$2" >"$W/seed/f1.txt" && git -C "$W/seed" commit -qam verified && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
    old="$(head_of 1)"
    printf "$3" >"$W/seed/f1.txt" && git -C "$W/seed" commit -qam now && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
    state "1:$old"
    echo '{}' >"$GHD/status-$(head_of 1).json"
}
bytes_world latin1 'caf\351\n' 'caf\350\n'
not_carried "another letter in latin1"
bytes_world end-spaces 'last\n' 'last  \n'
not_carried "spaces at the end of the last line"
bytes_world end-cr 'last\n' 'last\r\n'
not_carried "a CR at the end of the last line"

# rebased with nothing new, under colours git is told to print always: the same change, carried
new_world color 1
git -C "$W/seed" checkout -q pr1 && sed -i.bak '1s/.*/one/' "$W/seed/base.txt" && rm -f "$W/seed/base.txt.bak" && git -C "$W/seed" commit -qam line1 && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
old="$(head_of 1)"
git -C "$W/seed" checkout -q main && sed -i.bak '40s/.*/forty/' "$W/seed/base.txt" && rm -f "$W/seed/base.txt.bak" && git -C "$W/seed" commit -qam line40 && git -C "$W/seed" push -q origin main
git -C "$W/seed" checkout -q pr1 && git -C "$W/seed" rebase -q main && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
new="$(head_of 1)"
state "1:$old"
echo '{}' >"$GHD/status-$new.json"
git -C "$W/repo" config color.ui always
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && grep -q "^$new review success carried from " "$GHD/posted" \
    && ok "review carry: color.ui always -> a rebase with nothing new is still the same change, carried" || bad "review carry, color: exit $rc: $(one)"

# a PR that changes the tickets root alone has no diff to compare: a mark is not carried by nothing
new_world nothing 1
git -C "$W/seed" checkout -q pr1 && git -C "$W/seed" rm -q f1.txt && mkdir -p "$W/seed/.scratch" && echo one >"$W/seed/.scratch/n.md" && git -C "$W/seed" add -A \
    && git -C "$W/seed" commit -q -m notes && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
old="$(head_of 1)"
echo two >"$W/seed/.scratch/n.md" && git -C "$W/seed" commit -qam more && git -C "$W/seed" push -q -f origin pr1:refs/pull/1/head
new="$(head_of 1)"
state "1:$old"
echo '{}' >"$GHD/status-$new.json"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && [ ! -e "$GHD/posted" ] && grep -q "^#1 waits: review is missing on $(echo "$new" | cut -c1-8): the PR changes nothing outside .scratch, so the mark of $(echo "$old" | cut -c1-8) is not carried" "$W/out" \
    && ok "review carry: an empty diff outside the tickets root -> not carried, the reason says so" || bad "review carry, empty: exit $rc: $(one) posted $(cat "$GHD/posted" 2>/dev/null)"
# its own review on the new head merges it
echo '{"review":"success"}' >"$GHD/status-$new.json"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(merged_of 1)" = 1 ] && ok "review carry: ... with a review of its own the new head merges" || bad "review own: exit $rc: $(one)"

# --- documents only, with a submodule that .gitmodules hides -----------------------------------------------------------
# hidden_sub: main, and the checkout with it, names the submodule `sub` with ignore = all; bump <message> moves it beside a ticket file
hidden_sub() {
    printf '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = all\n' >"$W/seed/.gitmodules"
    git -C "$W/seed" add .gitmodules && git -C "$W/seed" update-index --add --cacheinfo "160000,$(git -C "$W/seed" rev-parse 'main^{tree}'),sub" && git -C "$W/seed" commit -q -m sub && git -C "$W/seed" push -q origin main
    git -C "$W/repo" pull -q --ff-only origin main
}
bump() {
    mkdir -p "$W/seed/.scratch" && echo note >"$W/seed/.scratch/n.md" && git -C "$W/seed" add .scratch \
        && git -C "$W/seed" update-index --cacheinfo "160000,$(git -C "$W/seed" rev-parse main),sub" && git -C "$W/seed" commit -q -m "$1"
}
run_of() { printf '{"databaseId":%s,"headSha":"%s","status":"completed","conclusion":"%s","attempt":1,"createdAt":"%s","updatedAt":"%s","url":"https://github.com/o/r/actions/runs/%s"}' "$1" "$2" "$3" "$4" "$4" "$1"; }
new_world sub-pr 1
hidden_sub
git -C "$W/seed" checkout -q -b s2 main && bump "note and sub" && git -C "$W/seed" push -q origin s2:refs/pull/2/head && git -C "$W/seed" checkout -q main
state 2
printf '[%s]\n' "$(run_of 1 "$(git -C "$W/seed" rev-parse main)" failure 2026-11-09T10:00:00Z)" >"$GHD/main-runs"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#2 waits: main red since ' "$W/out" \
    && ok "documents only: a PR that moves a submodule .gitmodules hides is code, it waits while main is red" || bad "sub pr: exit $rc: $(one)"
# the same in a commit of main: its red push run is a verdict on the code, not on documents
new_world sub-main 1
hidden_sub
green="$(git -C "$W/seed" rev-parse main)"
bump "note and sub" && git -C "$W/seed" push -q origin main
state 1
printf '[%s,%s]\n' "$(run_of 2 "$(git -C "$W/seed" rev-parse main)" failure 2026-11-09T11:00:00Z)" "$(run_of 1 "$green" success 2026-11-09T10:00:00Z)" >"$GHD/main-runs"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(merges)" = 0 ] && grep -q '^#1 waits: main red since ' "$W/out" \
    && ok "documents only: a commit of main that moves such a submodule is code, its red run holds the next PR" || bad "sub main: exit $rc: $(one)"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
