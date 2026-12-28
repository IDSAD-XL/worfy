#!/usr/bin/env bash
# Tests of the ticket header format — one fact per line (harness/bin/TICKETS.md, "Header"):
#   Status: <open|claimed|blocked|done> [<time>], Blocked reason:, Waits:, PR: #<N>
# what `ticket claim|open|done|block` write, how `ticket migrate` moves the old spellings into it,
# and what `epic-status --json` reads from it (statusAt, blockedReason, waits, pr, statusError).
# Run: bash harness/bin/tests/ticket-header.test.sh; exit code 0 — everything passed.
#
# The fixtures are copies of real Status lines of .scratch/*/issues/ without user paths. No gh, no
# profile registry: the tickets root is given with --root, the registry is a temporary empty one.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"   # BIN_DIR — run the test against another copy of the tools
TICKET="$BIN/ticket"
STATUS="$BIN/epic-status"
export CLAUDE_TICKET_BIN="$TICKET"
export CLAUDE_PROFILE_BIN="$BIN/profile"
T="$(mktemp -d)"; T="$(cd "$T" && pwd -P)"
trap 'rm -rf "$T"' EXIT
. "$(dirname "$0")/real-home.sh"
home_before="$(real_home_snapshot "$HOME" "$T")"
# HARNESS_HOME: `ticket` keeps its locks there (lib/ticket-lock.cjs).
export HARNESS_HOME="$T/hh" CLAUDE_GATE_CONFIG="$T/config.json" CLAUDE_PROFILES_DIR="$T/profiles"
printf '{"repos":[]}\n' >"$CLAUDE_GATE_CONFIG"; mkdir -p "$CLAUDE_PROFILES_DIR"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

R="$T/.scratch"
E="$R/ep/issues"
mkdir -p "$E" "$R/odd/issues"
NOW='[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]Z'
tk()   { "$TICKET" "$@" --root "$R"; }
json() { "$STATUS" --json --root "$R"; }
# state / any field of one ticket of epic ep in the epic-status answer
field() { printf '%s' "$1" | jq -r --argjson n "$2" --arg f "$3" '.tickets[] | select(.epic == "ep" and .num == $n) | .[$f] | if . == null then "null" else tostring end'; }

# ── fixtures: every spelling the repositories carry ─────────────────────────────────────────────
printf '%s\n' '# 01 — bold header' '' '**Type:** task' '**Status:** open' '**Blocked by:** none' '' '## Что делаем' '' 'text' >"$E/01-bold.md"
# The old double spelling: the header and the footer say the same thing.
printf '%s\n' '# 02 — footer' '' 'Type: task' '**Status:** done — 2026-08-27' 'Blocked by: —' '' '## Итог' '' 'text' '' 'Status: done' >"$E/02-footer.md"
printf '%s\n' '# 03 — in progress' '' 'Status: in-progress' 'Blocked by: 01' >"$E/03-progress.md"
printf '%s\n' '# 04 — Russian word' '' 'Status: заблокирован — ждёт тестовые ключи Stripe' 'Blocked by: —' >"$E/04-russian.md"
printf '%s\n' '# 05 — PR link' '' 'Type: task' 'Status: done — 2026-10-15, [PR #412](https://github.com/octo-org/acme/pull/412)' 'Blocked by: 01' '' '## Итог' '' \
    'PR: https://github.com/octo-org/acme/pull/38 (ветка `ep/05`).' >"$E/05-pr.md"
printf '%s\n' '# 06 — reason with a semicolon' '' 'Type: task' \
    'Status: blocked — приёмка вместе с владельцем (HANDOFF, «Дальше»: приёмки 26 и 16 — не в Autopilot); Autopilot не берёт' 'Blocked by: 01–15' >"$E/06-semicolon.md"
printf '%s\n' '# 07 — done with a note' '' 'Type: research' \
    'Status: done — 2026-10-16, отчёт — [PR #339](https://github.com/octo-org/acme/pull/339), решение владельца — в «Итог»' 'Blocked by: —' >"$E/07-note.md"
printf '%s\n' '# 08 — claimed' '' 'Status: claimed — 2026-10-16' 'Blocked by: —' '' '```bash' 'Status: done' '```' >"$E/08-claimed.md"
printf '%s\n' '# 09 — already new' '' 'Type: task' 'Status: open' 'Blocked by: —' >"$E/09-new.md"
printf '\357\273\277# 10 — CRLF and BOM\r\n\r\nStatus: Выкачено 2026-08-23, PR #27\r\nBlocked by: —\r\n' >"$E/10-crlf.md"
printf '%s\n' '# 11 — no Status' '' 'Type: task' 'Blocked by: —' >"$E/11-none.md"
# New format; the only PR: line is in the result section, so the ticket has no PR.
# A blocked line with a date before the reason: the date is the Status time, not part of the reason.
printf '%s\n' '# 13 — blocked with a date' '' 'Status: blocked — 2026-10-12, waits for the API keys' 'Blocked by: —' >"$E/13-blocked-date.md"
printf '%s\n' '# 12 — body PR' '' 'Status: done 2026-10-01' 'Blocked by: —' '' '## Итог' '' 'PR: #99' >"$E/12-body-pr.md"
# Refusals live in their own epic, so the run over ep stays clean.
printf '%s\n' '# 01 — unknown word' '' 'Status: draft' >"$R/odd/issues/01-draft.md"
printf '%s\n' '# 02 — header and footer disagree' '' 'Status: open' '' '## Итог' '' 'Status: done — 2026-08-27' >"$R/odd/issues/02-conflict.md"
printf '%s\n' '# 03 — two PRs' '' 'Status: done — 2026-10-01, PR #1, PR #2' >"$R/odd/issues/03-two.md"
printf '%s\n' '# 04 — a note on claimed' '' 'Status: claimed — 2026-10-01, waits for the review' >"$R/odd/issues/04-note.md"
cp -R "$R" "$T/orig"

# The state the old reader gave every fixture (last Status line, the word classified) — the migration keeps it.
STATES='1:open 2:done 3:work 4:blocked 5:done 6:blocked 7:done 8:work 9:open 10:done 11:none 12:done 13:blocked'

# ── 1. epic-status reads only the new format ──────────────────────────────────────────────────────
got="$(json)"; rc=$?
if [ "$rc" -eq 0 ] && [ "$(field "$got" 1 state)" = none ] && [ "$(field "$got" 1 statusError)" = "old header" ] \
   && [ "$(field "$got" 4 state)" = none ] && [ "$(field "$got" 9 state)" = open ] && [ "$(field "$got" 9 statusError)" = null ] \
   && [ "$(field "$got" 11 state)" = none ] && [ "$(field "$got" 11 statusError)" = null ] \
   && [ "$(printf '%s' "$got" | jq -r '.tickets[] | select(.epic == "odd" and .num == 2) | .state + "/" + .statusError')" = "none/old header" ]; then
    ok "epic-status: an old header (also a new Status line with an old footer) is state none with statusError 'old header', not a guess"
else bad "epic-status on old headers: exit $rc, got: ${got:0:400}"; fi
got="$("$STATUS" ep --root "$R" 2>&1)"
[[ "$got" == *"10 with an old header — run ticket migrate"* ]] && ok "epic-status line counts old headers" || bad "epic-status line: $got"

