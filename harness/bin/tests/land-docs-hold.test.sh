#!/usr/bin/env bash
# Tests of the docs queue of harness/bin/land, its default path beside land-docs-queue.test.sh: an entry whose own
# documents fail (an extra file other than the main branch's) is held back with its reason while the documents PR of the
# others merges; --watch does not flush for a held entry alone; every flush tries it again; a run of land on its state
# file builds it again from that file; `land --docs-drop <N>` takes an entry out of the queue (not one in a pushed
# documents PR); a finding of the privacy check holds the entry whose ticket, Code story or extra file (its path masked
# too) has it; --watch drives on an open documents PR while the entry that made the flush due is held; entries queued
# while a documents PR is open never get a second one; a documents PR a run with
# --docs now left in a state file is driven by a run without the flag; only a merged PR with a ticket is queued;
# `land --docs-flush --watch`, the call of the skills: a poll while its documents PR waits for CI, LAND_WATCH_S, no poll
# on red, the usage, the working directory without -C. The world is land.test.sh's (land-world.sh); gh is always the
# stub: no network, no real gh, no credential. A file of its own, so each file stays inside the per-file time limit of
# test/harness-scripts-suite.ts.
# Run: bash harness/bin/tests/land-docs-hold.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/land-world.sh"
# The gate registry: one entry, key land-test, that matches every world under $T (as in land.test.sh); gate_state <name>
# gives a world a state folder of its own, and Q is its queue.
printf '{"repos":[{"key":"land-test","match":%s}]}\n' "$(node -p 'JSON.stringify(require("fs").realpathSync.native(process.argv[1]))' "$TN")" >"$T/gate-config.json"
export CLAUDE_GATE_CONFIG="$TN/gate-config.json"
gate_state() { GATE_STATE="$T/gate-$1"; mkdir -p "$GATE_STATE"; export CLAUDE_GATE_STATE="$(tn "$GATE_STATE")"; Q="$GATE_STATE/docs-queue-land-test.json"; }
# nat <path>: a path under $T as land prints it — node's own form (C:\…\… on Windows, where land joins the queue's path
# with the win32 separator; unchanged elsewhere)
nat() { node -p 'require("path").resolve(process.argv[1])' "$(tn "$1")"; }
creates() { { grep '^pr create' "$GHD/log" 2>/dev/null || true; } | wc -l | tr -d ' '; }
# two_states: the state files $W/a.json (PR 1) and $W/b.json (PR 2) of the world, one PR each, as the orchestrator writes
# one per merge
two_states() { S="$W/a.json"; state 1; S="$W/b.json"; state 2; }
# on_main <path> <text>…: a commit on the origin's main branch adds <path> with the lines <text>… (as in land-epic-story.test.sh)
on_main() {
    local p="$1"; shift
    git -C "$W/seed" checkout -q main && git -C "$W/seed" pull -q --ff-only origin main 2>/dev/null
    mkdir -p "$(dirname "$W/seed/$p")" && printf '%s\n' "$@" >"$W/seed/$p"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "add $p" && git -C "$W/seed" push -q origin main
}

