#!/usr/bin/env bash
# The block of skills/owner-check/SKILL.md that records the owner's decision on a manual item, cut out of SKILL.md
# itself and run under bash and zsh on temporary tickets: a Full project registered in a temporary HARNESS_HOME, and
# the Silent project of skill-blocks-world.sh. The block calls the real profile and ticket next to this test.
# Checked: Pass writes one owner-check line through `ticket evidence` and ticks the item; the same decision again
# writes no second line; a sha of "-" leaves the sha to `ticket evidence` (HEAD); Fail writes owner-check fail, leaves
# the item unticked and files one rework ticket with the same manual item and its needs line; a Pass on the rework item
# records the item it reworks too; the Pass on the last open item closes a ticket with no PR of its own, and no other, also where epic-status
# answers more than 1 MB; a ticket that cannot be closed gets a note; the line that the owner accepted the epic waits for the
# epic's other manual items; the tick waits for another writer of the ticket (lib/ticket-lock.cjs) and keeps its line; the line and the tick go to the
# item with the decided text when that writer moved it, and nowhere when no item has the text; an item that is not manual, or whose text has another hash than the one given, is
# refused and nothing is written, and without a hash the number alone decides; the block that brings the base into the
# day's branch lets a decision on a moved item be recorded there, and on a conflict leaves the branch as it was; the owner's words
# are never run by the shell and personal data in them is replaced by a stand-in; a Pass on a rework reaches no item but the one that
# failed, also when the words of that one were changed and a twin of it is left, or the twin has a Fail and a rework of its own. The block of list.md, a list of Passes in one
# file: each item gets its line, a refused one holds back no other, a Fail since the click wins, the same list again adds nothing, and no word of the file is run.
# The block of decisions.md, several decisions of one message, in both modes: the same, with a verdict and words of each; a message not copied whole
# writes nothing and is exit 2; a Fail puts where the owner looked and the `check:` line into its rework ticket, which check-recipe takes.
# Run: bash harness/bin/tests/owner-check.test.sh; exit code 0 — everything passed.
# SKILL_FILE — check another copy of skills/owner-check/SKILL.md.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/skill-blocks-world.sh"
SKILL="${SKILL_FILE:-$SKILLS/owner-check/SKILL.md}"
[ -f "$SKILL" ] || { bad "no skill file $SKILL"; echo "passed $pass, failed $fail"; exit 1; }

B="$(blockf 'owner-check: record the decision')"
[ -n "$B" ] || bad "the record block (# owner-check: record the decision) not found in $SKILL"
M="$(blockf "owner-check: the base into the day's branch")"
LB="$(SKILL="$SKILLS/owner-check/list.md" blockf 'owner-check: record the list')"
[ -n "$LB" ] || bad "the list block (# owner-check: record the list) not found in list.md"
DB="$(SKILL="$SKILLS/owner-check/decisions.md" blockf 'owner-check: record the decisions')"
[ -n "$DB" ] || bad "the decisions block (# owner-check: record the decisions) not found in decisions.md"
[ -n "$M" ] || bad "the base block (# owner-check: the base into the day's branch) not found in $SKILL"
D="$(date +%F)"
PANEL_HASH=7176bd09b5cdca1d # the first 16 hex digits of the SHA-256 of "(manual) The panel shows the list", the item of ticket02
NAME="/somebody" AT="@acme.io" # a user name in a home folder path and an email domain, joined only in the words below

# A Full project: registered in a temporary HARNESS_HOME, tickets in .scratch/ of its repository.
FP="$T/full"; FR="$FP/repo"; FHH="$FP/hh"
mkdir -p "$FP/home" "$FHH/gate" "$FHH/projects/fp"
git -C "$FP" init -q -b main repo && git -C "$FR" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
HEAD_SHA="$(git -C "$FR" rev-parse HEAD)"
printf '{"repos":[{"key":"fp","match":"%s","profile":"fp"}]}\n' "$(native "$FR")" >"$FHH/gate/config.json"
printf '{"schema":2,"name":"fp","mode":"full","tickets":{"root":".scratch/","done_section":"## Done when","manual_mark":"manual"}}\n' >"$FHH/projects/fp/profile.json"
FENV=(env -u CLAUDE_GATE_CONFIG -u CLAUDE_PROFILES_DIR -u CLAUDE_PROFILE_BIN -u CLAUDE_TICKET_BIN HOME="$FP/home" HARNESS_HOME="$FHH" CLAUDE_PLUGIN_ROOT="$PLUGIN_ROOT"
      GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t)
# FENVW: FENV with path.join of the block's own node joining a relative path with "\" as on Windows, so a path the
# block prints through path.join fails here on every system. Absolute paths keep this system's form, so files still
# open; the preload drops itself from NODE_OPTIONS, so `ticket` and `profile` run with the real path.join.
mkdir -p "$T/winsep"
printf '%s\n' 'const path = require("path"), join = path.join' \
    'path.join = (...a) => { const p = join(...a); return path.isAbsolute(p) ? p : p.split("/").join("\\") }' \
    'process.env.NODE_OPTIONS = String(process.env.NODE_OPTIONS || "").replace(/--require "[^"]*winsep[^"]*"/, "").trim()' \
    >"$T/winsep/win-sep.cjs"
FENVW=("${FENV[@]}" NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$(native "$T/winsep")/win-sep.cjs\"")
[ "$("${FENVW[@]}" node -e 'console.log(require("path").join("a", "b"))' 2>&1)" = 'a\b' ] \
    && ok "the preload of FENVW makes path.join join a relative path with \\" || bad "the preload of FENVW does not work"

# ticket02 <issues dir>: the demo ticket file 02-demo.md with a non-manual item, a manual item with a needs line, and another non-manual item.
ticket02() {
    mkdir -p "$1"
    printf '%s\n' '# 02 — Demo' '' 'Status: claimed 2026-11-20T00:00Z' '' '## Done when' '' \
        '- [x] Unit test of the list' '- [ ] (manual) The panel shows the list' '  - needs: mac stable' \
        '- [ ] Contract test of the channel' '' '## Where in code' '' '- `src/list.ts`' >"$1/02-demo.md"
}
words() { printf '%s\n' "$@" >"$T/words.txt"; }
# run <shell> <dir> <env array name> <epic> <NN> <item> <verdict> <sha> [words file] [hash]: the block, filled in; output
# in $out. Without a hash the block gets "-", as a command typed by hand gives it.
run() {
    local sh="$1" dir="$2" envname="$3[@]" c="$B"
    c="${c//<epic>/$4}"; c="${c//<NN>/$5}"; c="${c//<item>/$6}"; c="${c//<verdict>/$7}"
    c="${c//<platform>/mac}"; c="${c//<copy>/stable}"; c="${c//<sha>/$8}"; c="${c//<words file>/${9:-$T/words.txt}}"
    c="${c//<hash>/${10:--}}"
    out="$(cd "$dir" && "${!envname}" $sh -c "$c" 2>&1)"
}
lines_of() { grep -c -- "$2" "$1" 2>/dev/null || true; } # <file> <text>: how many lines hold the text