# ── 2. the writers refuse an old header ───────────────────────────────────────────────────────────
for c in "claim ep 01" "open ep 04" "done ep 05 --pr 3" "block ep 08 reason"; do
    # shellcheck disable=SC2086
    out="$(tk $c 2>&1)"; rc=$?
    [ "$rc" -eq 1 ] && [[ "$out" == *"run ticket migrate first"* ]] && ok "ticket $c on an old header -> exit 1" || bad "ticket $c: exit $rc, $out"
done
diff -r "$T/orig" "$R" >/dev/null && ok "refused writers left every file as it was" || bad "a refused writer changed a file"

# ── 3. migrate refuses a line it does not understand, and writes nothing ──────────────────────────
out="$(tk migrate 2>&1)"; rc=$?
if [ "$rc" -eq 1 ] && [[ "$out" == *"odd/issues/01-draft.md:3"*"Status: draft"* ]] && [[ "$out" == *"odd/issues/02-conflict.md"* ]] \
   && [[ "$out" == *"odd/issues/03-two.md:3"* ]] && [[ "$out" == *"odd/issues/04-note.md:3"*"text besides the date and the PR"* ]] \
   && diff -r "$T/orig" "$R" >/dev/null; then
    ok "migrate refuses unknown word, header/footer conflict, two PRs and a note on a claimed line; nothing written"
else bad "migrate refusal: exit $rc, $out"; fi

# ── 4. migrate -n prints the diff and writes nothing ──────────────────────────────────────────────
out="$(tk migrate --epic ep -n 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [[ "$out" == *"-**Status:** open"*"+Status: open"* ]] && [[ "$out" == *"+PR: #412"* ]] \
   && [[ "$out" == *"10 files to change"* ]] && diff -r "$T/orig" "$R" >/dev/null; then
    ok "migrate -n: diff printed, no file touched"
else bad "migrate -n: exit $rc, $out"; fi

# ── 5. migrate moves every spelling ───────────────────────────────────────────────────────────────
out="$(tk migrate --epic ep 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && ok "migrate --epic ep: exit 0" || bad "migrate: exit $rc, $out"
want() { # <file> <expected lines...>
    local f=$1; shift
    if printf '%s\n' "$@" | cmp -s - "$E/$f"; then ok "migrated $f"; else bad "migrated $f:"; cat "$E/$f"; fi
}
want 01-bold.md '# 01 — bold header' '' '**Type:** task' 'Status: open' '**Blocked by:** none' '' '## Что делаем' '' 'text'
want 02-footer.md '# 02 — footer' '' 'Type: task' 'Status: done 2026-08-27' 'Blocked by: —' '' '## Итог' '' 'text'
want 03-progress.md '# 03 — in progress' '' 'Status: claimed' 'Blocked by: 01'
want 04-russian.md '# 04 — Russian word' '' 'Status: blocked' 'Blocked reason: ждёт тестовые ключи Stripe' 'Blocked by: —'
want 05-pr.md '# 05 — PR link' '' 'Type: task' 'Status: done 2026-10-15' 'PR: #412' 'Blocked by: 01' '' '## Итог' '' \
    'PR: https://github.com/octo-org/acme/pull/38 (ветка `ep/05`).'
want 06-semicolon.md '# 06 — reason with a semicolon' '' 'Type: task' 'Status: blocked' \
    'Blocked reason: приёмка вместе с владельцем (HANDOFF, «Дальше»: приёмки 26 и 16 — не в Autopilot); Autopilot не берёт' 'Blocked by: 01–15'
want 07-note.md '# 07 — done with a note' '' 'Type: research' 'Status: done 2026-10-16' 'PR: #339' 'Blocked by: —'
want 13-blocked-date.md '# 13 — blocked with a date' '' 'Status: blocked 2026-10-12' 'Blocked reason: waits for the API keys' 'Blocked by: —'
want 08-claimed.md '# 08 — claimed' '' 'Status: claimed 2026-10-16' 'Blocked by: —' '' '```bash' 'Status: done' '```'
cmp -s "$T/orig/ep/issues/09-new.md" "$E/09-new.md" && ok "a file in the new format is skipped" || bad "09-new.md changed"
cmp -s "$T/orig/ep/issues/11-none.md" "$E/11-none.md" && ok "a file without Status is skipped" || bad "11-none.md changed"
printf '\357\273\277# 10 — CRLF and BOM\r\n\r\nStatus: done 2026-08-23\r\nPR: #27\r\nBlocked by: —\r\n' | cmp -s - "$E/10-crlf.md" \
    && ok "migrate keeps BOM and CRLF" || bad "10-crlf.md: $(od -c "$E/10-crlf.md" | head -5)"
[[ "$out" == *"blocked without Waits:"*"ep/issues/04-russian.md"*"ep/issues/06-semicolon.md"* ]] \
    && ok "migrate lists the blocked tickets without Waits" || bad "no Waits list: $out"
[[ "$out" == *'or --waits owner with --question "…?" (and --option lines) or --action "…"'* ]] \
    && ok "migrate's hint names --question and --action for --waits owner" || bad "migrate hint: $out"
[[ "$out" == *"07-note.md"*"note dropped: отчёт —"*"решение владельца — в «Итог»"* ]] \
    && ok "migrate names the note it dropped from a done line" || bad "no dropped note: $out"
out="$(tk migrate --epic ep 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"0 files to change"* ]] && ok "a second migrate changes nothing" || bad "second migrate: exit $rc, $out"

# ── 6. epic-status on the migrated tree: the same state, the new fields filled ────────────────────
got="$(json)"; rc=$?
same=1
for p in $STATES; do [ "$(field "$got" "${p%%:*}" state)" = "${p#*:}" ] || { same=0; echo "  ticket ${p%%:*}: $(field "$got" "${p%%:*}" state), want ${p#*:}"; }; done
[ "$rc" -eq 0 ] && [ "$same" = 1 ] && ok "epic-status after migrate: every state as before" || bad "states changed: exit $rc"
if [ "$(field "$got" 6 blockedReason)" = 'приёмка вместе с владельцем (HANDOFF, «Дальше»: приёмки 26 и 16 — не в Autopilot); Autopilot не берёт' ] \
   && [ "$(field "$got" 5 pr)" = 412 ] && [ "$(field "$got" 5 statusAt)" = 2026-10-15 ] && [ "$(field "$got" 10 pr)" = 27 ] \
   && [ "$(field "$got" 4 waits)" = null ] && [ "$(field "$got" 9 statusAt)" = null ] && [ "$(field "$got" 9 pr)" = null ] \
   && [ "$(field "$got" 2 statusRaw)" = "done 2026-08-27" ] && [ "$(field "$got" 1 statusError)" = null ] && [ "$(field "$got" 12 pr)" = null ] \
   && [ "$(field "$got" 13 statusAt)" = 2026-10-12 ] && [ "$(field "$got" 13 blockedReason)" = "waits for the API keys" ]; then
    ok "epic-status: blockedReason, pr, statusAt; a body 'PR:' line is not the header's"
else bad "epic-status fields: ${got:0:600}"; fi