ago() { node -e 'process.stdout.write(new Date(Date.now() - Number(process.argv[1]) * 60000).toISOString().replace(/\.\d+Z$/, "Z"))' "$1"; }
set_age() { node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.prs[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$1"; }

# --- one entry red: held back with its reason, the others flushed; a rerun of its state file builds it again -----------
# Ticket e 01 carries e/story.md as an extra file, other bytes than the main branch has (red); e 02 is fine.
gate_state hold
new_world hold 1 2
on_main .scratch/e/story.md "# the story on main"
two_states
printf '# another story\n' >"$W/story-1.md"
S="$W/a.json"; edit "s.prs[0].files=[{path:'e/story.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/story-1.md")")}]"
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: e/story.md of #1 differs from the one in main: not overwritten' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && grep -qx 'docs queue: flushed #2; pending 1 (1 held)' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=red' && [ "$(creates)" = 1 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/02.md " ] \
    && [ "$(q "$Q" 's.prs.map((p) => p.number + ":" + p.held.kind).join(",")')" = "1:red" ] && [ "$(q "$Q" 's.docs.length')" = 0 ] \
    && ok "hold: one entry red -> held back with its reason, the other ticket's documents PR merged, LAND=red" || bad "hold: exit $rc: $(cat "$W/out") queue $(head -c 400 "$Q")"
# a held entry alone does not make --watch flush, however old
set_age "$(ago 300)"
: >"$GHD/log"
"$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && ! grep -q 'held:' "$W/out" && grep -qx 'docs queued: #2 (e 02); pending 1 (1 held), oldest 0 min' "$W/out" \
    && ok "hold: a held entry 300 min old -> --watch does not flush for it, the line counts it held and not in its age" || bad "hold watch: exit $rc: $(cat "$W/out")"
# every flush tries it again
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: e/story.md of #1 differs' "$W/out" && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && ok "hold: the next flush tries the held entry again, red again, nothing pushed" || bad "hold again: exit $rc: $(cat "$W/out")"
# its state file put right (no extra file), land on it builds the entry again, its age kept; the flush then closes it
age="$(q "$Q" 's.prs[0].queued')"
S="$W/a.json"; edit 'delete s.prs[0].files'
"$LAND" "$W/a.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs of #1 built again from the state file, no longer held' "$W/out" && [ "$(q "$Q" '"held" in s.prs[0] || "files" in s.prs[0]')" = false ] \
    && [ "$(q "$Q" 's.prs[0].queued')" = "$age" ] && ok "hold: land on the put-right state file builds the held entry again, no longer held, its age kept" \
    || bad "hold rebuild: exit $rc: $(cat "$W/out") queue $(head -c 400 "$Q")"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx '#901 merged [0-9a-f]\{40\}' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/901/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md " ] \
    && ok "hold: the flush after the rebuild -> its documents PR merged, the queue empty" || bad "hold flush: exit $rc: $(cat "$W/out")"
# a run of the other state file does not build an entry of another again
new_world hold-other 1 2
gate_state hold-other
on_main .scratch/e/story.md "# the story on main"
two_states
S="$W/a.json"; edit "s.prs[0].files=[{path:'e/story.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/story-1.md")")}]"
printf '# another story\n' >"$W/story-1.md"
"$LAND" "$W/a.json" >/dev/null 2>&1; "$LAND" --docs-flush -C "$W/repo" >/dev/null 2>&1
"$LAND" "$W/b.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && ! grep -q 'built again' "$W/out" && [ "$(q "$Q" 's.prs[0].held.kind')" = red ] \
    && ok "hold: land on another state file leaves the held entry as it is" || bad "hold other: exit $rc: $(cat "$W/out")"

# --- land --docs-drop <N>: the entry leaves the queue, its ticket is not marked done ---------------------------------------
"$LAND" --docs-drop 1 -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^docs queue: dropped #1 (e 01): its ticket is not marked done (it was held: e/story.md of #1 differs .*); pending 1$' "$W/out" \
    && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 2 ] && grep -q 'land --docs-drop 1 ' "$GATE_STATE/docs-queue-land-test.log" \
    && ok "drop: --docs-drop 1 -> the held entry leaves the queue, the line says its ticket is not marked done" || bad "drop: exit $rc: $(cat "$W/out") queue $(head -c 400 "$Q")"
"$LAND" --docs-drop 1 -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q '#1 is not in the docs queue' "$W/out" && ok "drop: an entry not in the queue -> exit 1" || bad "drop absent: exit $rc: $(cat "$W/out")"
mv "$Q" "$Q.away"
"$LAND" --docs-drop 2 -C "$W/repo" >"$W/out" 2>&1; rc=$?
mv "$Q.away" "$Q"
[ "$rc" = 1 ] && grep -qxF "land: --docs-drop: #2 is not in the docs queue $(nat "$Q")" "$W/out" \
    && ok "drop: no queue at all -> exit 1, the same line" || bad "drop no queue: exit $rc: $(cat "$W/out")"
