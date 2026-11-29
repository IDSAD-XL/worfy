#!/usr/bin/env bash
# Tests of the docs queue of harness/bin/land: after a merge land puts the documents of the PR — its
# Evidence lines, `ticket done`, the review step of its Code story, its extra files — into <gate state>/docs-queue-<key>.json
# instead of opening a documents PR; `land --docs-flush` opens one documents PR for every entry and merges it; entries leave
# the queue only once that PR is merged; a documents PR closed without a merge puts its entries back; `--watch` flushes by
# itself once the oldest entry is an hour old; `--docs now` keeps the documents PR of the run; a checkout the gate registry
# has no key for keeps it too; a queue that is no queue is never overwritten; a queued ticket counts as done for
# --epic-story, and epic-status --json reads the queue land wrote. Held entries, --docs-drop and the rest of the default
# path are in land-docs-hold.test.sh. The world is land.test.sh's (land-world.sh):
# a bare origin with PR refs, a clone as the orchestrator's checkout, node stubs for gh, ticket and the rest. gh is always
# the stub: no network, no real gh, no credential. A file of its own, so land.test.sh stays inside the per-file time limit
# of test/harness-scripts-suite.ts.
# Run: bash harness/bin/tests/land-docs-queue.test.sh; exit code 0 — everything passed.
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
FIX="$HERE/fixtures/code-story"
show_at() { node -e 'process.stdout.write(require("child_process").execFileSync("git", ["-C", process.argv[1], "show", `${process.argv[2]}:${process.argv[3]}`], { encoding: "utf8" }))' "$W/origin.git" "$1" "$2"; }
STEP='## 6. What review found and what remains'
# on_main <path> <text>…: a commit on the origin's main branch adds <path> with the lines <text>… (as in land-epic-story.test.sh)
on_main() {
    local p="$1"; shift
    git -C "$W/seed" checkout -q main && git -C "$W/seed" pull -q --ff-only origin main 2>/dev/null
    mkdir -p "$(dirname "$W/seed/$p")" && printf '%s\n' "$@" >"$W/seed/$p"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "add $p" && git -C "$W/seed" push -q origin main
}
# ticket_on_main <NN-slug> <status>: the ticket .scratch/e/issues/<NN-slug>.md on the main branch, a ticket with code
ticket_on_main() { on_main ".scratch/e/issues/$1.md" "# $1" "" "Type: task" "Status: $2" "Blocked by: —" "" "## What happens" "" "Text."; }

# --- two runs of land, one PR each: no documents PR, two entries; --docs-flush: one documents PR for both -------------
# PRs 1 and 2 are tickets demo-cart 04 and 05, each head with the code of the fixtures and its Code story; code_stories.pr
# on; each state file has an Evidence entry, a saved verdict and, for PR 2, the story of the epic as an extra file.
gate_state batch
new_world batch 1 2
for n in 1 2; do
    nn="0$((n + 3))"
    git -C "$W/seed" fetch -q origin "refs/pull/$n/head" && git -C "$W/seed" checkout -q --detach FETCH_HEAD
    cp -R "$FIX/repo/src" "$W/seed/src" && mkdir -p "$W/seed/.scratch/demo-cart/stories"
    sed "s/demo-cart 04/demo-cart $nn/; s/Ticket: 04/Ticket: $nn/" "$FIX/pr-en.md" >"$W/seed/.scratch/demo-cart/stories/$nn-cart-total.md"
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m "pr $n code" && git -C "$W/seed" push -q -f origin "HEAD:refs/pull/$n/head"
done
git -C "$W/seed" checkout -q main
echo on >"$GHD/code-stories"
two_states
printf 'VERIFIED\nsrc/cart.ts:13: [low] a zero quantity is skipped — kept\n' >"$W/verdict-1.md"
printf 'VERIFIED\nran: pnpm test — exit 0\n' >"$W/verdict-2.md"
printf '# Epic story — demo-cart\n\nThe cart totals in cents.\n' >"$W/epic-story.md"
for n in 1 2; do
    S="$W/$([ "$n" = 1 ] && echo a || echo b).json"
    edit "s.prs[0].epic='demo-cart';s.prs[0].ticket='0$((n + 3))';s.prs[0].head='$(head_of "$n")';s.prs[0].evidence=[{item:1,kind:'review',verdict:'pass',ref:'PR #$n'}];s.prs[0].verdict=$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/verdict-$n.md")")"