# ── 7. the writers: one fact per line ─────────────────────────────────────────────────────────────
out="$(tk block ep 04 --waits owner --action "Send the Stripe test keys to the team" 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && grep -qx 'Status: blocked' "$E/04-russian.md" && grep -qx 'Blocked reason: ждёт тестовые ключи Stripe' "$E/04-russian.md" \
   && grep -qx 'Waits: owner' "$E/04-russian.md" && grep -qx 'Action: Send the Stripe test keys to the team' "$E/04-russian.md"; then
    ok "block --waits without a reason on a blocked ticket: only Waits is set"
else bad "block --waits: exit $rc, $out"; cat "$E/04-russian.md"; fi
[ "$(field "$(json)" 4 waits)" = owner ] && ok "epic-status: waits" || bad "epic-status waits"
out="$(tk block ep 03 --waits 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && ok "--waits needs a value" || bad "--waits without a value: exit $rc"
out="$(tk block ep 09 --waits team 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"needs a reason"* ]] && ok "block --waits without a reason on an open ticket -> exit 1" || bad "block open --waits: exit $rc, $out"
out="$(tk claim ep 09 --waits team 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && ok "--waits goes only with block" || bad "claim --waits: exit $rc"

tk block ep 09 "waits for the vendor; and the keys" --waits "Someones-PC" >/dev/null 2>&1
head -n 7 "$E/09-new.md" >"$T/h09"
if grep -Eqx "Status: blocked $NOW" "$T/h09" && [ "$(sed -n 5p "$T/h09")" = 'Blocked reason: waits for the vendor; and the keys' ] \
   && [ "$(sed -n 6p "$T/h09")" = 'Waits: Someones-PC' ] && [ "$(sed -n 7p "$T/h09")" = 'Blocked by: —' ]; then
    ok "block <reason> --waits <machine>: Status with time, then Blocked reason, then Waits"
else bad "block 09:"; cat "$E/09-new.md"; fi
tk block ep 09 "another reason" >/dev/null 2>&1
grep -q '^Waits:' "$E/09-new.md" && bad "block with a new reason and no --waits kept a stale Waits" || ok "block with a new reason and no --waits drops the old Waits"
grep -qx 'Blocked reason: another reason' "$E/09-new.md" && ok "block replaces the reason" || bad "reason not replaced"

# owner, team and agent are written in lower case, whatever case they come in; a machine name stays as given.
W="$R/wt/issues"; mkdir -p "$W"
printf '%s\n' '# 01 — waits' '' 'Type: task' 'Status: blocked 2026-12-01T10:00Z' 'Blocked reason: waits for someone' 'Blocked by: —' >"$W/01-waits.md"
waits_is() { # <--waits value> <expected Waits line> [more ticket arguments...]
    local value="$1" want="$2"; shift 2
    out="$(tk block wt 01 --waits "$value" "$@" 2>&1)"; rc=$?
    if [ "$rc" -eq 0 ] && [ "$(grep -c '^Waits:' "$W/01-waits.md")" -eq 1 ] && grep -qx "$want" "$W/01-waits.md"; then
        ok "block --waits '$value' writes '$want'"
    else bad "block --waits '$value': exit $rc, $out, $(grep '^Waits:' "$W/01-waits.md")"; fi
}
waits_is Team 'Waits: team'
waits_is AGENT 'Waits: agent'
waits_is Owner 'Waits: owner' --action "Open the Acceptance view and pass item 2"
waits_is ' tEaM ' 'Waits: team'
waits_is 'Mac mini' 'Waits: Mac mini'
waits_is 'Agents' 'Waits: Agents'
out="$(tk block wt 01 --waits=Agent 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && grep -qx 'Waits: agent' "$W/01-waits.md" && ok "block --waits=Agent writes 'Waits: agent'" || bad "--waits=Agent: exit $rc, $out"
got="$(json | jq -r '.tickets[] | select(.epic == "wt" and .num == 1) | .waits')"
[ "$got" = agent ] && ok "epic-status reads the lower-case waits" || bad "epic-status wt waits: $got"
# The refusals stay as they were: same exit code, same text, the file untouched.
cp "$W/01-waits.md" "$T/w01"
refused() { # <description> <expected text> <ticket arguments...>
    local what="$1" want="$2"; shift 2
    out="$(tk "$@" 2>&1)"; rc=$?
    [ "$rc" -eq 1 ] && [[ "$out" == *"$want"* ]] && cmp -s "$T/w01" "$W/01-waits.md" && ok "$what -> exit 1, file unchanged" || bad "$what: exit $rc, $out"
}
refused "empty --waits" "--waits needs a value" block wt 01 --waits ""
refused "blank --waits" "--waits needs one line: owner, team, agent or a machine name" block wt 01 --waits "   "
refused "--waits with a line break" "--waits needs one line: owner, team, agent or a machine name" block wt 01 --waits "Team
x"
refused "--waits Team with claim" "--waits goes only with block, not with claim" claim wt 01 --waits Team
refused "--waits Owner with open" "--waits goes only with block, not with open" open wt 01 --waits Owner

# A block on the owner says what the owner answers or does: --question "…?" with --option lines, or
# one --action. Without either, a --question without "?", both at once, or an --option without a question: exit 2,
# the file untouched.
Q="$R/qa/issues"; mkdir -p "$Q"
printf '%s\n' '# 01 — asks' '' 'Type: task' 'Status: open' 'Blocked by: —' '' '## What happens' '' 'text' >"$Q/01-asks.md"
cp "$Q/01-asks.md" "$T/q01"
owner_refused() { # <description> <expected text> <ticket arguments...>
    local what="$1" want="$2"; shift 2
    out="$(tk "$@" 2>&1)"; rc=$?
    [ "$rc" -eq 2 ] && [[ "$out" == *"$want"* ]] && cmp -s "$T/q01" "$Q/01-asks.md" && ok "$what -> exit 2, file unchanged" || bad "$what: exit $rc, $out"
}
owner_refused "block --waits owner without --question or --action" "--waits owner needs --question" block qa 01 "needs the owner" --waits owner
owner_refused "block --waits Owner without --question or --action" "--waits owner needs --question" block qa 01 "needs the owner" --waits Owner
owner_refused "a --question without a question mark" "ends with ?" block qa 01 "needs the owner" --waits owner --question "Which folder holds the index"
owner_refused "--question and --action together" "either --question or --action" block qa 01 "r" --waits owner --question "Which folder?" --action "Open it"
owner_refused "--option without --question" "--option goes with --question" block qa 01 "r" --waits owner --action "Open it" --option "A"
owner_refused "--question on a block that does not wait for the owner" "only with --waits owner" block qa 01 "r" --waits team --question "Which folder?"
owner_refused "--action on a block without --waits" "only with --waits owner" block qa 01 "r" --action "Open it"
out="$(tk claim qa 01 --question "Which folder?" 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"go only with block"* ]] && cmp -s "$T/q01" "$Q/01-asks.md" && ok "--question with claim -> exit 1" || bad "claim --question: exit $rc, $out"

out="$(tk block qa 01 "the index needs a home" --waits owner --question "Which folder holds the index?" --option "The data folder (recommended)" --option "The Project" 2>&1)"; rc=$?
head -n 12 "$Q/01-asks.md" | tail -n 8 >"$T/q01h"
printf '%s\n' 'Blocked reason: the index needs a home' 'Waits: owner' 'Question: Which folder holds the index?' 'Options:' '- The data folder (recommended)' '- The Project' 'Blocked by: —' '' >"$T/q01w"
if [ "$rc" -eq 0 ] && grep -Eqx "Status: blocked $NOW" "$Q/01-asks.md" && cmp -s "$T/q01h" "$T/q01w"; then
    ok "block --waits owner --question --option: Question:, then Options: with one '- ' line per option, after Waits"
