#!/usr/bin/env bash
# Tests of the docs queue of harness/bin/land: after a merge land puts the documents of the PR — its
# Evidence lines, `ticket done`, the review step of its Code story, its extra files — into <gate state>/docs-queue-<key>.json
# instead of opening a documents PR; `land --docs-flush` opens one documents PR for every entry and merges it; entries leave
# the queue only once that PR is merged; a documents PR closed without a merge puts its entries back; `--watch` flushes by
# itself once the oldest entry is LAND_DOCS_AGE_S (4 h) old, and `--docs-flush --due` flushes only then; `--docs-add` queues
# the orchestrator's own edits of the tickets root for the same documents PR; `--docs now` keeps the documents PR of the run; a checkout the gate registry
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
# blob_hex <ref> <path>: the bytes of <path> at <ref> in the origin, as hex (empty when it has none)
blob_hex() { node -e 'try { process.stdout.write(require("child_process").execFileSync("git", ["-C", process.argv[1], "cat-file", "blob", `${process.argv[2]}:${process.argv[3]}`], { stdio: ["ignore", "pipe", "ignore"] }).toString("hex")) } catch {}' "$W/origin.git" "$1" "$2"; }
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

# --- --watch flushes by itself once the oldest entry is LAND_DOCS_AGE_S (4 h) old ----------------------------------------
gate_state watch
new_world watch 1 2
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
ago() { node -e 'process.stdout.write(new Date(Date.now() - Number(process.argv[1]) * 60000).toISOString().replace(/\.\d+Z$/, "Z"))' "$1"; }
set_age() { node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.prs[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$1"; }
set_age "$(ago 239)"
"$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 2 ] && grep -qx 'docs queued: #2 (e 02); pending 2, oldest 239 min' "$W/out" \
    && ok "watch: the oldest entry 239 min old (the default LAND_DOCS_AGE_S is 4 h) -> no flush, two entries" || bad "watch young: exit $rc: $(cat "$W/out")"
set_age "$(ago 241)"
"$LAND" "$W/b.json" --watch >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1, #2; pending 0' "$W/out" && [ "$(q "$Q" 's.prs.length')" = 0 ] \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md .scratch/e/issues/02.md " ] \
    && ok "watch: the oldest entry 241 min old -> --watch flushes both in one documents PR, merged, LAND=green" || bad "watch old: exit $rc: $(cat "$W/out")"
# without --watch an old entry stays: only --watch and --docs-flush flush
new_world watch-plain 1 2
gate_state watch-plain
two_states
"$LAND" "$W/a.json" >/dev/null 2>&1
set_age "$(ago 300)"
"$LAND" "$W/b.json" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 2 ] \
    && ok "watch: a run without --watch leaves even an old queue for the flush" || bad "watch plain: exit $rc: $(cat "$W/out")"
# --watch drives on the documents PR its flush opened: GitHub has not computed mergeable yet (8 answers UNKNOWN: the view
# of the flush and the 7 of the merge), so the flush waits for CI, and the next pass merges it
new_world watch-ci 1
gate_state watch-ci
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
set_age "$(ago 300)"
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

# --- --docs-flush --due: the flush at the end of a Wave opens a documents PR only for an entry LAND_DOCS_AGE_S old -------
gate_state due
new_world due 1
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && [ "$(q "$Q" 's.prs.length')" = 1 ] \
    && [ "$(cat "$W/out")" = "$(printf 'docs queue: not due — pending 1, oldest 0 min; the flush is due at 240 min\nLAND=green')" ] \
    && ok "due: the oldest entry 0 min old -> --due opens no documents PR, the entry stays, LAND=green" || bad "due young: exit $rc: $(cat "$W/out")"
LAND_DOCS_AGE_S=60 "$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] && grep -qx 'docs queue: not due — pending 1, oldest 0 min; the flush is due at 1 min' "$W/out" \
    && ok "due: the age comes from LAND_DOCS_AGE_S" || bad "due env: exit $rc: $(cat "$W/out")"
set_age "$(ago 241)"
touch "$GHD/merge-fail-900"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && [ "$(creates)" = 1 ] && grep -q '^#900 waits: gh pr merge failed' "$W/out" \
    && ok "due: the oldest entry 241 min old -> --due flushes, its documents PR waits" || bad "due old: exit $rc: $(cat "$W/out")"
rm -f "$GHD/merge-fail-900"
set_age "$(ago 0)"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1; pending 0' "$W/out" \
    && ok "due: a documents PR the queue holds open is driven on by --due, however young its entries" || bad "due open: exit $rc: $(cat "$W/out")"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(cat "$W/out")" = "$(printf 'docs queue: empty\nLAND=green')" ] && ok "due: an empty queue -> 'docs queue: empty'" || bad "due empty: exit $rc: $(cat "$W/out")"

# --- --docs-add: the orchestrator's own edits of the tickets root go into the queue and the next documents PR ------------
# The checkout $W/repo has e/issues/05-x.md and 06-y.md from the main branch; the orchestrator changes both and queues them
# with one reason. one: the output on one line, so the FAIL line the suite shows carries all of it.
one() { tr '\n' '|' <"$W/out"; }
gate_state add
new_world add 1
on_main .scratch/e/issues/05-x.md L1 L2 L3 L4 L5 L6 L7 L8 L9 L10
on_main .scratch/e/issues/06-y.md "# 06: y" "" "Status: open"
git -C "$W/repo" pull -q --ff-only origin main
S="$W/a.json"; state 1
"$LAND" --docs-add .scratch/e/issues/05-x.md --reason "trail of e 05" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'has no settings yet' "$W/out" && [ ! -e "$Q" ] \
    && ok "add: a queue no run of land has written -> --docs-add exits 1 and says why" || bad "add no queue: exit $rc: $(one)"
"$LAND" "$S" >/dev/null 2>&1
printf 'L1\nL2 edited\nL3\nL4\nL5\nL6\nL7\nL8\nL9\nL10\n' >"$W/repo/.scratch/e/issues/05-x.md"
printf '# 06: y\n\nStatus: blocked\n' >"$W/repo/.scratch/e/issues/06-y.md"
echo "keep" >>"$W/repo/base.txt"
"$LAND" --docs-add .scratch/../base.txt --reason "not a ticket" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'base.txt is outside the tickets root .scratch: only the files of the tickets root go through the docs queue' "$W/out" \
    && [ "$(q "$Q" '(s.edits || []).length')" = 0 ] && grep -qx keep <(tail -n 1 "$W/repo/base.txt") \
    && ok "add: a file outside the tickets root -> exit 1 with the reason, nothing queued, the file left as it is" || bad "add outside: exit $rc: $(one)"
"$LAND" --docs-add .scratch/e/issues/05-x.md -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'usage: land' "$W/out" && ok "add: no --reason -> a usage error, exit 1" || bad "add no reason: exit $rc: $(one)"
# a new file goes only with --docs now: queued, it would be in neither the checkout nor the main branch
printf '# 07\n' >"$W/repo/.scratch/e/issues/07-n.md"
"$LAND" --docs-add .scratch/e/issues/07-n.md --reason "new ticket e 07" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q '07-n.md is a new file: add it with --docs now' "$W/out" && [ -e "$W/repo/.scratch/e/issues/07-n.md" ] && [ "$(q "$Q" '(s.edits || []).length')" = 0 ] \
    && ok "add: a new file without --docs now -> exit 1 with the reason, nothing queued, the file left in the checkout" || bad "add new: exit $rc: $(one)"
rm -f "$W/repo/.scratch/e/issues/07-n.md"
cp "$W/repo/.scratch/e/issues/05-x.md" "$W/edited-05"
"$LAND" --docs-add .scratch/e/issues/05-x.md .scratch/e/issues/06-y.md --reason "trail of e 05, block of e 06" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 0 ] \
    && [ "$(cat "$W/out")" = "docs queued: a1 e/issues/05-x.md, e/issues/06-y.md (trail of e 05, block of e 06); the checkout's copies are back to HEAD; pending 2, oldest 0 min" ] \
    && [ "$(q "$Q" 's.edits.map((e) => e.id + ":" + e.reason + ":" + e.files.length).join(",")')" = "a1:trail of e 05, block of e 06:2" ] \
    && [ "$(git -C "$W/repo" status --porcelain -- .scratch)" = "" ] \
    && ok "add: two files of the tickets root -> one queue entry a1 with its reason, no documents PR, the checkout clean again" \
    || bad "add: exit $rc: $(one) status $(git -C "$W/repo" status --porcelain | tr '\n' '|') queue $(head -c 400 "$Q")"
