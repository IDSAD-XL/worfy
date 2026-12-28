#!/usr/bin/env bash
# Characterization test of harness/bin/epic-status: the Stage line, the --json slice, the
# --ref reader of a branch's tree, the flags and the exit codes. The expectations were printed by the
# bash version of origin/main on this fixture; a rewrite of the script must keep every one of them
# byte for byte: a port of a Harness script to another language does not change its contract.
# Run: bash harness/bin/tests/epic-status.test.sh; exit code 0 — everything passed.
#
# The fixture is a temporary git repository with epics in .scratch. The script is started by its
# path (its #! line), as skills start it; the tickets root comes from --root or from `ticket root`
# next to it, with a stub profile, so the live registry is never read.
set -u
HARNESS="${HARNESS_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"   # HARNESS_DIR — run against another copy
STATUS="$HARNESS/bin/epic-status"
# Git Bash on Windows: `pwd -W` prints C:/…, the spelling git prints and node reads; a path like
# /tmp/… means nothing to node. Elsewhere there is no -W.
T="$(mktemp -d)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# Stubs, in JavaScript: started by their #! line from bash and through node from a Node script alike.
mkdir -p "$T/stub"
printf '#!/usr/bin/env node\nprocess.exit(3)\n' >"$T/stub/profile-unregistered"
printf '#!/usr/bin/env node\nprocess.stdout.write(process.argv.slice(2).join(" ") === "--field _resolved.mode" ? "silent\\n" : "{}\\n")\n' >"$T/stub/profile-silent"
printf '#!/usr/bin/env node\nprocess.stderr.write("ticket stub: no root here\\n")\nprocess.exit(1)\n' >"$T/stub/ticket-broken"
chmod +x "$T/stub/"*
# The ticket script is the one next to epic-status (no CLAUDE_TICKET_BIN), as in a real run.
unset CLAUDE_TICKET_BIN
export CLAUDE_PROFILE_BIN="$T/stub/profile-unregistered"
export CLAUDE_GATE_CONFIG="$T/no-registry.json" CLAUDE_PROFILES_DIR="$T/no-profiles"
unset CLAUDE_GATE_STATE CLAUDE_PLUGIN_ROOT

g() { git -C "$R" -c user.name=t -c user.email=t@example.invalid -c core.autocrlf=false "$@"; }
tk() { # <epic> <file> <printf format> [args] — one ticket file
    mkdir -p "$S/$1/issues"
    local e="$1" f="$2" fmt="$3"; shift 3
    # shellcheck disable=SC2059
    printf "$fmt" "$@" >"$S/$e/issues/$f"
}

# --- fixture ----------------------------------------------------------------------------
R="$T/repo"; S="$R/.scratch"
mkdir -p "$R"
g init -q -b main
g commit -q --allow-empty -m init
g branch nosc                      # a branch without .scratch

# states: the spellings of the old header (a tail after the word, bold, Russian, other words): each is
# state none with statusError "old header", not a guess; only 06 has the new form.
tk states 01-done.md       '# 01 — Done one\n\nStatus: done — 2026-01-01, PR #1\n'
tk states 02-shipped.md    '# 02 — Shipped\n\nStatus: Выкачено 2026-01-02\n'
tk states 03-claimed.md    '# 03 — Claimed\n\n**Status:** claimed — 2026-01-03\n'
tk states 04-blocked.md    '# 04 — Blocked\n\nStatus: blocked — waits for the lawyer\n'
tk states 05-none.md       '# 05 — No status\n\nJust text.\n'
tk states 06-open.md       '# 06 — Open\n\nStatus: open\n'
tk states 07-resolved.md   '# 07 — Resolved\n\nStatus: Resolved.\n'
tk states 08-progress.md   '# 08 — In progress\n\nstatus : in-progress\n'
tk states 09-ru-blocked.md '# 09 — Заблокирован\n\nStatus: Заблокирован (ждёт)\n'
tk states README.md        '# Not a ticket\n\nStatus: done\n'
# last: the last occurrence wins; fences; CRLF; escaping.
tk last 01-footer.md  '# 01 — Header and footer\n\nStatus: open\nBlocked by: 07\n\nText.\n\n**Status:** done\n**Blocked by:** none\n'
tk last 02-fenced.md  '# 02 — Fenced\n\nStatus: open\n\n```md\nStatus: done\n```\n\n  ~~~\nStatus: done\nBlocked by: 05\n~~~\n'
tk last 03-crlf.md    '# 03 — CRLF title\r\n\r\nStatus: claimed\r\nBlocked by: 01, 02\r\nBranch: feat/crlf\r\n'
tk last 04-escape.md  '# 04 — Quote " back \\ ctl\001here\ttab\n\nStatus: open "q" \\ x\n'
tk last 05-noheading.md 'No heading here\n\nStatus: open\n'
tk last 6-short.md    '# Six short\n\nStatus: open\n'
# The title is the first H1 on any line outside code (TICKETS.md, "Header"): every file of the shared
# folder fixtures/ticket-title, which test/unit/first-heading.test.ts reads for worfy's own reader, goes into
# epic `last` with CRLF line ends, as on the owner's PC. A new file there changes the slice below, so it
# cannot be read by one reader only. 07: the header before the H1, as in tickets of other projects;
# 08: "# " lines inside ``` and indented ~~~ fences, a "#word" line, a second H1; 09: a byte order mark;
# 10: a title ending in "a" with a grave accent (bytes C3 A0), then a space and a tab — only spaces and
# tabs are trimmed, \s of a byte string would also take the 0xA0 and leave half a letter; 11: a tab
# after the hash; 12: "#" lines with only spaces or a tab; 13: ``` inside a ```` block; 14: ~~~ inside
# a ``` block; 15: a ```md line inside a ``` block does not close it; 16: a longer run with trailing
# spaces closes a ``` block; 17: a line that starts with inline code of three backticks opens no block.
TITLE_CASES="$(cd "$(dirname "$0")" && pwd)/fixtures/ticket-title"
for f in "$TITLE_CASES"/*.md; do
    awk '{ printf "%s\r\n", $0 }' "$f" >"$S/last/issues/${f##*/}"