else bad "block --question: exit $rc, $out"; cat "$Q/01-asks.md"; fi
got="$(json | jq -c '.tickets[] | select(.epic == "qa" and .num == 1) | [.question, .options, .action]')"
[ "$got" = '["Which folder holds the index?",["The data folder (recommended)","The Project"],null]' ] \
    && ok "epic-status --json: question, options (one string per line), action null" || bad "epic-status question: $got"
out="$(tk show qa 01 2>&1)"
[[ "$out" == *"Question: Which folder holds the index?"* ]] && [[ "$out" == *"- The Project"* ]] && ok "show prints the question and its options" || bad "show: $out"

out="$(tk block qa 01 --waits owner --action "Open the Acceptance view and pass item 2" 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && grep -qx 'Blocked reason: the index needs a home' "$Q/01-asks.md" && grep -qx 'Action: Open the Acceptance view and pass item 2' "$Q/01-asks.md" \
   && ! grep -Eq '^(Question|Options):|^- ' "$Q/01-asks.md" && [ "$(grep -c '^Waits:' "$Q/01-asks.md")" = 1 ]; then
    ok "block --waits owner --action on a blocked ticket: the reason stays, Action replaces Question and Options"
else bad "block --action: exit $rc, $out"; cat "$Q/01-asks.md"; fi
got="$(json | jq -c '.tickets[] | select(.epic == "qa" and .num == 1) | [.question, .options, .action]')"
[ "$got" = '[null,[],"Open the Acceptance view and pass item 2"]' ] && ok "epic-status --json: action" || bad "epic-status action: $got"
tk open qa 01 >/dev/null 2>&1
if grep -Eqx "Status: open $NOW" "$Q/01-asks.md" && ! grep -Eq '^(Blocked reason|Waits|Question|Options|Action):' "$Q/01-asks.md"; then
    ok "open removes Question, Options and Action with Waits"
else bad "open qa 01:"; cat "$Q/01-asks.md"; fi
got="$(json | jq -c '.tickets[] | select(.epic == "qa" and .num == 1) | [has("question"), has("options"), has("action")]')"
[ "$got" = '[false,false,false]' ] && ok "epic-status --json: a ticket with none of them keeps the old object" || bad "epic-status keys: $got"
# Where the Options: list ends: at the first line that is not `- …`. A paragraph, a body list and the `- [ ]` items of
# the done section after it are not options; a Question: line of the body is not the ticket's question.
printf '%s\n' '# 02 — options end' '' 'Type: task' 'Status: blocked 2026-12-06T10:00Z' 'Blocked reason: two stores fit' 'Waits: owner' \
    'Question: Which store keeps the disputes?' 'Options:' '- Postgres (recommended)' '- SQLite' '' 'A plain paragraph.' '- a body list item' \
    '' '## Done when' '' '- [ ] the store is chosen' '- [ ] (manual) the owner looks' 'Question: Not the header question?' >"$Q/02-end.md"
printf '%s\n' '# 03 — body question' '' 'Type: task' 'Status: blocked 2026-12-06T10:00Z' 'Blocked reason: the keys' 'Waits: owner' \
    'Action: Put the test keys into the vault' 'Blocked by: —' '' '## What happens' '' 'Question: Is this the question?' 'Options:' '- No' >"$Q/03-body.md"
got="$(json | jq -c '[.tickets[] | select(.epic == "qa" and (.num == 2 or .num == 3)) | [.question, .options, .action]]')"
[ "$got" = '[["Which store keeps the disputes?",["Postgres (recommended)","SQLite"],null],[null,[],"Put the test keys into the vault"]]' ] \
    && ok "epic-status --json: Options: ends at the first line that is not '- …'; Question: and Options: of the body are not the header's" \
    || bad "epic-status options end: $got"

tk claim ep 04 --branch ep/04 >/dev/null 2>&1
if grep -Eqx "Status: claimed $NOW" "$E/04-russian.md" && ! grep -Eq '^(Blocked reason|Waits|Question|Options|Action):' "$E/04-russian.md" && grep -qx 'Branch: ep/04' "$E/04-russian.md"; then
    ok "claim: Status claimed with time; Blocked reason, Waits and Action removed; Branch written"
else bad "claim 04:"; cat "$E/04-russian.md"; fi
tk done ep 04 --pr 12 >/dev/null 2>&1
if grep -Eqx "Status: done $NOW" "$E/04-russian.md" && grep -qx 'PR: #12' "$E/04-russian.md" && [ "$(grep -c '^Status:' "$E/04-russian.md")" = 1 ]; then
    ok "done --pr: Status done with time and the line PR: #12"
else bad "done 04:"; cat "$E/04-russian.md"; fi
got="$(json)"
[[ "$(field "$got" 4 statusAt)" =~ ^$NOW$ ]] && [ "$(field "$got" 4 pr)" = 12 ] && [ "$(field "$got" 4 state)" = done ] \
    && ok "epic-status: statusAt with minutes, pr" || bad "epic-status after done: ${got:0:300}"
tk done ep 04 --pr 13 >/dev/null 2>&1
[ "$(grep -c '^PR:' "$E/04-russian.md")" = 1 ] && grep -qx 'PR: #13' "$E/04-russian.md" && ok "a second done --pr replaces the PR line" || bad "PR line duplicated"
tk open ep 06 >/dev/null 2>&1
if grep -Eqx "Status: open $NOW" "$E/06-semicolon.md" && ! grep -q '^Blocked reason:' "$E/06-semicolon.md"; then
    ok "open: Status open with time, Blocked reason removed"
else bad "open 06:"; cat "$E/06-semicolon.md"; fi
tk claim ep 11 >/dev/null 2>&1
[ "$(sed -n 4p "$E/11-none.md")" = 'Blocked by: —' ] && grep -Eqx "Status: claimed $NOW" "$E/11-none.md" \
    && ok "claim on a file without Status inserts the plain line into the header" || { bad "claim 11:"; cat "$E/11-none.md"; }
tk claim ep 10 --force >/dev/null 2>&1
# No sed on the CRLF file: Git Bash sed drops \r. Take the written time with grep -ao, build the expected
# bytes with printf and compare them with the file itself, so a lost BOM or any lost \r fails the check.
at10="$(LC_ALL=C grep -aoE "^Status: claimed $NOW" "$E/10-crlf.md" | LC_ALL=C grep -aoE "$NOW" | head -1)"
printf '\357\273\277# 10 — CRLF and BOM\r\n\r\nStatus: claimed %s\r\nPR: #27\r\nBlocked by: —\r\n' "$at10" >"$T/w10"
[ -n "$at10" ] && cmp -s "$E/10-crlf.md" "$T/w10" && ok "claim keeps BOM and CRLF" || bad "10-crlf after claim: $(od -c "$E/10-crlf.md" | head -6)"
out="$(tk show ep 09 2>&1)"
[[ "$out" == "09-new.md:4  Status: blocked "*"Blocked reason: another reason"* ]] && ok "show prints the status lines" || bad "show: $out"