for bad_args in "--docs-drop" "--docs-drop x" "--docs-drop 0" "--docs-drop a0" "--docs-drop 2 --watch"; do
    # shellcheck disable=SC2086
    "$LAND" $bad_args -C "$W/repo" >"$W/out" 2>&1; rc=$?
    [ "$rc" = 1 ] && grep -qF 'usage: land --docs-drop <N>|a<k> [-C <dir>]' "$W/out" || { bad "drop usage '$bad_args': exit $rc: $(cat "$W/out")"; continue; }
done
[ "$(q "$Q" 's.prs.length')" = 1 ] && ok "drop: a missing, non-numeric or zero number, or another flag -> usage, exit 1, the queue untouched" || bad "drop usage: queue $(cat "$Q")"
(cd "$W/repo" && "$LAND" --docs-drop 2) >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -q '^docs queue: dropped #2 (e 02): its ticket is not marked done; pending 0$' "$W/out" \
    && ok "drop: without -C the working directory's queue; an entry not held -> the same line without the reason" || bad "drop cwd: exit $rc: $(cat "$W/out")"
# an entry in a documents PR already pushed is that PR's
new_world drop-open 1 2
gate_state drop-open
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
touch "$GHD/merge-fail-900"
"$LAND" --docs-flush -C "$W/repo" >/dev/null 2>&1
"$LAND" --docs-drop 1 -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q '#1 is in documents PR #900' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 1 ] && [ "$(q "$Q" 's.docs[0].pr')" = 900 ] \
    && ok "drop: an entry in a pushed documents PR -> exit 1, the queue untouched" || bad "drop open: exit $rc: $(cat "$W/out")"
# --- a second documents PR is never made for entries queued while one is open ---------------------------------------------
"$LAND" "$W/b.json" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(creates)" = 1 ] && grep -q '^#900 waits: gh pr merge failed' "$W/out" && [ "$(q "$Q" 'JSON.stringify(s.docs[0].prs)')" = '[1]' ] && [ "$(q "$Q" 's.prs.length')" = 2 ] \
    && ok "open: an entry queued while documents PR #900 is open -> no second PR, #900 keeps its entries" || bad "open wait: exit $rc: $(cat "$W/out") $(cat "$Q")"
rm -f "$GHD/merge-fail-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 2 ] && grep -qx 'docs queue: flushed #1; pending 1' "$W/out" && grep -qx 'docs queue: flushed #2; pending 0' "$W/out" \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md " ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/901/head | sort | tr '\n' ' ')" = ".scratch/e/issues/02.md " ] \
    && ok "open: #900 merges with its own entry, the one queued since gets #901 in the same flush" || bad "open flush: exit $rc: $(cat "$W/out")"
# an entry in a documents PR never pushed is dropped from it too
new_world drop-unpushed 1 2
gate_state drop-unpushed
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
echo 1 >"$GHD/docs-check-rc"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(q "$Q" 's.docs[0].pr')" = null ] && [ "$(q "$Q" 'JSON.stringify(s.docs[0].prs)')" = '[1,2]' ] && ! grep -q 'held:' "$W/out" \
    && ok "drop: a red documents check holds the whole flush (no entry of its own), the documents PR never opened" || bad "drop unpushed red: exit $rc: $(cat "$W/out")"
"$LAND" --docs-drop 1 -C "$W/repo" >/dev/null 2>&1; rc=$?
rm -f "$GHD/docs-check-rc"
[ "$rc" = 0 ] && [ "$(q "$Q" 'JSON.stringify(s.docs[0].prs)')" = '[2]' ] && "$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1 \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/02.md " ] \
    && ok "drop: an entry of a documents PR never pushed leaves it too; the flush makes the PR of the rest" || bad "drop unpushed: exit $rc: $(cat "$W/out") $(cat "$Q")"