done
# blk: Blocked by spellings; Branch and Repo.
tk blk 01-comma.md    '# 01 — Comma\n\nStatus: open\nBlocked by: 01, 02\nBranch: `feat/one`\n**Repo:** app\n'
tk blk 02-and.md      '# 02 — And\n\nStatus: open\nBlocked by: 01 и 02\n**Branch:** feat/two\nRepo: `lib` \n'
tk blk 03-semi.md     '# 03 — Semicolon\n\nStatus: open\nBlocked by: 01; 02.\n'
tk blk 04-dash.md     '# 04 — Dash\n\nStatus: open\nBlocked by: —\n'
tk blk 05-none.md     '# 05 — None can start\n\nStatus: open\nBlocked by: None — can start immediately\n'
tk blk 06-lawyer.md   '# 06 — Lawyer\n\nStatus: open\nBlocked by: Пакет юристу\n'
tk blk 07-mixed.md    '# 07 — Mixed\n\nStatus: open\nBlocked by: 03 — all the moves, Пакет юристу\n'
tk blk 08-bold.md     '# 08 — Bold\n\nStatus: open\n**Blocked by:** **04**, 5 (later)\n'
tk blk 09-empty.md    '# 09 — Empty\n\nStatus: open\nBlocked by:\n'
tk blk 10-nyet.md     '# 10 — Net\n\nStatus: open\nBlocked by: нет\n'
# Epics without tickets: with spec.md, with map.md, with neither (ebare, made after the branches below:
# git keeps no empty directory); an epic named with a dot is skipped.
mkdir -p "$S/espec/issues" "$S/emap" "$S/.trash/issues"
: >"$S/espec/spec.md"; : >"$S/espec/map.md"; : >"$S/emap/map.md"
tk espec notes.md '# notes\n\nStatus: open\n'
tk .trash 01-gone.md '# 01 — Gone\n\nStatus: open\n'
# Line cases: waits for, blocked, N without Status, closed, /to-tickets.
tk wait 01-first.md   '# 01 — First\n\nStatus: done\n'
tk wait 02-second.md  '# Second without number\n\nStatus: open\nBlocked by: 01, 03, 09\n'
tk wait 03-third.md   '# 03 — Third\n\nStatus: claimed\n'
tk blkd 01-stuck.md   '# 01 — Stuck\n\nStatus: blocked\nBlocked reason: lawyer\n'
tk blkd 02-a.md       '# 02 — A\n'
tk blkd 03-b.md       '# 03 — B\n'
tk fin 01-a.md        '# 01 — A\n\nStatus: done\n'
tk fin 02-b.md        '# 02 — B\n\nStatus: done 2026-01-02\nPR: #12\n'
tk fresh 01-a.md      '# 01 — A\n\nStatus: open\nBlocked by: 02\n'
tk fresh 02-b.md      '# 02 — B\n\nStatus: open\n'
# hdr: the header of one fact per line — the time after the state, Blocked reason / Waits / PR: #N (the
# first of each, up to the first "## " heading after Status, outside code), and the forms that are not it.
tk hdr 01-time.md      '# 01 — Time\n\nStatus: claimed 2026-03-04T05:06Z\nBranch: feat/t\n'
tk hdr 02-blocked.md   '# 02 — Blocked\n\nStatus: blocked 2026-03-05\nBlocked reason: the keys \t\nWaits: owner\nBlocked reason: second\n'
tk hdr 03-pr.md        '# 03 — PR\n\nStatus: done 2026-03-06T07:08Z\nPR: #0042\n\n## Result\n\nPR: #99\n'
tk hdr 04-prurl.md     '# 04 — PR url\n\nStatus: done\nPR: https://example.invalid/pull/5\n'
tk hdr 05-heading.md   '# 05 — After the heading\n\nStatus: open\n\n## Notes\n\nWaits: nobody\nBlocked reason: none\n'
tk hdr 06-oldtail.md   '# 06 — Old tail\n\nStatus: done — 2026-01-01, PR #1\nPR: #1\n'
tk hdr 07-twice.md     '# 07 — Twice\n\nStatus: open\n\n**Status:** done\n'
tk hdr 08-lower.md     '# 08 — Lower case\n\nstatus: open\n'
tk hdr 09-fenced.md    '# 09 — Fenced\n\nStatus: open   \n\n```\nStatus: done\nPR: #7\n```\n'
tk hdr 10-crlf.md      '# 10 — CRLF\r\n\r\nStatus: blocked 2026-03-07\r\nBlocked reason: r\r\nWaits: \r\n'
tk hdr 11-badtime.md   '# 11 — Bad time\n\nStatus: open 2026-3-7\n'
tk hdr 12-prfirst.md   '# 12 — PR first\n\nPR: #5\nStatus: done\n'
# Not a ticket: a .md file of an epic outside issues/ (here and on branch old, read with --ref).
mkdir -p "$S/fin/evidence" && printf '# 01 — Evidence\n\nStatus: open\n' >"$S/fin/evidence/01-x.md"
g add -A && g commit -q -m tickets
# Branch old: a different state of the same tree.
g checkout -q -b old
tk fin 02-b.md '# 02 — B\n\nStatus: open\n'
rm -rf "$S/blk" "$S/states" "$S/last" "$S/wait" "$S/blkd" "$S/fresh" "$S/espec" "$S/hdr"
g add -A && g commit -q -m old
# Branch moved: the tickets under sub/.scratch, which does not exist in the working tree of main.
g checkout -q -b moved
mkdir -p "$R/sub" && g mv .scratch sub/.scratch && g commit -q -m moved
g checkout -q main
mkdir -p "$S/ebare"
[ ! -e "$R/sub" ] || { echo "FAIL fixture: sub/ is left in the working tree of main"; exit 1; }
# A tickets root whose name starts with two dots is inside the repository (on main, read with --ref).
mkdir -p "$R/..t/dd/issues" && printf '# 01 — Dots\n\nStatus: open\n' >"$R/..t/dd/issues/01-a.md"
g add -A -- "..t" && g commit -q -m dots
# A tickets root outside git.
NG="$T/nogit/.scratch"; mkdir -p "$NG/solo/issues"
printf '# 01 — Solo\n\nStatus: open\n' >"$NG/solo/issues/01-solo.md"

# --- helpers ------------------------------------------------------------------------------
run() { # [cd <dir>] <args…> — sets out, err, rc
    local dir="$R"
    if [ "${1:-}" = cd ]; then dir="$2"; shift 2; fi
    out="$(cd "$dir" && "$STATUS" "$@" 2>"$T/err")"; rc=$?
    err="$(cat "$T/err")"
}
is() { # <name> <exit code> <stdout exactly>
    if [ "$rc" -eq "$2" ] && [ "$out" = "$3" ]; then ok "$1"
    else bad "$1"; echo "     exit $rc (want $2)"; echo "     got:  $out" | head -40; echo "     want: $3" | head -40; echo "     err:  $err" | head -5; fi
}
# A path the way `ticket root` prints it: C:\… on Windows, unchanged elsewhere.
native() { node -e 'process.stdout.write(require("node:path").resolve(process.argv[1]))' "$1"; }
fails() { # <name> <exit code> <stderr substring> — stdout empty
    if [ "$rc" -eq "$2" ] && [ -z "$out" ] && [ "${err#*"$3"}" != "$err" ]; then ok "$1"
    else bad "$1"; echo "     exit $rc (want $2), out: ${out:0:200}"; echo "     err: ${err:0:300}"; fi
}