# a second edit of a file a queued edit holds is refused: it would start from HEAD again, and the merge could undo the first
printf 'L1 again\nL2\nL3\nL4\nL5\nL6\nL7\nL8\nL9\nL10\n' >"$W/repo/.scratch/e/issues/05-x.md"
"$LAND" --docs-add .scratch/e/issues/05-x.md --reason "line 1 of e 05" -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 1 ] && grep -q 'e/issues/05-x.md is in the queued edit a1 (trail of e 05, block of e 06) already: flush the queue first' "$W/out" \
    && [ "$(q "$Q" 's.edits.length + ":" + s.edits_made')" = "1:1" ] && grep -qx 'L1 again' <(head -n 1 "$W/repo/.scratch/e/issues/05-x.md") \
    && ok "add: a file a queued edit holds -> exit 1 with the reason, nothing queued, the checkout's file left as it is" || bad "add twice: exit $rc: $(one)"
git -C "$W/repo" checkout -q -- .scratch/e/issues/05-x.md
# the main branch changes 05-x.md elsewhere (line 9) before the flush: the edit is merged with it, not written over it
on_main .scratch/e/issues/05-x.md L1 L2 L3 L4 L5 L6 L7 L8 "L9 main" L10
: >"$GHD/log"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
files="$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')"
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx '#900 merged [0-9a-f]\{40\}' "$W/out" && grep -qx 'docs queue: flushed #1, a1; pending 0' "$W/out" \
    && [ "$files" = ".scratch/e/issues/01.md .scratch/e/issues/05-x.md .scratch/e/issues/06-y.md " ] \
    && [ "$(show_at refs/pull/900/head .scratch/e/issues/05-x.md | tr '\n' ' ')" = "L1 L2 edited L3 L4 L5 L6 L7 L8 L9 main L10 " ] \
    && [ "$(show_at refs/pull/900/head .scratch/e/issues/06-y.md | sed -n 3p)" = "Status: blocked" ] \
    && grep -q '^pr create .*--title docs: mark the tickets of #1 done; queued edits a1 --body ' "$GHD/log" \
    && grep -qxF -- '- a1: trail of e 05, block of e 06 (e/issues/05-x.md, e/issues/06-y.md)' "$GHD/log" \
    && [ "$(q "$Q" 's.edits.length')" = 0 ] \
    && ok "add: the next flush -> one documents PR with the done mark and both files, the edit merged with the main branch's change" \
    || bad "add flush: exit $rc: $(one) files $files 05 $(show_at refs/pull/900/head .scratch/e/issues/05-x.md | tr '\n' ' ') log $(grep '^pr create' "$GHD/log")"