# --- a finding of the privacy check in one entry's file: that entry held, the clean one flushed; rebuilt once fixed ------
# Ticket e 01 carries e/story.md with a home path (the real evidence-check finds it), and an Evidence line; e 02 is clean.
gate_state leak
new_world leak 1 2
two_states
printf '%s\n' '# Epic story — e' "ran: cd /""Users/qzuser/w && pnpm test" >"$W/story-1.md"
S="$W/a.json"; edit "s.prs[0].files=[{path:'e/story.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/story-1.md")")}];s.prs[0].head='$(head_of 1)';s.prs[0].evidence=[{item:1,kind:'review',verdict:'pass',ref:'PR #1'}]"
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: evidence-check found 1 findings in the documents' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && grep -qx 'docs queue: flushed #2; pending 1 (1 held)' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=red' \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/02.md " ] \
    && [ "$(q "$Q" 's.prs.map((p) => p.number + ":" + p.held.kind).join(",")')" = "1:red" ] && ! grep -q qzuser "$W/out" "$GATE_STATE/docs-queue-land-test.log" \
    && ok "leak: a finding in one entry's extra file -> that entry held, the other ticket's documents PR merged, the value nowhere" \
    || bad "leak: exit $rc: $(cat "$W/out") queue $(head -c 400 "$Q")"
# the story put right: land on its state file builds the entry again, and the next flush closes it with its Evidence line
printf '%s\n' '# Epic story — e' 'ran: pnpm test' >"$W/story-1.md"
"$LAND" "$W/a.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs of #1 built again from the state file, no longer held' "$W/out" || bad "leak rebuild: exit $rc: $(cat "$W/out")"
: >"$GHD/ticket.log"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx '#901 merged [0-9a-f]\{40\}' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/901/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md .scratch/e/story.md " ] \
    && grep -q '^evidence e 01 1 review pass --ref PR #1 ' "$GHD/ticket.log" && grep -qx 'done e 01 --pr 1 root-in-cwd=true' "$GHD/ticket.log" \
    && ok "leak: after the fix and a rerun of its state file the flush closes the ticket, its Evidence line and story included" \
    || bad "leak fixed: exit $rc: $(cat "$W/out") ticket $(cat "$GHD/ticket.log")"
# findings in the files of two entries: both held by one documents attempt
gate_state leak-two
new_world leak-two 1 2
two_states
for n in 1 2; do
    printf '%s\n' "ran: cd /""Users/qzuser/w$n" >"$W/x-$n.md"
    S="$W/$([ "$n" = 1 ] && echo a || echo b).json"; edit "s.prs[0].files=[{path:'e/x-$n.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/x-$n.md")")}]"
done
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: evidence-check found 2 findings' "$W/out" && grep -q '^docs of #2 (e 02) held: evidence-check found 2 findings' "$W/out" \
    && [ "$(creates)" = 0 ] && [ "$(grep -c 'evidence-check --changed' "$GATE_STATE/docs-queue-land-test.log")" = 1 ] \
    && ok "leak: findings in the files of two entries -> both held by the one attempt, nothing pushed" || bad "leak two: exit $rc: $(cat "$W/out")"