# --- 1. --json of the working tree, byte for byte ---------------------------------------
run --json --root "$S"
want='{"ref":"main","epics":[{"epic":"blk","hasSpec":false,"hasMap":false},{"epic":"blkd","hasSpec":false,"hasMap":false},{"epic":"ebare","hasSpec":false,"hasMap":false},{"epic":"emap","hasSpec":false,"hasMap":true},{"epic":"espec","hasSpec":true,"hasMap":true,"specStatus":null,"acceptedAt":null},{"epic":"fin","hasSpec":false,"hasMap":false},{"epic":"fresh","hasSpec":false,"hasMap":false},{"epic":"hdr","hasSpec":false,"hasMap":false},{"epic":"last","hasSpec":false,"hasMap":false},{"epic":"states","hasSpec":false,"hasMap":false},{"epic":"wait","hasSpec":false,"hasMap":false}],"tickets":[{"epic":"blk","num":1,"slug":"comma","title":"01 — Comma","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"01, 02","blockedNums":[1,2],"blockedParsed":true,"branch":"feat/one","repo":"app","ref":"main"},{"epic":"blk","num":2,"slug":"and","title":"02 — And","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"01 и 02","blockedNums":[1,2],"blockedParsed":true,"branch":"feat/two","repo":"lib","ref":"main"},{"epic":"blk","num":3,"slug":"semi","title":"03 — Semicolon","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"01; 02.","blockedNums":[1,2],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":4,"slug":"dash","title":"04 — Dash","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"—","blockedNums":[],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":5,"slug":"none","title":"05 — None can start","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"None — can start immediately","blockedNums":[],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":6,"slug":"lawyer","title":"06 — Lawyer","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"Пакет юристу","blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":7,"slug":"mixed","title":"07 — Mixed","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"03 — all the moves, Пакет юристу","blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":8,"slug":"bold","title":"08 — Bold","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"**04**, 5 (later)","blockedNums":[4,5],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":9,"slug":"empty","title":"09 — Empty","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"blk","num":10,"slug":"nyet","title":"10 — Net","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"нет","blockedNums":[],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"blkd","num":1,"slug":"stuck","title":"01 — Stuck","statusRaw":"blocked","state":"blocked","statusAt":null,"statusError":null,"blockedReason":"lawyer","waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"blkd","num":2,"slug":"a","title":"02 — A","statusRaw":null,"state":"none","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"blkd","num":3,"slug":"b","title":"03 — B","statusRaw":null,"state":"none","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"fin","num":1,"slug":"a","title":"01 — A","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"fin","num":2,"slug":"b","title":"02 — B","statusRaw":"done 2026-01-02","state":"done","statusAt":"2026-01-02","statusError":null,"blockedReason":null,"waits":null,"pr":12,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"fresh","num":1,"slug":"a","title":"01 — A","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"02","blockedNums":[2],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"fresh","num":2,"slug":"b","title":"02 — B","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":1,"slug":"time","title":"01 — Time","statusRaw":"claimed 2026-03-04T05:06Z","state":"work","statusAt":"2026-03-04T05:06Z","statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":"feat/t","repo":null,"ref":"main"},{"epic":"hdr","num":2,"slug":"blocked","title":"02 — Blocked","statusRaw":"blocked 2026-03-05","state":"blocked","statusAt":"2026-03-05","statusError":null,"blockedReason":"the keys","waits":"owner","pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":3,"slug":"pr","title":"03 — PR","statusRaw":"done 2026-03-06T07:08Z","state":"done","statusAt":"2026-03-06T07:08Z","statusError":null,"blockedReason":null,"waits":null,"pr":42,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":4,"slug":"prurl","title":"04 — PR url","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":5,"slug":"heading","title":"05 — After the heading","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":6,"slug":"oldtail","title":"06 — Old tail","statusRaw":"done — 2026-01-01, PR #1","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":7,"slug":"twice","title":"07 — Twice","statusRaw":"open","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":8,"slug":"lower","title":"08 — Lower case","statusRaw":"open","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":9,"slug":"fenced","title":"09 — Fenced","statusRaw":"open   ","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":10,"slug":"crlf","title":"10 — CRLF","statusRaw":"blocked 2026-03-07","state":"blocked","statusAt":"2026-03-07","statusError":null,"blockedReason":"r","waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":11,"slug":"badtime","title":"11 — Bad time","statusRaw":"open 2026-3-7","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"hdr","num":12,"slug":"prfirst","title":"12 — PR first","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":5,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":1,"slug":"footer","title":"01 — Header and footer","statusRaw":"open","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":"none","blockedNums":[],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":2,"slug":"fenced","title":"02 — Fenced","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":3,"slug":"crlf","title":"03 — CRLF title","statusRaw":"claimed","state":"work","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"01, 02","blockedNums":[1,2],"blockedParsed":true,"branch":"feat/crlf","repo":null,"ref":"main"},{"epic":"last","num":4,"slug":"escape","title":"04 — Quote \" back \\ ctl here tab","statusRaw":"open \"q\" \\ x","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":5,"slug":"noheading","title":"","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":7,"slug":"header-first","title":"07 — Header first","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"—","blockedNums":[],"blockedParsed":true,"branch":"feat/header-first","repo":null,"ref":"main"},{"epic":"last","num":8,"slug":"fence-first","title":"08 — After the fences","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":9,"slug":"bom","title":"09 — Byte order mark","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":10,"slug":"a0-byte","title":"10 — Voilà","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":11,"slug":"tab-separator","title":"11 — Tab after the hash","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":12,"slug":"empty-heading","title":"12 — After empty headings","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":13,"slug":"nested-fence","title":"13 — After a nested fence","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":14,"slug":"tilde-in-backticks","title":"14 — After a tilde line in a backtick block","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":15,"slug":"info-string","title":"15 — After a fence closed by a bare line","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":16,"slug":"longer-close","title":"16 — After a longer closing fence","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":17,"slug":"inline-backticks","title":"17 — After inline code of three backticks","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"last","num":6,"slug":"short","title":"Six short","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":1,"slug":"done","title":"01 — Done one","statusRaw":"done — 2026-01-01, PR #1","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":2,"slug":"shipped","title":"02 — Shipped","statusRaw":"Выкачено 2026-01-02","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":3,"slug":"claimed","title":"03 — Claimed","statusRaw":"claimed — 2026-01-03","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":4,"slug":"blocked","title":"04 — Blocked","statusRaw":"blocked — waits for the lawyer","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":5,"slug":"none","title":"05 — No status","statusRaw":null,"state":"none","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":6,"slug":"open","title":"06 — Open","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":7,"slug":"resolved","title":"07 — Resolved","statusRaw":"Resolved.","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":8,"slug":"progress","title":"08 — In progress","statusRaw":"in-progress","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"states","num":9,"slug":"ru-blocked","title":"09 — Заблокирован","statusRaw":"Заблокирован (ждёт)","state":"none","statusAt":null,"statusError":"old header","blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"wait","num":1,"slug":"first","title":"01 — First","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"},{"epic":"wait","num":2,"slug":"second","title":"Second without number","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":"01, 03, 09","blockedNums":[1,3,9],"blockedParsed":true,"branch":null,"repo":null,"ref":"main"},{"epic":"wait","num":3,"slug":"third","title":"03 — Third","statusRaw":"claimed","state":"work","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"}]}'
is "--json: the whole slice" 0 "$want"
# The same slice from inside the repository with no --root: the root comes from `ticket root`
# (not registered: <git top-level>/.scratch).
run cd "$R/.scratch/states" --json
is "--json without --root: the root from ticket root" 0 "$want"
printf '%s' "$out" | jq -e . >/dev/null 2>&1 && ok "--json: valid JSON (quote, backslash, control characters)" || bad "--json: not valid JSON"
# The rules one by one, so that a failure names the rule.
field() { printf '%s' "$out" | jq -c "[.tickets[] | select(.epic == \"$1\") | $2]"; }
run --json --root "$S"
w() { local got; got="$(field "$1" "$2")"; [ "$got" = "$3" ] && ok "$4" || { bad "$4"; echo "     got:  $got"; echo "     want: $3"; }; }
w states '[.num, .state, .statusError]' '[[1,"none","old header"],[2,"none","old header"],[3,"none","old header"],[4,"none","old header"],[5,"none",null],[6,"open",null],[7,"none","old header"],[8,"none","old header"],[9,"none","old header"]]' \
    "old Status spellings -> state none with statusError, no Status -> none without it; README.md is not a ticket"
w last '.statusRaw' '["open","open","claimed","open \"q\" \\ x","open","open","open","open","open","open","open","open","open","open","open","open","open"]' \
    "the first Status is statusRaw; Status inside \`\`\` and ~~~ does not count; CRLF stripped"
w last '[.state, .statusError]' '[["none","old header"],["open",null],["work",null],["none","old header"],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null],["open",null]]' \
    "a second Status line in the footer or a tail after the word is an old header"
w hdr '[.num, .state, .statusAt, .statusError]' '[[1,"work","2026-03-04T05:06Z",null],[2,"blocked","2026-03-05",null],[3,"done","2026-03-06T07:08Z",null],[4,"done",null,null],[5,"open",null,null],[6,"none",null,"old header"],[7,"none",null,"old header"],[8,"none",null,"old header"],[9,"open",null,null],[10,"blocked","2026-03-07",null],[11,"none",null,"old header"],[12,"done",null,null]]' \
    "new header: the state and its time; a tail, a second Status, lower case or a bad date is an old header"
w hdr '[.num, .blockedReason, .waits, .pr]' '[[1,null,null,null],[2,"the keys","owner",null],[3,null,null,42],[4,null,null,null],[5,null,null,null],[6,null,null,null],[7,null,null,null],[8,null,null,null],[9,null,null,null],[10,"r",null,null],[11,null,null,null],[12,null,null,5]]' \
    "Blocked reason / Waits / PR: #N: the first line of the header, outside code, only with a new Status line"