# an edit of the same line the main branch changed does not merge: held red with the reason, no documents PR
printf 'L1\nL2\nL3\nL4\nL5\nL6\nL7\nL8\nL9 mine\nL10\n' >"$W/repo/.scratch/e/issues/05-x.md"
"$LAND" --docs-add .scratch/e/issues/05-x.md --reason "line 9 of e 05" -C "$W/repo" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(creates)" = 1 ] && grep -q '^docs edit a2 (line 9 of e 05) held: e/issues/05-x.md changed on main since it was queued, and the two do not merge' "$W/out" \
    && tail -n 1 "$W/out" | grep -qx 'LAND=red' && [ "$(q "$Q" 's.edits.map((e) => e.id + ":" + e.held.kind).join(",")')" = "a2:red" ] && [ "$(q "$Q" 's.docs.length')" = 0 ] \
    && ok "add: an edit that does not merge with the main branch -> held red with its reason, nothing pushed, LAND=red" || bad "add conflict: exit $rc: $(one) queue $(head -c 600 "$Q")"
# the main branch puts line 9 back: the next flush merges the held edit, and in a documents PR it is no longer held
on_main .scratch/e/issues/05-x.md L1 "L2 edited" L3 L4 L5 L6 L7 L8 L9 L10
touch "$GHD/merge-fail-901"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 3 ] && grep -q '^#901 waits: gh pr merge failed' "$W/out" && [ "$(q "$Q" 's.docs[0].edits.join(",") + ":" + ("held" in s.edits[0])')" = "a2:false" ] \
    && ok "add: a held edit that merges now -> in the documents PR, no longer held" || bad "add unheld: exit $rc: $(one) queue $(head -c 600 "$Q")"