done
edit "s.prs[0].files=[{path:'demo-cart/story.md',from:$(node -p 'JSON.stringify(process.argv[1])' "$(tn "$W/epic-story.md")")}]"
"$LAND" "$W/a.json" >"$W/out-a" 2>&1; rc_a=$?
"$LAND" "$W/b.json" >"$W/out-b" 2>&1; rc_b=$?
[ "$rc_a" = 0 ] && [ "$rc_b" = 0 ] && [ "$(merged_of 1)" = 1 ] && [ "$(merged_of 2)" = 1 ] && [ "$(creates)" = 0 ] && [ ! -s "$GHD/ticket.log" ] \
    && tail -n 1 "$W/out-a" | grep -qx 'LAND=green' && tail -n 1 "$W/out-b" | grep -qx 'LAND=green' \
    && ok "queue: two runs of land, one PR each -> both merged, LAND=green, no documents PR and no ticket done" || bad "queue: exit $rc_a/$rc_b, creates $(creates): $(cat "$W/out-a" "$W/out-b")"
grep -qx 'docs queued: #1 (demo-cart 04); pending 1, oldest 0 min' "$W/out-a" && grep -qx 'docs queued: #2 (demo-cart 05); pending 2, oldest 0 min' "$W/out-b" \
    && ok "queue: each run prints 'docs queued: #N (<epic> NN); pending N, oldest M min'" || bad "queue: lines $(grep 'docs' "$W/out-a" "$W/out-b")"
[ "$(q "$Q" 's.prs.map((p) => p.number + ":" + p.epic + ":" + p.ticket).join(",")')" = "1:demo-cart:04,2:demo-cart:05" ] && [ "$(q "$Q" 's.docs.length')" = 0 ] \
    && [ "$(q "$W/a.json" 's.prs[0].queued.queue')" = "$(nat "$Q")" ] && [ "$(q "$W/a.json" 's.docs.length')" = 0 ] \
    && [ "$(q "$Q" 's.repo')" = "$(tn "$W/repo")" ] && [ "$(q "$Q" 's.ci_check')" = ci-ok ] \
    && ok "queue: two entries in <gate state>/docs-queue-<key>.json, each state file records it queued and has no documents PR" || bad "queue: file $(cat "$Q" 2>&1 | head -c 600)"
grep -q "docs queue .*: queued #1, pending 1" "$W/a.log" && [ "$(grep -c 'took the main-branch lock' "$W/a.log")" = 2 ] \
    && ok "queue: the entry is written under the main-branch lock (one lock for the merge, one for the queue)" || bad "queue: lock $(grep -c 'took the main-branch lock' "$W/a.log") $(grep 'docs queue' "$W/a.log")"
# the queue carries the verdict's text and the extra file's bytes: the flush does not need the files the orchestrator wrote
rm -f "$W/verdict-1.md" "$W/verdict-2.md" "$W/epic-story.md"
: >"$GHD/log"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1, #2; pending 0' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    && [ "$(merged_of 900)" = 1 ] && ok "flush: --docs-flush -> one documents PR for both entries, merged, LAND=green, exit 0" || bad "flush: exit $rc: $(cat "$W/out")"
grep -qx 'done demo-cart 04 --pr 1 root-in-cwd=true' "$GHD/ticket.log" && grep -qx 'done demo-cart 05 --pr 2 root-in-cwd=true' "$GHD/ticket.log" \
    && grep -q '^evidence demo-cart 04 1 review pass --ref PR #1 ' "$GHD/ticket.log" && grep -q '^evidence demo-cart 05 1 review pass --ref PR #2 ' "$GHD/ticket.log" \
    && ok "flush: ticket evidence and ticket done for both tickets, in the documents worktree" || bad "flush: ticket calls $(cat "$GHD/ticket.log")"