w last '.title' '["01 — Header and footer","02 — Fenced","03 — CRLF title","04 — Quote \" back \\ ctl here tab","","07 — Header first","08 — After the fences","09 — Byte order mark","10 — Voilà","11 — Tab after the hash","12 — After empty headings","13 — After a nested fence","14 — After a tilde line in a backtick block","15 — After a fence closed by a bare line","16 — After a longer closing fence","17 — After inline code of three backticks","Six short"]' \
    "titles: CRLF stripped, control characters became spaces, quote and backslash escaped; the shared cases of fixtures/ticket-title"
w blk '[.blockedNums, .blockedParsed]' '[[[1,2],true],[[1,2],true],[[1,2],true],[[],true],[[],true],[[],false],[[],false],[[4,5],true],[[],false],[[],true]]' \
    "Blocked by: comma, и, semicolon, dash, None —, Пакет юристу, mixed, bold, empty, нет"
w blk '[.branch, .repo]' '[["feat/one","app"],["feat/two","lib"],[null,null],[null,null],[null,null],[null,null],[null,null],[null,null],[null,null],[null,null]]' \
    "Branch and Repo: bold markers and backticks are not part of the value"

# A range is not a list: read by its leading digits it would lose every number after the first. In a tickets
# root of its own, so that the slice above keeps its bytes.
RG="$T/range/.scratch"; mkdir -p "$RG/rng/issues"
n=0
for v in '02-05' '02–05' '02 — 05' '01, 03-05' '03-05 (all of them)' '02-two-phase' '02 — 2 moves' '02-3d-view' '02-2026-notes'; do
    n=$((n + 1))
    printf '# 0%s — R\n\nStatus: open\nBlocked by: %s\n' "$n" "$v" >"$RG/rng/issues/0$n-r.md"
done
run cd "$T/range" --json --root "$RG"
json="$out"
got="$(printf '%s' "$json" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(JSON.stringify(JSON.parse(s).tickets.map((t) => [t.blockedNums, t.blockedParsed]))))')"
want_range='[[[],false],[[],false],[[],false],[[],false],[[],false],[[2],true],[[2],true],[[2],true],[[2],true]]'
[ "$rc" = 0 ] && [ "$got" = "$want_range" ] && ok "Blocked by: a range (02-05, a dash, in a list, with a note) is not parsed; a number with a slug or a note is" \
    || { bad "Blocked by: a range"; echo "     got:  $got"; echo "     want: $want_range"; }

# --- 2. The Stage line ---------------------------------------------------------------------
run --root "$S" states
is "line: old headers are counted apart from N without Status and are not done; ticket NN — title, branch" 0 '/to-tickets · states 0/9 · main · ticket 01 — Done one · 1 without Status · 7 with an old header — run ticket migrate'
run --root "$S" hdr
is "line: new headers give the stage, old ones are counted" 0 '/implement · hdr 3/12 · main · ticket 01 — Time · 4 with an old header — run ticket migrate'
run --root "$S" wait
is "line: a title without a number gets NN —; waits for the open blockers only" 0 '/implement · wait 1/3 · main · ticket 02 — Second without number · waits for 03'
run --root "$S" blkd
is "line: blocked" 0 '/implement · blkd 0/3 · main · ticket 01 — Stuck · blocked · 2 without Status'
run --root "$S" fin
is "line: closed" 0 'closed · fin 2/2 · main'
run --root "$S" fresh
is "line: /to-tickets" 0 '/to-tickets · fresh 0/2 · main · ticket 01 — A · waits for 02'
run --root "$S" espec
is "line: no tickets, spec.md -> /to-spec" 0 '/to-spec · espec · main — no tickets'
run --root "$S" emap
is "line: no tickets, map.md -> /wayfinder" 0 '/wayfinder · emap · main — no tickets'
run --root "$S" ebare
is "line: no tickets, neither -> —" 0 '— · ebare · main — no tickets'
run --root "$S"
is "no epic: the branch heading and one line per epic" 0 'main:
/to-tickets · blk 0/10 · ticket 01 — Comma · waits for 01 02
/implement · blkd 0/3 · ticket 01 — Stuck · blocked · 2 without Status
— · ebare — no tickets
/wayfinder · emap — no tickets
/to-spec · espec — no tickets
closed · fin 2/2
/to-tickets · fresh 0/2 · ticket 01 — A · waits for 02
/implement · hdr 3/12 · ticket 01 — Time · 4 with an old header — run ticket migrate
/implement · last 0/17 · ticket 01 — Header and footer · 2 with an old header — run ticket migrate
/to-tickets · states 0/9 · ticket 01 — Done one · 1 without Status · 7 with an old header — run ticket migrate
/implement · wait 1/3 · ticket 02 — Second without number · waits for 03'
run cd "$R/.scratch" fin
is "no --root: the root from ticket root" 0 'closed · fin 2/2 · main'
run cd "$T/nogit" --root "$NG"
is "root outside git: no branch heading" 0 '/to-tickets · solo 0/1 · ticket 01 — Solo'
run cd "$T/nogit" --root "$NG" solo
is "root outside git: no branch in the line" 0 '/to-tickets · solo 0/1 · ticket 01 — Solo'
run cd "$T/nogit" --json --root "$NG"
is "root outside git: --json labels the slice ." 0 '{"ref":".","epics":[{"epic":"solo","hasSpec":false,"hasMap":false}],"tickets":[{"epic":"solo","num":1,"slug":"solo","title":"01 — Solo","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"."}]}'

# --- 3. Flags ------------------------------------------------------------------------------
run fin --root "$S"
is "--root after the epic name" 0 'closed · fin 2/2 · main'
run --root "$S" fin --json
is "--json after the epic name prints the line" 0 'closed · fin 2/2 · main'
run --root "$S" -- fin
is "-- ends the flags" 0 'closed · fin 2/2 · main'
run --root "$S" some/path/fin/
is "an epic given as a path with a trailing slash" 0 'closed · fin 2/2 · main'
run --root "$S" nope
is "no such epic -> exit 1" 1 "no epic \"nope\" in $(native "$S")"
run --root "$T/missing"
is "no tickets root -> outside tickets, exit 0" 0 "outside tickets (no $(native "$T/missing"))"
run --json --root "$T/missing"
is "no tickets root, --json -> empty slice" 0 '{"ref":".","epics":[],"tickets":[]}'
# An epic was asked for: "outside tickets" with exit 0 would read as an answer about it.
run --root "$T/missing" some-epic
is "no tickets root, an epic named -> exit 1" 1 "no epic \"some-epic\": no tickets folder $(native "$T/missing")"
run --json --with-lines --root "$T/missing" some-epic
is "no tickets root, --with-lines and an epic -> an empty answer, exit 0 (hooks/stage-lines.mjs)" 0 '{"ref":".","epics":[],"tickets":[],"lines":[],"own":null}'
run --ref main
fails "--ref without --json -> exit 2" 2 "--ref only together with --json"
run --json --ref
fails "--ref without a value -> exit 2" 2 "--ref without a value"
# --json --with-lines [epic]: in one run, the slice of --json, the lines of the bare run and the line of `<epic>`
# (hooks/stage-lines.mjs hands them to each prompt).
run --root "$S"; bare="${out#main:$'\n'}"   # the bare run: a line "<branch>:", then a line per epic
run --root "$S" fin; own="$out"
run --json --root "$S"; slice="$out"
run --json --with-lines --root "$S" fin
# The lines joined by node, not jq: a native jq.exe on Windows writes each \n of its output as \r\n, and Git Bash
# strips only the last one.
lines="$(printf '%s' "$out" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(JSON.parse(s).lines.join("\n")))')"
[ "$rc" = 0 ] && [ "$lines" = "$bare" ] \
    && ok "--with-lines: \"lines\" are the lines of the bare run, without its branch line" \
    || bad "--with-lines: lines (exit $rc): $(printf '%s' "$lines" | od -c | head -3); bare: $(printf '%s' "$bare" | od -c | head -3)"
