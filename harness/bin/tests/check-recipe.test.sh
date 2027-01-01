#!/usr/bin/env bash
# Tests of bin/check-recipe: every finding of its list, the exit codes 0, 1 and 2, --changed, --json, Silent mode, and the
# place `ticket evidence` writes to under an item with a check line. The rules of the form are the shared cases of
# fixtures/recipe/cases.json, held by a contract test of the app; here one broken form shows that its lines come out.
# Run: bash harness/bin/tests/check-recipe.test.sh; exit code 0 — everything passed.
# BIN_DIR — run the test against another copy of bin/ (with lib/ and hooks/ beside it).
#
# Everything lives in a temporary folder: HOME, the registry, the profiles, the repositories. After each case git puts the
# files of the project back.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
HARNESS="$(cd "$HERE/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
CHECK="$BIN/check-recipe"
T="$(mktemp -d)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
. "$HERE/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
unset GH_TOKEN GITHUB_TOKEN CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN GITHUB_ACTIONS
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
export HOME="$T/home" USERPROFILE="$T/home" HARNESS_HOME="$T/hh"
export CLAUDE_GATE_CONFIG="$T/config.json" CLAUDE_PROFILES_DIR="$T/profiles" GIT_CONFIG_GLOBAL="$T/gitconfig"
printf '[core]\n\tautocrlf = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n' >"$GIT_CONFIG_GLOBAL"
mkdir -p "$HOME" "$HARNESS_HOME" "$CLAUDE_PROFILES_DIR/full" "$CLAUDE_PROFILES_DIR/sil"
cat >"$CLAUDE_GATE_CONFIG" <<EOF
{"repos":[
 {"key":"full","match":"$T/full","profile":"full","pm":"npm","root":{},"workspace":{}},
 {"key":"sil","match":"$T/sil","profile":"sil","pm":"npm","root":{},"workspace":{}}
]}
EOF
# The profile names a heading, a mark and a folder of decision records of its own, so the test sees that it is read.
printf '{"schema":1,"name":"full","worktree":{"base":"main"},"docs":{"adr_dir":"decisions"},"tickets":{"root":".scratch/","done_section":"## Acceptance","manual_mark":"by hand"}}\n' >"$CLAUDE_PROFILES_DIR/full/profile.json"
printf '{"schema":2,"name":"sil","mode":"silent","workflow":{"folder":"%s"},"tickets":{"root":".scratch/"}}\n' "$T/sil-wf" >"$CLAUDE_PROFILES_DIR/sil/profile.json"
: >"$CLAUDE_PROFILES_DIR/full/rules.md"; : >"$CLAUDE_PROFILES_DIR/sil/rules.md"

# --- the project: one epic whose recipes are all right -------------------------------------------------------------------
hash_of() { node -e 'process.stdout.write(require(process.argv[1]).itemTextHash(process.argv[2]))' "$BIN/../lib/evidence.cjs" "$1"; }
METER="(by hand) The meter reads well in both themes."
PICTURES="(by hand) The page reads well in both themes."
H_METER="$(hash_of "$METER")"; H_PICTURES="$(hash_of "$PICTURES")"
R="$T/full"; D="$R/.scratch/demo"; C="$D/checks"
N11=11 N12=12 # in the lines awaited below: plugin-neutral.test.sh takes the word with two digits for a ticket of a project
git init -q -b main "$R"
mkdir -p "$D/issues" "$D/evidence" "$C/data/half-full/project" "$R/decisions" "$R/.scratch/other/issues"
printf '# The spec\n\n## Levels\n\ntext\n\n## Twice\n\n## Twice\n' >"$D/spec.md"
printf '# 05: Rows\n\nStatus: done\n\n## The order\n\ntext\n' >"$D/issues/05-rows.md"
printf '# A decision\n\n## Decided\n' >"$R/decisions/0007-text.md"
cat >"$D/issues/11-meter.md" <<EOF
# 11: The meter

Status: open

## Acceptance

- [ ] An item a test proves.
- [ ] $METER
  - needs: mac stable
  - check: ../checks/11-2.json
- [ ] $PICTURES
  - check: ../checks/11-3.json