files="$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')"
s4="$(show_at refs/pull/900/head .scratch/demo-cart/stories/04-cart-total.md 2>&1)"; s5="$(show_at refs/pull/900/head .scratch/demo-cart/stories/05-cart-total.md 2>&1)"
[ "$files" = ".scratch/demo-cart/issues/04.md .scratch/demo-cart/issues/05.md .scratch/demo-cart/stories/04-cart-total.md .scratch/demo-cart/stories/05-cart-total.md .scratch/demo-cart/story.md " ] \
    && grep -qxF "$STEP" <<<"$s4" && grep -qxF '> src/cart.ts:13: [low] a zero quantity is skipped — kept' <<<"$s4" \
    && grep -qxF "$STEP" <<<"$s5" && grep -qxF '> ran: pnpm test — exit 0' <<<"$s5" \
    && [ "$(show_at refs/pull/900/head .scratch/demo-cart/story.md)" = "$(printf '# Epic story — demo-cart\n\nThe cart totals in cents.')" ] \
    && ok "flush: one documents commit with both tickets, the review step of both Code stories (verdicts read when queued) and the epic story" \
    || bad "flush: documents commit $files; story 04 tail $(tail -n 4 <<<"$s4"); story 05 tail $(tail -n 4 <<<"$s5")"
[ "$(q "$Q" 's.prs.length')" = 0 ] && [ "$(q "$Q" 's.docs.length')" = 0 ] && [ -s "$GATE_STATE/docs-queue-land-test.log" ] && [ ! -e "$Q.docs" ] \
    && ok "flush: the entries leave the queue once the documents PR is merged; the log is next to the queue, no worktree left" || bad "flush: queue after $(cat "$Q")"
# an empty queue: nothing to do, green
: >"$GHD/log"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "$(printf 'docs queue: empty\nLAND=green')" ] && [ "$(creates)" = 0 ] \
    && ok "flush: an empty queue -> 'docs queue: empty', LAND=green, no PR" || bad "flush empty: exit $rc: $(cat "$W/out")"
# a second run of the first state file queues nothing again
"$LAND" "$W/a.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 0 ] && grep -qx 'docs queued: #1 (demo-cart 04); pending 0, oldest 0 min' "$W/out" && [ "$(creates)" = 0 ] \
    && ok "queue: a second run of a state file whose PR is queued queues it no more" || bad "queue rerun: exit $rc: $(cat "$W/out") queue $(cat "$Q")"

# --- the last Wave of an epic: a ticket whose done mark waits in the queue is closed for --epic-story --------------------
# Two state files, one PR each, tickets e 01 and e 02 claimed on main: land a.json merges PR 1 and queues its documents;
# land b.json --epic-story then finds PR 2 the epic's last PR with code, though main still says 01 is claimed.
gate_state story
new_world story 1 2
ticket_on_main 01-a "claimed 2026-11-28T10:00Z"
ticket_on_main 02-b "claimed 2026-11-28T10:00Z"
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
out="$("$LAND" "$W/b.json" --epic-story 2>&1)"; rc=$?
[ "$rc" = 0 ] && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1 ] && [ "$out" = "epic story of e is due: #2 (e 02) is its last PR with code" ] \
    && ok "epic story: a ticket merged and queued counts as closed -> the other state file's PR is the epic's last with code" || bad "epic story: exit $rc: $out"
# epic-status --json reads the queue land wrote: by its common dir, the ticket of the entry and no other
EPIC_STATUS="$HERE/../epic-status"
js="$(cd "$W/repo" && node "$EPIC_STATUS" --json --ref refs/remotes/origin/main --root "$(tn "$W/repo")/.scratch" 2>&1)"; rc=$?
[ "$rc" = 0 ] && [ "$(node -e 'const j=JSON.parse(process.argv[1]);process.stdout.write(j.tickets.filter((t)=>t.epic==="e").map((t)=>t.num+":"+t.state+":"+(t.donePending??"-")).join(","))' "$js")" = "1:work:1,2:work:-" ] \
    && ok "epic-status --json: the ticket of the entry land queued has donePending 1, the other none" || bad "epic-status --json: exit $rc: $js"
# a ticket claimed and not queued still counts as open
rm -f "$Q"
out="$("$LAND" "$W/b.json" --epic-story 2>&1)"; rc=$?
[ "$rc" = 0 ] && [ "$out" = "epic story of e is not due: tickets with code still open: 01" ] \
    && ok "epic story: without the queue entry the claimed ticket is open -> not due" || bad "epic story open: exit $rc: $out"