# ── 7b. the writer and the reader take the same lines for code (lib/code-fence.cjs) ────────────────
# A block closes only with a line of its own character, at least as long, with nothing after it. If ticket and
# epic-status saw blocks differently, `ticket done` could write a ticket that epic-status reads as not done.
# In their own tickets root, so the migrate runs above do not reach them.
F="$T/fence/.scratch"; FE="$F/fen/issues"; mkdir -p "$FE"
# 01: ~~~ inside a ``` block is text; the ``` after it closes the block, so the next Status line is a second one.
printf '%s\n' '# 01 — tilde in a backtick block' '' 'Status: open' '' '```text' '~~~' '```' 'Status: done' '```' >"$FE/01-tilde.md"
# 02: ``` inside a ```` block is text, and so is the Status line after it: the header has one Status line.
printf '%s\n' '# 02 — backticks in a longer block' '' 'Status: open' '' '````md' '```' 'Status: done' '```' '````' >"$FE/02-four.md"
# 03: a line that starts with inline code of three backticks opens no block: the Status line under it is the header's.
printf '%s\n' '# 03 — inline code' '' '```node --test``` runs the tests.' '' 'Status: open' >"$FE/03-inline.md"
fstate() { "$STATUS" --json --root "$F" | jq -r --argjson n "$1" '.tickets[] | select(.num == $n) | .state + "/" + (.statusError // "-")'; }
[ "$(fstate 1)" = "none/old header" ] && [ "$(fstate 2)" = "open/-" ] \
    && ok "epic-status: ~~~ does not close a \`\`\` block, \`\`\` does not close a \`\`\`\` block" || bad "epic-status on fences: 01 $(fstate 1), 02 $(fstate 2)"
out="$("$TICKET" done fen 01 --root "$F" 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"run ticket migrate first"* ]] && grep -qx 'Status: open' "$FE/01-tilde.md" \
    && ok "ticket done refuses 01 as an old header, as epic-status reads it" || bad "ticket done fen 01: exit $rc, $out"
out="$("$TICKET" done fen 02 --root "$F" 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(fstate 2)" = "done/-" ] && [ "$(sed -n 3p "$FE/02-four.md")" != "Status: open" ] && grep -Eqx "Status: done $NOW" "$FE/02-four.md" \
    && ok "ticket done on 02 writes the header line, and epic-status reads 02 as done" || bad "ticket done fen 02: exit $rc, $out, state $(fstate 2)"
before="$(fstate 3)"; out="$("$TICKET" done fen 03 --root "$F" 2>&1)"; rc=$?
[ "$before" = "open/-" ] && [ "$rc" -eq 0 ] && [ "$(fstate 3)" = "done/-" ] && sed -n 5p "$FE/03-inline.md" | grep -Eqx "Status: done $NOW" \
    && ok "inline code of three backticks at the start of a line hides no Status line from either" || bad "ticket done fen 03: $before, exit $rc, $out, state $(fstate 3)"

# ── 7c. a ticket of several repositories: Repo: per repository, one Branch:, PR: <repo>#N, Release: ───
# In their own tickets root. No profile: --root outside the registry, so the names are not checked against
# _resolved.repos (ticket-mark.test.sh and ticket-evidence.test.sh run with one).
M="$T/multi/.scratch"; ME="$M/mr/issues"; mkdir -p "$ME"
mk() { printf '%s\n' "# $1 — a ticket" '' 'Type: task' 'Status: open' "${@:2}" 'Blocked by: —' '' '## What to build' '' 'text' >"$ME/$1-t.md"; }
mt() { "$TICKET" "$@" --root "$M"; }
# hdr <NN>: the header lines from Status up to Blocked by, joined by "|", the time replaced by T.
hdr() { sed -n '/^Status:/,/^Blocked by:/p' "$ME/$1-t.md" | sed -E "s/$NOW/T/" | tr '\n' '|'; }
mk 01
out="$(mt claim mr 01 --branch fix/lot-flag --repo lib --repo app 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 01)" = "Status: claimed T|Branch: fix/lot-flag|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "claim --repo lib --repo app: two Repo: lines in the order of the arguments, one Branch:" || bad "claim two repos: exit $rc, $out, header $(hdr 01)"
mt claim mr 01 --branch fix/lot-flag --repo app --repo lib >/dev/null 2>&1
[ "$(hdr 01)" = "Status: claimed T|Branch: fix/lot-flag|Repo: app|Repo: lib|Blocked by: —|" ] \
    && ok "a second claim with --repo replaces the set of Repo: lines, in the new order" || bad "claim reorder: $(hdr 01)"
mt claim mr 01 --branch fix/lot-flag --repo lib --repo app >/dev/null 2>&1
out="$(mt claim mr 01 --repo lib --repo lib 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"named twice"* ]] && ok "claim with one --repo given twice -> exit 1" || bad "claim lib lib: exit $rc, $out"

# A claimed ticket with a Branch: line belongs to the session of that branch: a
# claim from another branch, or with no --branch, is refused and writes nothing; --force takes the ticket over; the
# same --branch claims it again.
mk 05
mt claim mr 05 --branch fix/first >/dev/null 2>&1
cp "$ME/05-t.md" "$T/m05"
held="$(sed -n 's/^Status: claimed //p' "$ME/05-t.md")"
out="$(mt claim mr 05 --branch fix/second 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && cmp -s "$T/m05" "$ME/05-t.md" && [[ "$out" == *"fix/first"* ]] && [[ "$out" == *"$held"* ]] \
    && ok "claim of a ticket claimed by another branch -> exit 1, Status and Branch: unchanged, the branch and time named" \
    || bad "claim over another branch: exit $rc, $out, header $(hdr 05)"
out="$(mt claim mr 05 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && cmp -s "$T/m05" "$ME/05-t.md" && [[ "$out" == *"fix/first"* ]] \
    && ok "claim without --branch of a ticket claimed by a branch -> exit 1, nothing written" || bad "claim without --branch: exit $rc, $out"
out="$(mt claim mr 05 --branch fix/first 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 05)" = "Status: claimed T|Branch: fix/first|Blocked by: —|" ] \
    && ok "claim again with the same --branch is allowed" || bad "claim same branch: exit $rc, $out, header $(hdr 05)"
out="$(mt claim mr 05 --branch fix/second --force 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 05)" = "Status: claimed T|Branch: fix/second|Blocked by: —|" ] && [[ "$out" == *"branch: Branch: fix/first -> Branch: fix/second"* ]] \
    && ok "claim --force takes a ticket claimed by another branch over: Branch: rewritten" || bad "claim --force: exit $rc, $out, header $(hdr 05)"
# The branch is read as epic-status reads it: the last Branch: line, bold markers and backticks dropped.
printf '%s\n' '# 06 — a ticket' '' 'Type: task' 'Status: claimed 2026-11-10T09:00Z' 'Branch: `fix/a`' 'Blocked by: —' '' '## What to build' '' 'text' >"$ME/06-t.md"
out="$(mt claim mr 06 --branch fix/a 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 06)" = "Status: claimed T|Branch: fix/a|Blocked by: —|" ] \
    && ok "claim of a ticket held by Branch: \`fix/a\` with --branch fix/a: its own branch, allowed" || bad "claim own backticked branch: exit $rc, $out, header $(hdr 06)"