rm -f "$GHD/merge-fail-901"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs queue: flushed a2; pending 0' "$W/out" && [ "$(show_at refs/pull/901/head .scratch/e/issues/05-x.md | tr '\n' ' ')" = "L1 L2 edited L3 L4 L5 L6 L7 L8 L9 mine L10 " ] \
    && ok "add: ... and merged with the main branch's lines" || bad "add unheld merge: exit $rc: $(one)"
# the checkout is behind: the main branch deleted 05-x.md and has a 13-t.md the checkout lacks. An edit of 05-x.md (queued)
# and a new 13-t.md (--docs now, which flushes both) -> neither is written over the main branch's, both held
printf 'L1\nL2 again\nL3\nL4\nL5\nL6\nL7\nL8\nL9\nL10\n' >"$W/repo/.scratch/e/issues/05-x.md"
"$LAND" --docs-add .scratch/e/issues/05-x.md --reason "line 2 of e 05" -C "$W/repo" >/dev/null 2>&1
on_main .scratch/e/issues/13-t.md "# 13 main"
git -C "$W/seed" rm -q .scratch/e/issues/05-x.md && git -C "$W/seed" commit -q -m "drop 05" && git -C "$W/seed" push -q origin main
printf '# 13 mine\n' >"$W/repo/.scratch/e/issues/13-t.md"
"$LAND" --docs-add .scratch/e/issues/13-t.md --reason "new ticket e 13" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(creates)" = 2 ] && grep -q '^docs edit a3 (line 2 of e 05) held: e/issues/05-x.md changed on main since it was queued' "$W/out" \
    && grep -q '^docs edit a4 (new ticket e 13) held: e/issues/13-t.md changed on main since it was queued' "$W/out" \
    && ok "add: a file deleted on the main branch, or new there too -> the edit held, nothing written over" || bad "add both: exit $rc: $(one)"
# --docs-drop takes a held edit out; its files are kept beside the queue
"$LAND" --docs-drop a4 -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qF "docs queue: dropped a4 (new ticket e 13): not written into the tickets, its files are in $(nat "$GATE_STATE/docs-queue-land-test.dropped/a4") (it was held: " "$W/out" \
    && grep -q '); pending 1$' "$W/out" && [ "$(cat "$GATE_STATE/docs-queue-land-test.dropped/a4/e/issues/13-t.md")" = "# 13 mine" ] && [ "$(q "$Q" 's.edits.map((e) => e.id).join(",")')" = a3 ] \
    && ok "add: --docs-drop a4 -> the edit leaves the queue, its file kept beside the queue" || bad "add drop: exit $rc: $(one)"
# --due with a held edit alone: no documents PR, the held line, and not green; a held edit is not the oldest, however old
node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.edits[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$(ago 300)"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && [ "$(creates)" = 2 ] && grep -qx 'docs queue: not due — pending 1 (1 held), oldest 0 min; the flush is due at 240 min' "$W/out" \
    && grep -q '^docs edit a3 (line 2 of e 05) held: e/issues/05-x.md changed on main' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=red' \
    && ok "add: --due with a held edit alone -> no documents PR, its held line, LAND=red, oldest counts no held edit" || bad "add due held: exit $rc: $(one)"
# a finding of the privacy check in an edit's file holds that edit; the done mark of a PR goes on without it
new_world add-leak 1
gate_state add-leak
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
mkdir -p "$W/repo/.scratch/e/issues" && printf '%s\n' '# 07' "ran: cd /""Users/qzuser/w && pnpm test" >"$W/repo/.scratch/e/issues/07-z.md"
"$LAND" --docs-add .scratch/e/issues/07-z.md --reason "new ticket e 07" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 2 ] && grep -q '^docs edit a1 (new ticket e 07) held: evidence-check found 1 findings' "$W/out" && grep -qx 'docs queue: flushed #1; pending 1 (1 held)' "$W/out" \
    && [ "$(git -C "$W/origin.git" show --name-only --format= refs/pull/900/head | sort | tr '\n' ' ')" = ".scratch/e/issues/01.md " ] && ! grep -q qzuser "$W/out" \
    && ok "add: a privacy finding in an edit's file -> that edit held, the done mark merged without it" || bad "add leak: exit $rc: $(one)"