# a finding in a file of no entry holds the whole flush, as before — even with a finding in an entry's file beside it
gate_state leak-none
new_world leak-none 1
S="$W/a.json"; state 1
printf '%s\n' "ran: cd /""Users/qzuser/w" >"$W/x-1.md"
edit "s.prs[0].files=[{path:'e/x-1.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/x-1.md")")}]"
"$LAND" "$W/a.json" >/dev/null 2>&1
mkdir -p "$W/hook"
cat >"$W/hook/check.mjs" <<'HOOK'
import fs from "node:fs"
fs.mkdirSync(".scratch/other", { recursive: true })
fs.writeFileSync(".scratch/other/note.md", "ran: cd /" + "Users/qzuser/w\n")
HOOK
S="$W/a.json"
node -e 'const fs=require("fs"),[f,c]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.docs_check=c;fs.writeFileSync(f,JSON.stringify(q))' "$Q" "node \"$(tn "$W/hook/check.mjs")\""
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^documents land-docs/[0-9T]* waits: evidence-check found 2 findings' "$W/out" && ! grep -q 'held:' "$W/out" && [ "$(q "$Q" '"held" in s.prs[0]')" = false ] \
    && ok "leak: a finding in a file no entry wrote -> the documents PR waits red as a whole, no entry held" || bad "leak none: exit $rc: $(cat "$W/out")"
# a finding in an entry's Code story (<root>/<epic>/stories/<NN>-….md) holds that entry, as one in its ticket does
gate_state leak-story
new_world leak-story 1 2
two_states
mkdir -p "$W/hook"
cat >"$W/hook/story.mjs" <<'HOOK'
import fs from "node:fs"
fs.mkdirSync(".scratch/e/stories", { recursive: true })
fs.writeFileSync(".scratch/e/stories/01-one.md", "ran: cd /" + "Users/qzuser/w\n")
HOOK
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
node -e 'const fs=require("fs"),[f,c]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.docs_check=c;fs.writeFileSync(f,JSON.stringify(q))' "$Q" "node \"$(tn "$W/hook/story.mjs")\""
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: evidence-check found 1 findings' "$W/out" && ! grep -q '^docs of #2' "$W/out" \
    && ok "leak: a finding in an entry's Code story -> that entry held, not the other" || bad "leak story: exit $rc: $(cat "$W/out")"
# a finding in an extra file whose path has a deny-list word (evidence-check prints the path masked) holds that entry
gate_state leak-masked
new_world leak-masked 1 2
two_states
mkdir -p "$T/hh-masked/user" && printf '{"deny":["qzdenyword"]}\n' >"$T/hh-masked/user/privacy.json"
printf '%s\n' "ran: cd /""Users/qzuser/w" >"$W/x-1.md"
S="$W/a.json"; edit "s.prs[0].files=[{path:'e/qzdenyword-notes.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/x-1.md")")}]"
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
HARNESS_HOME="$(tn "$T/hh-masked")" "$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: evidence-check found' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && grep -q '^.* \.scratch/e/qz…(10)-notes\.md:1: home-path: ' "$GATE_STATE/docs-queue-land-test.log" \
    && ok "leak: a finding in an extra file whose path is masked -> that entry held, the other flushed" \
    || bad "leak masked: exit $rc: $(cat "$W/out")"
# the ticket number ends at "-" or ".md": a finding in the file of ticket 0169 holds #169, not #16 (ticket 016)
gate_state leak-num
new_world leak-num 16 169
S="$W/a.json"; state 16; S="$W/b.json"; state 169
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
mkdir -p "$W/hook"
cat >"$W/hook/num.mjs" <<'HOOK'
import fs from "node:fs"
fs.appendFileSync(".scratch/e/issues/0169.md", "ran: cd /" + "Users/qzuser/w\n")
HOOK
node -e 'const fs=require("fs"),[f,c]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.docs_check=c;fs.writeFileSync(f,JSON.stringify(q))' "$Q" "node \"$(tn "$W/hook/num.mjs")\""
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #169 (e 0169) held: evidence-check found 1 findings' "$W/out" && ! grep -q '^docs of #16 ' "$W/out" \
    && ok "leak: a finding in the file of ticket 0169 -> #169 held, not #16 of ticket 016" || bad "leak num: exit $rc: $(cat "$W/out")"