for sh in "${SHELLS[@]}"; do
    I="$FR/.scratch/p-$sh/issues"; ticket02 "$I"; F="$I/02-demo.md"
    # --- Pass: one line through ticket evidence, sha "-" gives HEAD, the item ticked ------------------------------
    words '> Works: the panel lists all three.'
    run "$sh" "$FR" FENV "p-$sh" 02 2 pass -
    want="  - evidence: owner-check pass · $D: Works: the panel lists all three. · mac stable · $HEAD_SHA"
    if [[ "$out" == *"EXIT=0"* ]] && [ "$(lines_of "$F" 'owner-check')" = 1 ] && grep -qxF -- "$want" "$F" \
        && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" && [[ "$out" == *"[x] p-$sh 02 item 2"* ]]; then
        ok "$sh: Pass writes one owner-check line (sha - is HEAD) and ticks the item"
    else bad "$sh: Pass: [$out]"$'\n'"$(cat "$F")"; fi
    # The line sits under its item: after the needs line, before the next item.
    [ "$(grep -n -- '' "$F" | sed -n '9,11p' | cut -d: -f2-)" = "$(printf '%s\n' '  - needs: mac stable' "$want" '- [ ] Contract test of the channel')" ] \
        && ok "$sh: the line goes under the item, after its needs line" || bad "$sh: where the line went:"$'\n'"$(cat "$F")"
    # --- the same decision again: nothing added -----------------------------------------------------------------
    cp "$F" "$T/before"
    run "$sh" "$FR" FENV "p-$sh" 02 2 pass -
    [[ "$out" == *"already recorded: p-$sh 02 item 2"* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
        && ok "$sh: the same Pass again writes no second line" || bad "$sh: repeated Pass: [$out]"$'\n'"$(cat "$F")"
    # --- an item that is not manual: refused, nothing written ---------------------------------------------------
    run "$sh" "$FR" FENV "p-$sh" 02 3 pass -
    [[ "$out" == *"refused: item 3 of p-$sh 02 is not a manual item"* && "$out" == *"EXIT=1"* ]] && cmp -s "$F" "$T/before" \
        && ok "$sh: an item that is not manual is refused and the file is untouched" || bad "$sh: non-manual item: [$out]"
    run "$sh" "$FR" FENV "p-$sh" 02 9 pass -
    [[ "$out" == *"refused: p-$sh 02 has no item 9"* && "$out" == *"EXIT=1"* ]] && cmp -s "$F" "$T/before" \
        && ok "$sh: an item the ticket lacks is refused" || bad "$sh: missing item: [$out]"
    # --- a personal list that cannot be read: its words could not be replaced, so nothing is written --------------
    mkdir -p "$FHH/user"; printf '{"deny":["quuxley",]}' >"$FHH/user/privacy.json"
    run "$sh" "$FR" FENV "p-$sh" 02 2 fail -
    [[ "$out" == *"refused: the personal list <Harness home>/user/privacy.json is not valid JSON"* && "$out" == *"EXIT=1"* && "$out" != *quuxley* ]] && cmp -s "$F" "$T/before" \
        && ok "$sh: a broken personal list is refused and the file is untouched" || bad "$sh: a broken personal list: [$out]"
    rm -f "$FHH/user/privacy.json"
    run "$sh" "$FR" FENV "p-$sh" 02 2 maybe -
    [[ "$out" == *'refused: the verdict is pass or fail, got "maybe"'* && "$out" == *"EXIT=1"* ]] && cmp -s "$F" "$T/before" \
        && ok "$sh: a verdict other than pass or fail is refused" || bad "$sh: verdict maybe: [$out]"

    # --- the hash of the item's text: another item has the number now ---------------------------------------------
    I="$FR/.scratch/h-$sh/issues"; ticket02 "$I"; F="$I/02-demo.md"
    words '> Works.'
    # A manual item added above the decided one: number 2 is the new item, and nobody has checked it.
    awk '{ if ($0 == "- [ ] (manual) The panel shows the list") print "- [ ] (manual) The panel opens"; print }' "$F" >"$T/shifted" && cp "$T/shifted" "$F"
    for v in pass fail; do
        run "$sh" "$FR" FENV "h-$sh" 02 2 $v - "$T/words.txt" "$PANEL_HASH"
        [[ "$out" == *"refused: item 2 of h-$sh 02 is not the item the owner decided on"* && "$out" == *"EXIT=1"* ]] \
            && cmp -s "$F" "$T/shifted" && [ "$(ls "$I")" = 02-demo.md ] \
            && ok "$sh: $v with the hash of an item that moved is refused, the file is untouched and no ticket is filed" \
            || bad "$sh: $v on a moved item: [$out]"$'\n'"$(cat "$F")"
    done
    run "$sh" "$FR" FENV "h-$sh" 02 2 pass - "$T/words.txt" 'x; rm'
    [[ "$out" == *'refused: the hash is 16 hex digits or -, got "x; rm"'* && "$out" == *"EXIT=1"* ]] && cmp -s "$F" "$T/shifted" \
        && ok "$sh: a hash that is not one is refused" || bad "$sh: a bad hash: [$out]"
    # The right number with the hash, and a number without a hash, record as before.
    run "$sh" "$FR" FENV "h-$sh" 02 3 pass - "$T/words.txt" "$PANEL_HASH"
    [[ "$out" == *"[x] h-$sh 02 item 3"* && "$out" == *"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" \
        && grep -qxF -- '- [ ] (manual) The panel opens' "$F" \
        && ok "$sh: Pass with the hash of the item at that number is recorded" || bad "$sh: Pass with its hash: [$out]"$'\n'"$(cat "$F")"
    run "$sh" "$FR" FENV "h-$sh" 02 2 pass -
    [[ "$out" == *"[x] h-$sh 02 item 2"* && "$out" == *"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The panel opens' "$F" \
        && ok "$sh: Pass without a hash is recorded by the number, as before" || bad "$sh: Pass without a hash: [$out]"$'\n'"$(cat "$F")"

    # --- Fail: owner-check fail, the item stays unticked, one rework ticket -------------------------------------
    I="$FR/.scratch/f-$sh/issues"; ticket02 "$I"; F="$I/02-demo.md"
    words '> The list is empty after a restart.'
    run "$sh" "$FR" FENV "f-$sh" 02 2 fail abcdef1
    RW="$I/03-rework-02-item-2.md"
    if [[ "$out" == *"EXIT=0"* && "$out" == *"rework ticket: f-$sh/issues/03-rework-02-item-2.md"* ]] \
        && grep -qxF -- "  - evidence: owner-check fail · $D: The list is empty after a restart. · mac stable · abcdef1" "$F" \
        && grep -qxF -- '- [ ] (manual) The panel shows the list' "$F" && [ -f "$RW" ]; then
        ok "$sh: Fail writes owner-check fail with the given sha, leaves the item unticked and files a rework ticket"
    else bad "$sh: Fail: [$out]"$'\n'"$(cat "$F")"; fi
    if [ -f "$RW" ] && grep -qxF -- "Source: owner-check fail $D of f-$sh 02, item 2 — 02-demo.md" "$RW" && grep -qxF 'Status: open' "$RW" \
        && grep -qxF 'Blocked by: None — can start immediately' "$RW" && grep -qxF '> The list is empty after a restart.' "$RW" \
        && [ "$(sed -n '/^## Done when$/,$p' "$RW" | grep -v '^$')" = "$(printf '%s\n' '## Done when' '- [ ] (manual) The panel shows the list' '  - needs: mac stable')" ]; then
        ok "$sh: the rework ticket names the item and the date, has no blockers and the same manual item with its needs line"
    else bad "$sh: rework ticket:"$'\n'"$(cat "$RW" 2>&1)"; fi
    run "$sh" "$FR" FENV "f-$sh" 02 2 fail abcdef1
    [[ "$out" == *"already recorded"* && "$out" == *"rework ticket already there: 03-rework-02-item-2.md"* ]] \
        && [ "$(lines_of "$F" 'owner-check fail')" = 1 ] && [ "$(ls "$I" | wc -l | tr -d ' ')" = 2 ] \
        && ok "$sh: the same Fail again adds no line and no second rework ticket" || bad "$sh: repeated Fail: [$out] $(ls "$I")"
    # --- Pass on the rework item: the reworked item gets owner-check pass and its tick too ----------------------
    words '> Fixed.'
    run "$sh" "$FR" FENV "f-$sh" 03 1 pass -
    if [[ "$out" == *"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The panel shows the list' "$RW" \
        && grep -qxF -- "  - evidence: owner-check pass · $D: Fixed. (rework f-$sh 03) · mac stable · $HEAD_SHA" "$F" \
        && grep -qxF -- '- [x] (manual) The panel shows the list' "$F"; then
        ok "$sh: Pass on the rework item records owner-check pass on the reworked item and ticks it"
        # The rework ticket has no PR here, so it closes; the reworked one is claimed and has an open item.
        grep -q '^Status: done 20' "$RW" && grep -q '^Status: claimed ' "$F" \
            && ok "$sh: that Pass closes the rework ticket and not the reworked one" || bad "$sh: the statuses after the rework: [$out]"
    else bad "$sh: Pass on the rework: [$out]"$'\n'"$(cat "$F")"; fi
    # --- the printed rework path uses "/" where path.join gives "\" (Windows): the block runs under WINSEP ---------
    I="$FR/.scratch/s-$sh/issues"; ticket02 "$I"
    words '> Broken.'
    run "$sh" "$FR" FENVW "s-$sh" 02 2 fail abcdef1
    [[ "$out" == *"EXIT=0"* && "$out" == *"rework ticket: s-$sh/issues/03-rework-02-item-2.md"* && -f "$I/03-rework-02-item-2.md" ]] \
        && ok "$sh: the rework ticket path is printed with / even where path.join joins with \\" \
        || bad "$sh: rework path with a \\ path.join: [$out]"
    st="$(cd "$FR" && "${FENV[@]}" node "$PLUGIN_ROOT/bin/ticket" evidence "f-$sh" 02 2>&1 | grep '^2\. ')"
    [ "$st" = "2. verified — (manual) The panel shows the list" ] && ok "$sh: the reworked item reads verified after the Pass" \
        || bad "$sh: the reworked item: [$st]"

    # --- the words: never run by the shell, personal data replaced ---------------------------------------------
    I="$FR/.scratch/w-$sh/issues"; ticket02 "$I"; F="$I/02-demo.md"
    # The personal values are put together here, so this file itself holds none: the repository's own check of personal data reads it.
    words "> Seen in /home$NAME/work/app, mail jane$AT" "> \`touch $T/ran-$sh\` \$(touch $T/ran2-$sh) · ok"
    run "$sh" "$FR" FENV "w-$sh" 02 2 pass -
    line="$(grep -- '- evidence: owner-check' "$F")"
    if [[ "$out" == *"EXIT=0"* && "$out" == *"owner words: replaced by a stand-in: "*"home-path"* && "$out" == *"email"* ]] \
        && [[ "$line" == *"Seen in <home>/work/app, mail <email> \`touch "* && "$line" == *"\$(touch "*" - ok · mac stable · "* ]] \
        && ! grep -q 'somebody\|jane@' "$F" && [ ! -e "$T/ran-$sh" ] && [ ! -e "$T/ran2-$sh" ]; then
        ok "$sh: the words go in as text, not run, with <home> and <email> in place of personal data"
    else bad "$sh: the words: [$out] [$line]"; fi
    [ -z "$(git -C "$FR" log --format=%H -n 2 | sed -n 2p)" ] && ok "$sh: the block commits nothing" || bad "$sh: the block made a commit"

    # --- Silent mode: the line goes into the Workflow folder, the repository gets nothing ------------------------
    I="$SW/.scratch/oc-$sh/issues"; ticket02 "$I"; F="$I/02-demo.md"
    words '> Good.'
    run "$sh" "$SR" SENV "oc-$sh" 02 2 pass -
    [[ "$out" == *"EXIT=0"* ]] && [ "$(lines_of "$F" 'owner-check pass')" = 1 ] && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" \
        && [ -z "$(git -C "$SR" status --porcelain)" ] \
        && ok "$sh: Silent mode — the line and the tick go into the ticket in the Workflow folder, the repository is clean" \
        || bad "$sh: Silent mode: [$out] $(git -C "$SR" status --porcelain)"

    # --- the last Pass closes an acceptance ticket ---------------------------------------------------------------
    # accept_ticket <issues dir> <NN> <box of the first item> <header line>...: a ticket of two manual items.
    accept_ticket() {
        local dir="$1" nn="$2" box="$3"; shift 3; mkdir -p "$dir"
        printf '%s\n' "# $nn — Accept" '' "$@" '' '## Done when' '' "- [$box] (manual) The list opens" "- [ ] ${ITEM2:-(manual) The list closes}" >"$dir/$nn-accept.md"
    }
    # closes <what> <yes|no> <NN> <box of the first item> <header line>...: Pass on item 2 of such a ticket of epic a-<sh>.
    closes() {
        local what="$1" want="$2" nn="$3" was; shift 2; accept_ticket "$I" "$@"
        was="$(grep '^Status:' "$I/$nn-accept.md")"
        run "$sh" "$FR" FENV "a-$sh" "$nn" 2 pass -
        if [ "$want" = yes ]; then
            [[ "$out" == *"closed: a-$sh $nn: every item is ticked"* && "$out" == *"EXIT=0"* ]] && grep -q '^Status: done 20' "$I/$nn-accept.md" \
                && ok "$sh: the last Pass closes a ticket $what" || bad "$sh: not closed, a ticket $what: [$out]"$'\n'"$(cat "$I/$nn-accept.md")"
        else
            [[ "$out" != *"closed: a-$sh"* && "$out" == *"[x] a-$sh $nn item 2"* && "$out" == *"EXIT=0"* ]] && [ "$(grep '^Status:' "$I/$nn-accept.md")" = "$was" ] \
                && ok "$sh: the Pass ticks the item and does not close a ticket $what" || bad "$sh: closed, a ticket $what: [$out]"$'\n'"$(cat "$I/$nn-accept.md")"
        fi
    }
    I="$FR/.scratch/a-$sh/issues"; mkdir -p "$I"
    printf '%s\n' '# 01 — Built' '' 'Status: done 2026-11-20T00:00Z' 'PR: #1' 'Blocked by: —' >"$I/01-built.md"
    printf '%s\n' '# 02 — Not built' '' 'Status: open' 'Blocked by: —' >"$I/02-not-built.md"
    words '> accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them'
    closes 'with nothing but owner checks' yes 11 x 'Status: open' 'Blocked by: 01'
    grep -qF -- "- evidence: owner-check pass · $D: accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them · mac stable · " "$I/11-accept.md" \
        && ok "$sh: the words of Accept by use go into the line as they are" || bad "$sh: the words of Accept by use:"$'\n'"$(cat "$I/11-accept.md")"
    closes 'blocked on the owner' yes 12 x 'Status: blocked 2026-11-20T00:00Z' 'Blocked reason: check it' 'Waits: owner' 'Blocked by: 01'
    closes 'with an open item' no 13 ' ' 'Status: open' 'Blocked by: 01'
    closes 'with a PR' no 14 x 'Status: open' 'PR: #7' 'Blocked by: 01'
    closes 'with a branch' no 15 x 'Status: open' 'Branch: a/15' 'Blocked by: 01'
    closes 'somebody claimed' no 16 x 'Status: claimed 2026-11-20T00:00Z' 'Blocked by: 01'
    closes 'blocked on somebody else' no 17 x 'Status: blocked 2026-11-20T00:00Z' 'Blocked reason: a key' 'Waits: team' 'Blocked by: 01'
    closes 'whose blocker is not done' no 18 x 'Status: open' 'Blocked by: 01, 02'
    # A Pass is no answer: `ticket done` would take the question out of the ticket.
    closes 'with a question to the owner' no 20 x 'Status: blocked 2026-11-20T00:00Z' 'Blocked reason: two stores fit' 'Waits: owner' 'Question: Which store?' 'Blocked by: 01'
    [[ "$out" == *"note: a-$sh 20 is not closed: its Question: still waits"* ]] && grep -qx 'Question: Which store?' "$I/20-accept.md" \
        && ok "$sh: the question stays in the ticket, with a note" || bad "$sh: the question of the ticket: [$out]"$'\n'"$(cat "$I/20-accept.md")"
    # The answer after the last Pass: `ticket open` takes the question out and leaves a whole ticket open, so SKILL.md has
    # whoever writes the answer run `ticket done` too.
    tk() { (cd "$FR" && "${FENV[@]}" node "$PLUGIN_ROOT/bin/ticket" "$@" 2>&1); }
    out="$(tk open "a-$sh" 20)"; rc=$?
    [ $rc -eq 0 ] && grep -q '^Status: open' "$I/20-accept.md" && ! grep -q '^Question:' "$I/20-accept.md" && ! grep -q '^- \[ \]' "$I/20-accept.md" \
        && ok "$sh: the answer after the last Pass leaves the ticket open with every item ticked" || bad "$sh: ticket open after the last Pass, exit $rc: [$out]"$'\n'"$(cat "$I/20-accept.md")"
    out="$(tk done "a-$sh" 20)"; rc=$?
    [ $rc -eq 0 ] && grep -q '^Status: done' "$I/20-accept.md" \
        && ok "$sh: ticket done closes it after the answer" || bad "$sh: ticket done after the answer, exit $rc: [$out]"$'\n'"$(cat "$I/20-accept.md")"
    # A ticket that cannot be closed stays open, with a note, and the decision is recorded all the same.
    closes 'without a "Blocked by:" line' no 19 x 'Status: open'
    [[ "$out" == *"note: a-$sh 19 is not closed: it has no \"Blocked by:\" line"* ]] && ok "$sh: a ticket without a Blocked by line gets a note" || bad "$sh: no note for a ticket without a Blocked by line: [$out]"
    # `ticket done` refuses a ticket of two repositories without their PRs; the item it reworks is recorded after that.
    R="$FR/.scratch/r-$sh/issues"; ticket02 "$R"
    printf '%s\n' '# 03 — Rework' '' 'Status: open' 'Blocked by: —' 'Repo: app' 'Repo: api' "Source: owner-check fail $D of r-$sh 02, item 2 — 02-demo.md" \
        '' '## Done when' '' '- [ ] (manual) The panel shows the list' '  - needs: mac stable' >"$R/03-rework-02-item-2.md"
    run "$sh" "$FR" FENV "r-$sh" 03 1 pass -
    [[ "$out" == *"note: r-$sh 03 is not closed: ticket done refused: "* && "$out" == *"[x] r-$sh 02 item 2"* && "$out" == *"EXIT=0"* ]] && grep -qx 'Status: open' "$R/03-rework-02-item-2.md" \
        && ok "$sh: a refused ticket done is a note, and the reworked item is recorded" || bad "$sh: a refused ticket done: [$out]"
    # The line that the owner accepted the epic: refused, with nothing written, while another manual item of the epic waits.
    I="$FR/.scratch/e-$sh/issues"; accept_ticket "$I" 01 ' ' 'Status: open' 'Blocked by: —'
    ITEM2='(manual) The owner accepted the Epic' accept_ticket "$I" 02 x 'Status: open' 'Blocked by: —'
    printf '%s\n' '# 03 — Shown' '' 'Status: done 2026-11-20T00:00Z' 'PR: #1' 'Blocked by: —' '' '## Done when' '' '- [ ] Contract test' \
        '- [ ] (manual) The clip shows the list' '  - needs: mac stable' "  - evidence: owner-check pass · $D: ok · mac stable · abcdef1" >"$I/03-shown.md"
    before="$(cat "$I/02-accept.md")"
    run "$sh" "$FR" FENV "e-$sh" 02 2 pass -
    [[ "$out" == *"refused: the owner accepts e-$sh as a whole"*"still wait: 01 item 1, 01 item 2"$'\n'*"EXIT=1"* ]] && [ "$(cat "$I/02-accept.md")" = "$before" ] \
        && ok "$sh: the line that the owner accepted the epic waits for its other manual items" || bad "$sh: the line of the epic with items open: [$out]"
    run "$sh" "$FR" FENV "e-$sh" 01 1 pass -; run "$sh" "$FR" FENV "e-$sh" 01 2 pass -
    # An answer of epic-status over 1 MB: a project with one very long title stands for one with many tickets.
    { printf '# 04 — '; head -c 1200000 /dev/zero | tr '\0' a; printf '\n\nStatus: open\nBlocked by: —\n'; } >"$I/04-long.md"
    size="$(cd "$FR" && "${FENV[@]}" node "$PLUGIN_ROOT/bin/epic-status" --json | wc -c)"
    run "$sh" "$FR" FENV "e-$sh" 02 2 pass -
    [ "$size" -gt 1100000 ] && [[ "$out" == *"closed: e-$sh 02"* && "$out" == *"EXIT=0"* ]] && grep -q '^Status: done 20' "$I/02-accept.md" \
        && ok "$sh: the line of the epic is recorded once nothing else waits, and closes the ticket where epic-status answers over 1 MB" || bad "$sh: over 1 MB ($size): [${out:0:600}]"
    rm -f "$I/04-long.md"
    # The owner fails that line, which no open item holds back: the rework ticket has the same one, and a Pass there closes both.
    I="$FR/.scratch/l-$sh/issues"; ITEM2='(manual) The owner accepted the Epic' accept_ticket "$I" 01 ' ' 'Status: open' 'Blocked by: —'
    run "$sh" "$FR" FENV "l-$sh" 01 2 fail -
    [[ "$out" == *"rework ticket: l-$sh/issues/02-rework-01-item-2.md"* && "$out" == *"EXIT=0"* ]] || bad "$sh: a Fail of the line of the epic: [$out]"
    run "$sh" "$FR" FENV "l-$sh" 01 1 pass -
    run "$sh" "$FR" FENV "l-$sh" 02 1 pass -
    [[ "$out" == *"closed: l-$sh 02"*"closed: l-$sh 01"*"EXIT=0"* ]] && grep -q '^Status: done 20' "$I/01-accept.md" && grep -q '^Status: done 20' "$I/02-rework-01-item-2.md" \
        && ok "$sh: after a Fail of the line of the epic, a Pass of its rework closes both tickets" || bad "$sh: a Pass of the reworked line of the epic: [$out]"
    I="$FR/.scratch/a-$sh/issues"
    # The same Pass again closes a ticket left open by a run before.
    awk '{ if (/^Status: done/) print "Status: open"; else print }' "$I/11-accept.md" >"$T/reopened" && cp "$T/reopened" "$I/11-accept.md"
    run "$sh" "$FR" FENV "a-$sh" 11 2 pass -
    [[ "$out" == *"already recorded: a-$sh 11 item 2"* && "$out" == *"closed: a-$sh 11"* ]] && grep -q '^Status: done 20' "$I/11-accept.md" \
        && ok "$sh: a repeated Pass closes the ticket left open" || bad "$sh: a repeated Pass on an open ticket: [$out]"
    I="$SW/.scratch/a-$sh/issues"; accept_ticket "$I" 01 x 'Status: open' 'Blocked by: —'
    run "$sh" "$SR" SENV "a-$sh" 01 2 pass -
    [[ "$out" == *"closed: a-$sh 01"* && "$out" == *"EXIT=0"* ]] && grep -q '^Status: done 20' "$I/01-accept.md" && [ -z "$(git -C "$SR" status --porcelain)" ] \
        && ok "$sh: Silent mode — the last Pass closes the ticket in the Workflow folder" || bad "$sh: Silent mode, the last Pass: [$out]"
    # With one item open it stays open there too, and with a PR.
    accept_ticket "$I" 02 ' ' 'Status: open' 'Blocked by: —'; accept_ticket "$I" 03 x 'Status: open' 'PR: #7' 'Blocked by: —'
    for nn in 02 03; do
        run "$sh" "$SR" SENV "a-$sh" "$nn" 2 pass -
        [[ "$out" != *"closed:"* && "$out" == *"EXIT=0"* ]] && grep -qx 'Status: open' "$I/$nn-accept.md" \
            && ok "$sh: Silent mode — ticket $nn stays open" || bad "$sh: Silent mode, ticket $nn: [$out]"
    done

    # --- the branch of an open PR behind the base: the base comes in first --------------------------------------
    # The base (a local branch base-<sh>, the main checkout) got an item above the decided one after the day's branch was cut.
    BR="$T/behind-$sh"; BT="$T/behind-$sh-day"; BHH="$T/behind-$sh-hh"; BI=".scratch/b-$sh/issues"; F="$BT/$BI/02-demo.md"
    mkdir -p "$BHH/gate" "$BHH/projects/bp"
    BENV=("${FENV[@]}" HARNESS_HOME="$BHH")
    bgit() { "${BENV[@]}" git -C "$@" >/dev/null 2>&1; }
    git init -q -b main "$BR"; git -C "$BR" config core.autocrlf false; ticket02 "$BR/$BI"
    bgit "$BR" add -A; bgit "$BR" commit -m base; bgit "$BR" worktree add -b day "$BT"
    printf '{"repos":[{"key":"bp","match":"%s","profile":"bp"},{"key":"bp","match":"%s","profile":"bp"}]}\n' "$(native "$BR")" "$(native "$BT")" >"$BHH/gate/config.json"
    printf '{"schema":2,"name":"bp","mode":"full","tickets":{"root":".scratch/","done_section":"## Done when","manual_mark":"manual"}}\n' >"$BHH/projects/bp/profile.json"
    awk '{ if ($0 == "- [x] Unit test of the list") print "- [ ] (manual) The panel opens"; print }' "$BR/$BI/02-demo.md" >"$T/base-item" && cp "$T/base-item" "$BR/$BI/02-demo.md"
    bgit "$BR" commit -am 'an item above'
    base() { out="$(cd "$BT" && "${BENV[@]}" $sh -c "${M//<worktree.base>/main}" 2>&1)"; }
    words '> Works.'
    run "$sh" "$BT" BENV "b-$sh" 02 3 pass - "$T/words.txt" "$PANEL_HASH"
    [[ "$out" == *"refused: "* ]] || bad "$sh: the branch behind the base should not have the decided item at its number: [$out]"
    base; first="$out"
    run "$sh" "$BT" BENV "b-$sh" 02 3 pass - "$T/words.txt" "$PANEL_HASH"
    [[ "$first" == *"EXIT=0"* && "$out" == *"[x] b-$sh 02 item 3"* && "$out" == *"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" \
        && grep -qxF -- '- [ ] (manual) The panel opens' "$F" \
        && ok "$sh: the base comes into the day's branch, and the decision is recorded on its item" || bad "$sh: the base into the branch: [$first] [$out]"
    bgit "$BT" commit -am 'the line'; tip="$(git -C "$BT" rev-parse HEAD)"
    base
    [[ "$out" == *"has main already"* && "$out" == *"EXIT=0"* ]] && [ "$(git -C "$BT" rev-parse HEAD)" = "$tip" ] \
        && ok "$sh: a branch that has the base gets no commit" || bad "$sh: the base again: [$out]"
    # The same line changed on both sides: the merge is undone and the exit code says so.
    awk '{ sub(/The panel shows the list/, "The panel shows five rows"); print }' "$BR/$BI/02-demo.md" >"$T/base-item" && cp "$T/base-item" "$BR/$BI/02-demo.md"
    bgit "$BR" commit -am 'another text'
    base
    [[ "$out" != *"EXIT=0"* && "$out" == *"EXIT="* ]] && [ "$(git -C "$BT" rev-parse HEAD)" = "$tip" ] && [ -z "$(git -C "$BT" status --porcelain)" ] \
        && ! git -C "$BT" rev-parse -q --verify MERGE_HEAD >/dev/null \
        && ok "$sh: a conflict with the base is an exit code, and the branch is as it was" || bad "$sh: a conflict with the base: [$out] $(git -C "$BT" status --porcelain)"
done

# --- another writer has the ticket in its hands: the tick waits for it, and keeps its line ----------------------------
# The line of the decision is there already, so the block starts no `ticket evidence`, which would wait by itself.
I="$FR/.scratch/lock/issues"; ticket02 "$I"; F="$I/02-demo.md"
words '> Works.'
awk -v line="  - evidence: owner-check pass · $D: Works. · mac stable · abcdef1" '{ print; if ($0 == "  - needs: mac stable") print line }' "$F" >"$T/recorded" && cp "$T/recorded" "$F"
cat >"$T/holder.cjs" <<'JS'
const fs = require("fs")
const [lib, file, dir] = process.argv.slice(2)
const text = fs.readFileSync(file, "utf8")
require(lib).takeTicketLock(file)
fs.writeFileSync(`${dir}/held`, "")
while (!fs.existsSync(`${dir}/go`)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
fs.writeFileSync(file, text.replace("Status: claimed", "PR: #7\nStatus: claimed"))
JS
"${FENV[@]}" node "$(native "$T")/holder.cjs" "$(native "$PLUGIN_ROOT")/lib/ticket-lock.cjs" "$(native "$I")/02-demo.md" "$(native "$T")" & holder=$!
for _ in $(seq 1 200); do [ -e "$T/held" ] && break; sleep 0.05; done
{ run bash "$FR" FENV lock 02 2 pass abcdef1; printf '%s\n' "$out" >"$T/lock.part"; mv "$T/lock.part" "$T/lock.out"; } & second=$!
# Time for a tick that takes no lock; one that does waits however long this is.
for _ in $(seq 1 80); do [ -e "$T/lock.out" ] && break; sleep 0.05; done
: >"$T/go"
wait "$holder"; wait "$second"
grep -q "already recorded" "$T/lock.out" && grep -q "EXIT=0" "$T/lock.out" && grep -qx 'PR: #7' "$F" && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" \
    && ok "the tick waits for another writer of the ticket and keeps its line" || bad "the tick and another writer: [$(cat "$T/lock.out")]"$'\n'"$(cat "$F")"

# --- the list of items changes under the decision: the item is found by its text, not by its number -------------------
# meanwhile <epic> <the new text, in JS> [an Evidence line of the item, there already]: a Pass on item 2 waits for a holder of the ticket's lock, which makes that change.
# Before it: VERDICT=fail — a Fail instead; ITEM=3 — another item; TWIN=1 — a second item with the text of item 2 after it, for windows.
meanwhile() {
    I="$FR/.scratch/$1/issues"; ticket02 "$I"; F="$I/02-demo.md"
    [ -z "${TWIN:-}" ] || { awk '{ print; if ($0 == "  - needs: mac stable") print "- [ ] (manual) The panel shows the list\n  - needs: windows stable" }' "$F" >"$T/twin" && cp "$T/twin" "$F"; }
    [ -z "${3:-}" ] || { awk -v line="$3" -v needs="  - needs: $([ "${ITEM:-2}" = 3 ] && echo windows || echo mac) stable" '{ print; if ($0 == needs) print line }' "$F" >"$T/recorded" && cp "$T/recorded" "$F"; }
    mkdir -p "$T/$1"
    sed "s|^fs.writeFileSync(file, .*|fs.writeFileSync(file, $2)|" "$T/holder.cjs" >"$T/$1/holder.cjs"
    "${FENV[@]}" node "$(native "$T")/$1/holder.cjs" "$(native "$PLUGIN_ROOT")/lib/ticket-lock.cjs" "$(native "$I")/02-demo.md" "$(native "$T")/$1" & holder=$!
    for _ in $(seq 1 200); do [ -e "$T/$1/held" ] && break; sleep 0.05; done
    ASKING=("${FENV[@]}" ASKED="$(native "$T")/$1/asked" NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$(native "$T")/asked.cjs\"")
    { run bash "$FR" ASKING "$1" 02 "${ITEM:-2}" "${VERDICT:-pass}" abcdef1; printf '%s\n' "$out" >"$T/$1/out"; } & second=$!
    # The change comes once the block has read the ticket and asks for the lock.
    for _ in $(seq 1 600); do [ -e "$T/$1/asked" ] || [ -e "$T/$1/out" ] && break; sleep 0.05; done
    : >"$T/$1/go"
    wait "$holder"; wait "$second"
    out="$(cat "$T/$1/out")"
}
printf '%s\n' 'const fs = require("fs"), make = fs.mkdirSync' \
    'fs.mkdirSync = (p, ...a) => { if (/ticket-locks.*[.]lock$/.test(String(p))) fs.writeFileSync(process.env.ASKED, ""); return make(p, ...a) }' >"$T/asked.cjs"
SHIFT='text.replace("- [ ] (manual) The panel shows", "- [ ] (manual) The panel opens\\n- [ ] (manual) The panel shows")'
LINE="  - evidence: owner-check pass · $D: Works. · mac stable · abcdef1"
under() { grep -n -- '' "$F" | sed -n "$1p" | cut -d: -f2-; }
words '> Works.'
meanwhile shift-line "$SHIFT"
[[ "$out" == *"EXIT=0"* ]] && [ "$(under 8)" = '- [ ] (manual) The panel opens' ] && [ "$(under 9)" = '- [x] (manual) The panel shows the list' ] && [ "$(under 11)" = "$LINE" ] \
    && ok "an item added above meanwhile: the line and the tick go to the item the owner decided on" || bad "an item added above meanwhile: [$out]"$'\n'"$(cat "$F")"
meanwhile shift-tick "$SHIFT" "$LINE"
[[ "$out" == *"already recorded"* && "$out" == *"[x] shift-tick 02 item 3"* && "$out" == *"EXIT=0"* ]] && [ "$(under 8)" = '- [ ] (manual) The panel opens' ] && [ "$(under 9)" = '- [x] (manual) The panel shows the list' ] \
    && ok "the line is there already: the tick alone finds the item by its text too" || bad "the tick after an item added above: [$out]"$'\n'"$(cat "$F")"
meanwhile other-line 'text.replace("The panel shows the list", "The panel shows the names")'
[[ "$out" != *"EXIT=0"* && "$out" == *"no item with the text"* ]] && [ "$(lines_of "$F" owner-check)" = 0 ] && [ "$(lines_of "$F" '\[x\] (manual)')" = 0 ] \
    && ok "the item has another text meanwhile: refused, no line and no tick" || bad "another text meanwhile: [$out]"$'\n'"$(cat "$F")"
meanwhile other-tick 'text.replace("The panel shows the list", "The panel shows the names")' "$LINE"
[[ "$out" == *"refused: "*"is not ticked"* && "$out" == *"EXIT=1"* ]] && [ "$(lines_of "$F" '\[x\] (manual)')" = 0 ] \
    && ok "the same with the line there already: refused, no tick" || bad "another text meanwhile, the tick: [$out]"$'\n'"$(cat "$F")"
# Two items with one text: once the list changed, nothing tells which of them the owner decided on.
none_of() { [[ "$out" != *"EXIT=0"* && "$out" == *"several items have"* ]] && [ "$(lines_of "$F" owner-check)" = 0 ] && [ "$(lines_of "$F" '\[x\] (manual)')" = 0 ]; }
TWIN=1 meanwhile twin-out "$SHIFT"
none_of && ok "two items with the text and neither under the number: refused, no line and no tick" || bad "two items, neither under the number: [$out]"$'\n'"$(cat "$F")"
TWIN=1 ITEM=3 meanwhile twin-in "$SHIFT"
none_of && ok "two items with the text and the other one under the number by now: refused, no line and no tick" || bad "two items, the other under the number: [$out]"$'\n'"$(cat "$F")"
for item in 2 3; do
    TWIN=1 ITEM=$item meanwhile "twin-tick-$item" "$SHIFT" "$LINE"
    [[ "$out" == *"already recorded: twin-tick-$item 02 item $item"*"refused: "*"is not ticked"* && "$out" == *"EXIT=1"* ]] && [ "$(lines_of "$F" '\[x\] (manual)')" = 0 ] \
        && ok "the same for item $item with the line there already: refused, no tick" || bad "two items, the tick of item $item: [$out]"$'\n'"$(cat "$F")"
done
TWIN=1 ITEM=3 meanwhile twin-same 'text.replace("Status: claimed", "PR: #7\\nStatus: claimed")'
[[ "$out" == *"[x] twin-same 02 item 3"* && "$out" == *"EXIT=0"* ]] && grep -qx 'PR: #7' "$F" && [ "$(lines_of "$F" '\[x\] (manual)')" = 1 ] \
    && ok "two items with the text and the same list: the number tells which" || bad "two items, the same list: [$out]"$'\n'"$(cat "$F")"
# A Fail names the item by the number it has now, and a Pass on the rework finds the item by its text once more.
VERDICT=fail meanwhile shift-fail "$SHIFT"
RW="$I/03-rework-02-item-3.md"
[[ "$out" == *"rework ticket: shift-fail/issues/03-rework-02-item-3.md"* && "$out" == *"EXIT=0"* ]] && grep -q "^Source: owner-check fail $D of shift-fail 02, item 3 " "$RW" && grep -qxF -- '- [ ] (manual) The panel shows the list' "$RW" \
    && ok "a Fail with an item added above meanwhile: the rework ticket names the number of now" || bad "a Fail with an item added above: [$out]"$'\n'"$(ls "$I")"
awk '{ if ($0 == "- [ ] (manual) The panel opens") print "- [ ] (manual) The panel closes"; print }' "$F" >"$T/shifted" && cp "$T/shifted" "$F"
[ -e "$RW" ] || RW="$I/03-rework-02-item-2.md"
run bash "$FR" FENV shift-fail 03 1 pass abcdef1
[[ "$out" == *"[x] shift-fail 02 item 4"* && "$out" == *"EXIT=0"* ]] && [ "$(lines_of "$F" '\[x\] (manual)')" = 1 ] && grep -qxF -- '- [x] (manual) The panel shows the list' "$F" \
    && ok "a Pass on the rework reaches the item, moved once more" || bad "a Pass on the rework of a moved item: [$out]"$'\n'"$(cat "$F")"
# Of two items with one text the rework is of the one that failed last, whatever number each has by now.
# twins <epic> <item that failed>…: a ticket with two such items, a Fail on each named one, and then an item put in above them.
twins() {
    I="$FR/.scratch/$1/issues"; ticket02 "$I"; F="$I/02-demo.md"
    awk '{ print; if ($0 == "  - needs: mac stable") print "- [ ] (manual) The panel shows the list\n  - needs: windows stable" }' "$F" >"$T/twin" && cp "$T/twin" "$F"
    for item in "${@:2}"; do run bash "$FR" FENV "$1" 02 "$item" fail abcdef1; done
    awk '{ if ($0 == "- [ ] (manual) The panel shows the list" && !put++) print "- [ ] (manual) The panel opens"; print }' "$F" >"$T/shifted" && cp "$T/shifted" "$F"
}
ticked() { awk '/^- \[/ { n++ } /^- \[x\] \(manual\)/ { printf "%s ", n }' "$F"; }
for item in 2 3; do
    twins "twin-rework-$item" "$item"
    run bash "$FR" FENV "twin-rework-$item" 03 1 pass abcdef1
    [[ "$out" == *"[x] twin-rework-$item 02 item $((item + 1))"* && "$out" == *"EXIT=0"* ]] && [ "$(ticked)" = "$((item + 1)) " ] \
        && ok "two items with the text, item $item failed: a Pass on its rework ticks that one" || bad "two items, the rework of item $item: [$out]"$'\n'"$(cat "$F")"
    cp "$F" "$T/before"
    run bash "$FR" FENV "twin-rework-$item" 03 1 pass abcdef1
    [[ "$out" == *"already recorded: twin-rework-$item 02 item $((item + 1))"* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
        && ok "the same Pass again finds the same item and adds nothing" || bad "two items, the Pass on the rework of item $item again: [$out]"$'\n'"$(cat "$F")"
done
twins twin-both 2 3
cp "$F" "$T/before"
run bash "$FR" FENV twin-both 04 1 pass abcdef1
[[ "$out" == *"note: the reworked item is not recorded: "* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
    && ok "both items with the text failed: a note, and neither is recorded" || bad "both items failed, a Pass on a rework: [$out]"$'\n'"$(cat "$F")"
sed '/owner-check fail/d' "$F" >"$T/before" && cp "$T/before" "$F"
run bash "$FR" FENV twin-both 04 1 pass abcdef1
[[ "$out" == *"note: the reworked item is not recorded: "* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
    && ok "neither item with the text failed: a note, and neither is recorded" || bad "neither item failed, a Pass on a rework: [$out]"$'\n'"$(cat "$F")"
# One item is left with the text of the rework: the one that failed has other words now, or is gone. Its twin was never failed, or by another Fail.
# In -both the twin has a Fail of its own, whose rework ticket is gone, and the failed item stands with its line.
left_twin() { # <epic> <awk program that takes the failed item 2 out of the way>
    [[ "$1" == *-both ]] && words '> Another reason.' && run bash "$FR" FENV "$1" 02 3 fail abcdef1 && rm -f "$I/04-rework-02-item-3.md"
    awk "$2" "$F" >"$T/left" && cp "$T/left" "$F"; cp "$F" "$T/before"
    words '> Fixed.'; run bash "$FR" FENV "$1" 03 1 pass abcdef1
    [[ "$out" == *"note: the reworked item is not recorded: the one item of $1 02 that has its text now has no line of that Fail under it: the line is not there or reads otherwise"* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
        && ok "$1: the item that failed is not there with its text: a note, and its twin is not ticked" || bad "$1: a Pass on the rework: [$out]"$'\n'"$(cat "$F")"
}
REWRITE='/The panel shows the list/ && !n++ { sub("shows the list", "shows five rows") } { print }'
GONE='/The panel shows the list/ && !n++ { skip = 1; next } /^- \[/ { skip = 0 } !skip { print }'
plain_twins() { words '> The list is empty.'; I="$FR/.scratch/$1/issues"; ticket02 "$I"; F="$I/02-demo.md"
    awk '{ print; if ($0 == "  - needs: mac stable") print "- [ ] (manual) The panel shows the list\n  - needs: windows stable" }' "$F" >"$T/twin" && cp "$T/twin" "$F"
    run bash "$FR" FENV "$1" 02 2 fail abcdef1; }
plain_twins twin-rewritten; left_twin twin-rewritten "$REWRITE"
plain_twins twin-gone; left_twin twin-gone "$GONE"
plain_twins twin-rewritten-both; left_twin twin-rewritten-both "$REWRITE"
# The other way round: the twin was rewritten, and the item that failed is the one left. Somebody changed the quote of the rework since.
for name in twin-other twin-other-quote; do
    plain_twins "$name"
    awk '/The panel shows the list/ && n++ { sub("shows the list", "shows five rows") } { print }' "$F" >"$T/left" && cp "$T/left" "$F"
    [ "$name" = twin-other ] || { sed 's/^> The list is empty\./> It is empty./' "$I/03-rework-02-item-2.md" >"$T/quote" && cp "$T/quote" "$I/03-rework-02-item-2.md"; }
    words '> Fixed.'; run bash "$FR" FENV "$name" 03 1 pass abcdef1
    [[ "$out" == *"[x] $name 02 item 2"* && "$out" == *"EXIT=0"* ]] && ok "$name: the item that failed is the one left: ticked" || bad "$name: [$out]"$'\n'"$(cat "$F")"
    cp "$F" "$T/before"; run bash "$FR" FENV "$name" 03 1 pass abcdef1
    [[ "$out" == *"already recorded: $name 02 item 2"* ]] && cmp -s "$F" "$T/before" && ok "$name: the same Pass again adds nothing" || bad "$name again: [$out]"
done

# The item left has a Fail of its own, and another rework ticket quotes it: the Pass is not its Pass, whether the failed one went with its line or stands as passed.
for name in twin-own twin-own-silent; do
    plain_twins "$name"
    if [ "$name" = twin-own ]; then words '> It crashes.'; else words ''; fi
    run bash "$FR" FENV "$name" 02 3 fail abcdef1
    awk "$GONE" "$F" >"$T/left" && cp "$T/left" "$F"; cp "$F" "$T/before"
    words '> Fixed.'; run bash "$FR" FENV "$name" 03 1 pass abcdef1
    [[ "$out" == *"note: the reworked item is not recorded: the item of $name 02 that has its text now failed by itself, and 04-rework-02-item-3.md is the rework of that Fail"* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" \
        && ok "$name: the item left has a Fail another rework quotes: a note, and it is not ticked" || bad "$name: a Pass on the rework: [$out]"$'\n'"$(cat "$F")"
    run bash "$FR" FENV "$name" 04 1 pass abcdef1
    [[ "$out" == *"[x] $name 02 item 2"* && "$out" == *"EXIT=0"* ]] && ok "$name: a Pass on its own rework ticks it" || bad "$name: a Pass on its own rework: [$out]"$'\n'"$(cat "$F")"
done
plain_twins twin-own-two; words '> It crashes.'; run bash "$FR" FENV twin-own-two 02 3 fail abcdef1
sed '/owner-check fail .*The list is empty/d' "$F" >"$T/before" && cp "$T/before" "$F"
words '> Fixed.'; run bash "$FR" FENV twin-own-two 03 1 pass abcdef1
[[ "$out" == *"note: the reworked item is not recorded: "*"04-rework-02-item-3.md is the rework of that Fail"* ]] && cmp -s "$F" "$T/before" \
    && ok "the failed item lost its line, and its twin failed by itself: neither is ticked" || bad "two items, one Fail line gone: [$out]"$'\n'"$(cat "$F")"
# The Pass is there, and the line of the Fail was taken out since: the same Pass again still finds its item.
plain_twins twin-again; awk '/The panel shows the list/ && n++ { sub("shows the list", "shows five rows") } { print }' "$F" >"$T/left" && cp "$T/left" "$F"
words '> Fixed.'; run bash "$FR" FENV twin-again 03 1 pass abcdef1
sed '/owner-check fail/d' "$F" >"$T/before" && cp "$T/before" "$F"
run bash "$FR" FENV twin-again 03 1 pass abcdef1
[[ "$out" == *"already recorded: twin-again 02 item 2"* && "$out" == *"EXIT=0"* ]] && cmp -s "$F" "$T/before" && ok "the same Pass once the line of the Fail is gone adds nothing" || bad "the Pass again without the Fail line: [$out]"$'\n'"$(cat "$F")"
# A rework written by hand: a quote that is not the owner's words of the Fail says nothing of it.
I="$FR/.scratch/by-hand/issues"; ticket02 "$I"; F="$I/02-demo.md"
printf '%s\n' '# 03: Rework by hand' '' 'Status: open' 'Blocked by: —' "Source: owner-check fail $D of by-hand 02, item 2" '' 'From the chat:' '' '> A note of somebody.' '' '## Done when' '' '- [ ] (manual) The panel shows the list' >"$I/03-by-hand.md"
run bash "$FR" FENV by-hand 03 1 pass abcdef1
[[ "$out" == *"[x] by-hand 02 item 2"* && "$out" == *"EXIT=0"* ]] && ok "a rework by hand with some other quote: the item is ticked" || bad "a rework by hand with a quote: [$out]"$'\n'"$(cat "$F")"

# --- a list of Passes in one file: the block of list.md ----------------------------------------------------------------
# list <file> <epic> <NN item> …: the list as worfy writes it, with the texts the items have now; LIST_WORDS, LIST_DATE.
list() {
    "${FENV[@]}" WORDS="${LIST_WORDS-accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them}" DATE="${LIST_DATE:-2026-12-28}" node -e '
        const [root, issues, file, epic, ...picks] = process.argv.slice(1), fs = require("fs"), path = require("path")
        const { parseDoneSection } = require(path.join(root, "lib", "evidence.cjs"))
        const items = picks.map((pick) => {
            const [num, item] = pick.split(" ").map(Number)
            const name = fs.readdirSync(issues).find((f) => Number.parseInt(f, 10) === num)
            return { epic, num, item, text: parseDoneSection(fs.readFileSync(path.join(issues, name), "utf8"), { doneSection: "## Done when", manualMark: "manual" })[item - 1].text }
        })
        fs.writeFileSync(file, JSON.stringify({ version: 1, date: process.env.DATE, verdict: "pass", platform: "mac", copy: "stable", sha: "abcdef1", words: process.env.WORDS, items }))
    ' "$(native "$PLUGIN_ROOT")" "$(native "$I")" "$1" "${@:2}" || bad "the list was not made"
}
run_list() { local c="${LB//<list file>/$2}"; out="$(cd "$FR" && "${FENV[@]}" "$1" -c "$c" 2>&1)"; } # <shell> <file>
BY_USE='2026-12-28: accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them'
mkdir -p "$T/a list"; LF="$(native "$T/a list")/it is.json"
for sh in "${SHELLS[@]}"; do
    # Twenty items of two tickets, one text with all a shell could run, and the line of the epic last, which closes its ticket.
    I="$FR/.scratch/many-$sh/issues"; mkdir -p "$I"
    { printf '%s\n' '# 01 — Many' '' 'Status: done 2026-12-01T10:00Z' 'PR: #1' 'Blocked by: —' '' '## Done when' ''
      printf '%s\n' "- [ ] (manual) It's \"quoted\", \`touch $T/ran\` and \$(touch $T/ran); touch $T/ran" "  # and the next line \\ '; touch $T/ran; '"
      for n in 2 3 4 5 6 7 8 9 10; do echo "- [ ] (manual) Check $n"; done; } >"$I/01-many.md"
    { printf '%s\n' '# 02 — Accept' '' 'Status: open' 'Blocked by: 01' '' '## Done when' ''
      for n in 1 2 3 4 5 6 7 8 9; do echo "- [ ] (manual) Look $n"; done; echo '- [ ] (manual) The owner accepted the Epic'; } >"$I/02-accept.md"
    picks=(); for n in 1 2 3 4 5 6 7 8 9 10; do picks+=("1 $n"); done; for n in 1 2 3 4 5 6 7 8 9 10; do picks+=("2 $n"); done
    list "$LF" "many-$sh" "${picks[@]}"
    run_list "$sh" "$LF"
    [[ "$out" == *"many-$sh 01 item 1: recorded"* && "$out" == *"  closed: many-$sh 02: "* && "$out" == *"20 items: 20 recorded, 0 already recorded, 0 refused"*"EXIT=0"* ]] \
        && [ "$(cat "$I"/*.md | grep -cxF -- "  - evidence: owner-check pass · $BY_USE · mac stable · abcdef1")" = 20 ] && [ "$(cat "$I"/*.md | grep -c '^- \[x\]')" = 20 ] \
        && grep -q '^Status: done 20' "$I/02-accept.md" \
        && ok "$sh: a list of 20 items gives 20 lines with the day of the click, and the last one closes the ticket" || bad "$sh: a list of 20: [$out]"$'\n'"$(cat "$I"/*.md)"
    [ ! -e "$T/ran" ] && ok "$sh: no word of the list is run" || bad "$sh: a word of the list was run"
    cat "$I"/*.md >"$T/before"; run_list "$sh" "$LF"
    [[ "$out" == *"20 items: 0 recorded, 20 already recorded, 0 refused"*"EXIT=0"* ]] && [ "$(cat "$I"/*.md)" = "$(cat "$T/before")" ] \
        && ok "$sh: the same list again, on a later day, adds no line" || bad "$sh: the list again: [$out]"
done
# One item with other words by now, one ticked meanwhile, one that is gone: each is named, and the others are recorded. The line of the epic waits for the one still open.
I="$FR/.scratch/some/issues"; mkdir -p "$I"; F="$I/01-some.md"
printf '%s\n' '# 01 — Some' '' 'Status: open' 'Blocked by: —' '' '## Done when' '' '- [ ] (manual) First' '- [ ] (manual) Second' '- [ ] (manual) Third' '- [ ] (manual) Fourth' '- [ ] (manual) The owner accepted the Epic' '- [ ] (manual) Last' >"$F"
list "$LF" some '1 1' '1 2' '1 3' '1 4' '1 6' '1 5'
sed -e 's/Second/Second, in red/' -e 's/^- \[ \] (manual) Third/- [x] (manual) Third/' -e '/Last/d' "$F" >"$T/left" && cp "$T/left" "$F"
run_list bash "$LF"
[[ "$out" == *"some 01 item 1: recorded"*"some 01 item 2: refused: item 2 of some 01 is not the item the owner decided on"*"  the owner saw: (manual) Second"$'\n'*"some 01 item 3: refused: item 3 of some 01 is closed already"*"some 01 item 4: recorded"*"some 01 item 6: refused: "*"some 01 item 5: refused: the owner accepts some as a whole after its other manual items"*"6 items: 2 recorded, 0 already recorded, 4 refused"*"EXIT=1"* ]] \
    && [ "$(grep -c 'owner-check' "$F")" = 2 ] && ok "a refused item holds back no other, and each is named with its reason" || bad "a list with refusals: [$out]"$'\n'"$(cat "$F")"
# A list that does not read writes nothing.
cp "$F" "$T/before"
for broken in 's/"version":1/"version":2/' 's/"verdict":"pass"/"verdict":"fail"/' 's/"epic":"some"/"epic":"..\/some"/' 's/"text":"[^"]*"/"text":""/' 's/}$//' 's/2026-12-28/today/'; do
    list "$LF" some '1 2'; sed "$broken" "$LF" >"$T/broken.json"
    run_list bash "$(native "$T")/broken.json"
    [[ "$out" == "refused: "*"EXIT=1"* && "$out" != *" items: "* ]] && cmp -s "$F" "$T/before" && ok "a list that does not read is refused: $broken" || bad "a broken list, $broken: [$out]"
done
LIST_WORDS='' list "$LF" some '1 2'; run_list bash "$LF"
grep -qF 'owner-check pass · 2026-12-28: pass, no words · mac stable' "$F" && [[ "$out" == *"1 items: 1 recorded"* ]] && ok "a list without words is recorded as the form with one item is" || bad "a list without words: [$out]"
# An item that failed after the click, also one this very list has recorded before, and one proved another way whose box stands empty: refused in true words.
I="$FR/.scratch/since/issues"; mkdir -p "$I"; F="$I/01-since.md"
printf '%s\n' '# 01 — Since' '' 'Status: open' 'Blocked by: —' '' '## Done when' '' '- [ ] (manual) First' '- [ ] (manual) Second' '- [ ] (manual) Third' '- [ ] (manual) Fourth' >"$F"
list "$LF" since '1 1' '1 2' '1 3' '1 4'
awk -v by_use="$BY_USE" '{ print }
    /First/ { print "  - evidence: owner-check fail · 2026-12-29: It is empty. · mac stable · abcdef1" }
    /Second/ { print "  - evidence: owner-check pass · " by_use " · mac stable · abcdef1\n  - evidence: owner-check fail · 2026-12-29: It is empty. · mac stable · abcdef1" }
    /Third/ { print "  - evidence: screenshot pass · shots/third.png · mac stable · abcdef1" }' "$F" >"$T/left" && cp "$T/left" "$F"
run_list bash "$LF"
[[ "$out" == *"since 01 item 1: refused: item 1 of since 01 has a Fail as its last line"*"since 01 item 2: refused: item 2 of since 01 has a Fail as its last line"*"since 01 item 3: refused: item 3 of since 01 is proved already by another line, only its box is not ticked"*"since 01 item 4: recorded"*"4 items: 1 recorded, 0 already recorded, 3 refused"*"EXIT=1"* ]] \
    && [ "$(grep -c '^- \[x\]' "$F")" = 1 ] && [ "$(lines_of "$F" owner-check)" = 4 ] && ok "a Fail after the click wins over the list, and a proved item is not called closed" || bad "a list after a Fail and a proof: [$out]"$'\n'"$(cat "$F")"

# --- several decisions in one message: the block of decisions.md -------------------------------------------------------
# decisions <file> <epic> <JS>: the JSON of worfy's message, `all` made by that JS with say(num, item, verdict, words, more) over the texts the items have now.
decisions() {
    # By the standard input: in an argument Git Bash would change what looks like a path.
    printf '%s' "$3" | "${FENV[@]}" node -e '
        const [root, issues, file, epic] = process.argv.slice(1), fs = require("fs"), path = require("path")
        const { parseDoneSection, itemTextHash } = require(path.join(root, "lib", "evidence.cjs"))
        const js = fs.readFileSync(0, "utf8")
        const say = (num, item, verdict, words, more = {}) => {
            const name = fs.readdirSync(issues).find((f) => Number.parseInt(f, 10) === num)
            const { text } = parseDoneSection(fs.readFileSync(path.join(issues, name), "utf8"), { doneSection: "## Done when", manualMark: "manual" })[item - 1]
            return { epic, num, item, verdict, platform: "mac", copy: "stable", sha: "abcdef1", hash: itemTextHash(text), words, ...more }
        }
        const all = new Function("say", `return ${js}`)(say)
        fs.writeFileSync(file, JSON.stringify({ version: 1, date: "2026-12-30", count: all.length, decisions: all }))
    ' "$(native "$PLUGIN_ROOT")" "$(native "$I")" "$1" "$2" || bad "the decisions were not made"
}
run_decisions() { local c="${DB//<decisions file>/$4}"; local envname="$3[@]"; out="$(cd "$2" && "${!envname}" "$1" -c "$c" 2>&1)"; } # <shell> <dir> <env array name> <file>
# recipe_of <issues dir> <NN> <item>: the Check recipe of that item, the line that names it, and both in git.
recipe_of() {
    local dir="${1%/issues}" file="$1/$2-look.md"; mkdir -p "$dir/checks"
    "${FENV[@]}" node -e '
        const [root, file, recipe, item] = process.argv.slice(1), fs = require("fs"), path = require("path")
        const { parseDoneSection, itemTextHash } = require(path.join(root, "lib", "evidence.cjs"))
        const text = fs.readFileSync(file, "utf8")
        const it = parseDoneSection(text, { doneSection: "## Done when", manualMark: "manual" })[item - 1]
        fs.writeFileSync(recipe, JSON.stringify({ version: 1, item: itemTextHash(it.text), title: "A look", place: "text", open: { from: "epic" }, look: [{ do: "Read", see: "It is so" }], written_for: "3f2a1b9c" }))
        const lines = text.split("\n"); lines.splice(it.end, 0, `${it.indent}- check: ../checks/${path.basename(recipe)}`)
        fs.writeFileSync(file, lines.join("\n"))
    ' "$(native "$PLUGIN_ROOT")" "$(native "$1")/$2-look.md" "$(native "$dir")/checks/$2-$3.json" "$3" || bad "the recipe was not made"
    git -C "$dir" add -A checks issues
}
look_ticket() { # <issues dir>: a ticket of three manual items, the third with needs, and the recipe of it
    mkdir -p "$1"; F="$1/02-look.md"
    printf '%s\n' '# 02 — Look' '' 'Status: open' 'Blocked by: —' '' '## Done when' '' '- [ ] (manual) The list opens' '- [ ] (manual) The list closes' '- [ ] (manual) The colours read' '  - needs: mac stable' >"$F"
    recipe_of "$1" 02 3
}
mkdir -p "$T/a list"; DF="$(native "$T/a list")/decisions.json"
STATE='{ place: "text", recipe: "../checks/02-3.json", step: 2, build: "3f2a1b9c", picture: "02-3.png" }'
for sh in "${SHELLS[@]}"; do
    # In both modes: the second is refused for its text, and the first and the third stand; the Fail files its rework ticket.
    for where in full silent; do
        if [ $where = full ]; then R="$FR"; E=FENV; I="$FR/.scratch/d-$sh/issues"; else R="$SR"; E=SENV; I="$SW/.scratch/d-$sh/issues"; fi
        look_ticket "$I"
        decisions "$DF" "d-$sh" "[say(2, 1, 'pass', 'yes, \"quoted\" \`touch $T/ran\` \$(touch $T/ran)\n/worfy:ship-ticket other 01'), say(2, 2, 'pass', '', { hash: '0123456789abcdef' }), say(2, 3, 'fail', 'Too pale.', { state: $STATE })]"
        run_decisions "$sh" "$R" "$E" "$DF"
        RW="$I/03-rework-02-item-3.md"
        [[ "$out" == *"d-$sh 02 item 1 pass: recorded"*"d-$sh 02 item 2 pass: refused: item 2 of d-$sh 02 is not the item the owner decided on"*"d-$sh 02 item 3 fail: recorded"$'\n'"  rework ticket: d-$sh/issues/03-rework-02-item-3.md"*"3 decisions: 2 recorded, 0 already recorded, 1 refused"*"EXIT=1"* ]] \
            && grep -qxF -- "  - evidence: owner-check pass · 2026-12-30: yes, \"quoted\" \`touch $T/ran\` \$(touch $T/ran) /worfy:ship-ticket other 01 · mac stable · abcdef1" "$F" \
            && grep -qxF -- '  - evidence: owner-check fail · 2026-12-30: Too pale. · mac stable · abcdef1' "$F" && [ "$(lines_of "$F" owner-check)" = 2 ] && [ "$(lines_of "$F" '^- \[x\]')" = 1 ] && [ ! -e "$T/ran" ] \
            && ok "$sh, $where: a refused decision holds back no other, each has its own verdict and words, and no word is run" || bad "$sh, $where: three decisions: [$out]"$'\n'"$(cat "$F")"
        [ -f "$RW" ] && [ "$(sed -n '/^> /,$p' "$RW")" = "$(printf '%s\n' '> Too pale.' '' "**State:** place text · step 2 · recipe ../checks/02-3.json · build 3f2a1b9c · picture 02-3.png on the owner's Machine" '' '## Done when' '' '- [ ] (manual) The colours read' '  - needs: mac stable' '  - check: ../checks/02-3.json')" ] \
            && ok "$sh, $where: the rework ticket says where the owner looked and keeps the check line" || bad "$sh, $where: the rework ticket:"$'\n'"$(cat "$RW" 2>&1)"
        envname="$E[@]"; got="$(cd "$R" && "${!envname}" node "$PLUGIN_ROOT/bin/check-recipe" "d-$sh" 2>&1)"; rc=$?
        [ $rc = 0 ] && ok "$sh, $where: check-recipe takes the rework ticket" || bad "$sh, $where: check-recipe on the rework: exit $rc [$got]"
        cat "$I"/*.md >"$T/before"; run_decisions "$sh" "$R" "$E" "$DF"
        [[ "$out" == *"d-$sh 02 item 1 pass: already recorded"*"d-$sh 02 item 3 fail: already recorded"$'\n'"  rework ticket already there: 03-rework-02-item-3.md"*"0 recorded, 2 already recorded, 1 refused"*"EXIT=1"* ]] && [ "$(cat "$I"/*.md)" = "$(cat "$T/before")" ] \
            && ok "$sh, $where: the same message again, on a later day, adds nothing" || bad "$sh, $where: the decisions again: [$out]"
        # The Pass on the rework, also as a decision of a list, closes the item it reworks.
        decisions "$DF" "d-$sh" "[say(3, 1, 'pass', 'Good now.', { state: $STATE })]"; run_decisions "$sh" "$R" "$E" "$DF"
        [[ "$out" == *"d-$sh 03 item 1 pass: recorded"*"1 decisions: 1 recorded"*"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The colours read' "$F" && grep -qxF -- '- [x] (manual) The colours read' "$RW" \
            && grep -qF -- "owner-check pass · 2026-12-30: Good now. (rework d-$sh 03) · mac stable" "$F" && ok "$sh, $where: a Pass on that rework ticks the item it reworks too" || bad "$sh, $where: a Pass on the rework: [$out]"$'\n'"$(cat "$F")"
    done
    [ -z "$(git -C "$SR" status --porcelain)" ] || bad "$sh: Silent mode, decisions: the repository is not clean"
done
# A list that was not copied whole, or does not read: exit 2, and nothing is written.
I="$FR/.scratch/d-broken/issues"; look_ticket "$I"; cp "$F" "$T/before"
decisions "$DF" d-broken "[say(2, 1, 'pass', 'yes'), say(2, 2, 'pass', 'yes')]"; cp "$T/a list/decisions.json" "$T/whole.json"
for broken in 's/"count":2/"count":3/' 's/"version":1/"version":2/' 's/}$//' 's/"hash":"[0-9a-f]*"/"hash":"-"/' 's/"verdict":"pass",//' 's/"item":2/"item":1/' 's/"epic":"d-broken"/"epic":"..\/d-broken"/' 's/"date":"[^"]*"/"date":"today"/' 's/"copy":"stable"/"copy":"sta\\u0000ble"/' 's/"decisions":.*/"decisions":[]}/'; do
    sed "$broken" "$T/whole.json" >"$T/broken.json"; run_decisions bash "$FR" FENV "$(native "$T")/broken.json"
    [[ "$out" == "refused: "*"EXIT=2"* && "$out" != *" decisions: "* ]] && cmp -s "$F" "$T/before" && ok "decisions that do not read are refused whole: $broken" || bad "broken decisions, $broken: [$out]"
done
run_decisions bash "$FR" FENV "$(native "$T")/no-such.json"
[[ "$out" == "refused: the list cannot be read"*"EXIT=2"* ]] && ok "no file of decisions: exit 2" || bad "no file of decisions: [$out]"
# A part of the state of another form is left out with a note, and the Fail is recorded all the same.
I="$FR/.scratch/d-state/issues"; look_ticket "$I"
decisions "$DF" d-state "[say(2, 3, 'fail', 'Too pale.', { state: { place: 'page', recipe: '../chicks/02-3.json', step: 4, build: 'main', picture: '/data/user/02-3.png' } }), say(2, 1, 'fail', '', { state: { place: 'text', step: 1, picture: '..\\\\02-1.png' } }), say(2, 2, 'fail', 'No.', { state: 'text' })]"
run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"02 item 3 fail: recorded"$'\n'"  note: the state goes without its place"*"without its step"*"without its recipe"*"without its build"*"without its picture"*"02 item 1 fail: recorded"$'\n'"  note: the state goes without its picture"*"02 item 2 fail: recorded"$'\n'"  note: the state is left out"*"EXIT=0"* ]] \
    && ! grep -q 'State' "$I/03-rework-02-item-3.md" "$I/05-rework-02-item-2.md" && grep -qxF -- '**State:** place text · step 1' "$I/04-rework-02-item-1.md" && ! grep -q 'user/02-3' "$I"/*.md \
    && ok "a part of the state with another form is left out with a note, the decision is recorded" || bad "a state of another form: [$out]"$'\n'"$(cat "$I"/0[345]-*.md)"
# The form with one item knows no state, and keeps the check line of the item too: a Fail comes from the plain panel as well.
I="$FR/.scratch/d-single/issues"; look_ticket "$I"; words '> Too pale.'
run bash "$FR" FENV d-single 02 3 fail abcdef1; RW="$I/03-rework-02-item-3.md"
[ "$(tail -n 3 "$RW")" = "$(printf '%s\n' '- [ ] (manual) The colours read' '  - needs: mac stable' '  - check: ../checks/02-3.json')" ] && ! grep -q 'State' "$RW" \
    && (cd "$FR" && "${FENV[@]}" node "$PLUGIN_ROOT/bin/check-recipe" d-single >/dev/null 2>&1) && ok "the form with one item keeps the check line without a state" || bad "a Fail of one item with a check line: [$out]"$'\n'"$(cat "$RW")"
# The message of a Pass comes again after the owner failed the item: that Fail stands.
I="$FR/.scratch/d-since/issues"; look_ticket "$I"; decisions "$DF" d-since "[say(2, 1, 'pass', 'yes'), say(2, 2, 'pass', 'yes')]"; run_decisions bash "$FR" FENV "$DF"
sed 's/^- \[x\] (manual) The list opens/- [ ] (manual) The list opens/' "$F" >"$T/left" && cp "$T/left" "$F"
words '> It broke.'; run bash "$FR" FENV d-since 02 1 fail abcdef1; cp "$F" "$T/before"
run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"02 item 1 pass: refused: item 1 of d-since 02 has a Fail after this very Pass"*"02 item 2 pass: already recorded"*"EXIT=1"* ]] && cmp -s "$F" "$T/before" \
    && ok "the same Pass again after a Fail does not tick the item" || bad "a Pass again after a Fail: [$out]"$'\n'"$(cat "$F")"
decisions "$DF" d-since "[say(2, 1, 'pass', 'yes', { platform: 'windows' })]"; run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"02 item 1 pass: recorded"*"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The list opens' "$F" \
    && ok "a Pass with the same words from another machine after a Fail is a new one" || bad "a Pass from another machine after a Fail: [$out]"$'\n'"$(cat "$F")"
sed 's/^- \[x\] (manual) The list closes/- [ ] (manual) The list closes/' "$F" >"$T/left" && cp "$T/left" "$F"
words '> It broke.'; run bash "$FR" FENV d-since 02 2 fail abcdef1
decisions "$DF" d-since "[say(2, 2, 'pass', 'Good now.')]"; run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"02 item 2 pass: recorded"*"EXIT=0"* ]] && grep -qxF -- '- [x] (manual) The list closes' "$F" \
    && ok "a Pass with other words from the same machine after a Fail is a new one" || bad "a Pass with other words after a Fail: [$out]"$'\n'"$(cat "$F")"
# The same for the item a rework ticket reworks: its later Fail stands. A control character leaves the words.
I="$FR/.scratch/d-again/issues"; look_ticket "$I"; words '> It broke.'; run bash "$FR" FENV d-again 02 1 fail abcdef1
decisions "$DF" d-again "[say(3, 1, 'pass', 'Fixed.\u0000\u001b[1m Now')]"; run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"03 item 1 pass: recorded"*"EXIT=0"* ]] && grep -qF -- 'owner-check pass · 2026-12-30: Fixed. [1m Now (rework d-again 03) · mac stable' "$F" \
    && ok "a control character in the words becomes a space" || bad "a control character in the words: [$out]"$'\n'"$(cat "$F")"
sed 's/^- \[x\] (manual) The list opens/- [ ] (manual) The list opens/' "$F" >"$T/left" && cp "$T/left" "$F"
words '> It broke again.'; run bash "$FR" FENV d-again 02 1 fail abcdef1; cp "$F" "$T/before"
run_decisions bash "$FR" FENV "$DF"
[[ "$out" == *"03 item 1 pass: already recorded"*"note: the reworked item is not recorded: item 1 of d-again 02 has a Fail after this very Pass"* ]] && cmp -s "$F" "$T/before" \
    && ok "the same Pass on a rework again after a Fail of the item it reworks does not tick that item" || bad "a Pass on a rework again after a Fail: [$out]"$'\n'"$(cat "$F")"

finish_blocks