# a symbolic link the main branch has at a new file's path (here one pointing out of the repository): nothing is written
# through it, the edit is held red
git -C "$W/seed" pull -q --ff-only origin main 2>/dev/null
mkdir -p "$W/seed/.scratch/e/issues" && ln -s "$W/outside/12-s.md" "$W/seed/.scratch/e/issues/12-s.md" 2>/dev/null
if [ -L "$W/seed/.scratch/e/issues/12-s.md" ]; then
    git -C "$W/seed" add -A && git -C "$W/seed" commit -q -m link && git -C "$W/seed" push -q origin main
    mkdir -p "$W/outside"
    printf '# 12\n' >"$W/repo/.scratch/e/issues/12-s.md"
    "$LAND" --docs-add .scratch/e/issues/12-s.md --reason "new ticket e 12" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
    [ "$rc" = 2 ] && grep -q '^docs edit a2 (new ticket e 12) held: e/issues/12-s.md of the edit a2: .scratch/e/issues/12-s.md is a symbolic link, nothing is written through it' "$W/out" \
        && [ ! -e "$W/outside/12-s.md" ] && ok "add: a symbolic link at an edit's path -> nothing written through it, the edit held red" || bad "add link: exit $rc: $(one) outside $(ls "$W/outside")"
else
    ok "add: a symbolic link at an edit's path -> skipped: this system makes no symbolic link to a missing file"
fi
# --docs now: queued and flushed in the same run; two new files, one of them a picture (bytes with a NUL), staged
new_world add-now 1
gate_state add-now
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
# a documents PR the documents check stopped before its push stays in the queue unopened; the next flush takes the edit
# queued since into it
echo 1 >"$GHD/docs-check-rc"
"$LAND" --docs-flush -C "$W/repo" >/dev/null 2>&1
rm -f "$GHD/docs-check-rc"
[ "$(q "$Q" 's.docs.map((d) => d.prs.join(",") + ":" + d.pr).join(" ")')" = "1:null" ] || bad "add now: no unopened documents PR before the edit: $(head -c 400 "$Q")"
# the picture's bytes come from node, not printf, and are compared as hex: no shell's NUL handling stands between them
mkdir -p "$W/repo/.scratch/e/issues" "$W/repo/.scratch/e/evidence"
node -e 'require("fs").writeFileSync(process.argv[1], Buffer.from("504e47000102", "hex"))' "$W/repo/.scratch/e/evidence/08-a.png"
printf '# 08\n\n- evidence: screenshot pass · `../evidence/08-a.png` · mac dev · abc1234 · scrub: 2026-12-19\n' >"$W/repo/.scratch/e/issues/08-w.md"
git -C "$W/repo" add .scratch/e/issues/08-w.md
"$LAND" --docs-add .scratch/e/issues/08-w.md .scratch/e/evidence/08-a.png --reason "new ticket e 08" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
# each condition names itself when it fails
why=""
[ "$rc" = 0 ] || why="$why exit $rc;"
[ "$(creates)" = 1 ] || why="$why $(creates) documents PRs, not 1;"
grep -q '^docs queued: a1 e/issues/08-w.md, e/evidence/08-a.png (new ticket e 08)' "$W/out" || why="$why no queued line;"
grep -qx 'docs queue: flushed #1, a1; pending 0' "$W/out" || why="$why no flushed line;"
tail -n 1 "$W/out" | grep -qx 'LAND=green' || why="$why not LAND=green;"
grep -q '^pr create .*--title docs: mark the tickets of #1 done; queued edits a1 ' "$GHD/log" || why="$why title: $(grep '^pr create' "$GHD/log" | cut -c 1-160 | tr '\n' '|');"
pic="$(blob_hex refs/pull/900/head .scratch/e/evidence/08-a.png)"
[ "$pic" = 504e47000102 ] || why="$why the picture at the documents PR is ${pic:-missing}, not 504e47000102;"
[ "$(git -C "$W/repo" status --porcelain -- .scratch)" = "" ] || why="$why checkout status $(git -C "$W/repo" status --porcelain | tr '\n' '|');"
[ ! -e "$W/repo/.scratch/e/issues/08-w.md" ] || why="$why 08-w.md still in the checkout;"
[ ! -e "$W/repo/.scratch/e/evidence/08-a.png" ] || why="$why 08-a.png still in the checkout;"
[ -z "$why" ] && ok "add: --docs now -> two new files queued and flushed in one run, the picture as it is, the checkout clean (the staged file out of the index too)" \
    || bad "add now:$why output $(one)"