[ "$(printf '%s' "$out" | jq -r '.own')" = "$own" ] && ok "--with-lines fin: \"own\" is the line of \`epic-status fin\`" \
    || bad "--with-lines: own is $(printf '%s' "$out" | jq -c '.own'), want $own"
[ "$(printf '%s' "$out" | jq -c 'del(.lines, .own)')" = "$(printf '%s' "$slice" | jq -c .)" ] \
    && ok "--with-lines: the rest is the slice of --json" || bad "--with-lines: the slice differs"
run --json --with-lines --root "$S"
[ "$rc" = 0 ] && [ "$(printf '%s' "$out" | jq -c '.own')" = null ] && ok "--with-lines without an epic: \"own\" is null" \
    || bad "--with-lines without an epic: exit $rc, own $(printf '%s' "$out" | jq -c '.own')"
run --json --with-lines --root "$S" nope
[ "$rc" = 0 ] && [ "$(printf '%s' "$out" | jq -c '.own')" = null ] && ok "--with-lines with no such epic: \"own\" is null, exit 0" \
    || bad "--with-lines nope: exit $rc, own $(printf '%s' "$out" | jq -c '.own')"
run --with-lines --root "$S"
fails "--with-lines without --json -> exit 2" 2 "--with-lines only together with --json"
run --json --with-lines --ref main
fails "--with-lines with --ref -> exit 2" 2 "--with-lines only together with --json"
run --root
fails "--root without a value -> exit 2" 2 "--root without a value"
run --root ""
fails "--root with an empty value -> exit 2" 2 "--root without a value"
run fin --root
fails "--root without a value after the epic -> exit 2" 2 "--root without a value"
out="$(cd "$R" && CLAUDE_TICKET_BIN="$T/stub/ticket-broken" "$STATUS" 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
fails "ticket root fails -> its exit code and its words" 1 "ticket stub: no root here"
# CLAUDE_TICKET_BIN is asked even with --root: this stub ignores --root and names the root outside git.
printf '#!/usr/bin/env node\nconsole.log(%s)\n' "\"$NG\"" >"$T/stub/ticket-elsewhere"; chmod +x "$T/stub/ticket-elsewhere"
out="$(cd "$R" && CLAUDE_TICKET_BIN="$T/stub/ticket-elsewhere" "$STATUS" --root "$S" solo 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
is "CLAUDE_TICKET_BIN: the root comes from the given ticket script" 0 '/to-tickets · solo 0/1 · ticket 01 — Solo'

# --- 4. --ref: the tree of a branch ----------------------------------------------------------
run --json --ref old --root "$S"
is "--ref old: the branch's tree, labelled by the ref" 0 '{"ref":"old","epics":[{"epic":"emap","hasSpec":false,"hasMap":true},{"epic":"fin","hasSpec":false,"hasMap":false}],"tickets":[{"epic":"fin","num":1,"slug":"a","title":"01 — A","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"old"},{"epic":"fin","num":2,"slug":"b","title":"02 — B","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"old"}]}'
run --json --ref moved --root "$R/sub/.scratch"
is "--ref: a root missing in the working tree is read from the branch" 0 '{"ref":"moved","epics":[{"epic":"emap","hasSpec":false,"hasMap":true},{"epic":"fin","hasSpec":false,"hasMap":false}],"tickets":[{"epic":"fin","num":1,"slug":"a","title":"01 — A","statusRaw":"done","state":"done","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"moved"},{"epic":"fin","num":2,"slug":"b","title":"02 — B","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"moved"}]}'
run --json --ref nosc --root "$S"
is "--ref of a branch without .scratch -> an empty slice" 0 '{"ref":"nosc","epics":[],"tickets":[]}'
run --json --ref main --root "$R/..t"
is "--ref: a root named ..t is inside the repository, not above it" 0 '{"ref":"main","epics":[{"epic":"dd","hasSpec":false,"hasMap":false}],"tickets":[{"epic":"dd","num":1,"slug":"a","title":"01 — Dots","statusRaw":"open","state":"open","statusAt":null,"statusError":null,"blockedReason":null,"waits":null,"pr":null,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":null,"ref":"main"}]}'
run --json --ref no-such-branch --root "$S"
fails "--ref of a missing ref -> exit 3" 3 "no such ref: no-such-branch"
run cd "$T/nogit" --json --ref main --root "$NG"
fails "--ref with a root outside git -> exit 3" 3 "is not in a git repository"
run --json --ref main --root "$R"
fails "--ref with the repository root as the tickets root -> exit 3" 3 "--ref is not supported"
out="$(cd "$R" && CLAUDE_PROFILE_BIN="$T/stub/profile-silent" "$STATUS" --json --ref main --root "$S" 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
fails "--ref in Silent mode -> exit 3" 3 "in Silent mode the status does not live in branches"

# --- 4a. several --ref in one run ------------------------------------------------------------------
# Each ref's slice is the object one --ref prints, without its newline, in the order of the arguments;
# a ref that does not resolve is {"ref","error"} in its place, and the run still answers with exit 0.
run --json --ref old --root "$S"; one_old="$out"
run --json --ref nosc --root "$S"; one_nosc="$out"
run --json --ref old --ref nosc --ref no-such-branch --ref old --root "$S"
is "several --ref: one object per ref, in argument order; a missing ref is an error entry" 0 \
    "{\"refs\":[$one_old,$one_nosc,{\"ref\":\"no-such-branch\",\"error\":\"epic-status: no such ref: no-such-branch\"},$one_old]}"
run --json --ref old --root "$R/sub/.scratch"; sub_old="$out"
run --json --ref moved --root "$R/sub/.scratch"; sub_moved="$out"
run --json --ref old --ref moved --root "$R/sub/.scratch"
is "several --ref: a root missing in the working tree is read from each branch" 0 "{\"refs\":[$sub_old,$sub_moved]}"
run --ref old --ref main
fails "several --ref without --json -> exit 2" 2 "--ref only together with --json"
run --manual-open --json --ref old --ref main --root "$S"
fails "--manual-open with several --ref -> exit 2" 2 "--manual-open reads the working tree"
out="$(cd "$R" && CLAUDE_PROFILE_BIN="$T/stub/profile-silent" "$STATUS" --json --ref main --ref old --root "$S" 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
fails "several --ref in Silent mode -> exit 3, no slice" 3 "in Silent mode the status does not live in branches"
run cd "$T/nogit" --json --ref main --ref old --root "$NG"
fails "several --ref with a root outside git -> exit 3" 3 "is not in a git repository"