# --- a documents PR closed without a merge: its entries are back in the queue, the next flush opens a new PR --------------
gate_state closed
new_world closed 1 2
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1 && "$LAND" "$W/b.json" >/dev/null 2>&1
touch "$GHD/merge-fail-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#900 waits: gh pr merge failed' "$W/out" && [ "$(q "$Q" 's.docs[0].pr')" = 900 ] && [ "$(q "$Q" 's.prs.length')" = 2 ] \
    && ok "closed: a documents PR that cannot merge yet waits, LAND=unverified, its entries stay" || bad "closed wait: exit $rc: $(cat "$W/out")"
rm -f "$GHD/merge-fail-900"
echo '{"state":"CLOSED"}' >"$GHD/pr-900.json"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -qx 'documents PR #900 was closed without a merge: #1, #2 are back in the docs queue, pending 2' "$W/out" && [ "$(creates)" = 1 ] \
    && [ "$(q "$Q" 's.prs.map((p) => p.number).join(",")')" = 1,2 ] && [ "$(q "$Q" 's.docs.length')" = 0 ] && [ "$(q "$Q" 'JSON.stringify(s.closed)')" = '[900]' ] \
    && ok "closed: closed without a merge -> both entries back in the queue, no new PR in that flush, LAND=unverified" || bad "closed: exit $rc: $(cat "$W/out") queue $(cat "$Q")"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 2 ] && grep -qx '#901 merged [0-9a-f]\{40\}' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/901/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md .scratch/e/issues/02.md " ] \
    && grep -q '^pr create .*--head land-docs/[0-9T]*-1 ' "$GHD/log" \
    && ok "closed: the next flush -> a new branch and a new documents PR with both tickets, merged, queue empty" || bad "closed reopen: exit $rc: $(cat "$W/out") $(grep '^pr create' "$GHD/log")"

# --- an entry whose ticket call fails is held back; the next flush tries it again with the entries queued since ----------
gate_state retry
new_world retry 1 2
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
touch "$GHD/ticket-fail"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^docs of #1 (e 01) held: ticket done e 01 failed' "$W/out" && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.docs.length')" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && [ "$(q "$Q" 's.prs[0].held.kind')" = waits ] && tail -n 1 "$W/out" | grep -qx 'LAND=unverified' \
    && ok "retry: ticket done fails -> the entry is held with the reason, nothing pushed, LAND=unverified" || bad "retry fail: exit $rc: $(cat "$W/out") queue $(cat "$Q")"
rm -f "$GHD/ticket-fail"
"$LAND" "$W/b.json" >/dev/null 2>&1
touch "$GHD/merge-fail-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(q "$Q" 's.docs[0].pr')" = 900 ] && [ "$(q "$Q" 's.prs.map((p) => p.number + ":" + ("held" in p)).join(",")')" = "1:false,2:false" ] \
    && ok "retry: in a documents PR now, the entry is no longer held" || bad "retry held cleared: exit $rc: $(cat "$W/out") queue $(head -c 400 "$Q")"
rm -f "$GHD/merge-fail-900"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md .scratch/e/issues/02.md " ] && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && ok "retry: the next flush -> one documents PR with the held entry and the one queued since" || bad "retry: exit $rc: $(cat "$W/out")"

# --- --watch flushes by itself once the oldest entry is 60 min old ---------------------------------------------------------
gate_state watch
new_world watch 1 2
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
ago() { node -e 'process.stdout.write(new Date(Date.now() - Number(process.argv[1]) * 60000).toISOString().replace(/\.\d+Z$/, "Z"))' "$1"; }
set_age() { node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.prs[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$1"; }
set_age "$(ago 59)"
"$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 2 ] && grep -qx 'docs queued: #2 (e 02); pending 2, oldest 59 min' "$W/out" \
    && ok "watch: the oldest entry 59 min old -> no flush, two entries" || bad "watch young: exit $rc: $(cat "$W/out")"
set_age "$(ago 61)"
"$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1, #2; pending 0' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md .scratch/e/issues/02.md " ] \
    && ok "watch: the oldest entry 61 min old -> --watch flushes both in one documents PR, merged, LAND=green" || bad "watch old: exit $rc: $(cat "$W/out")"
# without --watch an old entry stays: only --watch and --docs-flush flush
new_world watch-plain 1 2
gate_state watch-plain
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
set_age "$(ago 120)"
"$LAND" "$W/b.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 2 ] \
    && ok "watch: a run without --watch leaves even an old queue for the flush" || bad "watch plain: exit $rc: $(cat "$W/out")"
# --watch drives on the documents PR its flush opened: GitHub has not computed mergeable yet (8 answers UNKNOWN: the view
# of the flush and the 7 of the merge), so the flush waits for CI, and the next pass merges it
new_world watch-ci 1
gate_state watch-ci
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 90)"
{ for _ in 1 2 3 4 5 6 7 8; do echo UNKNOWN; done; echo MERGEABLE; } >"$GHD/mergeable-900"
"$LAND" "$S" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(merged_of 900)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && grep -q '#900 waits: mergeable UNKNOWN after 6 retries' "$W/a.log" && grep -qx 300 "$GHD/sleep.log" \
    && ok "watch: the documents PR of its flush waits for GitHub, --watch waits a poll and merges it in the next pass" || bad "watch ci: exit $rc: $(cat "$W/out") sleeps $(tr '\n' ' ' <"$GHD/sleep.log")"