printf '%s\n' '# 07 — a ticket' '' 'Type: task' 'Status: claimed 2026-11-10T09:00Z' '**Branch:** fix/old' 'Blocked by: —' '' '## What to build' '' 'text' 'Branch: fix/b' >"$ME/07-t.md"
"$STATUS" --json --root "$M" | jq -r '.tickets[] | select(.epic == "mr" and .num == 7) | .branch' >"$T/b07"
cp "$ME/07-t.md" "$T/m07"
out="$(mt claim mr 07 --branch fix/old 2>&1)"; rc=$?
[ "$(cat "$T/b07")" = fix/b ] && [ "$rc" -eq 1 ] && [[ "$out" == *"by branch fix/b"* ]] && cmp -s "$T/m07" "$ME/07-t.md" \
    && ok "claim reads the branch epic-status shows (the last Branch: line): another branch is refused" || bad "claim last Branch line: epic-status $(cat "$T/b07"), exit $rc, $out"
out="$(mt claim mr 07 --branch fix/b 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && ok "claim with the branch epic-status shows is allowed" || bad "claim fix/b: exit $rc, $out"
# A Branch: or Repo: line in a code block is an example, and a Repo: line of a later section is text: claim writes the
# header and leaves them, so a second claim from another branch is refused.
printf '%s\n' '# 17 — a ticket' '' 'Type: task' 'Status: open' 'Blocked by: —' '' '## What to build' '' '```' 'Branch: main' 'Repo: example' '```' '' 'Repo: the library we copy from' >"$ME/17-t.md"
sed '1,/^## /d' "$ME/17-t.md" >"$T/m17"
out="$(mt claim mr 17 --branch fix/x --repo api 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 17)" = "Status: claimed T|Branch: fix/x|Repo: api|Blocked by: —|" ] && sed '1,/^## /d' "$ME/17-t.md" | cmp -s "$T/m17" - \
    && ok "claim over examples of Branch: and Repo: below the header writes the header and leaves them" || bad "claim over examples: exit $rc, $out, file $(cat "$ME/17-t.md")"
[ "$("$STATUS" --json --root "$M" | jq -c '.tickets[] | select(.epic == "mr" and .num == 17) | [.branch, .repo, .repos]')" = '["fix/x","api",null]' ] \
    && ok "epic-status shows the branch and the repository claim wrote" || bad "epic-status of 17: $("$STATUS" --json --root "$M" | jq -c '.tickets[] | select(.epic == "mr" and .num == 17)')"
cp "$ME/17-t.md" "$T/m17"
out="$(mt claim mr 17 --branch fix/y 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"by branch fix/x"* ]] && cmp -s "$T/m17" "$ME/17-t.md" \
    && ok "a second claim of it from another branch -> exit 1, nothing written" || bad "second claim of 17: exit $rc, $out"
out="$(mt claim mr 17 --branch fix/x --repo web 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 17)" = "Status: claimed T|Branch: fix/x|Repo: web|Blocked by: —|" ] && [ "$(grep -c '^Repo:' "$ME/17-t.md")" = 3 ] \
    && ok "claim --repo again replaces the Repo: line of the header" || bad "claim --repo web on 17: exit $rc, $out, header $(hdr 17)"
out="$(mt open mr 05 --force 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"--force goes only with claim"* ]] && ok "--force with another command -> exit 1" || bad "open --force: exit $rc, $out"
mt open mr 05 >/dev/null 2>&1
out="$(mt claim mr 05 --branch fix/third 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 05)" = "Status: claimed T|Branch: fix/third|Blocked by: —|" ] \
    && ok "claim of an open ticket with an old Branch: line is allowed" || bad "claim after open: exit $rc, $out, header $(hdr 05)"

# ticket pr
cp "$ME/01-t.md" "$T/m01"
out="$(mt pr mr 01 '#41' 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"<repo>#N"* ]] && cmp -s "$T/m01" "$ME/01-t.md" \
    && ok "pr: a bare #N on a ticket of two repositories -> exit 2, the file unchanged" || bad "pr bare: exit $rc, $out"
out="$(mt pr mr 01 web#41 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"lib, app"* ]] && cmp -s "$T/m01" "$ME/01-t.md" \
    && ok "pr: a repository that is not a Repo: line of the ticket -> exit 2, the file unchanged" || bad "pr web: exit $rc, $out"
out="$(mt pr mr 01 lib#41 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"+ PR: lib#41"* ]] && [ "$(hdr 01)" = "Status: claimed T|PR: lib#41|Branch: fix/lot-flag|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "pr lib#41: the line PR: lib#41, Status untouched" || bad "pr lib#41: exit $rc, $out, header $(hdr 01)"
mt pr mr/01 app#118 >/dev/null 2>&1
mt pr mr 01 lib#40 >/dev/null 2>&1
out="$(mt pr mr 01 lib#41 2>&1)"
[ "$(hdr 01)" = "Status: claimed T|PR: lib#41|PR: app#118|Branch: fix/lot-flag|Repo: lib|Repo: app|Blocked by: —|" ] \
    && [[ "$out" == *"- PR: lib#40"*"+ PR: lib#41"* ]] \
    && ok "pr appends a line per repository and replaces the line of a repository in its place" || bad "pr lines: $out, header $(hdr 01)"
out="$(mt pr mr 01 lib#41 extra 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && ok "pr with an extra argument -> exit 2" || bad "pr extra: exit $rc, $out"
out="$(mt pr mr 01 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && ok "pr without the PR -> exit 2" || bad "pr none: exit $rc, $out"

# ticket release
cp "$ME/01-t.md" "$T/m01"
out="$(mt release mr 01 lib tag lib-v1.4.0 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"+ Release: lib tag lib-v1.4.0"* ]] && grep -qx 'Release: lib tag lib-v1.4.0' "$ME/01-t.md" \
    && ok "release <repo> tag <tag> writes Release: lib tag lib-v1.4.0" || bad "release tag: exit $rc, $out"
out="$(mt release mr 01 lib package @acme/lots@1.4.0 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 01)" = "Status: claimed T|PR: lib#41|PR: app#118|Release: lib tag lib-v1.4.0|Release: lib package @acme/lots@1.4.0|Branch: fix/lot-flag|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "release <repo> package <name>@<version> adds a second Release: line" || bad "release package: exit $rc, $out, header $(hdr 01)"
mt release mr 01 lib tag lib-v1.4.0 >/dev/null 2>&1
[ "$(grep -c '^Release: lib tag lib-v1.4.0$' "$ME/01-t.md")" = 1 ] && ok "the same release twice keeps one line" || bad "release duplicated"
cp "$ME/01-t.md" "$T/m01"
for c in "lib branch main" "lib tag" "lib tag bad..tag" "lib package lots" "lib package lots@" "web tag v1" "lib tag v1 extra"; do
    # shellcheck disable=SC2086
    out="$(mt release mr 01 $c 2>&1)"; rc=$?
    [ "$rc" -eq 2 ] && cmp -s "$T/m01" "$ME/01-t.md" && ok "release $c -> exit 2, the file unchanged" || bad "release $c: exit $rc, $out"
done