- [x] (by hand) A closed item whose words have changed since.
  - check: ../checks/11-4.json
- [ ] (by hand) A decision of this ticket.
  - check: ../checks/11-5.json
- [ ] (by hand) A decision on record.
  - check: ../checks/11-6.json
- [ ] (by hand) The owner accepted the epic.
  - check: ../checks/11-7.json
- [ ] (by hand) A real pull request.
  - check: ../checks/11-8.json
EOF
printf 'PNG' >"$D/evidence/x-light.png"; printf 'PNG' >"$D/evidence/x-dark.png"; printf 'a\n' >"$C/data/half-full/project/a.txt"
SESSIONS="$C/data/half-full/sessions.json"
printf '{"version":1,"sessions":[{"title":"Half full","kind":"orchestrator"}]}\n' >"$SESSIONS"
# recipe <file> <item hash> <the fields after the title, as JSON members>
LOOK='"look":[{"do":"Read it","see":"It is so"}],"written_for":"3f2a1b9c"'
recipe() { printf '{"version":1,"item":"%s","title":"A check",%s}\n' "$2" "$3" >"$C/$1"; }
APP="\"place\":\"app\",\"open\":{\"view\":\"session\",\"session\":\"Half full\"},\"not_real\":\"A stand-in\",$LOOK"
text() { printf '"place":"text","open":%s,%s' "$1" "$LOOK"; }
recipe 11-2.json "$H_METER" "\"data\":\"data/half-full\",$APP"
recipe 11-3.json "$H_PICTURES" "\"place\":\"pictures\",\"open\":{\"files\":[{\"path\":\"../evidence/x-light.png\",\"theme\":\"light\"},{\"path\":\"../evidence/x-dark.png\",\"theme\":\"dark\"}]},\"not_real\":\"Pictures\",$LOOK"
recipe 11-4.json aaaaaaaaaaaaaaaa "$(text '{"from":"spec","section":"## Levels"}')"
recipe 11-5.json "$(hash_of "(by hand) A decision of this ticket.")" "$(text '{"from":"ticket","ticket":5,"section":"## The order"}')"
recipe 11-6.json "$(hash_of "(by hand) A decision on record.")" "$(text '{"from":"adr","adr":7,"section":"## Decided"}')"
recipe 11-7.json "$(hash_of "(by hand) The owner accepted the epic.")" "$(text '{"from":"epic"}')"
recipe 11-8.json "$(hash_of "(by hand) A real pull request.")" '"cannot":"account","why":"Needs a test repository","written_for":"3f2a1b9c"'
printf '# 01: Another\n\n## Acceptance\n\n- [ ] (by hand) One.\n' >"$R/.scratch/other/issues/01-another.md"
git -C "$R" add -A && git -C "$R" commit -q -m init