# --watch drives on the documents PR its flush opened while the old entry that made the flush due is held: #1 (300 min old)
# has a finding in its extra file, #2 is queued by this run; the flush holds #1 and opens #900 for #2, which waits for
# GitHub (8 answers UNKNOWN); the next pass merges #900 though no entry not held is due
gate_state watch-held
new_world watch-held 1 2
two_states
printf '%s\n' "ran: cd /""Users/qzuser/w" >"$W/x-1.md"
S="$W/a.json"; edit "s.prs[0].files=[{path:'e/x-1.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/x-1.md")")}]"
"$LAND" "$W/a.json" >/dev/null 2>&1
set_age "$(ago 300)"
{ for _ in 1 2 3 4 5 6 7 8; do echo UNKNOWN; done; echo MERGEABLE; } >"$GHD/mergeable-900"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs of #1 (e 01) held: evidence-check found 1 findings' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && [ "$(merged_of 900)" = 1 ] && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1 ] \
    && grep -q '#900 waits: mergeable UNKNOWN after 6 retries' "$W/b.log" \
    && ok "watch: the old entry held, the documents PR of the other waits for GitHub -> the next pass merges it, one poll" \
    || bad "watch held: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"
# --watch ends once nothing waits, though another run merged the documents PR its flush opened: the flush opens #900 for
# #1 (300 min old) and #900 waits for CI (its head moves after the first view); during the poll another land run merges
# #900 and empties the queue (the gate state is $GHD here, so the stub sleep's on-sleep/ files replace the queue and
# PR 900); the next pass has no flush due and no documents PR open, so nothing waits: one poll, LAND=green, exit 0 —
# not a poll after poll until LAND_WATCH_S on the first pass's wait for CI
new_world watch-gone 1
GATE_STATE="$GHD"; export CLAUDE_GATE_STATE="$(tn "$GHD")"; Q="$GHD/docs-queue-land-test.json"
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 300)"
git -C "$W/origin.git" rev-parse refs/heads/main >"$GHD/moved-900"
mkdir -p "$GHD/on-sleep"
node -e 'const fs=require("fs"),[f,t]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.prs=[];q.docs=[];fs.writeFileSync(t,JSON.stringify(q))' "$Q" "$GHD/on-sleep/docs-queue-land-test.json"
printf '{"state":"MERGED","mergeCommit":{"oid":"%s"}}\n' "$(git -C "$W/origin.git" rev-parse refs/heads/main)" >"$GHD/on-sleep/pr-900.json"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(merged_of 900)" = 0 ] && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] && [ "$(grep -c 'waiting 1 s for CI' "$W/a.log")" = 1 ] \
    && grep -q '#900 waits: the head moved' "$W/a.log" && tail -n 1 "$W/out" | grep -qx 'LAND=green' && ! grep -q 'waits' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && ok "watch: the documents PR of its flush merged by another run during the poll -> the next pass ends the run, one poll, LAND=green" \
    || bad "watch gone: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"
# --watch keeps what an earlier pass's flush found when a later pass has nothing to flush: b.json holds documents PR #900
# of an earlier --docs now run, which waits for CI (its run in progress until the poll); the queue holds #1 (300 min old,
# a finding in its extra file) and #3. Pass 1: the flush holds #1 (red) and merges #901 for #3; #900 keeps the loop going.
# Pass 2: #900 merges, no flush is due (a held entry does not count) and none is open. The held red and the lines of
# #901 stay in the result: LAND=red, exit 2 — not green because the second pass flushed nothing
new_world watch-kept 1 2 3
gate_state watch-kept
S="$W/a.json"; state 1
printf '%s\n' "ran: cd /""Users/qzuser/w" >"$W/x-1.md"
edit "s.prs[0].files=[{path:'e/x-1.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/x-1.md")")}]"
"$LAND" "$S" >/dev/null 2>&1
S="$W/c.json"; state 3
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 300)"
S="$W/b.json"; state 2
touch "$GHD/merge-fail-900"
"$LAND" "$S" --docs now >"$W/out" 2>&1
grep -q '^#900 waits: gh pr merge failed' "$W/out" || bad "watch kept: --docs now did not leave #900 waiting: $(cat "$W/out")"
rm -f "$GHD/merge-fail-900"
running "$(head_of 900)"
touch "$GHD/runs-done-on-sleep"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && tail -n 1 "$W/out" | grep -qx 'LAND=red' && grep -q '^docs of #1 (e 01) held: evidence-check found 1 findings' "$W/out" \
    && grep -qx '#901 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #3; pending 1 (1 held)' "$W/out" && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" \
    && [ "$(merged_of 901)" = 1 ] && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1 ] \
    && ok "watch: the second pass flushes nothing -> the held red and the merge of the first pass's flush stay, LAND=red, exit 2" \
    || bad "watch kept: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"