# the status writers keep every PR: and Release: line of a ticket of several repositories
mt block mr 01 "waits for the review" --waits team >/dev/null 2>&1
mt claim mr 01 >/dev/null 2>&1
[ "$(hdr 01)" = "Status: claimed T|PR: lib#41|PR: app#118|Release: lib tag lib-v1.4.0|Release: lib package @acme/lots@1.4.0|Branch: fix/lot-flag|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "block and claim keep the PR: and Release: lines of a ticket of several repositories" || bad "block/claim: $(hdr 01)"
out="$(mt show mr 01 2>&1)"
[[ "$out" == *"PR: lib#41"*"PR: app#118"*"Release: lib tag lib-v1.4.0"*"Release: lib package @acme/lots@1.4.0"* ]] && ok "show prints every PR: and Release: line" || bad "show: $out"

# ticket done: only with a PR of every Repo:
mk 02 'Repo: lib' 'Repo: app'
mt pr mr 02 lib#41 >/dev/null 2>&1
cp "$ME/02-t.md" "$T/m02"
out="$(mt done mr 02 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"no PR of app ("* ]] && cmp -s "$T/m02" "$ME/02-t.md" \
    && ok "done without a PR of Repo: app -> exit 2 naming only app, the file unchanged" || bad "done incomplete: exit $rc, $out"
out="$(mt done mr 02 --pr lib#42 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && cmp -s "$T/m02" "$ME/02-t.md" && ok "done --pr lib#42, still no PR of app -> exit 2, the file unchanged" || bad "done lib only: exit $rc, $out"
out="$(mt done mr 02 --pr 118 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"<repo>#N"* ]] && cmp -s "$T/m02" "$ME/02-t.md" && ok "done --pr N (bare) on a ticket of two repositories -> exit 2" || bad "done bare: exit $rc, $out"
out="$(mt done mr 02 --pr web#3 --pr app#118 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && cmp -s "$T/m02" "$ME/02-t.md" && ok "done --pr of a repository outside Repo: -> exit 2" || bad "done web: exit $rc, $out"
out="$(mt done mr 02 --pr app#118 --pr app#119 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && cmp -s "$T/m02" "$ME/02-t.md" && ok "done with two PRs of one repository -> exit 2" || bad "done app twice: exit $rc, $out"
out="$(mt done mr 02 --pr app#118 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 02)" = "Status: done T|PR: lib#41|PR: app#118|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "done --pr app#118 with lib#41 already there: Status done, a PR of every Repo:" || bad "done complete: exit $rc, $out, header $(hdr 02)"
mk 03 'Repo: lib' 'Repo: app'
out="$(mt done mr 03 --pr lib#5 --pr app#6 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 03)" = "Status: done T|PR: lib#5|PR: app#6|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "done --pr lib#5 --pr app#6: both lines, in the order given" || bad "done two --pr: exit $rc, $out, header $(hdr 03)"
mt pr mr 03 lib#7 >/dev/null 2>&1
grep -Eqx "Status: done $NOW" "$ME/03-t.md" && grep -qx 'PR: lib#7' "$ME/03-t.md" && ok "pr on a done ticket keeps Status done" || bad "pr on done: $(hdr 03)"

# a ticket of one repository: the same lines and the same output as before the change
mk 04 'Repo: api'
out="$(mt claim mr 04 --repo api --branch mr/04 2>&1 | sed -E "s/$NOW/T/")"
[ "$out" = "$(printf '%s\n' '.scratch/mr/issues/04-t.md:4' '  was: Status: open' '  now: Status: claimed T' '  branch: Branch: mr/04' '  repo: Repo: api -> Repo: api')" ] \
    && [ "$(hdr 04)" = "Status: claimed T|Branch: mr/04|Repo: api|Blocked by: —|" ] \
    && ok "one repository: claim --repo --branch prints and writes what it did before" || bad "one repo claim: [$out] $(hdr 04)"
out="$(mt done mr 04 --pr 12 2>&1 | sed -E "s/$NOW/T/g")"
[ "$out" = "$(printf '%s\n' '.scratch/mr/issues/04-t.md:4' '  was: Status: claimed T' '  now: Status: done T' '  + PR: #12')" ] \
    && [ "$(hdr 04)" = "Status: done T|PR: #12|Branch: mr/04|Repo: api|Blocked by: —|" ] \
    && ok "one repository: done --pr 12 writes PR: #12 and prints what it did before" || bad "one repo done: [$out] $(hdr 04)"
out="$(mt done mr 04 --pr '#13' 2>&1 | sed -E "s/$NOW/T/g")"
[ "$out" = "$(printf '%s\n' '.scratch/mr/issues/04-t.md:4' '  was: Status: done T' '  now: Status: done T' '  - PR: #12' '  + PR: #13')" ] \
    && [ "$(grep -c '^PR:' "$ME/04-t.md")" = 1 ] && ok "one repository: a second done --pr replaces PR: #N" || bad "one repo second done: [$out]"
cp "$ME/04-t.md" "$T/m04"
# --pr is the number of the PR, N or #N: the digits of a repository name are not part of it (web3#17 is not PR: #317).
for v in 'web3#17' 'api#14' '12a' 'x'; do
    out="$(mt done mr 04 --pr "$v" 2>&1)"; rc=$?
    [ "$rc" -eq 2 ] && [[ "$out" == *"PR: #N"* ]] && cmp -s "$T/m04" "$ME/04-t.md" \
        && ok "one repository: done --pr $v -> exit 2, the file unchanged" || bad "one repo done --pr $v: exit $rc, $out, $(hdr 04)"
done
out="$(mt pr mr 04 api#14 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && cmp -s "$T/m04" "$ME/04-t.md" && ok "one repository: pr <repo>#N -> exit 2, a ticket of one repository writes PR: #N" || bad "one repo pr api#14: exit $rc, $out"
out="$(mt pr mr 04 '#14' 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 04)" = "Status: done T|PR: #14|Branch: mr/04|Repo: api|Blocked by: —|" ] && ok "one repository: pr #14 replaces the line PR: #N" || bad "one repo pr #14: exit $rc, $out, $(hdr 04)"
mk 05
mt claim mr 05 >/dev/null 2>&1; mt done mr 05 --pr 3 >/dev/null 2>&1
[ "$(hdr 05)" = "Status: done T|PR: #3|Blocked by: —|" ] && ok "no Repo: line: claim and done --pr write what they did before" || bad "no repo: $(hdr 05)"
out="$(mt done mr 05 --pr 3 --pr 4 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && grep -qx 'PR: #3' "$ME/05-t.md" && ok "one repository: two --pr -> exit 2" || bad "one repo two --pr: exit $rc, $out"
# Two PR lines on a ticket of one repository (written by hand): done --pr keeps one line and prints, as before, only
# the first line against the new one.
mk 07 'PR: #3' 'PR: #4'
out="$(mt done mr 07 --pr 5 2>&1 | sed -E "s/$NOW/T/g")"
[ "$out" = "$(printf '%s\n' '.scratch/mr/issues/07-t.md:4' '  was: Status: open' '  now: Status: done T' '  - PR: #3' '  + PR: #5')" ] \
    && [ "$(hdr 07)" = "Status: done T|PR: #5|Blocked by: —|" ] && ok "one repository, two PR lines: done --pr prints and writes what it did before" || bad "one repo two PR lines: [$out] $(hdr 07)"
# One --repo on a header of two Repo: lines: the set becomes that one line.
mk 08 'Repo: lib' 'Repo: app'
mt claim mr 08 --repo app >/dev/null 2>&1
[ "$(hdr 08)" = "Status: claimed T|Repo: app|Blocked by: —|" ] && ok "claim with one --repo on a header of two Repo: lines leaves one line" || bad "claim one of two: $(hdr 08)"
# The set of Repo: lines shrinks: a PR: or Release: line of a repository it leaves out is refused, not lost.
mk 09 'PR: lib#1' 'PR: app#2' 'Repo: lib' 'Repo: app'
cp "$ME/09-t.md" "$T/m09"
out="$(mt claim mr 09 --repo app 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"leaves out lib"*"PR: lib#1"* ]] && cmp -s "$T/m09" "$ME/09-t.md" \
    && ok "claim --repo app over lib and app with PR: lib#1 -> exit 2 naming the line, the file unchanged" || bad "shrink with a PR: exit $rc, $out, $(hdr 09)"
out="$(mt done mr 09 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(hdr 09)" = "Status: done T|PR: lib#1|PR: app#2|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "after the refused claim, done keeps both PR lines" || bad "done after refused shrink: exit $rc, $out, $(hdr 09)"
mk 10 'Release: lib tag v1' 'Repo: lib' 'Repo: app'
cp "$ME/10-t.md" "$T/m10"
out="$(mt claim mr 10 --repo app --repo web 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"Release: lib tag v1"* ]] && cmp -s "$T/m10" "$ME/10-t.md" \
    && ok "claim --repo that leaves out lib with Release: lib … -> exit 2, the file unchanged" || bad "shrink with a release: exit $rc, $out"
mk 11 'PR: app#2' 'Repo: lib' 'Repo: app'
out="$(mt claim mr 11 --repo app 2>&1)"; rc=$?
mt done mr 11 >/dev/null 2>&1
[ "$rc" -eq 0 ] && [ "$(hdr 11)" = "Status: done T|PR: app#2|Repo: app|Blocked by: —|" ] \
    && ok "claim --repo app over lib and app, only app has a PR: the PR line stays, done keeps it" || bad "shrink keeping app: exit $rc, $out, $(hdr 11)"
# One repository grows into several: the bare PR: #N of that repository becomes PR: <repo>#N.
mk 12 'PR: #5' 'Repo: api'
out="$(mt claim mr 12 --repo api --repo web 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"- PR: #5"*"+ PR: api#5"* ]] && [ "$(hdr 12)" = "Status: claimed T|PR: api#5|Repo: api|Repo: web|Blocked by: —|" ] \
    && ok "claim --repo api --repo web over Repo: api with PR: #5 -> PR: api#5" || bad "grow: exit $rc, $out, $(hdr 12)"
mk 13 'PR: #5'
cp "$ME/13-t.md" "$T/m13"
out="$(mt claim mr 13 --repo api --repo web 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"PR: #5, which names no repository"* ]] && cmp -s "$T/m13" "$ME/13-t.md" \
    && ok "claim of two repositories over a bare PR: #5 and no Repo: line -> exit 2, the file unchanged" || bad "grow without a repo: exit $rc, $out"
mk 14 'PR: #5' 'Repo: api'
out="$(mt claim mr 14 --repo web --repo app 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && ok "claim of two repositories that leaves out the one of a bare PR: #5 -> exit 2" || bad "grow without api: exit $rc, $out"
# A bare PR: #N written by hand into a ticket of several repositories goes on the next write, named in the output.
mk 15 'PR: #5' 'Repo: lib' 'Repo: app'
out="$(mt done mr 15 --pr lib#1 --pr app#2 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"- PR: #5"* ]] && [ "$(hdr 15)" = "Status: done T|PR: lib#1|PR: app#2|Repo: lib|Repo: app|Blocked by: —|" ] \
    && ok "done on two repositories drops a bare PR: #5 and names it" || bad "bare on several: exit $rc, $out, $(hdr 15)"
mk 16 'PR: #5' 'Repo: lib' 'Repo: app'
out="$(mt pr mr 16 lib#1 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"- PR: #5"* ]] && [ "$(grep -c '^PR:' "$ME/16-t.md")" = 1 ] && ok "pr on two repositories drops a bare PR: #5 and names it" || bad "pr bare on several: exit $rc, $out, $(hdr 16)"
out="$(mt release mr 05 api tag v1 2>&1)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$out" == *"names no repository"* ]] && ok "release on a ticket without Repo: lines -> exit 2, naming the missing Repo:" || bad "release no repo: exit $rc, $out"
out="$(mt open mr 05 --repo api 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"--repo goes only with claim"* ]] && ok "--repo with open is refused" || bad "open --repo: exit $rc, $out"
out="$(mt pr mr 05 '#3' --pr 4 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"--pr goes only with done"* ]] && ok "--pr with pr is refused" || bad "pr --pr: exit $rc, $out"
# An old header is refused by pr and release, like by the other writers.
cp "$T/orig/ep/issues/01-bold.md" "$ME/06-t.md"
out="$(mt pr mr 06 '#1' 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"run ticket migrate first"* ]] && ok "pr on an old header -> exit 1" || bad "pr old header: exit $rc, $out"