# an edit alone: the documents PR is named by its reason
printf '# 09\n' >"$W/repo/.scratch/e/issues/09-v.md"
"$LAND" --docs-add .scratch/e/issues/09-v.md --reason "new ticket e 09" -C "$W/repo" --docs now >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 2 ] && grep -q '^pr create .*--title docs: new ticket e 09 --body ' "$GHD/log" \
    && ok "add: a documents PR of one edit alone takes the edit's reason as its title" || bad "add alone: exit $rc: $(one) $(grep '^pr create' "$GHD/log")"
# a queue of edits alone is due by the age of its oldest edit
git -C "$W/repo" pull -q --ff-only origin main
printf '# 09\n\nStatus: open\n' >"$W/repo/.scratch/e/issues/09-v.md"
"$LAND" --docs-add .scratch/e/issues/09-v.md --reason "status of e 09" -C "$W/repo" >/dev/null 2>&1
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 2 ] && grep -q '^docs queue: not due — pending 1, oldest 0 min' "$W/out" || bad "add due young: exit $rc: $(one)"
node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.edits[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$(ago 100)"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 2 ] && grep -qx 'docs queue: not due — pending 1, oldest 100 min; the flush is due at 240 min' "$W/out" && tail -n 1 "$W/out" | grep -qx 'LAND=green' \
    || bad "add due 100: exit $rc: $(one)"
node -e 'const fs=require("fs"),f=process.argv[1],q=JSON.parse(fs.readFileSync(f));q.edits[0].queued=process.argv[2];fs.writeFileSync(f,JSON.stringify(q))' "$Q" "$(ago 241)"
"$LAND" --docs-flush --due -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 3 ] && grep -qx 'docs queue: flushed a3; pending 0' "$W/out" \
    && ok "add: a queue of edits alone -> --due waits for its oldest edit, then flushes" || bad "add due: exit $rc: $(one)"

# a checkout that turns LF into CRLF (core.autocrlf, as Windows git does by default): the edit is compared and merged as
# git keeps the files, so a CRLF copy is no change of every line, and the main branch's LF lines merge with it
new_world add-crlf 1
gate_state add-crlf
on_main .scratch/e/issues/05-x.md L1 L2 L3 L4 L5
git -C "$W/repo" pull -q --ff-only origin main
git -C "$W/repo" config core.autocrlf true
rm -f "$W/repo/.scratch/e/issues/05-x.md" && git -C "$W/repo" checkout -q -- .scratch/e/issues/05-x.md
# the CR counted by tr, not grep: Git Bash's grep drops the CR of a CRLF line before it matches
[ "$(tr -dc '\r' <"$W/repo/.scratch/e/issues/05-x.md" | wc -c | tr -d ' ')" = 5 ] || bad "add crlf: the checkout did not turn LF into CRLF: $(od -c "$W/repo/.scratch/e/issues/05-x.md" | head -n 2)"
S="$W/a.json"; state 1
"$LAND" "$S" >/dev/null 2>&1
printf 'L1\r\nL2 edited\r\nL3\r\nL4\r\nL5\r\n' >"$W/repo/.scratch/e/issues/05-x.md"
"$LAND" --docs-add .scratch/e/issues/05-x.md --reason "line 2 of e 05" -C "$W/repo" >/dev/null 2>&1
on_main .scratch/e/issues/05-x.md L1 L2 L3 L4 "L5 main"
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && grep -qx 'docs queue: flushed #1, a1; pending 0' "$W/out" \
    && [ "$(show_at refs/pull/900/head .scratch/e/issues/05-x.md | tr '\n' ' ')" = "L1 L2 edited L3 L4 L5 main " ] \
    && ok "add: a CRLF checkout (core.autocrlf) -> the edit merged with the main branch's LF lines, kept as LF" \
    || bad "add crlf: exit $rc: $(one) 05 $(show_at refs/pull/900/head .scratch/e/issues/05-x.md | od -c | head -n 3 | tr '\n' ' ')"