# only a wait for CI of the documents PR is dropped when a later pass flushes nothing, never a red: b.json holds #900 as
# above; the flush of #1 (300 min old) fails its documents check (red, nothing pushed); during the poll another run
# empties the queue (gate state $GHD, the stub sleep's on-sleep/ file). Pass 2 flushes nothing: the red stays, LAND=red
new_world watch-red 1 2
GATE_STATE="$GHD"; export CLAUDE_GATE_STATE="$(tn "$GHD")"; Q="$GHD/docs-queue-land-test.json"
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 300)"
mkdir -p "$GHD/on-sleep"
node -e 'const fs=require("fs"),[f,t]=process.argv.slice(1),q=JSON.parse(fs.readFileSync(f));q.prs=[];q.docs=[];fs.writeFileSync(t,JSON.stringify(q))' "$Q" "$GHD/on-sleep/docs-queue-land-test.json"
S="$W/b.json"; state 2
touch "$GHD/merge-fail-900"
"$LAND" "$S" --docs now >"$W/out" 2>&1
grep -q '^#900 waits: gh pr merge failed' "$W/out" || bad "watch red: --docs now did not leave #900 waiting: $(cat "$W/out")"
rm -f "$GHD/merge-fail-900"
running "$(head_of 900)"
touch "$GHD/runs-done-on-sleep"
echo 1 >"$GHD/docs-check-rc"
LAND_POLL_S=1 LAND_WATCH_S=8 "$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && tail -n 1 "$W/out" | grep -qx 'LAND=red' && grep -q '^documents land-docs/[0-9T]* waits: .*docs-check.mjs" exited 1' "$W/out" \
    && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && [ "$(grep -cx 1 "$GHD/sleep.log")" = 1 ] \
    && ok "watch: a red flush, then the queue emptied by another run -> the red stays, LAND=red, exit 2" \
    || bad "watch red: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log" | head -c 80)"

# --- a documents PR in the state file (a run with --docs now) goes on in a run without the flag ---------------------------
gate_state drive
new_world drive 1
S="$W/a.json"; state 1
touch "$GHD/merge-fail-900"
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#900 waits: gh pr merge failed' "$W/out" || bad "drive: --docs now did not leave #900 waiting: exit $rc: $(cat "$W/out")"
rm -f "$GHD/merge-fail-900"
: >"$GHD/log"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && [ "$(merged_of 900)" = 1 ] && [ "$(creates)" = 0 ] && [ ! -e "$Q" ] && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    && ok "drive: documents PR #900 of a --docs now run -> a run without the flag merges it, nothing queued, LAND=green" || bad "drive: exit $rc: $(cat "$W/out")"

# --- only a merged PR with a ticket is queued ------------------------------------------------------------------------------
gate_state unmerged
new_world unmerged 1
S="$W/a.json"; state 1
touch "$GHD/merge-fail-1"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ ! -e "$Q" ] && ! grep -q '^docs' "$W/out" && [ "$(q "$S" '"queued" in s.prs[0]')" = false ] \
    && ok "unmerged: a PR that waits -> not queued, no docs line" || bad "unmerged: exit $rc: $(cat "$W/out") queue $([ -e "$Q" ] && cat "$Q")"