# --- --docs now: the documents PR of the run, as before; the queue untouched ---------------------------------------------
gate_state now
new_world now 1
S="$W/a.json"; state 1
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && [ ! -e "$Q" ] && ! grep -q '^docs queued' "$W/out" \
    && [ "$(cat "$GHD/ticket.log")" = 'done e 01 --pr 1 root-in-cwd=true' ] \
    && ok "--docs now: the documents PR opens and merges in this run, no queue" || bad "--docs now: exit $rc: $(cat "$W/out") queue $([ -e "$Q" ] && cat "$Q")"
"$LAND" "$S" --docs later >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'usage: land' "$W/out" && ok "--docs takes only 'now': anything else is a usage error, exit 1" || bad "--docs later: exit $rc: $(cat "$W/out")"
# a PR a run queued is the queue's: a later --docs now run does not open a documents PR for it
new_world now-queued 1
gate_state now-queued
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
"$LAND" "$S" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && ok "--docs now: a PR already in the queue stays the queue's, no second documents PR" || bad "--docs now queued: exit $rc: $(cat "$W/out")"

# --- no gate key: no place for a queue, the documents PR opens now; --docs-flush refuses --------------------------------
gate_state nokey
new_world nokey 1
S="$W/a.json"; state 1
CLAUDE_GATE_CONFIG="$(tn "$T/no-registry.json")" "$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx "docs queue: the gate registry has no key for $(tn "$W/repo"), the documents PR opens now" "$W/out" && [ -z "$(ls -A "$GATE_STATE")" ] \
    && ok "no key: the documents PR opens in the run, one line says why, nothing in the gate state" || bad "no key: exit $rc: $(cat "$W/out")"
CLAUDE_GATE_CONFIG="$(tn "$T/no-registry.json")" "$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'no key for' "$W/out" && ok "no key: --docs-flush exits 1, the registry has no key for the checkout" || bad "no key flush: exit $rc: $(cat "$W/out")"

# --- Silent mode (tickets_root null): no documents PR, no queue -----------------------------------------------------------
gate_state silent
new_world silent 1
S="$W/a.json"; state 1; edit 's.tickets_root=null'
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ ! -e "$Q" ] && ! grep -q '^docs' "$W/out" \
    && ok "silent: tickets outside the repository -> no documents PR and no queue, as before" || bad "silent: exit $rc: $(cat "$W/out")"

# --- a queue that is no queue is never overwritten ---------------------------------------------------------------------------
gate_state broken
new_world broken 1
S="$W/a.json"; state 1
echo 'not json' >"$Q"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(merged_of 1)" = 1 ] && grep -q "^docs of #1 wait: the docs queue .* is not a queue" "$W/out" && [ "$(cat "$Q")" = 'not json' ] \
    && [ "$(q "$S" '"queued" in s.prs[0]')" = false ] && [ "$(creates)" = 0 ] \
    && ok "broken queue: the PR merges, its documents wait red, the file is left as it is" || bad "broken queue: exit $rc: $(cat "$W/out")"
rm -f "$Q"
"$LAND" "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 1 ] && ok "broken queue: once it is fixed the next run queues the PR" || bad "broken queue fixed: exit $rc: $(cat "$W/out")"

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