# the hooks of the project do not run on the documents commit and its push: husky 8 keeps them in the repository (core.hooksPath .husky)
# and the file each of them reads in .husky/_, which git ignores and `npm install` makes, so a new worktree has none
printf '[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n' >"$T/no-maintenance.gitconfig"
export GIT_CONFIG_GLOBAL="$(tn "$T/no-maintenance.gitconfig")"
new_world husky 1
gate_state husky
mkdir -p "$W/seed/.husky"
for h in pre-commit prepare-commit-msg commit-msg pre-push; do
    printf '#!/usr/bin/env sh\n. "$(dirname -- "$0")/_/husky.sh"\n' >"$W/seed/.husky/$h"
    chmod +x "$W/seed/.husky/$h"; git -C "$W/seed" add ".husky/$h"; git -C "$W/seed" update-index --chmod=+x ".husky/$h"
done
printf '_\n' >"$W/seed/.husky/.gitignore"; git -C "$W/seed" add .husky/.gitignore
git -C "$W/seed" commit -q -m husky && git -C "$W/seed" push -q origin main
git -C "$W/repo" pull -q --ff-only origin main
mkdir -p "$W/repo/.husky/_" && printf 'echo ran >>"%s"\n' "$(tn "$W/hooks-ran")" >"$W/repo/.husky/_/husky.sh"
git -C "$W/repo" config core.hooksPath .husky
# the hooks are real: a commit and a push of the person's own checkout run all four
git -C "$W/repo" commit -q --allow-empty -m own 2>/dev/null; git -C "$W/repo" push -q origin HEAD:refs/heads/own 2>/dev/null; git -C "$W/repo" reset -q --hard origin/main
[ "$(grep -c ran "$W/hooks-ran" 2>/dev/null)" = 4 ] || bad "husky: the hooks do not run in the checkout itself: $(cat "$W/hooks-ran" 2>&1)"
state 1
"$LAND" "$S" >/dev/null 2>&1
"$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
[ "$rc" = 0 ] && [ "$(creates)" = 1 ] && grep -qx 'docs queue: flushed #1; pending 0' "$W/out" \
    && ok "the documents commit and push run no hook of the project: husky 8 in a new worktree does not stop them" || bad "husky: exit $rc: $(cat "$W/out")"
# but where a file of the commit goes through git-lfs the push runs them: pre-push is what sends the objects. The filter is
# one of this repository that changes nothing, so no git-lfs of the machine is asked. A file that is no document does not count.
for kind in lfs other; do
    new_world "push-$kind" 1
    gate_state "push-$kind"
    case $kind in lfs) on_main .gitattributes '.scratch/**/*.md filter=lfs' ;; *) on_main .gitattributes '*.bin filter=lfs' '.scratch/**/*.md filter=other' ;; esac
    git -C "$W/repo" config filter.lfs.process ""; git -C "$W/repo" config filter.lfs.clean cat; git -C "$W/repo" config filter.lfs.smudge cat; git -C "$W/repo" config filter.lfs.required false
    git -C "$W/repo" pull -q --ff-only origin main
    for h in pre-commit pre-push; do
        mkdir -p "$W/repo/.git/hooks"; printf '#!/bin/sh\necho %s >>"%s"\n' "$h" "$(tn "$W/hooks-ran")" >"$W/repo/.git/hooks/$h"; chmod +x "$W/repo/.git/hooks/$h"
    done
    state 1
    "$LAND" "$S" >/dev/null 2>&1
    "$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
    want=""; [ "$kind" = lfs ] && want=pre-push
    [ "$rc" = 0 ] && [ "$(creates)" = 1 ] && [ "$(cat "$W/hooks-ran" 2>/dev/null)" = "$want" ] \
        && ok "documents with filter=$kind: the push runs ${want:-no hook}" || bad "push, filter=$kind: exit $rc, hooks ran: [$(cat "$W/hooks-ran" 2>&1)]: $(cat "$W/out")"