# run <dir> <args…>: check-recipe from <dir>; stdout in $T/out, stderr in $T/err, the exit code in rc.
run() { local d="$1"; shift; (cd "$d" && node "$CHECK" "$@") >"$T/out" 2>"$T/err"; rc=$?; }
# clean first: git writes no file back under a folder a symbolic link stands for.
fresh() { git -C "$R" clean -fdq && git -C "$R" checkout -q -f main && git -C "$R" reset -q --hard main; }
# finds <what> <line…>: exactly these lines and the count of them come out, exit 1; then the files are put back.
finds() {
    local what="$1"; shift
    run "$R" demo
    { [ $# -eq 0 ] || printf '%s\n' "$@"; printf 'check-recipe: %s findings\n' "$#"; } >"$T/want"
    if [ "$rc" -eq 1 ] && cmp -s "$T/out" "$T/want"; then ok "$what"; else bad "$what: exit $rc $(cat "$T/err")"; diff "$T/want" "$T/out"; fi
    fresh
}

# --- 1. exit 0 ---------------------------------------------------------------------------------------------------------------
run "$R"
[ "$rc" -eq 0 ] && [ "$(cat "$T/out")" = "check-recipe: ok (7 recipes)" ] && [ ! -s "$T/err" ] \
    && ok "each place and each source, cannot, and a stale recipe at a ticked item: exit 0" || bad "a right epic: exit $rc $(cat "$T/out" "$T/err")"
run "$R" other
[ "$rc" -eq 0 ] && [ "$(cat "$T/out")" = "check-recipe: ok (0 recipes)" ] && ok "an epic without recipes: exit 0" || bad "no recipes: exit $rc $(cat "$T/out" "$T/err")"
run "$D" --root "$R/.scratch"
[ "$rc" -eq 0 ] && ok "--root names the tickets root" || bad "--root: exit $rc $(cat "$T/out" "$T/err")"

# --- 2. every finding: exit 1 ---------------------------------------------------------------------------------------------------
recipe 11-2.json "$H_METER" "\"dato\":\"data/half-full\",$APP,\"why\":\"\""
finds "form: a line for each error" "demo/checks/11-2.json: form: dato: no such field here" "demo/checks/11-2.json: form: why: no such field here"
recipe 11-2.json "$H_METER" '"place":"page"'
finds "a place kept for later: not supported yet" "demo/checks/11-2.json: not-supported: place: page is not supported yet"
printf '{"version":2}' >"$C/11-2.json"
finds "a newer version: not supported yet" "demo/checks/11-2.json: not-supported: version: 2 is not supported yet"
recipe 11-2.json bbbbbbbbbbbbbbbb "\"data\":\"data/half-full\",$APP"
finds "hash: the words of the item have changed" \
    "demo/checks/11-2.json: hash: item: the words of item 2 of ticket $N11 have changed since: look whether the recipe still fits, its hash is $H_METER now"
rm -f "$D/evidence/x-dark.png"
finds "missing: a picture" "demo/checks/11-3.json: missing: open.files[1].path: there is no demo/evidence/x-dark.png"
git -C "$R" mv .scratch/demo/evidence/x-dark.png .scratch/demo/evidence/X-Dark.png
finds "missing: a picture under a name of other letter case" "demo/checks/11-3.json: missing: open.files[1].path: there is no demo/evidence/x-dark.png"
rm -rf "$C/data"
finds "missing: the folder of the data" "demo/checks/11-2.json: missing: data: there is no folder demo/checks/data/half-full"
rm -f "$C/data/half-full/project/a.txt" "$SESSIONS"
finds "missing: a folder of data that holds no file" "demo/checks/11-2.json: missing: data: holds no file"
recipe 11-5.json "$(hash_of "(by hand) A decision of this ticket.")" "$(text '{"from":"ticket","ticket":6,"section":"## The order"}')"
finds "missing: a ticket" "demo/checks/11-5.json: missing: open.ticket: there is no ticket 6"
cp "$D/issues/05-rows.md" "$D/issues/05-rows-again.md"
finds "two tickets of one number: nothing tells which" "demo/checks/11-5.json: missing: open.ticket: 2 files have the number 5"
rm -f "$R/decisions/0007-text.md"
finds "missing: a decision record" "demo/checks/11-6.json: missing: open.adr: there is no decision record 7"
rm -f "$D/spec.md"; recipe 11-7.json "$(hash_of "(by hand) The owner accepted the epic.")" "$(text '{"from":"spec","section":"## Levels"}')"
finds "missing: the spec" "demo/checks/11-4.json: missing: open.from: the epic has no spec.md" "demo/checks/11-7.json: missing: open.from: the epic has no spec.md"
printf '# 05: Rows\n\n### The order\n' >"$D/issues/05-rows.md"
finds "section: no such heading" "demo/checks/11-5.json: section: open.section: there is no such heading"
recipe 11-4.json aaaaaaaaaaaaaaaa "$(text '{"from":"spec","section":"## Twice"}')"
finds "section: the heading is there twice" "demo/checks/11-4.json: section: open.section: the heading is there more than once"
sed '/11-3.json/d' "$D/issues/11-meter.md" >"$T/m" && cp "$T/m" "$D/issues/11-meter.md"
finds "link: a recipe no line names" "demo/checks/11-3.json: link: no item names it: \"- check: ../checks/11-3.json\" goes under item 3 of ticket $N11"
rm -f "$C/11-3.json"
finds "link: a line without its file" "demo/issues/11-meter.md:12: link: there is no checks/11-3.json"
sed 's/11-3.json/11-2.json/' "$D/issues/11-meter.md" >"$T/m" && cp "$T/m" "$D/issues/11-meter.md"; rm -f "$C/11-3.json"
finds "link: the recipe of another item" "demo/issues/11-meter.md:12: link: 11-2.json is the recipe of another item: this one is 11-3.json" \
    "demo/checks/11-2.json: hash: item: the words of item 3 of ticket $N11 have changed since: look whether the recipe still fits, its hash is $H_PICTURES now"
sed 's/(by hand) The meter/The meter/' "$D/issues/11-meter.md" >"$T/m" && cp "$T/m" "$D/issues/11-meter.md"
recipe 11-2.json "$(hash_of "The meter reads well in both themes.")" "\"data\":\"data/half-full\",$APP"
finds "link: an item that is not manual" "demo/issues/11-meter.md:10: link: item 2 is not a manual item"
printf '{}' >"$C/meter.json"; git -C "$R" add .scratch
finds "link: a file name that is none of a recipe" "demo/checks/meter.json: link: the name is not <NN>-<item>.json, the ticket and the number of its item" \
    "demo/checks/meter.json: form: version: is missing"
cp "$C/11-8.json" "$C/12-1.json"; git -C "$R" add .scratch
finds "missing: the ticket of a recipe" "demo/checks/12-1.json: missing: there is no ticket $N12 in this epic"
awk '/11-2.json/ { print "  - check: checks/11-2.json"; print } { print }' "$D/issues/11-meter.md" >"$T/m" && cp "$T/m" "$D/issues/11-meter.md"
finds "a check line that is no path, and a second one" "demo/issues/11-meter.md:10: link: the check line is no path of a recipe: expected \"../checks/<NN>-<item>.json\"" \
    "demo/issues/11-meter.md:12: link: a second check line"
# What the files of the data say: the rules are the shared cases, here one of each kind comes out, with a file it names.
printf '{"version":1,"sessions":[{"title":"Half empty","kind":"orchestrator"}]}\n' >"$SESSIONS"
finds "form: the Session of the recipe is not one of the data" "demo/checks/11-2.json: form: open.session: no Session of the data has this title"
printf '{"version":1,"sessions":[{"title":"Half full","kind":"session","talk":"talks/a.jsonl"}]}\n' >"$SESSIONS"
finds "missing: a talk of the data" "demo/checks/11-2.json: missing: data: there is no talks/a.jsonl"
printf '{"version":1,"sessions":[{"title":"Half full","kind":"session","talk":"talks/a.jsonl"}]}\n' >"$SESSIONS"
mkdir -p "$C/data/half-full/talks"; printf '{"type":"user"}\n' >"$C/data/half-full/talks/a.jsonl"; git -C "$R" add -A
finds "form: a line of a talk" "demo/checks/11-2.json: form: data: talks/a.jsonl: line 1 at: expected the seconds from the start of the talk"
printf '{"version":1,"script":"own","sessions":[{"title":"Half full","kind":"orchestrator"}]}\n' >"$SESSIONS"
mkdir -p "$C/data/half-full/agent"; printf '{"fake":"permission","writes":true}\n' >"$C/data/half-full/agent/own.jsonl"; git -C "$R" add -A
finds "form: a script that would write a file" "demo/checks/11-2.json: form: data: agent/own.jsonl: line 1 writes: no such field here"
printf '{"fake":"wait_message"}\n' >"$C/data/half-full/agent/own.jsonl"; printf 'x' >"$C/data/half-full/project/aux.ts"; git -C "$R" add -A
finds "form: a file no Windows can hold" "demo/checks/11-2.json: form: data: holds a file whose name is not allowed: project/aux.ts"
rm -f "$C/data/half-full/project/aux.ts" "$C/data/half-full/agent/own.jsonl"
printf '{"version":1,"sessions":[{"title":"Half full","kind":"session","talk":"talks/a.jsonl"}]}\n' >"$SESSIONS"; git -C "$R" add -A
recipe 11-2.json "$H_METER" "$APP"
finds "form: a Session with no data at all" "demo/checks/11-2.json: form: open.session: no Session of the data has this title"
# The data: 50 files and 2 MB are right, one more of either is not.
i=1; while [ $i -le 48 ]; do : >"$C/data/half-full/$i"; i=$((i + 1)); done
node -e 'const fs = require("fs"); fs.writeFileSync(process.argv[1], Buffer.alloc(2 * 1024 * 1024 - 2 - fs.statSync(process.argv[2]).size))' "$C/data/half-full/1" "$SESSIONS"
git -C "$R" add -A
run "$R" demo
[ "$rc" -eq 0 ] && ok "data of 50 files and 2 MB: exit 0" || bad "data at its limits: exit $rc $(cat "$T/out" "$T/err")"
printf 'x' >"$C/data/half-full/2"
finds "form: data over 2 MB" "demo/checks/11-2.json: form: data: is larger than 2 MB"
i=1; while [ $i -le 50 ]; do : >"$C/data/half-full/$i"; i=$((i + 1)); done
finds "form: data of more than 50 files" "demo/checks/11-2.json: form: data: holds more than 50 files"
# A symbolic link leads out of the tickets root unseen: at the picture, inside the data, at a folder on the way, at the recipe.
if ln -s "$D/spec.md" "$T/probe" 2>/dev/null && [ -L "$T/probe" ]; then
    rm -f "$D/evidence/x-dark.png"; ln -s "$D/spec.md" "$D/evidence/x-dark.png"
    finds "form: a picture that is a symbolic link" "demo/checks/11-3.json: form: open.files[1].path: is a symbolic link"
    ln -s "$D/spec.md" "$C/data/half-full/link"
    finds "form: a symbolic link inside the data" "demo/checks/11-2.json: form: data: holds a symbolic link"
    mv "$C/data" "$T/moved"; ln -s "$T/moved" "$C/data"
    finds "form: a symbolic link on the way to the data" "demo/checks/11-2.json: form: data: is a symbolic link"
    mv "$C/11-8.json" "$T/8.json"; ln -s "$T/8.json" "$C/11-8.json"
    finds "form: a recipe that is a symbolic link" "demo/checks/11-8.json: form: is a symbolic link"
    # git keeps the link and not what lies behind it: the app would find neither the recipes nor the document.
    mv "$C" "$T/checks-moved"; ln -s "$T/checks-moved" "$C"
    finds "form: a checks folder that is a symbolic link: one line, not one for each item" "demo/checks: form: is a symbolic link"
    mv "$D/spec.md" "$T/spec-moved.md"; ln -s "$T/spec-moved.md" "$D/spec.md"
    finds "form: a spec that is a symbolic link" "demo/checks/11-4.json: form: open.from: spec.md is a symbolic link"
    mv "$D/issues/05-rows.md" "$T/05-moved.md"; ln -s "$T/05-moved.md" "$D/issues/05-rows.md"
    finds "form: a ticket that is a symbolic link" "demo/checks/11-5.json: form: open.ticket: 05-rows.md is a symbolic link"
else echo "skip the symbolic links: none here"; fi
# A file on this disk alone: the recipe is right here, and in every other copy of the branch its place is empty.
git -C "$R" rm -q --cached .scratch/demo/evidence/x-dark.png
finds "not-in-git: a picture nobody added" "demo/checks/11-3.json: not-in-git: open.files[1].path: demo/evidence/x-dark.png is on this disk alone: \`git add\` it and commit it with the recipe"
printf '*.png\n' >"$R/.gitignore"; git -C "$R" rm -q --cached .scratch/demo/evidence/x-dark.png
finds "not-in-git: a picture git ignores" "demo/checks/11-3.json: not-in-git: open.files[1].path: demo/evidence/x-dark.png is on this disk alone, git ignores it: \`git add -f\` it and commit it with the recipe"
git -C "$R" rm -q --cached .scratch/demo/checks/11-8.json
finds "not-in-git: the recipe itself" "demo/checks/11-8.json: not-in-git: demo/checks/11-8.json is on this disk alone: \`git add\` it and commit it with the ticket"
printf 'x' >"$C/data/half-full/new.txt"; printf 'x' >"$C/data/half-full/project/newer.txt"
finds "not-in-git: files of the data, in one line" "demo/checks/11-2.json: not-in-git: data: demo/checks/data/half-full holds 2 files that are on this disk alone, the first is new.txt: \`git add\` them and commit them with the recipe"
printf 'x' >"$D/evidence/new.png"; git -C "$R" add .scratch/demo/evidence/new.png
recipe 11-3.json "$H_PICTURES" "\"place\":\"pictures\",\"open\":{\"files\":[{\"path\":\"../evidence/new.png\",\"theme\":\"light\"}]},\"not_real\":\"Pictures\",$LOOK"
run "$R" demo
[ "$rc" -eq 0 ] && ok "a picture that is added and not committed yet is in git" || bad "an added picture: exit $rc $(cat "$T/out" "$T/err")"
fresh
# The name of a field is the file's own text: what would move the cursor or turn the letters of the line around does not
# come out. ESC, a direction mark, a line separator and a paragraph separator, as JSON escapes.
recipe 11-2.json "$H_METER" "$APP,\"a\\u001b[2J\\u202eb\\u2028c\\u2029d\\u2066e\\u200ff\":1"
finds "a field name with control characters and direction marks: one line without them" "demo/checks/11-2.json: form: a?[2J?b?c?d?e?f: no such field here"
recipe 11-2.json "$H_METER" "$APP,\"a\\u202eb\":1"
run "$R" demo --json
[ "$rc" -eq 1 ] && grep -qF '"field":"a\u202eb"' "$T/out" && ok "--json: a direction mark comes out as its escape" || bad "--json, a direction mark: exit $rc $(cat "$T/out" "$T/err")"
fresh

# --- 3. a rework ticket names the recipe of the item it reworks ------------------------------------------------------------------
printf '# 12: Rework\n\nSource: owner-check fail 2026-01-02 of demo 11, item 2\n\n## Acceptance\n\n- [ ] %s\n  - check: ../checks/11-2.json\n' "$METER" >"$D/issues/12-rework.md"
printf '# 13: Rework of the rework\n\nSource: owner-check fail 2026-01-03 of demo 12, item 1\n\n## Acceptance\n\n- [ ] %s\n  - check: ../checks/11-2.json\n' "$METER" >"$D/issues/13-again.md"
run "$R" demo
[ "$rc" -eq 0 ] && ok "a rework ticket, and the rework of it, name the recipe of the item that failed: exit 0" || bad "rework: exit $rc $(cat "$T/out" "$T/err")"
sed 's/^Source: .*/Source: owner-check fail 2026-01-04 of demo 13, item 1/' "$D/issues/12-rework.md" >"$T/m" && cp "$T/m" "$D/issues/12-rework.md"
run "$R" demo
[ "$rc" -eq 1 ] && [ "$(grep -c 'is the recipe of another item' "$T/out")" -eq 2 ] && ok "two tickets that rework each other: the check ends, and neither has a right to the recipe" || bad "a circle: exit $rc $(cat "$T/out" "$T/err")"
sed 's/^Source: .*/Source: spec.md/' "$D/issues/13-again.md" >"$D/issues/12-rework.md"; rm -f "$D/issues/13-again.md"
finds "the same line in a ticket that reworks nothing" "demo/issues/12-rework.md:8: link: 11-2.json is the recipe of another item: this one is 12-1.json"

# --- 4. exit 2: it could not check -------------------------------------------------------------------------------------------------
cannot() { # cannot <what> <text of stderr> <args…>
    local what="$1" text="$2"; shift 2
    run "$R" "$@"
    [ "$rc" -eq 2 ] && [ ! -s "$T/out" ] && grep -qF -- "$text" "$T/err" && ok "exit 2: $what" || bad "$what: exit $rc $(cat "$T/out" "$T/err")"
}
cannot "an unknown option" "unknown option --all" --all
cannot "two epics" "one epic at most" demo other
cannot "an epic that is not there" "no epic nothing in" nothing
cannot "a tickets root that is not there" "no tickets root at" --root "$T/nowhere"
cannot "an option without its value" "--root needs a value" --root --json
cannot "a base that is no commit" "no base: nothing is not a commit here" --changed --base nothing
printf '{"schema":' >"$T/broken.json"; cp "$CLAUDE_PROFILES_DIR/full/profile.json" "$T/keep.json"; cp "$T/broken.json" "$CLAUDE_PROFILES_DIR/full/profile.json"
cannot "a profile that does not read" "profile not read" demo
cp "$T/keep.json" "$CLAUDE_PROFILES_DIR/full/profile.json"

# --- 5. --changed: the recipes the branch touches ------------------------------------------------------------------------------------
# An old recipe is broken on main: only a branch that touches what it stands on hears of it.
recipe 11-8.json aaaaaaaaaaaaaaaa '"cannot":"account","why":"Needs a test repository","written_for":"3f2a1b9c"'
git -C "$R" commit -q -a -m "an old recipe breaks"
changed() { # changed <what> <recipes checked> [<findings>]: what the working tree holds now, as the change of a branch
    local what="$1" want="$2" found="${3:-0}"
    run "$R" --changed --json
    if [ "$(node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(`${r.checked} ${r.findings.length}`)' "$T/out")" = "$want $found" ] \
        && [ "$rc" -eq $((found > 0)) ]; then ok "--changed: $what"; else bad "--changed: $what: exit $rc $(cat "$T/out" "$T/err")"; fi
    fresh
}
changed "nothing touched, the old finding is not told" 0
printf '\n' >>"$C/11-7.json"; changed "a recipe" 1
printf '\n' >>"$C/data/half-full/project/a.txt"; changed "a file of its data" 1
printf 'x' >>"$D/evidence/x-dark.png"; changed "a picture" 1
rm -f "$D/evidence/x-dark.png"; changed "a picture that is deleted" 1 1
printf '# The spec\n\n## Level\n' >"$D/spec.md"; changed "a heading of the spec that is renamed" 1 1
printf '\n' >>"$R/decisions/0007-text.md"; changed "a decision record" 1
printf '\n' >>"$D/issues/11-meter.md"; changed "the ticket that names them all" 7 1
cp "$C/11-8.json" "$C/12-1.json"; changed "a new file, not in git yet: that, and no such ticket" 1 2
rm -f "$C/11-7.json"; changed "a recipe that is deleted: its line is left" 0 1
git -C "$R" checkout -q -b branch; printf '\n' >>"$C/11-7.json"; git -C "$R" commit -q -a -m change; changed "a commit of the branch, by the base of the profile" 1
git -C "$R" checkout -q -f branch; run "$R" --changed --base branch
[ "$rc" -eq 0 ] && [ "$(cat "$T/out")" = "check-recipe: ok (0 recipes)" ] && ok "--base names another base" || bad "--base: exit $rc $(cat "$T/out" "$T/err")"
# GitHub Actions checks out a merge commit: there the base is its first parent, not what the profile names.
printf '\n' >>"$C/11-6.json"; git -C "$R" commit -q -a -m "a second change"
export GITHUB_ACTIONS=true; run "$R" --changed --json; unset GITHUB_ACTIONS
[ "$rc" -eq 0 ] && grep -q '^{"checked":1,' "$T/out" && ok "--changed in GitHub Actions: the base is HEAD^1" || bad "GitHub Actions: exit $rc $(cat "$T/out" "$T/err")"
fresh
run "$R" demo --json
want='{"checked":7,"findings":[{"file":"demo/checks/11-8.json","line":null,"kind":"hash","field":"item","text":"the words of item 8 of ticket '"$N11"' have changed since: look whether the recipe still fits, its hash is '"$(hash_of "(by hand) A real pull request.")"' now"}]}'
[ "$rc" -eq 1 ] && [ "$(cat "$T/out")" = "$want" ] && ok "--json: the same findings, exit 1" || bad "--json: exit $rc $(cat "$T/out" "$T/err")"

# --- 6. `ticket evidence` writes after the check line, to the same item --------------------------------------------------------------
(cd "$R" && node "$BIN/ticket" evidence demo 11 2 owner-check pass --ref '2026-01-02: yes' --platform mac --copy stable --sha abcdef1) >"$T/out" 2>"$T/err"; rc=$?
want="  - check: ../checks/11-2.json
  - evidence: owner-check pass · 2026-01-02: yes · mac stable · abcdef1"
[ "$rc" -eq 0 ] && [ "$(sed -n '10,11p' "$D/issues/11-meter.md")" = "$want" ] && ok "ticket evidence: the line goes after the check line" || bad "ticket evidence: exit $rc $(cat "$T/err")"
(cd "$R" && node "$BIN/ticket" evidence demo 11) >"$T/out" 2>"$T/err"
grep -qF "2. verified — $METER" "$T/out" && ok "ticket evidence: the item is verified, its text is as it was" || { bad "the matrix after the write"; cat "$T/out"; }
fresh

# --- 7. Silent mode: the recipes are in the Workflow folder, nothing in the repository ---------------------------------------------------
git init -q -b main "$T/sil" && git -C "$T/sil" commit -q --allow-empty -m init
# The Workflow folder may be a git work tree of its own: it is no branch of the project all the same.
W="$T/sil-wf"; C="$W/.scratch/demo/checks"; mkdir -p "$W/.scratch/demo/issues" "$C" "$W/docs/adr"; git init -q -b main "$W"
printf '# A decision\n\n## Decided\n' >"$W/docs/adr/0007-text.md"
printf '# 01: One\n\n## Done when\n\n- [ ] (manual) One.\n  - check: ../checks/01-1.json\n' >"$W/.scratch/demo/issues/01-one.md"
recipe 01-1.json "$(hash_of "(manual) One.")" "$(text '{"from":"adr","adr":7,"section":"## Decided"}')"
git -C "$W" add -A
run "$T/sil"
[ "$rc" -eq 0 ] && [ "$(cat "$T/out")" = "check-recipe: ok (1 recipes)" ] && ok "Silent mode: the recipes and the decision records of the Workflow folder" || bad "Silent mode: exit $rc $(cat "$T/out" "$T/err")"
printf '# A decision\n' >"$W/docs/adr/0007-text.md"
run "$T/sil" --changed
[ "$rc" -eq 1 ] && grep -qF "demo/checks/01-1.json: section: open.section: there is no such heading" "$T/out" && grep -qF "every recipe is checked" "$T/err" \
    && ok "Silent mode with --changed: no branch, so every recipe is checked, and stderr says so" || bad "Silent --changed: exit $rc $(cat "$T/out" "$T/err")"
mkdir -p "$T/plain" && cp -R "$W/.scratch" "$T/plain/.scratch"
run "$T" --root "$T/plain/.scratch" --changed
[ "$rc" -eq 1 ] && grep -qF "demo/checks/01-1.json: missing: open.adr: there is no decision record 7" "$T/out" && grep -qF "every recipe is checked" "$T/err" \
    && ok "a tickets root outside git with --changed: every recipe is checked" || bad "outside git: exit $rc $(cat "$T/out" "$T/err")"
# A picture there: a Workflow folder that is a repository is asked for it, one that is none is not, nor the repository above it.
picture_there() { # picture_there <what> <exit code>
    run "$T/sil"
    [ "$rc" -eq "$2" ] && [ "$(grep -c 'not-in-git: open.files\[0\].path' "$T/out")" -eq "$2" ] && [ ! -s "$T/err" ] && ok "Silent mode: $1" || bad "Silent mode: $1: exit $rc $(cat "$T/out" "$T/err")"
}
mkdir -p "$W/.scratch/demo/evidence"; printf 'PNG' >"$W/.scratch/demo/evidence/x.png"
recipe 01-1.json "$(hash_of "(manual) One.")" "\"place\":\"pictures\",\"open\":{\"files\":[{\"path\":\"../evidence/x.png\",\"theme\":\"light\"}]},\"not_real\":\"A picture\",$LOOK"
picture_there "a picture that is not in the repository of the Workflow folder" 1
git -C "$W" add -A; picture_there "a picture that is in it" 0
rm -rf "$W/.git"; picture_there "a Workflow folder that is no repository: git is not asked" 0
git init -q -b main "$T"; picture_there "a Workflow folder inside another repository: that one is not asked" 0
rm -rf "$T/.git"
[ -z "$(git -C "$T/sil" status --porcelain)" ] && ok "Silent mode: nothing in the repository" || bad "Silent mode: $(git -C "$T/sil" status --porcelain)"

home_after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real home is not touched" || { bad "the real home changed"; real_home_diff "$home_before" "$home_after"; }
echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
