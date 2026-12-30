#!/usr/bin/env bash
# Tests of harness/bin/wave-brief: the summary a fresh orchestrator session reads first. On a fixture epic
# (tickets done, claimed, blocked with Waits:, open with and without done blockers), a state file of bin/land, a
# gh stub that answers `gh pr list`, and run folders of the decision log, the brief shows the merged PRs and the
# last LAND= line, the waiting tickets with their reason, the epic's open PRs with their marks, the next wave
# with its ready /worfy:epic-wave command (or, with no ticket ready, what to wait for) and the journal; without a state file it says land has not run; a brief saved in the run folder names the
# state file for the next session; an unknown epic is exit 1; the output stays under 12 000 bytes; and the run
# writes nothing and asks gh only to read.
# With --save it writes the brief into a run folder of its epic, and into no other place, and prints the two report lines.
# gh is always the stub: no network, no real gh, no credential.
# Run: bash harness/bin/tests/wave-brief.test.sh; exit code 0 — everything passed.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
WB="${WAVE_BRIEF:-$HERE/../wave-brief}"
T="$(mktemp -d)"; T="$(cd "$T" && pwd -P)"
trap 'rm -rf "$T"' EXIT
# A path under $T as node reads it: C:/… in Git Bash on Windows (pwd -W); unchanged elsewhere.
TN="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
tn() { case "$1" in "$T"/*) printf '%s' "$TN${1#"$T"}" ;; *) printf '%s' "$1" ;; esac; }
# The same path as the script prints it: node's path.resolve, C:\… with backslashes on Windows.
np() { node -e 'process.stdout.write(require("path").resolve(process.argv[1]))' "$(tn "$1")"; }
. "$HERE/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

# --- gh: a node stub. `pr list` answers $GHD/prs-<name of the current directory>.json when there is one (a
# project of several repositories asks each), else $GHD/prs.json; with $GHD/fail it exits 1; anything else is
# refused. Every call goes to $GHD/log.
STUBS="$T/stubs"; GHD="$T/gh"; mkdir -p "$STUBS" "$GHD"
cat >"$STUBS/gh.mjs" <<'EOF'
import fs from "node:fs"
import path from "node:path"
const D = process.env.GHD, a = process.argv.slice(2)
fs.appendFileSync(path.join(D, "log"), a.join(" ") + "\n")
if (fs.existsSync(path.join(D, "fail"))) { process.stderr.write("could not resolve to a Repository\n"); process.exit(1) }
if (a[0] === "pr" && a[1] === "list") {
    const own = path.join(D, `prs-${path.basename(process.cwd())}.json`)
    process.stdout.write(fs.readFileSync(fs.existsSync(own) ? own : path.join(D, "prs.json"), "utf8"))
    process.exit(0)
}
process.stderr.write(`stub gh: unexpected ${a.join(" ")}\n`)
process.exit(1)
EOF
printf '#!/usr/bin/env bash\nexec node "%s" "$@"\n' "$STUBS/gh.mjs" >"$STUBS/gh"; chmod +x "$STUBS/gh"
export PATH="$STUBS:$PATH" GHD WAVE_BRIEF_GH="$STUBS/gh.mjs"
. "$HERE/gh-stand-in.sh"
gh_guard WAVE_BRIEF_GH "$STUBS/gh" "$STUBS/gh.mjs"

# --- a registry of two projects: t (PRs) and lg (local-green), and a Harness home of the test ---------
export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_GATE_CONFIG="$T/config.json" CLAUDE_PROFILES_DIR="$T/profiles"
unset CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN CLAUDE_PLUGIN_ROOT EVAL_HARNESS_HOME
mkdir -p "$HOME" "$HARNESS_HOME" "$T/profiles/t" "$T/profiles/lg"
R="$T/repo"; LG="$T/lg"
printf '{"repos":[{"key":"t","match":"%s","profile":"t","pm":"npm"},{"key":"lg","match":"%s","profile":"lg","pm":"npm"}]}\n' "$(tn "$R")" "$(tn "$LG")" >"$CLAUDE_GATE_CONFIG"
printf '{"schema":1,"name":"t","workflow":{"finish":"pr-green-ci"}}\n' >"$T/profiles/t/profile.json"
printf '{"schema":1,"name":"lg","workflow":{"finish":"local-green"}}\n' >"$T/profiles/lg/profile.json"
: >"$T/profiles/t/rules.md"; : >"$T/profiles/lg/rules.md"

# --- the fixture epic e: 01, 02 done; 03 claimed with an open PR; 04 blocked, waits for the owner, its PR named
# by the PR: line; 05 open behind 03; 06 open behind 01 and 02 (ready); 07 open, no blocker (ready); 08 and 09
# open on main but in work — 08 has an open PR on e/08, 09 a local branch e/09-x (in Full mode `ticket claim`
# writes `claimed` on the ticket's branch, not on main). An epic "other" with a PR of its own that must not show up.
tk() { mkdir -p "$1/.scratch/$2/issues"; printf '%b' "$4" >"$1/.scratch/$2/issues/$3"; }
git init -q -b main "$R"
tk "$R" e 01-a.md '# 01 — first\n\nStatus: done 2026-10-28T10:00Z\nPR: #11\nBlocked by: —\n'
tk "$R" e 02-b.md '# 02 — second\n\nStatus: done 2026-10-28T10:05Z\nPR: #12\nBlocked by: —\n'
tk "$R" e 03-c.md '# 03 — third\n\nStatus: claimed 2026-10-28T09:00Z\nBlocked by: 01\n'
tk "$R" e 04-d.md '# 04 — fourth\n\nStatus: blocked 2026-10-28T09:30Z\nBlocked reason: needs the PC\nWaits: owner\nPR: #21\nBlocked by: —\n'
tk "$R" e 05-e.md '# 05 — fifth\n\nStatus: open\nBlocked by: 03\n'
tk "$R" e 06-f.md '# 06 — sixth\n\nStatus: open\nBlocked by: 01, 02\n'
tk "$R" e 07-g.md '# 07 — seventh\n\nStatus: open\nBlocked by: —\n'
tk "$R" e 08-h.md '# 08 — eighth\n\nStatus: open\nBlocked by: —\n'
tk "$R" e 09-i.md '# 09 — ninth\n\nStatus: open\nBlocked by: 01\n'
tk "$R" other 01-x.md '# 01 — other\n\nStatus: claimed 2026-10-28T09:00Z\nBlocked by: —\n'
# Epics with no ticket ready: h — 01 claimed, 02 behind 01, 03 behind the open 02, 04 with a Blocked by line that does not
# read, 05 open but in work (branch h/05-x), 06 behind 05; f — 01 done, 02 claimed, nothing left to start; d — every
# ticket done.
tk "$R" h 01-a.md '# 01 — first\n\nStatus: claimed 2026-10-28T09:00Z\nBlocked by: —\n'
tk "$R" h 02-b.md '# 02 — second\n\nStatus: open\nBlocked by: 01\n'
tk "$R" h 03-c.md '# 03 — third\n\nStatus: open\nBlocked by: 02\n'
tk "$R" h 04-d.md '# 04 — fourth\n\nStatus: open\nBlocked by: after the review\n'
tk "$R" h 05-e.md '# 05 — fifth\n\nStatus: open\nBlocked by: —\n'
tk "$R" h 06-f.md '# 06 — sixth\n\nStatus: open\nBlocked by: 05\n'
tk "$R" f 01-a.md '# 01 — first\n\nStatus: done 2026-10-28T10:00Z\nBlocked by: —\n'
tk "$R" f 02-b.md '# 02 — second\n\nStatus: claimed 2026-10-28T09:00Z\nBlocked by: 01\n'
tk "$R" d 01-a.md '# 01 — first\n\nStatus: done 2026-10-28T10:00Z\nBlocked by: —\n'
tk "$R" d 02-b.md '# 02 — second\n\nStatus: done 2026-10-28T10:05Z\nBlocked by: 01\n'
# c — 01 and 02 open, each behind the other: a cycle.
tk "$R" c 01-a.md '# 01 — first\n\nStatus: open\nBlocked by: 02\n'
tk "$R" c 02-b.md '# 02 — second\n\nStatus: open\nBlocked by: 01\n'
git -C "$R" add -A && git -C "$R" commit -q -m tickets
git -C "$R" branch e/09-x
git -C "$R" branch h/05-x
S11=1111111111111111111111111111111111111111 S12=2222222222222222222222222222222222222222
H13=3333333333333333333333333333333333333333 D900=9999999999999999999999999999999999999999
cat >"$GHD/prs.json" <<EOF
[{"number":13,"title":"third","headRefName":"e/03","headRefOid":"$H13","labels":[{"name":"needs-mac-gate"}],
  "statusCheckRollup":[{"__typename":"StatusContext","context":"review","state":"SUCCESS"},
    {"__typename":"StatusContext","context":"check/windows","state":"PENDING"},
    {"__typename":"CheckRun","name":"ci-ok","status":"COMPLETED","conclusion":"SUCCESS"},
    {"__typename":"CheckRun","name":"macos-e2e","status":"COMPLETED","conclusion":"FAILURE"},
    {"__typename":"CheckRun","name":"linux-tests","status":"IN_PROGRESS","conclusion":""}]},
 {"number":20,"title":"other","headRefName":"other/01","headRefOid":"$S11","labels":[],"statusCheckRollup":[]},
 {"number":21,"title":"fourth","headRefName":"fix-the-pc-path","headRefOid":"$S12","labels":[],"statusCheckRollup":[]},
 {"number":22,"title":"eighth","headRefName":"e/08","headRefOid":"$H13","labels":[],"statusCheckRollup":[]}]
EOF
# The state file of land: 11 and 12 merged, 13 waits for its review, one documents PR merged, last run unverified.
S="$T/land-e-1.json"
cat >"$S" <<EOF
{"repo":"$(tn "$R")","branch":"main","ci":"pr","ci_check":"ci-ok","ci_workflow":"ci.yml","docs_check":null,"tickets_root":".scratch",
 "prs":[{"number":11,"epic":"e","ticket":"01","head":"$S11","checks":[],"result":{"status":"merged","sha":"$S11","at":"2026-10-28T10:00:00Z"}},
        {"number":12,"epic":"e","ticket":"02","head":"$S12","checks":["windows"],"result":{"status":"merged","sha":"$S12","at":"2026-10-28T10:04:00Z"}},
        {"number":13,"epic":"e","ticket":"03","head":"$H13","checks":[],"result":{"status":"waits","reason":"no review mark on the head","kind":"waits","at":"2026-10-28T10:05:00Z"}}],
 "docs":[{"branch":"land-docs/1","prs":[11,12],"pr":900,"result":{"status":"merged","sha":"$D900","at":"2026-10-28T10:06:00Z"}}],
 "runs":[{"started":"2026-10-28T09:58:00Z","ended":"2026-10-28T10:06:00Z","land":"red"},{"started":"2026-10-28T10:30:00Z","ended":"2026-10-28T10:31:00Z","land":"unverified"}]}
EOF
# Run folders of the decision log: an older one and the newest of e, and one of an epic "e-x" whose name starts the same way.
RUNS="$HARNESS_HOME/runs/t"; OLD="$RUNS/e-wave-20261027T080000Z"; NEW="$RUNS/e-wave-20261028T080000Z"
mkdir -p "$OLD" "$NEW" "$RUNS/e-x-wave-20261029T080000Z"
printf 'time\tdecision\twhy\tevidence\n1\tplan\twhy\t\n' >"$OLD/decisions.tsv"
printf 'time\tdecision\twhy\tevidence\n1\tplan 03, 04\twhy\t\n2\t04 out\tPC\t\n' >"$NEW/decisions.tsv"

brief() { (cd "$R" && "$WB" "$@") >"$T/out" 2>"$T/err"; }
has() { grep -qF -- "$1" "$T/out"; }
section() { awk -v h="## $1" '$0 == h { on = 1; next } on && /^## / { exit } on' "$T/out"; }
in_section() { section "$1" | grep -qF -- "$2"; }
# The next wave command as wave-brief prints it: $1 the ticket numbers ("06, 07"), $2 the epic.
wave_cmd() { printf '/worfy:epic-wave tickets %s of epic %s' "$1" "$2"; }
# The section has that command as a whole line.
has_cmd() { section 'Next wave' | grep -qxF -- "$(wave_cmd "$1" "$2")"; }

# --- 1. the full brief on the fixture ----------------------------------------------------------------
# Every file and folder under $T (the repository, the Harness home, the folder of the state file), with the
# contents of each file; only the test's own output files and the gh stub's log are left out.
snap() { (cd "$T" && find . \( -path ./gh -o -path ./out -o -path ./err \) -prune -o -print | sort \
    && find . \( -path ./gh -o -path ./out -o -path ./err \) -prune -o -type f -exec cksum {} + | sort; git -C "$R" status --porcelain) ; }
before="$(snap)"
brief e --land "$(tn "$S")"; rc=$?
[ "$rc" = 0 ] && ok "fixture: exit 0" || bad "fixture: exit $rc: $(cat "$T/err")"
in_section Land 'LAND=unverified at 2026-10-28T10:31:00Z (run 2)' && ok "land: the last LAND= line of the state file" || bad "land: $(section Land)"
in_section Land "#11 e/01 merged ${S11:0:8}" && in_section Land "#12 e/02 merged ${S12:0:8}" \
    && ok "land: the merged PRs with their ticket and merge SHA" || bad "land: merged lines missing: $(section Land)"
in_section Land '#13 e/03 waits (waits): no review mark on the head' && ok "land: a PR that waits, with its reason" || bad "land: waits line: $(section Land)"
in_section Land "documents PR #900 for #11, #12: merged ${D900:0:8}" && ok "land: the documents PR" || bad "land: documents line: $(section Land)"
in_section Land "Land state: $(np "$S")" && in_section Land "log: $(np "$T/land-e-1.log")" && ok "land: names the state file and its log" || bad "land: paths: $(section Land)"
in_section Waiting '03 claimed' && in_section Waiting '04 blocked · waits: owner · needs the PC · PR #21' \
    && ok "waiting: the claimed ticket and the blocked one with Waits:, its reason and PR" || bad "waiting: $(section Waiting)"
in_section Waiting '08 in work: PR #22 (open on main)' && in_section Waiting '09 in work: branch e/09-x (open on main)' \
    && ok "waiting: an open ticket with an open PR or a branch of its own is in work" || bad "waiting, in work: $(section Waiting)"
! in_section Waiting '01 ' && ! in_section Waiting '06 ' && ok "waiting: done and open tickets are not listed" || bad "waiting lists done/open: $(section Waiting)"
in_section 'Open PRs' "#13 e/03 · branch e/03 @ ${H13:0:8} · labels: needs-mac-gate · marks: review=success check/windows=pending · CI: 1 done, 1 pending, 1 failed (macos-e2e)" \
    && ok "open PRs: the epic's PR by its branch, with head, labels, marks and the CI count" || bad "open PRs #13: $(section 'Open PRs')"
in_section 'Open PRs' "#21 e/04 · branch fix-the-pc-path @ ${S12:0:8} · marks: none · CI: no check runs" \
    && ok "open PRs: a PR named by a ticket's PR: line" || bad "open PRs #21: $(section 'Open PRs')"
! in_section 'Open PRs' '#20' && ok "open PRs: another epic's PR is left out" || bad "open PRs shows #20: $(section 'Open PRs')"
in_section 'Next wave' 'ready (open, not in work, every blocker done): 06, 07' && in_section 'Next wave' '05 waits for 03' && in_section 'Next wave' 'done 2/9' \
    && ! in_section 'Next wave' '08' && ! in_section 'Next wave' '09' \
    && ok "next wave: the open tickets not in work with every blocker done, the held one and what it waits for" || bad "next wave: $(section 'Next wave')"
# The command line is the whole line, in the form step-1-preflight.md of epic-wave accepts: "tickets NN, NN of epic X",
# two digits at least, joined by a comma and a space.
has_cmd '06, 07' e \
    && section 'Next wave' | grep -Eqx -- '/worfy:epic-wave tickets [0-9]{2,}(, [0-9]{2,})* of epic e' \
    && [ "$(section 'Next wave' | grep -c -- '/worfy:epic-wave')" = 1 ] && ! in_section 'Next wave' 'no command' \
    && ok "next wave: the ready command of the next wave, one line, with the ready tickets" || bad "next wave, command: $(section 'Next wave')"
in_section Journal "run folder: $(np "$NEW")" && in_section Journal "(2 rows)" && ok "journal: the newest run folder of the epic and its decision log" || bad "journal: $(section Journal)"
has 'Stage: /implement · e 2/9' && ok "epic: the Stage line of epic-status" || bad "epic: no Stage line: $(head -n 3 "$T/out")"
n="$(wc -c <"$T/out" | tr -d ' ')"
[ "$n" -lt 12000 ] && ok "size: $n bytes < 12000" || bad "size: $n bytes"
[ "$before" = "$(snap)" ] && ok "read-only: the repository and the Harness home are unchanged" || bad "read-only: something was written"
[ "$(grep -cv '^pr list --state open ' "$GHD/log")" = 0 ] && ok "gh: only pr list" || bad "gh calls: $(cat "$GHD/log")"

# --- 2. no state file and no saved brief: land has not run, exit 0 -------------------------------------
brief e; rc=$?
[ "$rc" = 0 ] && in_section Land 'land has not run' && ! has 'LAND=' && ok "no state file: 'land has not run', exit 0" || bad "no state file: exit $rc: $(section Land)"

# --- 2a. no ticket ready: no command, a line that says what to wait for --------------------------------------
# h: 02 waits for the claimed 01, 03 for the open 02 (not a thing to wait for itself), 06 for 05 (open, but in work),
# 04's Blocked by does not read.
brief h; rc=$?
[ "$rc" = 0 ] && in_section 'Next wave' 'ready: none' \
    && section 'Next wave' | grep -qx -- 'no command: no ticket is ready — wait for 01, 05 to be done; fix Blocked by of 04' \
    && ! in_section 'Next wave' '/worfy:epic-wave' \
    && ok "next wave, none ready: no command, wait for the claimed and the in-work blockers, fix the unread Blocked by" || bad "next wave, none ready: exit $rc: $(section 'Next wave')"
# f: no open ticket left, 02 is claimed
brief f; rc=$?
[ "$rc" = 0 ] && section 'Next wave' | grep -qx -- 'no command: no ticket is left to start — the epic is done when 02 is done' \
    && ! in_section 'Next wave' '/worfy:epic-wave' \
    && ok "next wave, nothing to start: no command, the tickets still in work" || bad "next wave, nothing to start: exit $rc: $(section 'Next wave')"
# d: every ticket done
brief d; rc=$?
[ "$rc" = 0 ] && section 'Next wave' | grep -qx -- 'no command: every ticket of the epic is done' && ! in_section 'Next wave' '/worfy:epic-wave' \
    && ok "next wave, epic done: no command, says the epic is done" || bad "next wave, epic done: exit $rc: $(section 'Next wave')"
# c: two open tickets behind each other — only a fix of Blocked by frees them
brief c; rc=$?
[ "$rc" = 0 ] && section 'Next wave' | grep -qx -- 'no command: no ticket is ready — fix Blocked by of 01, 02 (cycle)' \
    && ok "next wave, a cycle: no command, fix Blocked by of both tickets" || bad "next wave, a cycle: exit $rc: $(section 'Next wave')"
# n: an epic with a spec and no tickets yet
mkdir -p "$R/.scratch/n/issues"; printf '# n\n' >"$R/.scratch/n/spec.md"
brief n; rc=$?
[ "$rc" = 0 ] && section 'Next wave' | grep -qx -- 'no command: the epic has no tickets yet' \
    && ok "next wave, no tickets: says the epic has none yet" || bad "next wave, no tickets: exit $rc: $(section 'Next wave') $(cat "$T/err")"
# q: 01 merged, its done mark still in the docs queue of land (<HARNESS_HOME>/gate/state/docs-queue-<key>.json, the
# shape epic-status reads): 01 counts as done for 02 behind it, as in epic-status and the preflight of epic-wave.
tk "$R" q 01-a.md '# 01 — first\n\nStatus: claimed 2026-10-28T09:00Z\nBlocked by: —\n'
tk "$R" q 02-b.md '# 02 — second\n\nStatus: open\nBlocked by: 01\n'
mkdir -p "$HARNESS_HOME/gate/state"
node -e 'const fs=require("fs");const [f,c]=process.argv.slice(1);fs.writeFileSync(f,JSON.stringify({common:c,prs:[{number:61,epic:"q",ticket:"01"}],docs:[]}))' \
    "$(tn "$HARNESS_HOME/gate/state/docs-queue-t.json")" "$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)"
brief q; rc=$?
[ "$rc" = 0 ] && in_section 'Next wave' 'ready (open, not in work, every blocker done): 02' \
    && has_cmd 02 q \
    && ok "next wave, docs queue: a blocker merged with its done mark queued counts as done" || bad "next wave, docs queue: exit $rc: $(section 'Next wave')"
# many: 110 ready tickets — the ready list is cut at 400 characters, the command never is
for i in $(seq 10 119); do tk "$R" many "$i-o.md" "# $i — open $i\n\nStatus: open\nBlocked by: —\n"; done
want="$(node -e 'const n=[];for(let i=10;i<120;i++)n.push(String(i));process.stdout.write(`/worfy:epic-wave tickets ${n.join(", ")} of epic many`)')"
brief many; rc=$?
[ "$rc" = 0 ] && section 'Next wave' | grep -qxF -- "$want" && ! in_section 'Next wave' 'ready (open, not in work, every blocker done): 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119' \
    && ok "next wave, 110 ready tickets: the whole command, not cut" || bad "next wave, 110 ready: exit $rc: $(section 'Next wave' | head -c 600)"

# --- 3. a brief saved in the run folder names the state file for the next session --------------------------
brief e --land "$(tn "$S")" --save "$(tn "$NEW")"; rc=$?
[ "$rc" = 0 ] && [ "$(sed -n 1p "$T/out")" = "Wave brief: $(np "$NEW/wave-brief.txt")" ] && sed -n 2p "$T/out" | grep -q '^Next wave: /worfy:epic-wave tickets 0' \
    && [ "$(wc -l <"$T/out" | tr -d ' ')" = 2 ] && grep -qF "Land state: $(np "$S")" "$NEW/wave-brief.txt" && grep -qF "saved brief: $(np "$NEW/wave-brief.txt")" "$NEW/wave-brief.txt" \
    && [ -z "$(find "$NEW" -name '*.tmp')" ] \
    && ok "--save: the brief is in the run folder, the output is the two lines of the report" || bad "--save: exit $rc: $(cat "$T/out" "$T/err")"
brief e; rc=$?
[ "$rc" = 0 ] && in_section Land 'LAND=unverified' && in_section Journal "saved brief: $(np "$NEW/wave-brief.txt")" \
    && ok "saved brief: a bare run reads the state file it names" || bad "saved brief: exit $rc: $(section Land) / $(section Journal)"
# a newer run folder without a brief (the next wave's log already started): the saved brief is still found
mkdir -p "$RUNS/e-wave-20261029T080000Z"
brief e
in_section Land 'LAND=unverified' && in_section Journal "run folder: $(np "$RUNS/e-wave-20261029T080000Z")" && in_section Journal 'decision log: none in it' \
    && ok "saved brief: found in an older run folder when the newest has none" || bad "saved brief, newer folder: $(section Land) / $(section Journal)"

# --save writes into a run folder of this epic only. Each refusal is exit 2 (folders beside it, a folder below one, a
# link), and nothing is written: no file, no folder, no call of gh.
W3="$RUNS/e-wave-20261029T080000Z"
mkdir -p "$RUNS/marks" "$RUNS/other-wave-20261029T080000Z" "$RUNS/the-e-wave-20261029T080000Z" "$HARNESS_HOME/runs/lg/e-wave-20261029T080000Z" "$T/e-wave-20261029T080000Z" "$W3/e-wave-20261029T080000Z"
# the-e: an epic whose name ends as this one's; the last one has more after the time
bad_folders=("$RUNS/marks" "$RUNS" "$RUNS/other-wave-20261029T080000Z" "$RUNS/the-e-wave-20261029T080000Z" "$RUNS/e-wave-20261029T080000Z-old" "$HARNESS_HOME/runs/lg/e-wave-20261029T080000Z" "$T/e-wave-20261029T080000Z" "$W3/e-wave-20261029T080000Z" "$RUNS/nosuch/e-wave-20261029T080000Z")
# Windows makes no symbolic link without a right the runner lacks
ln -s "$T/e-wave-20261029T080000Z" "$RUNS/e-wave-20261028T000000Z" 2>/dev/null
[ -L "$RUNS/e-wave-20261028T000000Z" ] && bad_folders+=("$RUNS/e-wave-20261028T000000Z")
: >"$GHD/log"; find "$HARNESS_HOME" "$T/e-wave-20261029T080000Z" | sort >"$T/tree-before"
wrong=""
for f in "${bad_folders[@]}"; do
    brief e --save "$(tn "$f")"; rc=$?
    [ "$rc" = 2 ] && grep -qF 'nothing written' "$T/err" && [ ! -s "$T/out" ] || wrong="$wrong [$f: exit $rc: $(cat "$T/err")]"
done
find "$HARNESS_HOME" "$T/e-wave-20261029T080000Z" | sort >"$T/tree-after"
[ -z "$wrong" ] && cmp -s "$T/tree-before" "$T/tree-after" && [ ! -s "$GHD/log" ] \
    && ok "--save: ${#bad_folders[@]} folders that are no run folder of the epic -> exit 2, nothing written" || bad "--save refusals:$wrong $(diff "$T/tree-before" "$T/tree-after")"
rm -f "$RUNS/e-wave-20261028T000000Z"
rmdir "$W3/e-wave-20261029T080000Z" "$RUNS/marks" "$RUNS/other-wave-20261029T080000Z" "$RUNS/the-e-wave-20261029T080000Z"
brief e --save; rc=$?
[ "$rc" = 2 ] && grep -qF 'usage: wave-brief' "$T/err" && ok "--save without a folder -> exit 2 with the usage" || bad "--save without a folder: exit $rc"
# a wave whose decision log was not written has no run folder yet: --save makes it
brief d --save "$(tn "$RUNS/d-wave-20261029T080000Z")"; rc=$?
[ "$rc" = 0 ] && grep -q '^# Wave brief: d ' "$RUNS/d-wave-20261029T080000Z/wave-brief.txt" && sed -n 2p "$T/out" | grep -qx 'Next wave: no command: every ticket of the epic is done' \
    && ok "--save: a run folder that is not there yet is made" || bad "--save, new folder: exit $rc: $(cat "$T/out" "$T/err")"
# and the brief of the next wave names its own folder, not the one of the wave before
brief d --save "$(tn "$RUNS/d-wave-20261030T080000Z")"; rc=$?
[ "$rc" = 0 ] && grep -qxF -- "run folder: $(np "$RUNS/d-wave-20261030T080000Z")" "$RUNS/d-wave-20261030T080000Z/wave-brief.txt" && ! grep -qF 'd-wave-20261029T080000Z' "$RUNS/d-wave-20261030T080000Z/wave-brief.txt" \
    && ok "--save without a decision log: the brief names the folder of its own wave" || bad "--save, own folder: exit $rc: $(grep -F 'run folder' "$RUNS/d-wave-20261030T080000Z/wave-brief.txt")"
# saved again, the file is replaced whole; a link of its name is replaced too, and the file it points at keeps its text
D1="$RUNS/d-wave-20261029T080000Z"
printf 'old\n' >"$D1/wave-brief.txt"
brief d --save "$(tn "$D1")"; rc=$?
[ "$rc" = 0 ] && grep -q '^# Wave brief: d ' "$D1/wave-brief.txt" && ! grep -qx 'old' "$D1/wave-brief.txt" \
    && ok "--save: a second save replaces the brief" || bad "--save, again: exit $rc: $(cat "$T/out" "$T/err")"
# another process has the saved brief open (Windows: rename answers EPERM): for a moment, and for longer
. "$(dirname "$0")/busy-rename.sh"
printf 'old\n' >"$D1/wave-brief.txt"
busy_rename 5 wave-brief.txt "$T/busy.log" brief d --save "$(tn "$D1")"; rc=$?
[ "$rc" = 0 ] && [ "$(busy_tries "$T/busy.log")" = 6 ] && grep -q '^# Wave brief: d ' "$D1/wave-brief.txt" \
    && ok "--save: a busy brief is written at the sixth try" || bad "--save, a busy brief: exit $rc, $(busy_tries "$T/busy.log") tries: $(cat "$T/out" "$T/err")"
printf 'old\n' >"$D1/wave-brief.txt"
busy_rename 1000 wave-brief.txt "$T/busy.log" brief d --save "$(tn "$D1")"; rc=$?
[ "$rc" = 1 ] && grep -q '^wave-brief: cannot write ' "$T/err" && [ "$(cat "$D1/wave-brief.txt")" = old ] && [ -z "$(find "$D1" -name '*.tmp')" ] \
    && ok "--save: a brief that stays busy -> exit 1, the old one stays, no temporary file" || bad "--save, a brief held: exit $rc: $(cat "$T/out" "$T/err")"
printf 'mine\n' >"$T/outside.txt"; rm -f "$D1/wave-brief.txt"
if ln -s "$T/outside.txt" "$D1/wave-brief.txt" 2>/dev/null && [ -L "$D1/wave-brief.txt" ]; then
    brief d --save "$(tn "$D1")"; rc=$?
    [ "$rc" = 0 ] && [ ! -L "$D1/wave-brief.txt" ] && grep -q '^# Wave brief: d ' "$D1/wave-brief.txt" && [ "$(cat "$T/outside.txt")" = mine ] \
        && ok "--save: a link of the file's name is replaced, not followed" || bad "--save, a link of the file: exit $rc: $(cat "$T/out" "$T/err") outside: $(cat "$T/outside.txt")"
fi

# the next wave merged nothing and saves without --land by a redirection, as before --save: the shell creates its
# wave-brief.txt empty before wave-brief runs, and that empty file must not hide the state file the brief before it named
(cd "$R" && "$WB" e) >"$W3/wave-brief.txt"; rc=$?
[ "$rc" = 0 ] && grep -qF "Land state: $(np "$S")" "$W3/wave-brief.txt" && grep -qF 'LAND=unverified' "$W3/wave-brief.txt" \
    && ok "saved brief: a save without --land carries the state file of the brief before it" || bad "saved brief, empty file: exit $rc: $(cat "$W3/wave-brief.txt")"
: >"$W3/wave-brief.txt"
brief e
in_section Land 'LAND=unverified' && in_section Journal "saved brief: $(np "$NEW/wave-brief.txt")" \
    && ok "saved brief: an empty brief in the newest run folder is skipped" || bad "saved brief, empty newest: $(section Land) / $(section Journal)"

# --- 4. state files that cannot be read, and one of the old format: one line each, exit 0 -------------------
printf '{broken' >"$T/broken.json"; printf 'null' >"$T/null.json"; printf '{"prs":[null]}' >"$T/nullpr.json"
printf '{"scope":"all","prs":[],"runs":[{"land":"green","ended":"2026-10-20T10:00:00Z"}]}' >"$T/old.json"
brief e --land "$(tn "$T/broken.json")" --land "$(tn "$T/null.json")" --land "$(tn "$T/nullpr.json")" --land "$(tn "$T/old.json")"; rc=$?
[ "$rc" = 0 ] && [ "$(section Land | grep -c '^  not read — ')" = 3 ] && ok "unreadable state files (broken JSON, null, a null PR): 'not read' each, exit 0" \
    || bad "unreadable state files: exit $rc: $(section Land) $(cat "$T/err")"
in_section Land "outdated: it has the old field \`scope\`, which land refuses" && in_section Land 'LAND=green' \
    && ok "a state file with scope is flagged as outdated" || bad "scope: $(section Land)"

# --- 5. gh fails: the PR section says so, exit 0 ---------------------------------------------------------
: >"$GHD/fail"
brief e; rc=$?
[ "$rc" = 0 ] && in_section 'Open PRs' 'not read — gh exit 1: could not resolve to a Repository' && ok "gh fails: 'not read' with its message, exit 0" || bad "gh fails: exit $rc: $(section 'Open PRs')"
rm -f "$GHD/fail"

# --- 6. an unknown epic: exit 1; no epic: exit 2 ---------------------------------------------------------
brief nosuch; rc=$?
[ "$rc" = 1 ] && grep -qF 'no such epic: nosuch' "$T/err" && [ ! -s "$T/out" ] && ok "unknown epic: exit 1 with a message" || bad "unknown epic: exit $rc: $(cat "$T/err")"
brief; rc=$?
[ "$rc" = 2 ] && grep -qF 'usage: wave-brief' "$T/err" && ok "no epic: exit 2 with the usage" || bad "no epic: exit $rc"

# --- 7. local-green: no gh call ---------------------------------------------------------------------------
git init -q -b main "$LG"
tk "$LG" e 01-a.md '# 01 — first\n\nStatus: open\nBlocked by: —\n'
git -C "$LG" add -A && git -C "$LG" commit -q -m tickets
: >"$GHD/log"
(cd "$LG" && "$WB" e) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" = 0 ] && in_section 'Open PRs' 'workflow.finish is local-green' && [ ! -s "$GHD/log" ] && ok "local-green: no gh call" || bad "local-green: exit $rc, gh: $(cat "$GHD/log"), $(section 'Open PRs')"

# --- 8. a big epic: the lists are cut and the brief stays under 12 000 bytes -----------------------------------
long="$(printf 'a long reason %.0s' $(seq 1 30))"
for i in $(seq 10 69); do tk "$R" big "$i-t.md" "# $i — ticket $i with a title\n\nStatus: blocked\nBlocked reason: $long\nWaits: team\nBlocked by: —\n"; done
for i in $(seq 70 99); do tk "$R" big "$i-o.md" "# $i — open $i\n\nStatus: open\nBlocked by: 10, 11, 12\n"; done
brief big; rc=$?
n="$(wc -c <"$T/out" | tr -d ' ')"
[ "$rc" = 0 ] && in_section Waiting '… and 35 more' && in_section 'Next wave' '… and 5 more' && [ "$n" -lt 12000 ] \
    && in_section 'Next wave' 'no command: no ticket is ready — wait for 10, 11, 12 to be done' \
    && ok "big epic: lists cut at 25 lines, $n bytes < 12000" || bad "big epic: exit $rc, $n bytes: $(section Waiting | tail -n 2)"

# 50 blocked tickets with long reasons, 50 open PRs on branches of the epic that match no ticket and 50 held open tickets: every list fits its
# 25 lines, but together they would pass 12 000 bytes; the lists get shorter and the Journal is still there
for i in $(seq 100 149); do tk "$R" huge "$i-b.md" "# $i — blocked $i\n\nStatus: blocked\nBlocked reason: $long\nWaits: team\nBlocked by: —\n"; done
for i in $(seq 150 199); do tk "$R" huge "$i-o.md" "# $i — open $i\n\nStatus: open\nBlocked by: $(seq -s ', ' 100 124)\n"; done
cp "$GHD/prs.json" "$GHD/prs-e.json"
node -e 'const l=[];for(let i=200;i<250;i++)l.push({number:1000+i,title:"t",headRefName:`huge/${i}-a-long-branch-name`,headRefOid:"4".repeat(40),labels:["needs-mac-gate","awaiting-merge","human-review","platform","flaky-quarantine"].map((name)=>({name})),statusCheckRollup:["review","check/windows","check/pc","deploy"].map((context)=>({__typename:"StatusContext",context,state:"PENDING"}))});process.stdout.write(JSON.stringify(l))' >"$GHD/prs.json"
brief huge; rc=$?
n="$(wc -c <"$T/out" | tr -d ' ')"
[ "$rc" = 0 ] && [ "$n" -lt 12000 ] && in_section Journal 'saved brief: ' && ! has 'the brief is cut' && in_section Waiting '… and ' && in_section 'Open PRs' '… and ' && in_section 'Next wave' '… and ' \
    && ok "huge epic: three long lists together, $n bytes < 12000, the Journal kept" || bad "huge epic: exit $rc, $n bytes"
cp "$GHD/prs-e.json" "$GHD/prs.json"
# 80 state files: even with no list lines the brief is too long; it is cut at a line and says so
args=(); for i in $(seq 1 80); do args+=(--land "$(tn "$S")"); done
brief e "${args[@]}"; rc=$?
n="$(wc -c <"$T/out" | tr -d ' ')"
[ "$rc" = 0 ] && [ "$n" -lt 12000 ] && tail -n 1 "$T/out" | grep -qF 'the brief is cut at 11000 bytes' \
    && ok "80 state files: cut at a line, $n bytes < 12000, the last line says so" || bad "80 state files: exit $rc, $n bytes, last: $(tail -n 1 "$T/out")"

# --- 9. the commands of skill epic-wave run as written: the save at the end of a wave and the first command of a new session
SKILL="${SKILL_FILE:-$HERE/../../skills/epic-wave/SKILL.md}"
# The skill as an agent reads it in full: SKILL.md with its step files in place (skill-text.sh).
. "$HERE/skill-text.sh"
skill_text "$SKILL" "$T/skill.md" || bad "cannot assemble $SKILL"
SKILL="$T/skill.md"
save="$(grep -F 'bin/wave-brief' "$SKILL" | grep -F '# a wave without a human')"
first="$(grep -F 'bin/wave-brief" <epic>); echo' "$SKILL")"
fill() { local c="${1//<epic>/e}"; c="${c//<state file>…/$(tn "$S")}"; c="${c//<run folder>/$(tn "$W3")}"; printf '%s' "${c//<repo>/$(tn "$R")}"; }
rm -f "$NEW/wave-brief.txt" "$W3/wave-brief.txt"
# run from outside the repository: the command itself goes there
(cd "$T" && CLAUDE_PLUGIN_ROOT="$(tn "$HERE/../..")" bash -c "$(fill "$save")") >"$T/out" 2>"$T/err"
[ -n "$save" ] && tail -n 1 "$T/out" | grep -qx 'EXIT=0' && grep -qF 'LAND=unverified' "$W3/wave-brief.txt" \
    && ok "skill: the save command of section 5 writes the brief into the run folder" || bad "skill save: '$save': $(cat "$T/out" "$T/err")"
(cd "$T" && CLAUDE_PLUGIN_ROOT="$(tn "$HERE/../..")" bash -c "$(fill "$first")") >"$T/out" 2>"$T/err"
[ -n "$first" ] && tail -n 1 "$T/out" | grep -qx 'EXIT=0' && in_section Land 'LAND=unverified' \
    && ok "skill: the first command of a new session reads the saved brief" || bad "skill first command: '$first': $(cat "$T/out" "$T/err")"

# --- 10. a project of two repositories: PRs keyed by (repo, N), branches by (repo, branch) --------------
# Project m: two registry entries, lib and app; the tickets live in lib. 01 and 02 each span both repositories,
# and their PR numbers cross: 01 has lib#41 and app#118, 02 has lib#118 and app#41 — and 02, the last ticket with
# each number, must not take 01's PR. One branch name in both repositories (fix/shared) is one ticket. 03 is in
# app only: a PR of lib on its branch, or with the number of its bare `PR: #55`, is not its PR. 04 names no
# repository: a PR of any repository on its branch is its PR.
ML="$T/m/lib"; MA="$T/m/app"
printf '{"repos":[{"key":"t","match":"%s","profile":"t","pm":"npm"},{"key":"lg","match":"%s","profile":"lg","pm":"npm"},{"key":"ml","match":"%s","profile":"m","pm":"npm"},{"key":"ma","match":"%s","profile":"m","pm":"npm"}]}\n' \
    "$(tn "$R")" "$(tn "$LG")" "$(tn "$ML")" "$(tn "$MA")" >"$CLAUDE_GATE_CONFIG"
mkdir -p "$T/profiles/m"; printf '{"schema":1,"name":"m","workflow":{"finish":"pr-green-ci"}}\n' >"$T/profiles/m/profile.json"; : >"$T/profiles/m/rules.md"
git init -q -b main "$ML"; git init -q -b main "$MA"
tk "$ML" mr 01-both.md '# 01 — both\n\nStatus: claimed 2026-11-10T09:00Z\nBranch: fix/shared\nRepo: lib\nRepo: app\nPR: lib#41\nPR: app#118\nRelease: lib tag lib-v1.4.0\nBlocked by: —\n'
tk "$ML" mr 02-cross.md '# 02 — cross\n\nStatus: claimed 2026-11-10T09:05Z\nBranch: fix/other\nRepo: lib\nRepo: app\nPR: lib#118\nPR: app#41\nBlocked by: —\n'
tk "$ML" mr 03-app.md '# 03 — app only\n\nStatus: open\nBranch: fix/app-only\nRepo: app\nPR: #55\nBlocked by: —\n'
tk "$ML" mr 04-norepo.md '# 04 — no repository\n\nStatus: open\nBranch: fix/norepo\nBlocked by: —\n'
git -C "$ML" add -A && git -C "$ML" commit -q -m tickets
git -C "$MA" commit -q --allow-empty -m init
pr() { printf '{"number":%s,"title":"t","headRefName":"%s","headRefOid":"%s","labels":[],"statusCheckRollup":[]}' "$1" "$2" "$3"; }
A1=a111111111111111111111111111111111111111 A2=a222222222222222222222222222222222222222 A3=a333333333333333333333333333333333333333
B1=b111111111111111111111111111111111111111 B2=b222222222222222222222222222222222222222
A4=a444444444444444444444444444444444444444 A5=a555555555555555555555555555555555555555 B3=b333333333333333333333333333333333333333
printf '[%s,%s,%s,%s,%s]' "$(pr 50 fix/shared $A1)" "$(pr 41 lib-feature $A4)" "$(pr 118 lib-hotfix $A2)" "$(pr 7 fix/app-only $A3)" "$(pr 55 lib-other $A5)" >"$GHD/prs-lib.json"
printf '[%s,%s,%s]' "$(pr 118 fix/shared $B1)" "$(pr 41 app-hotfix $B2)" "$(pr 60 fix/norepo $B3)" >"$GHD/prs-app.json"
: >"$GHD/log"
(cd "$ML" && "$WB" mr) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" = 0 ] && ok "two repositories: exit 0" || bad "two repositories: exit $rc: $(cat "$T/err")"
[ "$(grep -c '^pr list --state open ' "$GHD/log")" = 2 ] && [ "$(grep -cv '^pr list --state open ' "$GHD/log")" = 0 ] \
    && ok "two repositories: gh pr list once in each repository, nothing else" || bad "two repositories, gh calls: $(cat "$GHD/log")"
in_section 'Open PRs' "lib#50 mr/01 · branch fix/shared @ ${A1:0:8}" && in_section 'Open PRs' "app#118 mr/01 · branch fix/shared @ ${B1:0:8}" \
    && ok "two repositories: one branch name in both repositories is one ticket" || bad "two repositories, shared branch: $(section 'Open PRs')"
in_section 'Open PRs' "lib#41 mr/01 · branch lib-feature @ ${A4:0:8}" \
    && in_section 'Open PRs' "lib#118 mr/02 · branch lib-hotfix @ ${A2:0:8}" && in_section 'Open PRs' "app#41 mr/02 · branch app-hotfix @ ${B2:0:8}" \
    && ok "two repositories: the same PR number in two repositories goes to the ticket that names that repository" || bad "two repositories, PR numbers: $(section 'Open PRs')"
! in_section 'Open PRs' '#7 ' && ! in_section 'Open PRs' '#55 ' \
    && ok "two repositories: a PR of lib on the branch or with the bare PR number of an app-only ticket is not that ticket's" || bad "two repositories, app-only ticket: $(section 'Open PRs')"
in_section 'Open PRs' "app#60 mr/04 · branch fix/norepo @ ${B3:0:8}" && in_section Waiting '04 in work: PR app#60 (open on main)' \
    && ok "two repositories: a ticket that names no repository takes a PR of any on its branch" || bad "two repositories, no Repo line: $(section 'Open PRs') / $(section Waiting)"
in_section Waiting '01 claimed · PR lib#41, app#118' && in_section Waiting '02 claimed · PR lib#118, app#41' \
    && ok "two repositories: a waiting ticket lists its PRs with their repositories" || bad "two repositories, waiting: $(section Waiting)"
has 'Stage: /implement · mr 0/4 · main · ' && has ' — both · PR lib#41, app#118 · waits for release lib-v1.4.0' \
    && ok "two repositories: the Stage line names both PRs and the release" || bad "two repositories, Stage: $(head -n 3 "$T/out")"
in_section 'Next wave' 'ready (open, not in work, every blocker done): 03' && has_cmd 03 mr \
    && ok "two repositories: an open ticket with no PR of its own is ready" || bad "two repositories, next wave: $(section 'Next wave')"
# 05 names both repositories, and its bare `PR: #70` neither: #70 of lib is another change, so 05 is not in work
tk "$ML" mr 05-bare.md '# 05 — bare\n\nStatus: open\nBranch: fix/bare\nRepo: lib\nRepo: app\nPR: #70\nBlocked by: —\n'
git -C "$ML" add -A && git -C "$ML" commit -q -m "a bare number"
cp "$GHD/prs-lib.json" "$T/prs-lib.json"
printf '[%s]' "$(pr 70 lib-stranger $A5)" >"$GHD/prs-lib.json"
(cd "$ML" && "$WB" mr) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" = 0 ] && ! in_section 'Open PRs' '#70 ' && ! in_section Waiting '05 in work' && in_section 'Next wave' 'every blocker done): 03, 05' \
    && ok "two repositories: a bare PR number of a ticket over both is no PR of either" || bad "two repositories, bare number: exit $rc: $(cat "$T/out")"
# in a project of one repository there is nothing to mix up: the number is that PR, whatever the ticket's Repo lines are
tk "$R" b 01-a.md '# 01 — first\n\nStatus: open\nRepo: lib\nRepo: app\nPR: #70\nBlocked by: —\n'
tk "$R" b 02-b.md '# 02 — second\n\nStatus: open\nRepo: lib\nPR: #71\nBlocked by: —\n'
git -C "$R" add -A && git -C "$R" commit -q -m "epic b"
cp "$GHD/prs.json" "$T/prs.json"; printf '[%s,%s]' "$(pr 70 a-branch $A5)" "$(pr 71 b-branch $A5)" >"$GHD/prs.json"
brief b; rc=$?
[ "$rc" = 0 ] && in_section Waiting '01 in work: PR #70' && in_section Waiting '02 in work: PR #71' \
    && ok "one repository: a bare PR number is its PR, whatever the Repo lines are" || bad "one repository, two Repo lines: exit $rc: $(cat "$T/out")"
cp "$T/prs.json" "$GHD/prs.json"; cp "$T/prs-lib.json" "$GHD/prs-lib.json"
# one repository fails: its PRs are not read, the other's are, and the section says which one
printf 'not json' >"$GHD/prs-app.json"
(cd "$ML" && "$WB" mr) >"$T/out" 2>"$T/err"; rc=$?
[ "$rc" = 0 ] && in_section 'Open PRs' "lib#50 mr/01" && in_section 'Open PRs' 'not read in app — gh exit 0: ' && ! in_section 'Open PRs' 'app#' \
    && ok "two repositories: gh failing in one says so and keeps the other's PRs" || bad "two repositories, one gh fails: exit $rc: $(section 'Open PRs')"

home_after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
