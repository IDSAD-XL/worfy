# The common part of the tests of `harness/bin/profile-set --move` beyond the plain move (profile-set-move.test.sh has
# that), sourced by profile-set-move-{recover,copies,person,system-files,refuse}.test.sh after `set -u` and HERE: a Full mode project
# with its Harness home, the checks, a killed move and what the next one does. Not a test of its own (no .test.sh).
#
# Everything runs in a temporary HOME and HARNESS_HOME; gh is always a node stand-in ($PROFILE_SET_GH) that
# prints an empty list, with no credential. The real ~/.claude and ~/.claude/worfy-harness are compared
# before and after (real-home.sh).
HARNESS="$(cd "$HERE/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
SET="$BIN/profile-set"
PROFILE="$BIN/profile"
pass=0
fail=0
. "$HERE/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME")"

ok() {
    pass=$((pass + 1))
    echo "ok   $1"
}
# bad <name> [<more>]: a failed check; <more> is what this check knows beyond the two parts every FAIL line has.
bad() {
    fail=$((fail + 1))
    # On the FAIL line itself: a runner of these tests prints only the FAIL lines and the last 20 lines.
    local status="" said=""
    [ -n "${R:-}" ] && [ -d "$R" ] && status="$(git -C "$R" status --porcelain --untracked-files=all 2>&1 | head -5 | tr '\n' ' ')"
    [ -s "${T:-}/err" ] && said="$(head -c 300 "$T/err" | tr '\n' ' ')"
    echo "FAIL $1${2:+ [$2]} [status: ${status}] [stderr: ${said}]"
    return 0
}
check() {
    local name="$1"
    shift
    if "$@"; then ok "$name"; else bad "$name"; fi
}

T="$(mktemp -d)"
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
H="$T/home"
HH="$T/hh"
R="$T/r/demo"
mkdir -p "$H" "$HH/gate" "$HH/projects/demo" "$R" "$T/ghcfg"

g() { git -c user.name=t -c user.email=t@t -c init.defaultBranch=main "$@"; }

# A Full mode project: tickets, a spec template outside tickets.root, the state file, ADRs with a picture.
g -C "$R" init -q
mkdir -p "$R/.scratch/epic-a/issues" "$R/plans/epic-a" "$R/docs/adr" "$R/docs/product" "$R/src"
printf '# 01 — one\n\nStatus: open\n' >"$R/.scratch/epic-a/issues/01-one.md"
printf '# spec\n' >"$R/plans/epic-a/spec.md"
printf '# state\nline two\n' >"$R/HANDOFF.md"
printf '# 0001 — a decision\n' >"$R/docs/adr/0001-a.md"
printf 'not really a png\n' >"$R/docs/adr/d.png"
# The Product Session folder: docs/product in the repository, product in the Workflow folder.
printf '# map\n' >"$R/docs/product/map.md"
# A file whose bytes on disk are not what git stores (eol=crlf: CRLF on disk, LF in the blob), and a symlink: a copy
# of each holds the bytes of the original, which git's view of the copy (hash-object) does not match.
printf 'docs/adr/crlf.md text eol=crlf\n' >"$R/.gitattributes"
printf '# crlf\r\nline two\r\n' >"$R/docs/adr/crlf.md"
ln -s 0001-a.md "$R/docs/adr/link.md"
printf 'code\n' >"$R/src/a.txt"
g -C "$R" add -A
g -C "$R" commit -q -m init
g -C "$R" config user.name t
g -C "$R" config user.email t@t

cat >"$HH/gate/config.json" <<EOF
{"repos":[{"key":"demo","match":"$R","profile":"demo"}]}
EOF
cat >"$HH/projects/demo/profile.json" <<'EOF'
{
  "schema": 2,
  "name": "demo",
  "mode": "full",
  "tickets": { "root": ".scratch", "path": ".scratch/<epic>/issues/NN-*.md", "spec": "plans/<epic>/spec.md", "branch": "<epic>/<NN>" },
  "workflow": { "folder": null },
  "docs": { "adr_dir": "docs/adr", "handoff": { "path": "HANDOFF.md" } }
}
EOF
printf '/*\n!/.gitignore\n!/projects/\n/projects/*/workflow/\n!/gate/\n/gate/*\n!/gate/config.json\n' >"$HH/.gitignore"
g -C "$HH" init -q
g -C "$HH" add -A
g -C "$HH" commit -q -m init
PJ="$HH/projects/demo/profile.json"
WF="$HH/projects/demo/workflow"
MARKER="$HH/projects/demo/.move-in-progress.json"