# --- 5. The spec status of an epic ----------------------------------------------------------------
# --json gives an epic with spec.md its Status line (specStatus) and, when the owner accepted the spec,
# the date (acceptedAt). The accepting words are Russian input data of lib/input-words.json; every spelling
# projects have used is read, not only the canonical one. A separate repository, so the slices above keep
# their bytes.
P="$T/specs"; PS="$P/.scratch"
sp() { # <epic> <printf format> — one spec.md, one ticket
    mkdir -p "$PS/$1/issues"
    # shellcheck disable=SC2059
    printf "$2" >"$PS/$1/spec.md"
    printf '# 01 — One\n\nStatus: open\n' >"$PS/$1/issues/01-one.md"
}
# The canonical form, continued on the next line up to the next field.
sp a-canon    '# Canon\n\nStatus: принят владельцем 2026-11-04 («Да, всё»): решения\n  ниже, Q1–Q8\nSource: the owner\n\n## Body\n'
sp b-approved '# Approved\n\nStatus: утверждён владельцем 2026-10-30\n'
sp c-decision '# Decision\n\nStatus: по решению владельца 2026-10-19\n'
sp d-decisions '# Decisions\n\nStatus: по решениям владельца 2026-10-07 (Q1–Q35)\n'
sp e-taken    '# Taken\n\nStatus: решения владельца 2026-10-31 (пункты 1–12)\nприняты; Р1–Р15 — по рекомендации\n'
sp f-pending  '# Pending\n\nStatus: решения владельца 2026-10-31 ждут ответа\n'
sp g-draft    '# Draft\n\nStatus: draft\n'
sp h-waits    '# Waits\n\nStatus: ждёт приёмки владельцем 2026-11-01\n'
sp i-nodate   '# No date\n\nStatus: принят владельцем\n'
sp j-none     '# No status\n\nSource: the owner\n'
sp k-later    '# Later\n\nSource: the owner\n\nStatus: принят владельцем 2026-01-01\n'
sp l-crlf     '\357\273\277# CRLF\r\n\r\nStatus: Принят владельцем 2026-02-03\r\nSource: x\r\n'
sp m-prefix   '# Prefix\n\nStatus: принят владельцемъ 2026-02-04\n'
sp n-long     "# Long\n\nStatus: принят владельцем 2026-03-05 $(printf 'x%.0s' $(seq 1 400))\n"
long="принят владельцем 2026-03-05 $(printf 'x%.0s' $(seq 1 271))"
specs_want='[{"epic":"a-canon","specStatus":"принят владельцем 2026-11-04 («Да, всё»): решения ниже, Q1–Q8","acceptedAt":"2026-11-04"},{"epic":"b-approved","specStatus":"утверждён владельцем 2026-10-30","acceptedAt":"2026-10-30"},{"epic":"c-decision","specStatus":"по решению владельца 2026-10-19","acceptedAt":"2026-10-19"},{"epic":"d-decisions","specStatus":"по решениям владельца 2026-10-07 (Q1–Q35)","acceptedAt":"2026-10-07"},{"epic":"e-taken","specStatus":"решения владельца 2026-10-31 (пункты 1–12) приняты; Р1–Р15 — по рекомендации","acceptedAt":"2026-10-31"},{"epic":"f-pending","specStatus":"решения владельца 2026-10-31 ждут ответа","acceptedAt":null},{"epic":"g-draft","specStatus":"draft","acceptedAt":null},{"epic":"h-waits","specStatus":"ждёт приёмки владельцем 2026-11-01","acceptedAt":null},{"epic":"i-nodate","specStatus":"принят владельцем","acceptedAt":null},{"epic":"j-none","specStatus":null,"acceptedAt":null},{"epic":"k-later","specStatus":null,"acceptedAt":null},{"epic":"l-crlf","specStatus":"Принят владельцем 2026-02-03","acceptedAt":"2026-02-03"},{"epic":"m-prefix","specStatus":"принят владельцемъ 2026-02-04","acceptedAt":null},{"epic":"n-long","specStatus":"'"$long"'","acceptedAt":"2026-03-05"}]'
# The epics of a --json answer: name, specStatus, acceptedAt; "missing" when a key is absent.
specs_of() {
    printf '%s' "$1" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const pick = (e) => ({ epic: e.epic, specStatus: "specStatus" in e ? e.specStatus : "missing", acceptedAt: "acceptedAt" in e ? e.acceptedAt : "missing" }); process.stdout.write(JSON.stringify(JSON.parse(s).epics.map(pick))) })'
}
mkdir -p "$P"
git -C "$P" init -q -b main
git -C "$P" -c user.name=t -c user.email=t@example.invalid -c core.autocrlf=false add -A
git -C "$P" -c user.name=t -c user.email=t@example.invalid -c core.autocrlf=false commit -q -m specs
run cd "$P" --json --root "$PS"
out="$(specs_of "$out")"
is "--json: specStatus and acceptedAt of every spelling of the Status line" 0 "$specs_want"
run cd "$P" --json --ref main --root "$PS"
out="$(specs_of "$out")"
is "--json --ref: the spec status read from the branch's tree" 0 "$specs_want"
run cd "$P" --root "$PS" a-canon
is "the Stage line does not change with a spec status" 0 '/to-tickets · a-canon 0/1 · main · ticket 01 — One'