# ── 8. a ticket another process reads (Windows: rename answers EPERM for that moment) ──────────────
FIXTURES="$(cd "$(dirname "$0")/fixtures" && { pwd -W 2>/dev/null || pwd -P; })"
BUSY="$R/busy/issues"; mkdir -p "$BUSY"
printf '%s\n' '# 01 — busy' '' 'Type: task' 'Status: open' 'Blocked by: —' >"$BUSY/01-busy.md"
busy() { # <how many renames fail> <args of ticket>
    local n="$1"; shift; : >"$T/busy.log"
    BUSY_RENAMES="$n" BUSY_TARGET="$BUSY_FILE" BUSY_LOG="$T/busy.log" NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$FIXTURES/busy-rename.cjs\"" tk "$@" 2>&1
}
BUSY_FILE=01-busy.md
out="$(busy 5 claim busy 01 --branch busy/01)"; rc=$?
[ "$rc" -eq 0 ] && grep -q '^Status: claimed' "$BUSY/01-busy.md" && [ "$(grep -c try "$T/busy.log")" = 6 ] \
    && ok "claim: five renames refused with EPERM, the sixth writes the ticket" || bad "claim on a busy ticket: exit $rc, $(grep -c try "$T/busy.log") tries, $out"
cp "$BUSY/01-busy.md" "$T/busy-before"
out="$(busy 1000 done busy 01)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *"could not write"*"EPERM"* ]] && cmp -s "$BUSY/01-busy.md" "$T/busy-before" && [ "$(ls "$BUSY")" = 01-busy.md ] \
    && ok "a ticket that stays busy -> exit 1, the file as it was, no temporary file left" || bad "a ticket busy for good: exit $rc, $(ls "$BUSY"), $out"

# ── 9. no writes into the real home ───────────────────────────────────────────────────────────────
[ "$(real_home_snapshot "$HOME" "$T")" = "$home_before" ] && ok "real home untouched" || bad "real home changed"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