GH="$T/gh-stand-in.mjs"
# It refuses to answer under a GIT_DIR: gh runs git, and an inherited GIT_DIR points it at another repository.
# With GH_SLEEP_MS it answers that much later, as a slow network would.
printf 'if (process.env.GIT_DIR) { process.stderr.write("GIT_DIR is set\\n"); process.exit(1) }\nif (process.env.GH_SLEEP_MS) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.GH_SLEEP_MS))\nprocess.stdout.write("[]")\n' >"$GH"
run() {
    env -u CLAUDE_GATE_CONFIG -u CLAUDE_PROFILES_DIR -u EVAL_HARNESS_HOME -u GITHUB_TOKEN -u GH_ENTERPRISE_TOKEN -u GITHUB_ENTERPRISE_TOKEN \
        HOME="$H" USERPROFILE="$H" HARNESS_HOME="$HH" PROFILE_SET_GH="$GH" GH_TOKEN=invalid GH_CONFIG_DIR="$T/ghcfg" "$@"
}
json_get() { node -e 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"))[process.argv[1]]; process.stdout.write(v===undefined?"undefined":v===null?"null":typeof v==="string"?v:JSON.stringify(v))' "$1"; }
# The fingerprint is of two fields of the profile: read once for each text of the file, not before every move.
fp() {
    local known="$T/fp-$(cksum <"$PJ" | tr -d ' ')"
    [ -s "$known" ] || run "$SET" -C "$R" --field mode --field workflow.folder --read | json_get fingerprint >"$known"
    cat "$known"
}
clean() { for d; do [ -z "$(git -C "$d" status --porcelain --untracked-files=all)" ] || return 1; done; }
present() { for f; do [ -e "$f" ] || return 1; done; }
absent() { for f; do [ ! -e "$f" ] || return 1; done; }
count() { git -C "$1" rev-list --count HEAD; }
# mode_is <name> <full|silent> [command…]: bin/profile answers that mode, and the command, when given, succeeds.
# The FAIL line says what bin/profile answered, its exit code (128+N: ended by the signal N, of which bash says
# nothing in a command substitution) and its stderr; [stderr: …] there is of the command before.
mode_is() {
    local name="$1" want="$2" got code rest=0 more
    shift 2
    got="$(run "$PROFILE" -C "$R" --field mode 2>"$T/mode-err")"
    code=$?
    if [ $# -gt 0 ]; then "$@" || rest=$?; fi
    if [ "$got" = "$want" ] && [ "$rest" -eq 0 ]; then
        ok "$name"
        return 0
    fi
    more="profile answered '$(printf '%s' "$got" | head -c 100 | tr '\n' ' ')', exit $code, stderr '$(head -c 300 "$T/mode-err" | tr '\n' ' ')'"
    [ $# -gt 0 ] && more="$more; $1: exit $rest"
    bad "$name" "$more"
}
# back_to_full <label>: the project moved back to Full mode, so the next case starts as the first did.
back_to_full() {
    run "$SET" -C "$R" --expect "$(fp)" --move full >/dev/null 2>"$T/err"
    mode_is "$1: moved back to Full mode" full
}
# workflow_folder_there: the Workflow folder stands there with a history and no files, as a move back leaves it. Without it
# the first move makes the folder.
workflow_folder_there() {
    mkdir -p "$WF"
    g -C "$WF" init -q
    g -C "$WF" commit -q --allow-empty -m init
}

# --- a move killed at a step, and what the next one does ----------------------------------------------------------
# kill_at <step> [args…]: a move to Silent mode killed at that step.
kill_at() {
    local at="$1"
    shift
    PROFILE_SET_MOVE_KILL_AT="$at" run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >/dev/null 2>"$T/err"
    check "killed at $at for the next case: exit 137" [ $? -eq 137 ]
}
# refused <label> <text the reason names> [args…]: the next move refuses, the marker stays, still Full mode.
refused() {
    local label="$1" text="$2"
    shift 2
    run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >"$T/out" 2>"$T/err"
    check "$label: the next move exits 1" [ $? -eq 1 ]
    check "$label: the reason names it" grep -qF "$text" "$T/err"
    check "$label: what is left is on stdout" [ "$(json_get leftover <"$T/out")" != undefined ]
    check "$label: the marker kept" present "$MARKER"
    mode_is "$label: still Full mode" full
}

# back_then_refused <label> <text the reason names> [args…]: the next move puts the killed one back, says so, and then
# refuses for the person's change; the marker is gone, still Full mode. CAME: what it says of the files instead of "back".
back_then_refused() {
    local label="$1" text="$2"
    shift 2
    run "$SET" -C "$R" --expect "$(fp)" --move silent "$@" >"$T/out" 2>"$T/err"
    check "$label: the next move exits 1" [ $? -eq 1 ]
    # On Windows the message has the path with "\", and $R has it with "/".
    tr '\\' '/' <"$T/err" >"$T/err-slashes"
    check "$label: says what became of the files" grep -qF "was rolled back first: ${CAME:-its files are back in $R}" "$T/err-slashes"
    check "$label: the reason names it" grep -qF "$text" "$T/err"
    check "$label: the files back" present "$R/HANDOFF.md" "$R/.scratch/epic-a/issues/01-one.md" "$R/docs/adr/0001-a.md"
    check "$label: the marker gone" absent "$MARKER"
    mode_is "$label: still Full mode" full
}
# move_then_back <label>: with that change taken away the move goes on; then back to Full mode.
move_then_back() {
    run "$SET" -C "$R" --expect "$(fp)" --move silent >/dev/null 2>"$T/err"
    check "$1: the next move moves" [ $? -eq 0 ]
    back_to_full "$1"
}
# recover_then_back <label>: the next move rolls the killed one back and moves; then back to Full mode.
recover_then_back() {
    out="$(run "$SET" -C "$R" --expect "$(fp)" --move silent 2>"$T/err")"
    check "$1: the next move rolls back and moves" [ "$(json_get moved <<<"$out" | json_get recovered)" = rolled-back ]
    back_to_full "$1"
}

# finish: the last check, the count and the exit code of the test file.
finish() {
    home_after="$(real_home_snapshot "$REAL_HOME")"
    check "the real ~/.claude and ~/.claude/worfy-harness are unchanged" [ "$home_before" = "$home_after" ]
    [ "$home_before" = "$home_after" ] || real_home_diff "$home_before" "$home_after"
    echo "passed: $pass, failed: $fail"
    [ "$fail" -eq 0 ]
}