# The specs of this repository (when the Harness under test is the repository's own copy): every spec
# whose Status line has the canonical form gets that date, every other spec gets the value the line says.
REPO_SCRATCH="$(cd "$HARNESS/../.scratch" 2>/dev/null && { pwd -W 2>/dev/null || pwd -P; })"
if [ -n "$REPO_SCRATCH" ] && ls "$REPO_SCRATCH"/*/spec.md >/dev/null 2>&1; then
    run cd "$HARNESS/.." --json --root "$REPO_SCRATCH"
    real="$(printf '%s' "$out" | node -e '
        const fs = require("node:fs"), path = require("node:path")
        let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
            const root = process.argv[1], bad = []; let canon = 0
            for (const e of JSON.parse(s).epics) {
                if (!e.hasSpec) continue
                const line = fs.readFileSync(path.join(root, e.epic, "spec.md"), "utf8").split(/\r?\n/).find((l) => l.startsWith("Status: "))
                const m = line && /^Status: принят владельцем ([0-9]{4}-[0-9]{2}-[0-9]{2})(?![0-9])/.exec(line)
                if (m) { canon++; if (e.acceptedAt !== m[1]) bad.push(e.epic + ": " + e.acceptedAt + " instead of " + m[1]) }
            }
            process.stdout.write(canon === 0 ? "no canonical spec" : bad.length ? bad.join("; ") : "ok " + canon)
        })' "$REPO_SCRATCH")"
    case "$real" in
        ok*) ok "the specs of this repository: every canonical Status line gives its date ($real)" ;;
        *) bad "the specs of this repository: $real" ;;
    esac
else
    echo "skip the specs of this repository: no .scratch next to $HARNESS"
fi

# --- 6. A ticket over several repositories -------------------------------------------------------
# Repo:, PR: and Release: are lists in file order, Branch: stays one line. --json gives such a ticket the keys
# repos, prs and releases; a ticket with one repository and a bare `PR: #N` gets none of them, so its object
# keeps its bytes (the slice of section 1 checks the old tickets the same way). A separate repository, so the
# slices above keep their bytes.
M="$T/multi"; MS="$M/.scratch"
mt() { # <epic> <file> <printf format> — one ticket file
    mkdir -p "$MS/$1/issues"
    # shellcheck disable=SC2059
    printf "$3" >"$MS/$1/issues/$2"
}
# 01: the header of the spec. 02: a bare PR (the old `pr` keeps it), two Release lines of both kinds, a scoped
# package, lines after the first "## " and inside a fence that are not the header's. 03: one repository, PR: #N.
# 04: an old Status line with two Repo lines: the lists of the header are read only with a new Status line,
# like `pr`. 05: one repository, its PR named by the repository. 06: lines that are not a PR or a release.
# 07: one repository, a bare PR and a release it waits for.
mt mr 01-both.md '# 01 — Both\n\nStatus: claimed 2026-11-10T09:00Z\nBranch: fix/lot-withdraw-flag\nRepo: lib\nRepo: app\nPR: lib#41\nPR: app#118\nRelease: lib tag lib-v1.4.0\nBlocked by: —\n'
mt mr 02-pkg.md '# 02 — Package\n\nStatus: open\nRepo: lib\n**Repo:** `app`\nPR: #7\nRelease: lib package @acme/lib@1.4.0\nRelease: lib tag lib-v1.5.0\n\n```\nPR: app#5\n```\n\n## Result\n\nPR: app#999\nRelease: app tag nope\n'
mt mr 03-one.md '# 03 — One\n\nStatus: done 2026-11-09\nRepo: app\nPR: #5\n'
mt mr 04-old.md '# 04 — Old\n\nStatus: claimed — 2026-11-01\nRepo: lib\nRepo: app\nPR: lib#3\nRelease: lib tag v1\n'
mt mr 05-named.md '# 05 — Named\n\nStatus: open\nRepo: app\nPR: app#0009\n'
mt mr 06-odd.md '# 06 — Odd\n\nStatus: open\nRepo: lib\nRepo: lib\nRepo: app\nPR: lib #4\nPR: lib#\nRelease: lib zip v1\nRelease: lib tag\nRelease: lib package nover\nRelease: lib package @acme/lib@\n'
mt mr 07-rel.md '# 07 — Release\n\nStatus: open\nRepo: app\nPR: #8\nRelease: lib tag v2\n'
# The Stage line of a ticket whose PRs are bare and whose release is a package, waiting for a blocker.
mt mr2 01-a.md '# 01 — A\n\nStatus: open\nBlocked by: 02\nRepo: lib\nRepo: app\nPR: #7\nRelease: lib package @acme/lib@1.4.0\nRelease: lib tag lib-v1.5.0\n'
mt mr2 02-b.md '# 02 — B\n\nStatus: open\n'
git -C "$M" init -q -b main
git -C "$M" -c user.name=t -c user.email=t@example.invalid -c core.autocrlf=false add -A
git -C "$M" -c user.name=t -c user.email=t@example.invalid -c core.autocrlf=false commit -q -m multi
# The new keys of each ticket of an epic; "missing" when a key is absent.
multi_of() {
    printf '%s' "$out" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => { const k = (t, n) => (n in t ? t[n] : "missing"); process.stdout.write(JSON.stringify(JSON.parse(s).tickets.filter((t) => t.epic === process.argv[1]).map((t) => [t.num, k(t, "repos"), k(t, "prs"), k(t, "releases"), t.pr, t.repo]))) })' "$1"
}
run cd "$M" --json --root "$MS"
json_mr="$out"
out="$(multi_of mr)"
is "multi-repo --json: repos, prs and releases in file order; a single-repo ticket with PR: #N has none of the keys" 0 '[[1,["lib","app"],[{"repo":"lib","number":41},{"repo":"app","number":118}],[{"repo":"lib","kind":"tag","ref":"lib-v1.4.0"}],null,"app"],[2,["lib","app"],[{"repo":null,"number":7}],[{"repo":"lib","kind":"package","ref":"@acme/lib@1.4.0"},{"repo":"lib","kind":"tag","ref":"lib-v1.5.0"}],7,"app"],[3,"missing","missing","missing",5,"app"],[4,["lib","app"],[],[],null,"app"],[5,["app"],[{"repo":"app","number":9}],[],null,"app"],[6,["lib","app"],[],[],null,"app"],[7,["app"],[{"repo":null,"number":8}],[{"repo":"lib","kind":"tag","ref":"v2"}],8,"app"]]'
out="$(printf '%s' "$json_mr" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(JSON.stringify(JSON.parse(s).tickets.find((t) => t.epic === "mr" && t.num === 3))))')"
is "multi-repo --json: a ticket with one repository keeps the old object, key for key" 0 '{"epic":"mr","num":3,"slug":"one","title":"03 — One","statusRaw":"done 2026-11-09","state":"done","statusAt":"2026-11-09","statusError":null,"blockedReason":null,"waits":null,"pr":5,"blockedRaw":null,"blockedNums":[],"blockedParsed":false,"branch":null,"repo":"app","ref":"main"}'
printf '%s' "$json_mr" | grep -qF '"repo":"app","ref":"main"}' && printf '%s' "$json_mr" | grep -qF '"repo":"app","repos":["lib","app"],"prs":[{"repo":"lib","number":41},{"repo":"app","number":118}],"releases":[{"repo":"lib","kind":"tag","ref":"lib-v1.4.0"}],"ref":"main"}' \
    && ok "multi-repo --json: the new keys stand between repo and ref, the old keys keep their place" || bad "multi-repo --json: key order: ${json_mr:0:600}"
run cd "$M" --json --ref main --root "$MS"
[ "$rc" = 0 ] && [ "$out" = "$json_mr" ] && ok "multi-repo --json --ref: the branch's tree gives the same lists" || bad "multi-repo --ref: exit $rc: ${out:0:300}"
run cd "$M" --root "$MS" mr
is "multi-repo line: both PRs in file order and the release; the ticket counts once" 0 '/implement · mr 1/7 · main · ticket 01 — Both · PR lib#41, app#118 · waits for release lib-v1.4.0 · 1 with an old header — run ticket migrate'
run cd "$M" --root "$MS" mr2
is "multi-repo line: a bare PR, a package release and a tag, then the blocker" 0 '/to-tickets · mr2 0/2 · main · ticket 01 — A · PR #7 · waits for release @acme/lib@1.4.0, lib-v1.5.0 · waits for 02'

# --- --manual-open: the manual items of done tickets that no person has checked yet ------
# The list a weekly owner's check is built from (worfy-dev-speed 08). Two epics, so the order is by epic: zz/01
# is done with one manual item open (needs mac stable), one manual item checked by owner-check pass and one
# automated item open; zz/02 is done, its manual item is not ticked but has an owner-check pass line; zz/03 is
# claimed with an open manual item; aa/04 is done under the old Russian heading, its manual item has no needs
# line and no date on the Status line. zz/01 also has a ticked manual item with no evidence: a tick is the person's
# word, so it is not listed. zz/06: a needs line without a copy (copy null, not "") and a tab in the text (a space).
# A failed manual item (zz/05) has its rework ticket already: not listed.
MO="$T/manual/.scratch"
mo() { mkdir -p "$MO/$1/issues"; printf "$3" >"$MO/$1/issues/$2"; }
mo zz 01-look.md '# 01 — Look\n\nStatus: done 2026-11-20T10:00Z\nPR: #7\n\n## Done when\n\n- [ ] Unit test of the board\n- [ ] (manual) The board in the Stable copy\n  shows the new column\n  - needs: mac stable\n- [x] (manual) The menu\n  - needs: mac stable\n  - evidence: owner-check pass · owner 2026-11-21 · mac stable · abc1234\n- [x] (manual) The ticked look\n  - needs: mac stable\n'
mo zz 02-seen.md '# 02 — Seen\n\nStatus: done 2026-11-21\n\n## Done when\n\n- [ ] (manual) The dialog\n  - needs: windows stable\n  - evidence: owner-check pass · owner 2026-11-22 · windows stable · abc1234\n'
mo zz 03-work.md '# 03 — Work\n\nStatus: claimed 2026-11-22T09:00Z\n\n## Done when\n\n- [ ] (manual) The footer\n  - needs: mac stable\n'
mo zz 05-failed.md '# 05 — Failed\n\nStatus: done 2026-11-23\n\n## Done when\n\n- [ ] (manual) The rail\n  - evidence: owner-check fail · owner 2026-11-24 · mac stable · abc1234\n'
mo zz 06-tab.md '# 06 — Tab\n\nStatus: done 2026-11-25\n\n## Done when\n\n- [ ] (manual) The\ttab item\n  - needs: mac\n'
mo aa 04-old.md '# 04 — Old heading\n\nStatus: done\n\n## Готово, когда\n\n- [x] Contract test\n- [ ] (вручную) The tray icon on the PC\n'
run --manual-open --root "$MO"
is "--manual-open: every unverified manual item of a done ticket, by epic; not a checked one, not an open ticket, not a failed item" 0 "aa 04 item 2 · needs - · done - · (вручную) The tray icon on the PC
zz 01 item 2 · needs mac stable · done 2026-11-20T10:00Z · (manual) The board in the Stable copy shows the new column
zz 06 item 1 · needs mac · done 2026-11-25 · (manual) The tab item"
run --manual-open --json --root "$MO"
is "--manual-open --json: the same items, the same fields" 0 '{"items":[{"epic":"aa","num":4,"item":2,"needs":null,"text":"(вручную) The tray icon on the PC","doneAt":null},{"epic":"zz","num":1,"item":2,"needs":{"platform":"mac","copy":"stable"},"text":"(manual) The board in the Stable copy shows the new column","doneAt":"2026-11-20T10:00Z"},{"epic":"zz","num":6,"item":1,"needs":{"platform":"mac","copy":null},"text":"(manual) The tab item","doneAt":"2026-11-25"}]}'
run --json --manual-open --root "$MO"
[ "$rc" = 0 ] && [ "${out:0:10}" = '{"items":[' ] && ok "--manual-open: the flags in either order" || bad "--manual-open after --json: exit $rc: ${out:0:200}"
# The section heading and the manual mark come from the profile (tickets.done_section, tickets.manual_mark): a
# project whose heading the defaults do not know still gets its items.
MC="$T/manual-custom/.scratch"
mkdir -p "$MC/cc/issues"
printf '# 01 — Custom\n\nStatus: done 2026-11-26\n\n## Acceptance\n\n- [ ] (hand) The custom look\n  - needs: windows stable\n' >"$MC/cc/issues/01-custom.md"
printf '#!/usr/bin/env node\nprocess.stdout.write(process.argv.includes("--json") ? JSON.stringify({ tickets: { done_section: "## Acceptance", manual_mark: "hand" } }) + "\\n" : "")\n' >"$T/stub/profile-custom"
chmod +x "$T/stub/profile-custom"
out="$(cd "$R" && CLAUDE_PROFILE_BIN="$T/stub/profile-custom" "$STATUS" --manual-open --root "$MC" 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
is "--manual-open: the done section and the manual mark of the profile" 0 "cc 01 item 1 · needs windows stable · done 2026-11-26 · (hand) The custom look"
run --manual-open --root "$MC"
is "--manual-open: without the profile the heading of the profile is not known — nothing listed" 0 ""
run --manual-open --root "$T/manual/none"
is "--manual-open: no tickets root — nothing to list, exit 0" 0 ""
run --manual-open --json --root "$T/manual/none"
is "--manual-open --json: no tickets root — an empty list" 0 '{"items":[]}'
run --manual-open --json --ref main --root "$MO"
fails "--manual-open --ref: refused, the working tree is read" 2 "--manual-open reads the working tree"
run --manual-open --root "$MO" zz
fails "--manual-open with an epic: refused, the list covers every epic" 2 "--manual-open lists every epic"

# --- 7. The docs queue of land: merged, done pending ----------------------------------------------
# land puts the `ticket done` of a merged PR into <gate state>/docs-queue-<key>.json (bin/land, "the docs queue"); until the
# flush the main branch says claimed. epic-status reads the queues of the state folder whose `common` is the repository's
# git common dir: the line says `merged (done pending #N)`, --json gives "donePending": N; a ticket done already, a queue
# of another repository and a queue that is no JSON change nothing.
DQ="$T/dq-repo"; mkdir -p "$DQ/.scratch/dq/issues"
git -C "$DQ" -c init.defaultBranch=main init -q
printf '# 01 — Merged\n\nStatus: claimed 2026-11-29T08:00Z\nBranch: dq/01\n' >"$DQ/.scratch/dq/issues/01-merged.md"
printf '# 02 — Next\n\nStatus: open\nBlocked by: 01\n' >"$DQ/.scratch/dq/issues/02-next.md"
printf '# 03 — Done\n\nStatus: done\n' >"$DQ/.scratch/dq/issues/03-done.md"
# number 01 of another epic, claimed too: an entry of dq 01 is not its
mkdir -p "$DQ/.scratch/dq2/issues" && printf '# 01 — Other\n\nStatus: claimed 2026-11-29T08:00Z\n' >"$DQ/.scratch/dq2/issues/01-other.md"
# a dependant numbered before its queued blocker: the line names no wait for a blocker merged with its done mark queued
mkdir -p "$DQ/.scratch/dq3/issues" && printf '# 01 — After\n\nStatus: open\nBlocked by: 02, 03\n' >"$DQ/.scratch/dq3/issues/01-after.md"
printf '# 02 — Merged\n\nStatus: claimed 2026-11-29T08:00Z\n' >"$DQ/.scratch/dq3/issues/02-merged.md"
printf '# 03 — Open\n\nStatus: open\n' >"$DQ/.scratch/dq3/issues/03-open.md"
git -C "$DQ" add -A && git -C "$DQ" -c user.name=t -c user.email=t@example.invalid commit -q -m tickets
GS="$T/gate-state"; mkdir -p "$GS"
dq_common="$(git -C "$DQ" rev-parse --path-format=absolute --git-common-dir)"
node -e 'const fs=require("fs");const [f,c,o]=process.argv.slice(1);fs.writeFileSync(f,JSON.stringify({common:c,prs:[{number:41,epic:"dq",ticket:"01"},{number:43,epic:"dq",ticket:"03"},{number:44,epic:"dq3",ticket:"02"}],docs:[]}));fs.writeFileSync(o,JSON.stringify({common:"/elsewhere/.git",prs:[{number:99,epic:"dq",ticket:"02"}],docs:[]}))' "$GS/docs-queue-k.json" "$dq_common" "$GS/docs-queue-other.json"
printf 'not json' >"$GS/docs-queue-broken.json"
out="$(cd "$DQ" && CLAUDE_GATE_STATE="$GS" "$STATUS" --root "$DQ/.scratch" dq 2>"$T/err")"; rc=$?; err="$(cat "$T/err")"
is "docs queue: a claimed ticket in the queue -> merged (done pending #N) on the line" 0 '/implement · dq 1/3 · main · ticket 01 — Merged · merged (done pending #41)'
out="$(cd "$DQ" && CLAUDE_GATE_STATE="$GS" "$STATUS" --root "$DQ/.scratch" dq3 2>"$T/err")"; rc=$?
is "docs queue: a blocker merged with its done mark queued counts as done for waits for, as in the Wave rules" 0 '/implement · dq3 0/3 · main · ticket 01 — After · waits for 03'
out="$(cd "$DQ" && CLAUDE_GATE_STATE="$GS" "$STATUS" --json --root "$DQ/.scratch" 2>"$T/err")"; rc=$?
w dq '[.num, .state, .donePending]' '[[1,"work",41],[2,"open",null],[3,"done",null]]' \
    "docs queue: --json gives donePending to the queued ticket only (not to a done one, not from another repository's queue)"
w dq2 '[.num, .state, .donePending]' '[[1,"work",null]]' "docs queue: an entry is of its epic: dq 01 queued leaves dq2 01 claimed"
[ "$(printf '%s' "$out" | jq -c '[.tickets[] | select(.epic == "dq") | has("donePending")]')" = '[true,false,false]' ] \
    && ok "docs queue: a ticket outside the queue has no donePending key, its object keeps its bytes" || bad "docs queue: keys $(printf '%s' "$out" | jq -c '[.tickets[] | select(.epic == "dq") | keys]')"
out="$(cd "$DQ" && CLAUDE_GATE_STATE="$GS" "$STATUS" --json --ref main --root "$DQ/.scratch" 2>"$T/err")"; rc=$?
w dq '[.num, .donePending]' '[[1,41],[2,null],[3,null]]' "docs queue: --ref main reads the queue too (worfy reads the main branch so)"
out="$(cd "$DQ" && CLAUDE_GATE_STATE="$T/no-gate-state" "$STATUS" --root "$DQ/.scratch" dq 2>"$T/err")"; rc=$?
is "docs queue: no queue -> the line the files give" 0 '/implement · dq 1/3 · main · ticket 01 — Merged'
# without CLAUDE_GATE_STATE the queue is in <harness home>/gate/state
mkdir -p "$T/dq-home/gate/state" && cp "$GS/docs-queue-k.json" "$T/dq-home/gate/state/"
out="$(cd "$DQ" && env -u CLAUDE_GATE_STATE HARNESS_HOME="$T/dq-home" "$STATUS" --json --root "$DQ/.scratch" 2>"$T/err")"; rc=$?
w dq '[.num, .donePending]' '[[1,41],[2,null],[3,null]]' "docs queue: without CLAUDE_GATE_STATE -> the gate state folder of the harness home"

# --- summary ------------------------------------------------------------------------------
echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