rm -f "$GHD/merge-fail-1"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1 ] && ok "unmerged: merged in the next run -> queued then" || bad "unmerged later: exit $rc: $(cat "$W/out")"
gate_state noticket
new_world noticket 1
S="$W/a.json"; state 1; edit 'delete s.prs[0].epic; delete s.prs[0].ticket'
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ ! -e "$Q" ] && ! grep -q '^docs' "$W/out" && [ "$(creates)" = 0 ] && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    && ok "no ticket: a merged PR without epic and ticket -> not queued, no documents PR, LAND=green" || bad "no ticket: exit $rc: $(cat "$W/out")"

# --- land --docs-flush --watch: the call of the skills ---------------------------------------------------------------------
# GitHub has not computed mergeable of the flush's documents PR yet: --watch waits a poll and merges it
gate_state fw
new_world fw 1
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
{ for _ in 1 2 3 4 5 6 7 8; do echo UNKNOWN; done; echo MERGEABLE; } >"$GHD/mergeable-900"
"$LAND" --docs-flush -C "$W/repo" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1; pending 0' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    && [ "$(grep -cx 300 "$GHD/sleep.log")" = 1 ] && [ "$(q "$Q" 's.prs.length')" = 0 ] && [ "$(merged_of 900)" = 1 ] \
    && grep -q "land --docs-flush .* --watch" "$GATE_STATE/docs-queue-land-test.log" && grep -q 'waiting 300 s for CI' "$GATE_STATE/docs-queue-land-test.log" \
    && ok "flush --watch: the documents PR waits for GitHub -> one poll, then merged, LAND=green, exit 0, logged next to the queue" \
    || bad "flush --watch: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log")"
# without --watch: one pass, the wait is the answer
gate_state fw-once
new_world fw-once 1
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
{ for _ in 1 2 3 4 5 6 7 8; do echo UNKNOWN; done; echo MERGEABLE; } >"$GHD/mergeable-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#900 waits: mergeable UNKNOWN after 6 retries' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' && ! grep -qx 300 "$GHD/sleep.log" \
    && [ "$(q "$Q" 's.prs.length')" = 1 ] && ok "flush: without --watch one pass -> #900 waits for CI, LAND=unverified, exit 3, no poll" || bad "flush once: exit $rc: $(cat "$W/out")"
# --watch stops at LAND_WATCH_S
gate_state fw-deadline
new_world fw-deadline 1
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
for _ in $(seq 1 40); do echo UNKNOWN; done >"$GHD/mergeable-900"
LAND_WATCH_S=1 "$LAND" --docs-flush -C "$W/repo" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#900 waits: mergeable UNKNOWN' "$W/out" && ! grep -qx 300 "$GHD/sleep.log" \
    && ok "flush --watch: past LAND_WATCH_S -> no more polls, the wait is the answer, exit 3" || bad "flush deadline: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log")"
# a red flush does not wait: nothing a poll could change
gate_state fw-red
new_world fw-red 1
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
echo 1 >"$GHD/docs-check-rc"
"$LAND" --docs-flush -C "$W/repo" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^documents land-docs/[0-9T]* waits: .*docs-check.mjs" exited 1' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=red' && ! grep -qx 300 "$GHD/sleep.log" 2>/dev/null \
    && ok "flush --watch: a red documents check -> no poll, LAND=red, exit 2" || bad "flush red: exit $rc: $(cat "$W/out")"
rm -f "$GHD/docs-check-rc"
"$LAND" --docs-flush --bogus -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'usage: land --docs-flush \[-C <dir>\] \[--watch\]' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && ok "flush: an unknown argument -> usage, exit 1, nothing flushed" || bad "flush usage: exit $rc: $(cat "$W/out")"
(cd "$W/repo" && "$LAND" --docs-flush) >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs queue: flushed #1; pending 0' "$W/out" && ok "flush: without -C the queue of the working directory's checkout" || bad "flush cwd: exit $rc: $(cat "$W/out")"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