done
# Such a push stopped, and what land says of it. By the pre-push hook: its name, what it printed on either stream, and what
# to do. A connection that breaks in the middle of the push looks the same to land, so there it is said with the same "most
# likely", next to the words of git. The hook is not named when the remote refuses the push or is not there, nor without a hook.
mkdir -p "$T/helper"
printf '#!/bin/sh\nwhile read -r line; do\n  case $line in\n  capabilities) printf "push\\n\\n" ;;\n  list*) echo ;;\n  push*) echo "error: RPC failed; HTTP 500" >&2; exit 1 ;;\n  esac\ndone\n' >"$T/helper/git-remote-breaks"
chmod +x "$T/helper/git-remote-breaks"
for by in hook hook-stdout hook-silent break remote gone no-hook; do
    new_world "push-by-$by" 1
    gate_state "push-by-$by"
    on_main .gitattributes '.scratch/**/*.md filter=lfs'
    git -C "$W/repo" config filter.lfs.process ""; git -C "$W/repo" config filter.lfs.clean cat; git -C "$W/repo" config filter.lfs.smudge cat; git -C "$W/repo" config filter.lfs.required false
    git -C "$W/repo" pull -q --ff-only origin main
    mkdir -p "$W/repo/.git/hooks"
    case $by in
    hook) # as husky 8 keeps it: in the repository, by core.hooksPath
        mkdir -p "$W/seed/.husky"; printf '#!/bin/sh\n. "$(dirname -- "$0")/_/husky.sh"\n' >"$W/seed/.husky/pre-push"; chmod +x "$W/seed/.husky/pre-push"
        git -C "$W/seed" add .husky/pre-push; git -C "$W/seed" update-index --chmod=+x .husky/pre-push
        git -C "$W/seed" commit -q -m husky && git -C "$W/seed" push -q origin HEAD:main; git -C "$W/repo" pull -q --ff-only origin main
        git -C "$W/repo" config core.hooksPath .husky ;;
    hook-stdout) printf '#!/bin/sh\necho "3 errors in 07-x.md"\nexit 1\n' >"$W/repo/.git/hooks/pre-push" ;;
    hook-silent) printf '#!/bin/sh\nexit 1\n' >"$W/repo/.git/hooks/pre-push" ;;
    no-hook) ;;
    *) printf '#!/bin/sh\nexit 0\n' >"$W/repo/.git/hooks/pre-push" ;;
    esac
    [ ! -f "$W/repo/.git/hooks/pre-push" ] || chmod +x "$W/repo/.git/hooks/pre-push"
    case $by in
    remote) mkdir -p "$W/origin.git/hooks"; printf '#!/bin/sh\nexit 1\n' >"$W/origin.git/hooks/pre-receive"; chmod +x "$W/origin.git/hooks/pre-receive" ;;
    break | no-hook) git -C "$W/repo" config remote.origin.pushurl breaks::x ;;
    gone) git -C "$W/repo" config remote.origin.pushurl "$W/none.git" ;;
    esac
    state 1
    "$LAND" "$S" >/dev/null 2>&1
    PATH="$T/helper:$PATH" "$LAND" --docs-flush -C "$W/repo" >"$W/out" 2>&1; rc=$?
    case $by in
    hook) why='.*_/husky\.sh.*' at='\.husky/pre-push' code=1 ;;
    hook-stdout) why='3 errors in 07-x\.md' at='.*hooks/pre-push' code=1 ;;
    hook-silent) why='no reason was printed' at='.*hooks/pre-push' code=1 ;;
    break) why='error: RPC failed; HTTP 500' at='.*hooks/pre-push' code=1 ;;
    remote | no-hook) at="" code=1 ;;
    gone) at="" code=128 ;;
    esac
    if [ -n "$at" ]; then grep -q "the push of the documents was stopped: $why\. The project has its own pre-push hook ($at), which most likely did it:.*git-lfs.*Run land --docs-flush again.*(exit $code)" "$W/out"
    else grep -q "git push .*(exit $code): ." "$W/out" && ! grep -q "pre-push" "$W/out"; fi
    said=$?
    [ "$rc" != 0 ] && [ "$(creates)" = 0 ] && [ "$said" = 0 ] \
        && ok "a push of documents stopped ($by): the hook is $([ -n "$at" ] || echo "not ")named" || bad "push stopped ($by): exit $rc: $(cat "$W/out")"
done

home_after="$(real_home_snapshot "$HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
