#!/usr/bin/env bash
# Tests of harness/bin/profile-set: it writes only workflow.pipeline of one project's
# profile, checks the value with the rules bin/profile reads it by (lib/pipeline.cjs), writes only
# while the file still has the Pipeline the caller read (compare-and-write by fingerprint), resets
# the field, and commits the change in the git repository of the Harness home; a commit that fails
# leaves the write in place with a warning. Run: bash harness/bin/tests/profile-set.test.sh; exit
# code 0 — everything passed.
#
# Everything runs in a temporary HOME and HARNESS_HOME: the real ~/.claude and
# ~/.claude/worfy-harness are compared before and after (real-home.sh).
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
SET="$BIN/profile-set"
PROFILE="$BIN/profile"
pass=0
fail=0
. "$(dirname "$0")/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME")"

ok() {
    pass=$((pass + 1))
    echo "ok   $1"
}
bad() {
    fail=$((fail + 1))
    echo "FAIL $1"
}
# check <name> <command…>: passes when the command exits 0.
check() {
    local name="$1"
    shift
    if "$@"; then ok "$name"; else bad "$name"; fi
}
# Six cases put a shell-script `git` stub first on PATH: one refuses commit, and five (the stale
# lock two waiters see, three of them alone and two with a third writer) hold their commit until the
# test lets it go. profile-set starts git by name
# without a shell, and node on Windows starts only a .com or .exe that way, so it skips the stub and
# runs the real git there. Those cases are skipped on Windows, one line per kind. Off Windows every case runs: a skip that fired there would leave cases out while the
# file stays green.
. "$(dirname "$0")/gh-stand-in.sh"
RUN_GIT_STUB=true
if on_windows; then
    RUN_GIT_STUB=false
    echo "skip the failed-commit case: node on Windows starts no shell stub for git, so the real git commits"
    echo "skip the three stale-lock two-waiters cases: node on Windows starts no shell stub for git, so the commit is not held"
    echo "skip the two stale-lock third-writer cases: node on Windows starts no shell stub for git, so the commit is not held"
fi
# The guard of the above: off Windows (by uname, not by on_windows) the git-stub cases are on.
case "$(uname -s)" in
    MINGW* | MSYS* | CYGWIN*) ;;
    *) check "off Windows the git-stub cases are not skipped" "$RUN_GIT_STUB" ;;
esac

T="$(mktemp -d)"
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
H="$T/home"
HH="$T/hh"
mkdir -p "$H" "$HH/gate" "$HH/projects/demo" "$T/r/demo" "$T/r/plain" "$T/stub"
git -C "$T/r/demo" init -q -b main
git -C "$T/r/plain" init -q -b main
cat >"$HH/gate/config.json" <<EOF
{"repos":[{"key":"demo","match":"$T/r/demo","profile":"demo"}]}
EOF
# A profile with fields around the one written: they must come out as they went in.
cat >"$HH/projects/demo/profile.json" <<'EOF'
{
  "schema": 2,
  "name": "demo",
  "mode": "full",
  "commands": { "test": "make test" },
  "workflow": { "ci": "pr", "merge_gate": "each" },
  "review": { "lenses": ["correctness"] }
}
EOF
printf '# demo rules\n' >"$HH/projects/demo/rules.md"
printf '/*\n!/.gitignore\n!/projects/\n!/gate/\n/gate/*\n!/gate/config.json\n' >"$HH/.gitignore"
git -C "$HH" init -q -b main
git -C "$HH" add -A
git -C "$HH" -c user.name=t -c user.email=t@t commit -q -m init
PJ="$HH/projects/demo/profile.json"

# The scripts with the temporary homes, and nothing of the caller's registry or profiles.
run() { env -u CLAUDE_GATE_CONFIG -u CLAUDE_PROFILES_DIR -u EVAL_HARNESS_HOME HOME="$H" USERPROFILE="$H" HARNESS_HOME="${RUN_HH:-$HH}" "$@"; }
commits() { git -C "$HH" rev-list --count HEAD; }
others() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); if (p.workflow) delete p.workflow.pipeline; process.stdout.write(JSON.stringify(p))' "$1"; }
field() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const v=p.workflow&&p.workflow.pipeline; process.stdout.write(v===undefined?"absent":JSON.stringify(v))' "$1"; }
json_get() { node -e 'const v=JSON.parse(require("fs").readFileSync(0,"utf8"))[process.argv[1]]; process.stdout.write(v===null?"null":typeof v==="string"?v:JSON.stringify(v))' "$1"; }

GOOD='[{"kind":"queued"},{"kind":"implementing","stuck_after":"3h"},{"kind":"check","name":"windows","label":"Windows"},{"kind":"gate-merge"},{"kind":"done"}]'
OTHER='[{"kind":"queued"},{"kind":"implementing"},{"kind":"done"}]'
DEFAULT='[{"kind":"queued"},{"kind":"implementing"},{"kind":"ci"},{"kind":"agent-review"},{"kind":"gate-merge"},{"kind":"closing"},{"kind":"done"}]'

# --- usage ----------------------------------------------------------------------------------------
run "$SET" -C "$T/r/demo" >/dev/null 2>&1
check "no mode -> exit 2" [ $? -eq 2 ]
run "$SET" -C "$T/r/demo" --set "$GOOD" >/dev/null 2>&1
check "--set without --expect -> exit 2" [ $? -eq 2 ]
run "$SET" -C "$T/r/demo" --reset >/dev/null 2>&1
check "--reset without --expect -> exit 2" [ $? -eq 2 ]
run "$SET" -C "$T/r/plain" --read >/dev/null 2>&1
check "a folder of no registered project -> exit 3" [ $? -eq 3 ]

# --- read -----------------------------------------------------------------------------------------
out="$(run "$SET" -C "$T/r/demo" --read)"
rc=$?
check "--read without the field: exit 0" [ "$rc" -eq 0 ]
check "--read without the field: pipeline null" [ "$(json_get pipeline <<<"$out")" = null ]
check "--read without the field: fingerprint null" [ "$(json_get fingerprint <<<"$out")" = null ]
check "--read without the field: resolved is the default Pipeline" [ "$(json_get resolved <<<"$out")" = "$DEFAULT" ]

# --- a valid Pipeline is written and committed -----------------------------------------------------
before_others="$(others "$PJ")"
before_commits="$(commits)"
out="$(run "$SET" -C "$T/r/demo" --expect null --set "$GOOD" 2>"$T/err")"
rc=$?
check "valid Pipeline: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "valid Pipeline: written as given" [ "$(field "$PJ")" = "$GOOD" ]
check "valid Pipeline: the other fields of profile.json are as they were" [ "$(others "$PJ")" = "$before_others" ]
check "valid Pipeline: one commit more in the Harness home" [ "$(commits)" -eq $((before_commits + 1)) ]
check "valid Pipeline: profile.json is committed (nothing left in git status)" [ -z "$(git -C "$HH" status --porcelain -- projects/demo/profile.json)" ]
check "valid Pipeline: the commit holds profile.json only" [ "$(git -C "$HH" show --name-only --format= HEAD)" = "projects/demo/profile.json" ]
check "valid Pipeline: no warning" [ ! -s "$T/err" ]
fp="$(json_get fingerprint <<<"$out")"
check "valid Pipeline: the answer gives the new fingerprint" [ "${fp#sha256:}" != "$fp" ]
read_fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
check "valid Pipeline: --read gives the same fingerprint" [ "$read_fp" = "$fp" ]
resolved="$(run "$PROFILE" -C "$T/r/demo" --field _resolved.pipeline | node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8"))))')"
check "valid Pipeline: bin/profile reads it as _resolved.pipeline" [ "$resolved" = "$GOOD" ]

# --- a profile another process reads (Windows: rename answers EPERM for that moment) -----------------
. "$(dirname "$0")/busy-rename.sh"
cp "$PJ" "$T/pj-idle"
busy_rename 5 demo/profile.json "$T/busy.log" run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" >"$T/out" 2>"$T/err"
check "a busy profile: exit 0" [ $? -eq 0 ]
check "a busy profile: written" [ "$(field "$PJ")" = "$OTHER" ]
check "a busy profile: five renames refused, the sixth writes" [ "$(busy_tries "$T/busy.log")" -eq 6 ]
run "$SET" -C "$T/r/demo" --expect "$(json_get fingerprint <"$T/out")" --set "$GOOD" >/dev/null 2>"$T/err"
check "a busy profile: the Pipeline is back" cmp -s "$PJ" "$T/pj-idle"

# --- a profile saved with a byte order mark, as Notepad does ------------------------------------------
{ printf '\357\273\277'; cat "$T/pj-idle"; } >"$PJ"
run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" >"$T/out" 2>"$T/err"
check "a profile with a byte order mark: exit 0" [ $? -eq 0 ]
check "a profile with a byte order mark: written, without the mark" [ "$(field "$PJ")" = "$OTHER" ]
run "$SET" -C "$T/r/demo" --expect "$(json_get fingerprint <"$T/out")" --set "$GOOD" >/dev/null 2>"$T/err"
check "a profile with a byte order mark: the Pipeline is back" cmp -s "$PJ" "$T/pj-idle"
cp "$T/pj-idle" "$PJ"

# --- an invalid Pipeline is not written --------------------------------------------------------------
cp "$PJ" "$T/pj-before"
before_commits="$(commits)"
for bad_pl in \
    '[{"kind":"queued"},{"kind":"ci","stuck_after":"0h"},{"kind":"done"}]|workflow.pipeline[1].stuck_after' \
    '[{"kind":"queued"},{"kind":"check"},{"kind":"done"}]|workflow.pipeline[1]: check needs a name' \
    '[{"kind":"queued"},{"kind":"ci","label":"  "},{"kind":"done"}]|workflow.pipeline[1].label' \
    '[{"kind":"ci"},{"kind":"done"}]|the first Stage is queued' \
    'not json|is not JSON'; do
    pl="${bad_pl%|*}"
    reason="${bad_pl##*|}"
    run "$SET" -C "$T/r/demo" --expect "$fp" --set "$pl" >/dev/null 2>"$T/err"
    rc=$?
    check "invalid ($reason): exit 1" [ "$rc" -eq 1 ]
    check "invalid ($reason): the reason in stderr" grep -qF -- "$reason" "$T/err"
    check "invalid ($reason): profile.json as it was" cmp -s "$PJ" "$T/pj-before"
done
check "invalid Pipelines: no commit" [ "$(commits)" -eq "$before_commits" ]

# --- compare-and-write --------------------------------------------------------------------------------
run "$SET" -C "$T/r/demo" --expect "sha256:0000" --set "$OTHER" >"$T/out" 2>"$T/err"
rc=$?
check "another fingerprint: exit 5" [ "$rc" -eq 5 ]
check "another fingerprint: profile.json as it was" cmp -s "$PJ" "$T/pj-before"
check "another fingerprint: the answer names the current fingerprint" [ "$(json_get fingerprint <"$T/out")" = "$fp" ]
run "$SET" -C "$T/r/demo" --expect null --set "$OTHER" >/dev/null 2>&1
check "fingerprint null while the field is set: exit 5" [ $? -eq 5 ]
run "$SET" -C "$T/r/demo" --expect "sha256:0000" --reset >/dev/null 2>&1
check "reset with another fingerprint: exit 5" [ $? -eq 5 ]
check "after the refusals: profile.json as it was" cmp -s "$PJ" "$T/pj-before"
check "after the refusals: no commit" [ "$(commits)" -eq "$before_commits" ]

# --- reset, by a git that knows an email and no name -------------------------------------------------------
printf '[user]\n\temail = person@example.invalid\n\tuseConfigOnly = true\n' >"$H/.gitconfig"
out="$(run env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL "$SET" -C "$T/r/demo" --expect "$fp" --reset 2>"$T/err")"
rc=$?
check "reset: exit 0" [ "$rc" -eq 0 ]
check "reset: the field is gone" [ "$(field "$PJ")" = absent ]
check "reset: the other fields are as they were" [ "$(others "$PJ")" = "$before_others" ]
check "reset: committed" [ "$(commits)" -eq $((before_commits + 1)) ]
check "reset: the commit has the person's email and a stand-in for the name" [ "$(git -C "$HH" log -1 --format='%an <%ae>')" = "Harness <person@example.invalid>" ]
rm -f "$H/.gitconfig"
check "reset: the answer gives fingerprint null" [ "$(json_get fingerprint <<<"$out")" = null ]
resolved="$(run "$PROFILE" -C "$T/r/demo" --json | node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(0,"utf8"))._resolved.pipeline))')"
check "reset: bin/profile --json gives the default _resolved.pipeline" [ "$resolved" = "$DEFAULT" ]

# --- the commit fails: the write stays, with a warning ---------------------------------------------------
REAL_GIT="$(command -v git)"
if $RUN_GIT_STUB; then
    cat >"$T/stub/git" <<EOF
#!/usr/bin/env bash
for a in "\$@"; do [ "\$a" = commit ] && { echo "stub git: commit refused" >&2; exit 1; }; done
exec "$REAL_GIT" "\$@"
EOF
    chmod +x "$T/stub/git"
    before_commits="$(commits)"
    out="$(PATH="$T/stub:$PATH" run "$SET" -C "$T/r/demo" --expect null --set "$OTHER" 2>"$T/err")"
    rc=$?
    check "failed commit: exit 0" [ "$rc" -eq 0 ]
    check "failed commit: written" [ "$(field "$PJ")" = "$OTHER" ]
    check "failed commit: no commit" [ "$(commits)" -eq "$before_commits" ]
    check "failed commit: a warning line in stderr" grep -q "^profile-set: warning: .*commit refused" "$T/err"
    check "failed commit: the warning in the answer" [ "$(json_get warning <<<"$out")" != null ]
    # What the failed commit staged is not left in the index.
    check "failed commit: nothing staged" [ -z "$(git -C "$HH" diff --cached --name-only)" ]
else
    # The cases below start from this value in the file.
    run "$SET" -C "$T/r/demo" --expect null --set "$OTHER" >/dev/null 2>"$T/err"
    check "Windows, in place of the failed-commit case: written" [ "$(field "$PJ")" = "$OTHER" ]
fi

# --- no git repository in the Harness home -----------------------------------------------------------------
HH2="$T/hh2"
mkdir -p "$HH2/gate" "$HH2/projects/demo"
cat >"$HH2/gate/config.json" <<EOF
{"repos":[{"key":"demo","match":"$T/r/demo","profile":"demo"}]}
EOF
printf '{"schema":2,"name":"demo","mode":"full"}\n' >"$HH2/projects/demo/profile.json"
out="$(RUN_HH="$HH2" run "$SET" -C "$T/r/demo" --expect null --set "$GOOD" 2>"$T/err")"
rc=$?
check "no git in the Harness home: exit 0" [ "$rc" -eq 0 ]
check "no git in the Harness home: written" [ "$(field "$HH2/projects/demo/profile.json")" = "$GOOD" ]
check "no git in the Harness home: a warning line in stderr" grep -q "^profile-set: warning: " "$T/err"
check "no git in the Harness home: no repository made" [ ! -e "$HH2/.git" ]

# --- the same value again: nothing written, nothing committed --------------------------------------------
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
cp "$PJ" "$T/pj-before"
before_commits="$(commits)"
out="$(run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" 2>"$T/err")"
rc=$?
check "same value: exit 0" [ "$rc" -eq 0 ]
check "same value: written false" [ "$(json_get written <<<"$out")" = false ]
check "same value: the fingerprint is the current one" [ "$(json_get fingerprint <<<"$out")" = "$fp" ]
check "same value: profile.json byte for byte as it was" cmp -s "$PJ" "$T/pj-before"
check "same value: no commit" [ "$(commits)" -eq "$before_commits" ]

# --- a staged file of someone else stays out of the commit ------------------------------------------------
git -C "$HH" add -A && git -C "$HH" -c user.name=t -c user.email=t@t commit -q -m sync
printf '# demo rules, edited\n' >"$HH/projects/demo/rules.md"
git -C "$HH" add projects/demo/rules.md
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
out="$(run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" 2>"$T/err")"
rc=$?
check "staged file of someone else: exit 0" [ "$rc" -eq 0 ]
check "staged file of someone else: the commit holds profile.json only" [ "$(git -C "$HH" show --name-only --format= HEAD)" = "projects/demo/profile.json" ]
check "staged file of someone else: still staged after the write" [ "$(git -C "$HH" diff --cached --name-only)" = "projects/demo/rules.md" ]
git -C "$HH" -c user.name=t -c user.email=t@t commit -q -m rules

# --- "pipeline": null reads as no field -------------------------------------------------------------------
node -e 'const f=process.argv[1],fs=require("fs"),p=JSON.parse(fs.readFileSync(f,"utf8")); p.workflow.pipeline=null; fs.writeFileSync(f,JSON.stringify(p,null,2)+"\n")' "$PJ"
out="$(run "$SET" -C "$T/r/demo" --read 2>"$T/err")"
rc=$?
check "pipeline null: --read exit 0" [ "$rc" -eq 0 ]
check "pipeline null: fingerprint null" [ "$(json_get fingerprint <<<"$out")" = null ]
check "pipeline null: resolved is the default Pipeline" [ "$(json_get resolved <<<"$out")" = "$DEFAULT" ]
out="$(run "$SET" -C "$T/r/demo" --expect null --set "$OTHER" 2>"$T/err")"
rc=$?
check "pipeline null: --expect null writes (exit 0)" [ "$rc" -eq 0 ]
check "pipeline null: --expect null writes the value" [ "$(field "$PJ")" = "$OTHER" ]

# --- the lock ---------------------------------------------------------------------------------------------
# wait_for <file>: up to 300 looks, 0.05 s apart, for the file to appear; 1 when it does not.
wait_for() {
    local i=0
    while [ ! -e "$1" ]; do
        i=$((i + 1))
        [ "$i" -gt 300 ] && return 1
        sleep 0.05
    done
}
LOCKDIR="$HH/projects/demo/.profile-set.lock"
check "lock: no lock folder left after the writes" [ ! -e "$LOCKDIR" ]
# A live lock of another writer: this one waits, gives up with exit 6 and writes nothing.
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
cp "$PJ" "$T/pj-before"
mkdir "$LOCKDIR"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >/dev/null 2>"$T/err"
rc=$?
check "held lock: exit 6" [ "$rc" -eq 6 ]
check "held lock: says another writer holds it" grep -q "another profile-set is writing" "$T/err"
check "held lock: profile.json as it was" cmp -s "$PJ" "$T/pj-before"
check "held lock: the other writer's lock is left alone" [ -d "$LOCKDIR" ]
# The lock is released while this writer waits: it goes on and writes. The writer stops where it first finds the
# live lock (`waiting`, PROFILE_SET_STALE_SYNC) until the lock is gone: by events. A `sleep 0.5` before the rmdir
# outlasted the writer's whole 10 s wait on a loaded Windows runner (CI run 40656474989), where each process starts
# seconds late.
s="$T/sync-release"
rm -rf "$s"
mkdir -p "$s"
touch "$s/hold-waiting"
PROFILE_SET_STALE_SYNC="$s" run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >/dev/null 2>"$T/err" &
writer=$!
wait_for "$s/waiting" || bad "lock released while waiting: the writer never said it waits"
rmdir "$LOCKDIR"
touch "$s/resume-waiting"
wait "$writer"
rc=$?
check "lock released while waiting: the writer waited for the lock" [ -e "$s/waiting" ]
check "lock released while waiting: exit 0" [ "$rc" -eq 0 ]
check "lock released while waiting: written" [ "$(field "$PJ")" = "$GOOD" ]
# A lock a killed writer left long ago is removed.
mkdir "$LOCKDIR" && touch -t 202001010000 "$LOCKDIR"
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" >/dev/null 2>"$T/err"
rc=$?
check "stale lock: exit 0" [ "$rc" -eq 0 ]
check "stale lock: written" [ "$(field "$PJ")" = "$OTHER" ]
check "stale lock: no lock folder left" [ ! -e "$LOCKDIR" ]
# A takeover claims the stale folder with a file made inside it. A fresh claim is another waiter
# taking the lock over right now: this writer leaves the folder alone and waits, here until exit 6.
mkdir "$LOCKDIR" && printf 'dead-writer' >"$LOCKDIR/owner" && printf 'other-waiter' >"$LOCKDIR/takeover-0"
touch -t 202001010000 "$LOCKDIR/owner" "$LOCKDIR"
cp "$PJ" "$T/pj-before"
claimed_before="$(ls -A "$LOCKDIR")"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >/dev/null 2>"$T/err"
rc=$?
check "stale lock claimed by another waiter: exit 6" [ "$rc" -eq 6 ]
check "stale lock claimed by another waiter: profile.json as it was" cmp -s "$PJ" "$T/pj-before"
check "stale lock claimed by another waiter: the folder and the claim are left alone" [ "$(cat "$LOCKDIR/takeover-0" 2>/dev/null)" = other-waiter ]
check "stale lock claimed by another waiter: no file added to the folder or taken from it" [ "$(ls -A "$LOCKDIR" 2>/dev/null)" = "$claimed_before" ]
# A claim as old as a stale lock is one a waiter killed during its takeover left: the next claim wins.
touch -t 202001010000 "$LOCKDIR/takeover-0"
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >/dev/null 2>"$T/err"
rc=$?
check "stale lock with a claim a killed waiter left: exit 0" [ "$rc" -eq 0 ]
check "stale lock with a claim a killed waiter left: written" [ "$(field "$PJ")" = "$GOOD" ]
check "stale lock with a claim a killed waiter left: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
rm -rf "$LOCKDIR"
# A takeover whose rename fails takes its claim back: the next writer takes the stale lock over
# instead of waiting for a claim nobody holds. The rename fails here because the profile's folder is
# read-only (the lock folder itself stays writable, so the claim is made); on Windows the same happens
# while a file in the lock is open. A stale lock without an owner file is judged by its folder's mtime,
# which making and removing the claim changes: the takeover puts it back, or the stale lock would look
# fresh for another LOCK_STALE_MS.
# failed_rename <name> <yes|no: the stale lock has an owner file> <the Pipeline to write>
failed_rename() {
    local name="$1" owner="$2" value="$3" rc expected
    mkdir "$LOCKDIR"
    [ "$owner" = yes ] && printf 'dead-writer' >"$LOCKDIR/owner" && touch -t 202001010000 "$LOCKDIR/owner"
    touch -t 202001010000 "$LOCKDIR"
    expected="$(ls -A "$LOCKDIR")"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    chmod a-w "$HH/projects/demo"
    PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$value" >/dev/null 2>"$T/err"
    rc=$?
    chmod u+w "$HH/projects/demo"
    check "$name: exit 6 while the folder is read-only" [ "$rc" -eq 6 ]
    check "$name: the stale lock is left with no claim in it" [ "$(ls -A "$LOCKDIR" 2>/dev/null)" = "$expected" ]
    PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$value" >/dev/null 2>"$T/err"
    rc=$?
    check "$name: the next writer takes the stale lock over (exit 0)" [ "$rc" -eq 0 ]
    check "$name: the next writer writes" [ "$(field "$PJ")" = "$value" ]
    check "$name: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
    rm -rf "$LOCKDIR"
}
chmod a-w "$HH/projects/demo"
if mkdir "$HH/projects/demo/probe" 2>/dev/null; then
    rmdir "$HH/projects/demo/probe"
    chmod u+w "$HH/projects/demo"
    echo "skip the two failed-rename cases: a read-only folder does not stop a rename here (Windows, or a root user)"
else
    chmod u+w "$HH/projects/demo"
    failed_rename "failed rename" yes "$OTHER"
    failed_rename "failed rename, a stale lock without an owner file" no "$GOOD"
fi
check "usage names exit 6" grep -q "6 another write held the lock" <(run "$SET" 2>&1)

# --- the lock of the Harness home, which bin/project-connect commits under --------------------------------
# project-connect reads HEAD and amends that commit under it: a commit of profile-set in between would be the one amended.
HOMELOCK="$HH/.project-connect.lock"
check "home lock: none left after the writes" [ ! -e "$HOMELOCK" ]
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
cp "$PJ" "$T/pj-before"
before_commits="$(commits)"
if [ "$(field "$PJ")" = "$GOOD" ]; then NEXT="$OTHER"; else NEXT="$GOOD"; fi
mkdir "$HOMELOCK"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$NEXT" >/dev/null 2>"$T/err"
rc=$?
check "held home lock: exit 6" [ "$rc" -eq 6 ]
check "held home lock: says another project-connect holds it" grep -q "another project-connect is writing the Harness home .* not written; try again" "$T/err"
check "held home lock: profile.json as it was" cmp -s "$PJ" "$T/pj-before"
check "held home lock: no commit" [ "$(commits)" -eq "$before_commits" ]
check "held home lock: the other writer's lock is left alone" [ -d "$HOMELOCK" ]
check "held home lock: the profile's own lock is given back" [ ! -e "$LOCKDIR" ]
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --read >/dev/null 2>"$T/err"
check "held home lock: --read waits for no lock" [ $? -eq 0 ]
cur="$(field "$PJ")"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$cur" >"$T/out" 2>"$T/err"
check "held home lock: a write that changes nothing waits for no lock" [ $? -eq 0 ]
# Both locks busy: one wait for the two, for worfy kills the script 15 s after its start. The writer finds the
# profile's lock, and gets it when its wait is over; for the lock of the Harness home nothing is left then.
mkdir "$LOCKDIR" "$T/two"
: >"$T/two/hold-waiting"
PROFILE_SET_STALE_SYNC="$T/two" PROFILE_SET_LOCK_WAIT_MS=3000 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$NEXT" >/dev/null 2>"$T/err" &
WRITER=$!
i=0
while [ ! -e "$T/two/waiting" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i + 1)); done
sleep 3
rmdir "$LOCKDIR"
start="$(node -p 'Date.now()')"
: >"$T/two/resume-waiting"
wait "$WRITER"
rc=$?
took=$(($(node -p 'Date.now()') - start))
check "both locks busy: exit 6 on the second" [ "$rc" -eq 6 ]
check "both locks busy: the second lock is named" grep -q "another project-connect" "$T/err"
check "both locks busy: no second whole wait (took $took ms)" [ "$took" -lt 3000 ]
# Without a repository in the Harness home there is no commit, so nothing to wait for.
mkdir "$HH2/.project-connect.lock"
fp2="$(RUN_HH="$HH2" run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
RUN_HH="$HH2" PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp2" --set "$OTHER" >/dev/null 2>"$T/err"
check "held home lock, no git there: exit 0" [ $? -eq 0 ]
rmdir "$HH2/.project-connect.lock"
# worfy kills project-connect when it quits: the lock of a process that is gone holds nobody up, however fresh it is.
node -e 'process.stdout.write(`${require("child_process").spawnSync(process.execPath, ["-e", ""]).pid}-left`)' >"$HOMELOCK/owner"
PROFILE_SET_LOCK_WAIT_MS=300 run "$SET" -C "$T/r/demo" --expect "$fp" --set "$NEXT" >/dev/null 2>"$T/err"
check "home lock of a killed project-connect: exit 0" [ $? -eq 0 ]
check "home lock of a killed project-connect: written and committed" [ "$(field "$PJ"):$(commits)" = "$NEXT:$((before_commits + 1))" ]
check "home lock of a killed project-connect: none left" [ ! -e "$HOMELOCK" ]
if $RUN_GIT_STUB; then
    # The commit itself is made under the lock.
    mkdir "$T/seen"
    cat >"$T/seen/git" <<EOF
#!/usr/bin/env bash
for a in "\$@"; do [ "\$a" = commit ] && { [ -s "$HOMELOCK/owner" ] && echo held >>"$T/commit-lock" || echo free >>"$T/commit-lock"; }; done
exec "$REAL_GIT" "\$@"
EOF
    chmod +x "$T/seen/git"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PATH="$T/seen:$PATH" run "$SET" -C "$T/r/demo" --expect "$fp" --reset >/dev/null 2>"$T/err"
    check "home lock: the commit is made under it" [ "$(cat "$T/commit-lock" 2>/dev/null)" = held ]
    # Something writes the profile after it was read: the git asked where the commit goes does it, just before the lock.
    mkdir "$T/writes"
    cat >"$T/writes/git" <<EOF
#!/usr/bin/env bash
case " \$* " in *" -C $HH rev-parse --show-toplevel "*) node -e 'const fs=require("fs"),f=process.argv[1],p=JSON.parse(fs.readFileSync(f,"utf8")); p.later=true; fs.writeFileSync(f,JSON.stringify(p,null,2)+"\\n")' "$PJ" ;; esac
exec "$REAL_GIT" "\$@"
EOF
    chmod +x "$T/writes/git"
    cp "$PJ" "$T/pj-before"
    before_commits="$(commits)"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PATH="$T/writes:$PATH" run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" >"$T/out" 2>"$T/err"
    check "the profile written before the lock: exit 5" [ $? -eq 5 ]
    check "the profile written before the lock: a conflict with the fingerprint now" [ "$(json_get conflict <"$T/out"):$(json_get fingerprint <"$T/out")" = "true:$fp" ]
    check "the profile written before the lock: what was written stays" grep -q '"later": true' "$PJ"
    check "the profile written before the lock: no commit" [ "$(commits)" -eq "$before_commits" ]
    cp "$T/pj-before" "$PJ"
fi
# The cases below start from this value in the file.
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >/dev/null 2>"$T/err"

# A stale lock two waiters see at once. Both judge it stale; one takes it over first and holds it
# through its commit; then the other tries its takeover. The spec: the second takeover leaves the
# first one's lock alone (its token is still in it while it commits), waits for it instead of writing
# beside it, and then gets exit 5, since both read the same Pipeline. Which writer goes first is set
# by events, not by pauses: each writer has a PROFILE_SET_STALE_SYNC folder where profile-set puts its
# token in `judged`, waits for `go` and creates `tried`; the stub git creates `in-commit` and waits
# for `release`. A machine under load only makes each step later, never changes the order.
# two_waiters <name> <first|second: which writer takes over first> <seconds the second one starts late>
two_waiters() {
    local name="$1" winner="$2" late="$3" s="$T/sync" s1 s2 sw sl vw v1 v2 pid1 pid2="" pidl rc1 rc2 rcw rcl owner_mid loser_waits
    # A signal that never comes: one named FAIL, both writers let go and waited for, no lock left behind.
    give_up() {
        bad "$name: $1 never came"
        touch "$s1/go" "$s2/go" "$s/release"
        wait "$pid1"
        [ -n "$pid2" ] && wait "$pid2"
        rm -rf "$LOCKDIR"
    }
    s1="$s/1"
    s2="$s/2"
    rm -rf "$s"
    mkdir -p "$s1" "$s2"
    v1='[{"kind":"queued"},{"kind":"agent-review"},{"kind":"done"}]'
    v2='[{"kind":"queued"},{"kind":"ci"},{"kind":"agent-review"},{"kind":"done"}]'
    mkdir "$LOCKDIR" && printf 'dead-writer' >"$LOCKDIR/owner" && touch -t 202001010000 "$LOCKDIR/owner" "$LOCKDIR"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PATH="$SLOW:$PATH" PROFILE_SET_STALE_SYNC="$s1" PROFILE_SET_LOCK_WAIT_MS=60000 \
        run "$SET" -C "$T/r/demo" --expect "$fp" --set "$v1" >"$T/out1" 2>"$T/err1" &
    pid1=$!
    wait_for "$s1/judged" || { give_up "the first writer's judged"; return; }
    (
        sleep "$late"
        PATH="$SLOW:$PATH" PROFILE_SET_STALE_SYNC="$s2" PROFILE_SET_LOCK_WAIT_MS=60000 \
            run "$SET" -C "$T/r/demo" --expect "$fp" --set "$v2" >"$T/out2" 2>"$T/err2"
    ) &
    pid2=$!
    wait_for "$s2/judged" || { give_up "the second writer's judged"; return; }
    if [ "$winner" = first ]; then sw="$s1" sl="$s2" vw="$v1" pidl=$pid2; else sw="$s2" sl="$s1" vw="$v2" pidl=$pid1; fi
    touch "$sw/go"
    wait_for "$s/in-commit" || { give_up "in-commit of the first to take over"; return; }
    touch "$sl/go"
    wait_for "$sl/tried" || { give_up "tried of the other writer"; return; }
    owner_mid="$(cat "$LOCKDIR/owner" 2>/dev/null || echo none)"
    # The other one cannot end while the holder's commit is held: it waits for the lock.
    loser_waits=false
    kill -0 "$pidl" 2>/dev/null && loser_waits=true
    touch "$s/release"
    wait "$pid1"
    rc1=$?
    wait "$pid2"
    rc2=$?
    if [ "$winner" = first ]; then rcw=$rc1 rcl=$rc2; else rcw=$rc2 rcl=$rc1; fi
    check "$name: the first writer judged the lock stale" [ -s "$s1/judged" ]
    check "$name: the second writer judged the lock stale" [ -s "$s2/judged" ]
    check "$name: the second takeover leaves the first writer's lock, with its token, while it commits" [ "$owner_mid" = "$(cat "$sw/judged" 2>/dev/null)" ]
    check "$name: the other waits while the lock is held" "$loser_waits"
    check "$name: the first to take over writes (exit 0)" [ "$rcw" -eq 0 ]
    check "$name: the other, from the same read, gets exit 5 after it" [ "$rcl" -eq 5 ]
    check "$name: the file holds the value of the first to take over" [ "$(field "$PJ")" = "$vw" ]
    check "$name: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
}
# A stale lock two waiters see, and a third writer that makes the lock folder while the waiter that
# comes last runs its takeover. The second writer takes the stale lock over and holds it through its
# commit; then the first one runs its takeover over that live lock. With a `hold` file in its
# PROFILE_SET_STALE_SYNC folder the first writer stops right after it moved a lock aside (`moved`,
# then waits for `resume-moved`), so the third writer's mkdir lands exactly in the window between moving
# the lock aside and putting it back. The spec: the takeover never moves a live lock, so the lock
# folder is never missing, the third writer's mkdir fails, and the holder keeps its lock.
# third_writer <name> <yes|no: the third writer writes its owner file after its mkdir>
third_writer() {
    local name="$1" with_owner="$2" s="$T/sync" s1 s2 v1 v2 pid1 pid2="" rc1 rc2 i holder owner_mid third_made=false moved=false
    give_up() {
        bad "$name: $1 never came"
        touch "$s1/go" "$s2/go" "$s1/resume-moved" "$s/release"
        wait "$pid1"
        [ -n "$pid2" ] && wait "$pid2"
        rm -rf "$LOCKDIR" "$LOCKDIR.stale-$(cat "$s1/judged" 2>/dev/null)"
    }
    s1="$s/1"
    s2="$s/2"
    rm -rf "$s"
    mkdir -p "$s1" "$s2"
    touch "$s1/hold-moved"
    # Values no earlier case left in the file, so the holder has a change to commit.
    v1="[{\"kind\":\"queued\"},{\"kind\":\"check\",\"name\":\"first-$with_owner\"},{\"kind\":\"done\"}]"
    v2="[{\"kind\":\"queued\"},{\"kind\":\"check\",\"name\":\"holder-$with_owner\"},{\"kind\":\"done\"}]"
    mkdir "$LOCKDIR" && printf 'dead-writer' >"$LOCKDIR/owner" && touch -t 202001010000 "$LOCKDIR/owner" "$LOCKDIR"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PATH="$SLOW:$PATH" PROFILE_SET_STALE_SYNC="$s1" PROFILE_SET_LOCK_WAIT_MS=60000 \
        run "$SET" -C "$T/r/demo" --expect "$fp" --set "$v1" >"$T/out1" 2>"$T/err1" &
    pid1=$!
    wait_for "$s1/judged" || { give_up "the first writer's judged"; return; }
    PATH="$SLOW:$PATH" PROFILE_SET_STALE_SYNC="$s2" PROFILE_SET_LOCK_WAIT_MS=60000 \
        run "$SET" -C "$T/r/demo" --expect "$fp" --set "$v2" >"$T/out2" 2>"$T/err2" &
    pid2=$!
    wait_for "$s2/judged" || { give_up "the second writer's judged"; return; }
    touch "$s2/go"
    wait_for "$s/in-commit" || { give_up "in-commit of the second writer"; return; }
    holder="$(cat "$s2/judged")"
    touch "$s1/go"
    # The first writer's takeover either stops with a lock moved aside or ends without moving one.
    i=0
    while [ ! -e "$s1/moved" ] && [ ! -e "$s1/tried" ]; do
        i=$((i + 1))
        [ "$i" -gt 300 ] && { give_up "moved or tried of the first writer"; return; }
        sleep 0.05
    done
    [ -e "$s1/moved" ] && moved=true
    if mkdir "$LOCKDIR" 2>/dev/null; then
        third_made=true
        [ "$with_owner" = yes ] && printf 'third-writer' >"$LOCKDIR/owner"
    fi
    touch "$s1/resume-moved"
    wait_for "$s1/tried" || { give_up "tried of the first writer"; return; }
    owner_mid="$(cat "$LOCKDIR/owner" 2>/dev/null || echo none)"
    touch "$s/release"
    wait "$pid2"
    rc2=$?
    # The third writer ends and releases what it holds, so the first writer is not left waiting for it.
    [ "$(cat "$LOCKDIR/owner" 2>/dev/null)" = third-writer ] && rm -rf "$LOCKDIR"
    wait "$pid1"
    rc1=$?
    check "$name: the takeover over the held lock does not move it aside" [ "$moved" = false ]
    check "$name: the third writer's mkdir fails while the lock is held" [ "$third_made" = false ]
    check "$name: the holder's token stays in the lock" [ "$owner_mid" = "$holder" ]
    check "$name: the holder writes (exit 0)" [ "$rc2" -eq 0 ]
    check "$name: the first writer, from the same read, gets exit 5 after it" [ "$rc1" -eq 5 ]
    check "$name: the file holds the holder's value" [ "$(field "$PJ")" = "$v2" ]
    check "$name: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
    rm -rf "$LOCKDIR" "$LOCKDIR.stale-$(cat "$s1/judged" 2>/dev/null)"
}
if $RUN_GIT_STUB; then
    SLOW="$T/slow"
    mkdir -p "$SLOW"
    cat >"$SLOW/git" <<EOF
#!/usr/bin/env bash
for a in "\$@"; do
    if [ "\$a" = commit ]; then
        touch "$T/sync/in-commit"
        i=0
        while [ ! -e "$T/sync/release" ] && [ "\$i" -lt 600 ]; do i=\$((i + 1)); sleep 0.05; done
    fi
done
exec "$REAL_GIT" "\$@"
EOF
    chmod +x "$SLOW/git"
    # The writer that judged first waits; the one that came second takes over first (the order the
    # flaky version meant to set up with pauses).
    two_waiters "stale lock, two waiters" second 0
    # The writer that judged first also takes over first.
    two_waiters "stale lock, two waiters, the first to judge takes over first" first 0
    # The second writer starts 3 s late, as on a loaded machine: the outcome is the same.
    two_waiters "stale lock, two waiters, the second starts 3 s late" second 3
    # The third writer makes an empty lock folder in the window: the old put-back renamed the held
    # lock over it, and both writers took themselves for the holder.
    third_writer "stale lock, a third writer in the takeover window" no
    # The third writer also writes its owner file: the old put-back failed with ENOTEMPTY, the error
    # was swallowed, and the holder was left without its lock.
    third_writer "stale lock, a third writer with its owner file in the takeover window" yes
fi

# A stale lock that, while a waiter's takeover runs, is replaced by the live lock of a new writer
# (another waiter cleared it and a writer made the lock afresh). The spec: the waiter tells the new
# lock from the stale one and leaves it alone, then writes once the new writer has released it.
# The new lock's folder is made beside the lock first and then renamed in, so it never gets the
# stale folder's inode. It holds a `marker` file: a lock deleted and made again lacks it.
# swap_lock <name> <checked|judged: where the waiter stops> <yes|no: both locks have an owner file>
#   checked — after the waiter checked the lock is still the stale one, before it claims it: the
#             check after the claim is what must catch the swap.
#   judged  — after it judged the lock stale, before any check: with no owner files only the inode
#             tells the new lock from the stale one.
swap_lock() {
    local name="$1" at="$2" owners="$3" s="$T/sync" pid rc before after owner_after
    rm -rf "$s"
    mkdir -p "$s"
    mkdir "$LOCKDIR"
    [ "$owners" = yes ] && printf 'dead-writer' >"$LOCKDIR/owner" && touch -t 202001010000 "$LOCKDIR/owner"
    touch -t 202001010000 "$LOCKDIR"
    if [ "$at" = checked ]; then touch "$s/go" "$s/hold-checked"; fi
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PROFILE_SET_STALE_SYNC="$s" PROFILE_SET_LOCK_WAIT_MS=60000 \
        run "$SET" -C "$T/r/demo" --expect "$fp" --set "$GOOD" >"$T/out1" 2>"$T/err1" &
    pid=$!
    if ! wait_for "$s/$at"; then
        bad "$name: $at of the waiter never came"
        touch "$s/go" "$s/resume-checked"
        wait "$pid"
        rm -rf "$LOCKDIR"
        return
    fi
    mkdir "$LOCKDIR.new"
    printf 'new-writer' >"$LOCKDIR.new/marker"
    [ "$owners" = yes ] && printf 'live-writer' >"$LOCKDIR.new/owner"
    rm -rf "$LOCKDIR"
    mv "$LOCKDIR.new" "$LOCKDIR"
    before="$(ls -A "$LOCKDIR")"
    touch "$s/go" "$s/resume-checked"
    wait_for "$s/tried" || bad "$name: tried of the waiter never came"
    after="$(ls -A "$LOCKDIR" 2>/dev/null || echo gone)"
    owner_after="$(cat "$LOCKDIR/owner" 2>/dev/null || echo none)"
    # The new writer ends and releases its lock.
    rm -rf "$LOCKDIR"
    wait "$pid"
    rc=$?
    check "$name: the new writer's lock is left alone, no file added or taken" [ "$after" = "$before" ]
    if [ "$owners" = yes ]; then
        check "$name: the new writer's token stays in its lock" [ "$owner_after" = live-writer ]
    fi
    check "$name: the waiter writes after the new writer (exit 0)" [ "$rc" -eq 0 ]
    check "$name: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
}
swap_lock "stale lock swapped for a live one after the first check" checked yes
swap_lock "stale lock without an owner file swapped for a new one without it yet" judged no

# A claim with this writer's own token, left by an earlier try whose removal failed, is its own: the
# writer goes on with it instead of waiting for it. The test reads the token from `judged` and puts the
# claim in at the stop point `checked`, just before the writer claims the stale lock.
own_claim() {
    local s="$T/sync" pid rc
    rm -rf "$s"
    mkdir -p "$s"
    touch "$s/go" "$s/hold-checked"
    mkdir "$LOCKDIR" && printf 'dead-writer' >"$LOCKDIR/owner" && touch -t 202001010000 "$LOCKDIR/owner" "$LOCKDIR"
    fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
    PROFILE_SET_STALE_SYNC="$s" PROFILE_SET_LOCK_WAIT_MS=3000 \
        run "$SET" -C "$T/r/demo" --expect "$fp" --set "$OTHER" >/dev/null 2>"$T/err1" &
    pid=$!
    if wait_for "$s/checked"; then
        cp "$s/judged" "$LOCKDIR/takeover-0"
    else
        bad "own claim: checked of the writer never came"
    fi
    touch "$s/resume-checked"
    wait "$pid"
    rc=$?
    check "own claim: the writer takes the stale lock over with it (exit 0)" [ "$rc" -eq 0 ]
    check "own claim: written" [ "$(field "$PJ")" = "$OTHER" ]
    check "own claim: no lock folder and no set-aside folder left" [ -z "$(ls -A "$HH/projects/demo" | grep "^\.profile-set\.lock")" ]
    rm -rf "$LOCKDIR"
}
own_claim

# --- two writers from the same read: the second one gets exit 5, not a lost write ------------------------
fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
# Writer A starts first and is slow to send its value: it gets it only after writer B has saved. The
# second of sleep gives A the time to do whatever it does before reading stdin; A's outcome must not
# depend on it.
( while [ ! -e "$T/b-done" ]; do sleep 0.1; done; printf '%s' "$GOOD" ) | run "$SET" -C "$T/r/demo" --expect "$fp" --set - >"$T/outA" 2>"$T/errA" &
writer_a=$!
sleep 1
B='[{"kind":"queued"},{"kind":"ci"},{"kind":"done"}]'
run "$SET" -C "$T/r/demo" --expect "$fp" --set "$B" >/dev/null 2>"$T/errB"
rc_b=$?
touch "$T/b-done"
wait "$writer_a"
rc_a=$?
check "two writers: the first to send its value writes (exit 0)" [ "$rc_b" -eq 0 ]
check "two writers: the second gets exit 5" [ "$rc_a" -eq 5 ]
check "two writers: the file holds the first writer's value" [ "$(field "$PJ")" = "$B" ]
check "two writers: the second learns the new fingerprint" [ "$(json_get fingerprint <"$T/outA")" = "$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)" ]
check "two writers: no lock folder left" [ ! -e "$LOCKDIR" ]

# --- --field: workflow.agents and agents, with the same compare-and-write ----------------------------------
# The fields of everything but workflow.agents and agents, and those two as the file has them.
not_agents() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); delete p.agents; if (p.workflow) delete p.workflow.agents; process.stdout.write(JSON.stringify(p))' "$1"; }
agents_of() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const w=p.workflow&&p.workflow.agents; process.stdout.write(JSON.stringify({w: w===undefined?"absent":w, a: p.agents===undefined?"absent":p.agents}))' "$1"; }
ROLES='{"implementer":{"model":"sonnet","effort":"medium"},"reviewer":{"model":"sonnet","effort":"medium"},"scout":{"model":"sonnet","effort":"medium"},"verifier":{"model":"sonnet","effort":"medium"}}'
PRESET="{\"workflow.agents\":\"eco\",\"agents\":$ROLES}"

for fixed in mode name schema workflow.folder workflow.pipeline workflow; do
    run "$SET" -C "$T/r/demo" --field "$fixed" --expect null --set '{}' >/dev/null 2>&1
    check "--field $fixed: a field profile-set does not write -> exit 2" [ $? -eq 2 ]
done
# A field inside a read-only one is read-only too: a write there would put an object where the profile has a string
# (mode, name), a number (schema) or the Pipeline, and bin/profile could not read the profile after it.
for fixed in mode.x name.x schema.x workflow.folder.x workflow.pipeline.x; do
    before_text="$(cat "$PJ")"
    before_commits="$(commits)"
    fp="$(run "$SET" -C "$T/r/demo" --field "$fixed" --read | json_get fingerprint)"
    run "$SET" -C "$T/r/demo" --field "$fixed" --expect "$fp" --set "{\"$fixed\":\"v\"}" >/dev/null 2>&1
    rc=$?
    check "--field $fixed: inside a field profile-set does not write -> exit 2" [ "$rc" -eq 2 ]
    same=no
    [ "$(cat "$PJ")" = "$before_text" ] && [ "$(commits)" -eq "$before_commits" ] && same=yes
    check "--field $fixed: profile.json unchanged, no commit" [ "$same" = yes ]
    run "$SET" -C "$T/r/demo" --field "$fixed" --expect "$fp" --reset >/dev/null 2>&1
    check "--field $fixed --reset -> exit 2" [ $? -eq 2 ]
done
run "$SET" -C "$T/r/demo" --field mode --field workflow.folder --read >"$T/out" 2>&1
check "--field mode --read: read, not refused" [ "$(json_get fields <"$T/out")" = '{"mode":"full","workflow.folder":null}' ]
out="$(run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --read)"
rc=$?
check "--field --read without the fields: exit 0" [ "$rc" -eq 0 ]
check "--field --read without the fields: both null" [ "$(json_get fields <<<"$out")" = '{"workflow.agents":null,"agents":null}' ]
fp="$(json_get fingerprint <<<"$out")"
check "--field --read: a sha256 fingerprint" [ "${fp#sha256:}" != "$fp" ]
check "--field --read: the order of --field does not change the fingerprint" [ "$(run "$SET" -C "$T/r/demo" --field agents --field workflow.agents --read | json_get fingerprint)" = "$fp" ]

before_not_agents="$(not_agents "$PJ")"
cp "$PJ" "$T/pj-before-fields"
before_commits="$(commits)"
run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --expect "sha256:$(printf '0%.0s' $(seq 64))" --set "$PRESET" >"$T/out" 2>"$T/err"
check "--field with a wrong fingerprint: exit 5" [ $? -eq 5 ]
check "--field with a wrong fingerprint: the answer gives the fingerprint now" [ "$(json_get fingerprint <"$T/out")" = "$fp" ]
check "--field with a wrong fingerprint: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-fields"
check "--field with a wrong fingerprint: no commit" [ "$(commits)" -eq "$before_commits" ]

for bad_value in \
    '{"workflow.agents":"cheap","agents":null}|workflow.agents' \
    '{"workflow.agents":"eco","agents":{"implementer":{"model":"haiku"}}}|agents.implementer.model' \
    '{"workflow.agents":"eco","agents":{"implementer":{"effort":"max"}}}|agents.implementer.effort' \
    '{"workflow.agents":"eco","agents":{"orchestrator":{"model":"sonnet"}}}|agents.orchestrator' \
    '{"workflow.agents":"eco","agents":{"scout":{"model":"sonnet","temperature":1}}}|agents.scout.temperature' \
    '{"workflow.agents":"eco","agents":{"scout":{"toString":"sonnet"}}}|agents.scout.toString: is not a field' \
    '{"workflow.agents":"eco","agents":{"scout":{"__proto__":"sonnet"}}}|agents.scout.__proto__: is not a field' \
    '{"workflow.agents":"eco","agents":{"__proto__":{"model":"sonnet"}}}|agents.__proto__: is not a field' \
    '{"workflow.agents":"eco"}|agents' \
    '{"workflow.agents":"eco","agents":null,"review":{}}|review' \
    '"eco"|not a JSON object'; do
    value="${bad_value%%|*}"
    why="${bad_value#*|}"
    run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --expect "$fp" --set "$value" >/dev/null 2>"$T/err"
    rc=$?
    check "--field refuses $value: exit 1" [ "$rc" -eq 1 ]
    check "--field refuses $value: stderr names $why" grep -qF -- "$why" "$T/err"
done
check "--field refused values: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-fields"

out="$(run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --expect "$fp" --set "$PRESET" 2>"$T/err")"
rc=$?
check "--field with the right fingerprint: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "--field: workflow.agents and agents written as given" [ "$(agents_of "$PJ")" = "{\"w\":\"eco\",\"a\":$ROLES}" ]
check "--field: the other fields of profile.json are as they were" [ "$(not_agents "$PJ")" = "$before_not_agents" ]
check "--field: one commit more" [ "$(commits)" -eq $((before_commits + 1)) ]
check "--field: the commit holds profile.json only" [ "$(git -C "$HH" show --name-only --format= HEAD)" = "projects/demo/profile.json" ]
check "--field: the commit names the fields" git -C "$HH" log -1 --format=%s | grep -qF "workflow.agents, agents"
new_fp="$(json_get fingerprint <<<"$out")"
check "--field: the answer's fingerprint is the one --read gives now" [ "$new_fp" = "$(run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --read | json_get fingerprint)" ]
check "--field: bin/profile reads workflow.agents" [ "$(run "$PROFILE" -C "$T/r/demo" --field workflow.agents)" = eco ]
check "--field: the Pipeline's fingerprint is not the fields' one" [ "$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)" != "$new_fp" ]

# A write of the Pipeline in between changes the profile, not these fields: their fingerprint holds.
pl_fp="$(run "$SET" -C "$T/r/demo" --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --expect "$pl_fp" --set "$OTHER" >/dev/null 2>&1
check "--field: a Pipeline write leaves workflow.agents and agents" [ "$(agents_of "$PJ")" = "{\"w\":\"eco\",\"a\":$ROLES}" ]
check "--field: and their fingerprint" [ "$(run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --read | json_get fingerprint)" = "$new_fp" ]

# One field alone; null in --set removes it.
one_fp="$(run "$SET" -C "$T/r/demo" --field workflow.agents --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field workflow.agents --expect "$one_fp" --set '{"workflow.agents":null}' >/dev/null 2>"$T/err"
check "--field workflow.agents set to null: exit 0" [ $? -eq 0 ]
check "--field workflow.agents set to null: the field is gone, agents stays" [ "$(agents_of "$PJ")" = "{\"w\":\"absent\",\"a\":$ROLES}" ]
check "--field workflow.agents set to null: the Pipeline stays" [ "$(field "$PJ")" = "$OTHER" ]
both_fp="$(run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field workflow.agents --field agents --expect "$both_fp" --reset >/dev/null 2>"$T/err"
check "--field --reset: exit 0" [ $? -eq 0 ]
check "--field --reset: both fields are gone" [ "$(agents_of "$PJ")" = '{"w":"absent","a":"absent"}' ]
check "--field --reset: the Pipeline stays" [ "$(field "$PJ")" = "$OTHER" ]
check "--field: no lock folder left" [ ! -e "$LOCKDIR" ]

# --- --field: any field of the profile, by the draft schema's rules ------------------------------------------
EDIT=(--field commands.verify --field tickets.path --field workflow.finish --field docs.adr_dir)
json_path() { node -e 'const v=JSON.parse(require("fs").readFileSync(0,"utf8")); const at=process.argv[1].split("/").reduce((o,k)=>o==null?undefined:o[k],v); process.stdout.write(at===undefined?"absent":JSON.stringify(at))' "$1"; }
at_of() { json_path "$2" <"$1"; }
out="$(run "$SET" -C "$T/r/demo" "${EDIT[@]}" --read)"
check "fields --read: absent fields read null" [ "$(json_get fields <<<"$out")" = '{"commands.verify":null,"tickets.path":null,"workflow.finish":null,"docs.adr_dir":null}' ]
efp="$(json_get fingerprint <<<"$out")"
cp "$PJ" "$T/pj-before-edit"
before_commits="$(commits)"
for bad_value in \
    '{"commands.verify":"","tickets.path":null,"workflow.finish":null,"docs.adr_dir":null}|commands.verify|must not be empty' \
    '{"commands.verify":null,"tickets.path":".scratch/<epic>/issues/*.md","workflow.finish":null,"docs.adr_dir":null}|tickets.path|must match the pattern' \
    '{"commands.verify":null,"tickets.path":null,"workflow.finish":"merge-train","docs.adr_dir":null}|workflow.finish|must be one of' \
    '{"commands.verify":7,"tickets.path":null,"workflow.finish":null,"docs.adr_dir":null}|commands.verify|must be string or null'; do
    value="${bad_value%%|*}"
    rest="${bad_value#*|}"
    where="${rest%%|*}"
    why="${rest#*|}"
    for how in --set --check; do
        if [ "$how" = --set ]; then run "$SET" -C "$T/r/demo" "${EDIT[@]}" --expect "$efp" --set "$value" >"$T/out" 2>"$T/err"; else run "$SET" -C "$T/r/demo" "${EDIT[@]}" --check "$value" >"$T/out" 2>"$T/err"; fi
        rc=$?
        check "fields $how refuses $where ($why): exit 1" [ "$rc" -eq 1 ]
        check "fields $how refuses $where: stderr names it" grep -qF -- "$where: $why" "$T/err"
        check "fields $how refuses $where: stdout names the field" [ "$(at_of "$T/out" errors/0/path)" = "\"$where\"" ]
    done
done
check "fields refused: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-edit"
check "fields refused: no commit" [ "$(commits)" -eq "$before_commits" ]

GOODV='{"commands.verify":"make check","tickets.path":".scratch/<epic>/issues/NN-*.md","workflow.finish":"local-green","docs.adr_dir":"docs/adr"}'
out="$(run "$SET" -C "$T/r/demo" "${EDIT[@]}" --check "$GOODV" 2>"$T/err")"
check "fields --check of a valid value: exit 0, ok" [ "$(json_get ok <<<"$out")" = true ]
check "fields --check: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-edit"
run "$SET" -C "$T/r/demo" "${EDIT[@]}" --expect "sha256:$(printf '0%.0s' $(seq 64))" --set "$GOODV" >"$T/out" 2>"$T/err"
check "fields with a stranger's fingerprint: exit 5" [ $? -eq 5 ]
check "fields with a stranger's fingerprint: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-edit"
out="$(run "$SET" -C "$T/r/demo" "${EDIT[@]}" --expect "$efp" --set "$GOODV" 2>"$T/err")"
rc=$?
check "fields --set of a valid value: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "fields --set: bin/profile prints the new commands.verify" [ "$(run "$PROFILE" -C "$T/r/demo" --field commands.verify)" = "make check" ]
check "fields --set: bin/profile prints the new tickets.path" [ "$(run "$PROFILE" -C "$T/r/demo" --field tickets.path)" = ".scratch/<epic>/issues/NN-*.md" ]
check "fields --set: the fields beside them stay" [ "$(at_of "$PJ" commands/test)" = '"make test"' ]
check "fields --set: one commit more" [ "$(commits)" -eq $((before_commits + 1)) ]
check "fields --set: the commit names the fields" git -C "$HH" log -1 --format=%s | grep -qF "commands.verify, tickets.path, workflow.finish, docs.adr_dir"
efp="$(json_get fingerprint <<<"$out")"

# null: a required field present is written null; an optional one present is removed; an absent one stays absent.
NULLS='{"commands.verify":null,"tickets.path":".scratch/<epic>/issues/NN-*.md","workflow.finish":"local-green","docs.adr_dir":null}'
out="$(run "$SET" -C "$T/r/demo" "${EDIT[@]}" --expect "$efp" --set "$NULLS" 2>"$T/err")"
check "fields null: exit 0" [ $? -eq 0 ]
check "fields null: a required field is written null" [ "$(at_of "$PJ" commands/verify)" = null ]
check "fields null: an optional field is removed" [ "$(at_of "$PJ" docs/adr_dir)" = absent ]
efp="$(json_get fingerprint <<<"$out")"
cp "$PJ" "$T/pj-before-null"
run "$SET" -C "$T/r/demo" "${EDIT[@]}" --expect "$efp" --set '{"commands.verify":null,"tickets.path":".scratch/<epic>/issues/NN-*.md","workflow.finish":null,"docs.adr_dir":null}' >"$T/out" 2>"$T/err"
check "fields null on a required field that takes no null: exit 1" [ $? -eq 1 ]
check "fields null on a required field that takes no null: the reason" grep -qF "workflow.finish: must be one of" "$T/err"
check "fields null refused: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-null"
fp_title="$(run "$SET" -C "$T/r/demo" --field title --read | json_get fingerprint)"
out="$(run "$SET" -C "$T/r/demo" --field title --expect "$fp_title" --set '{"title":null}' 2>"$T/err")"
check "fields null on an absent field: nothing written" [ "$(json_get written <<<"$out")" = false ]

# The names: one inside another, a field the schema closes, a field of no schema rules.
run "$SET" -C "$T/r/demo" --field docs --field docs.adr_dir --check '{}' >/dev/null 2>"$T/err"
check "--field docs with docs.adr_dir: exit 2" [ $? -eq 2 ]
run "$SET" -C "$T/r/demo" --field agents.orchestrator --check '{"agents.orchestrator":null}' >/dev/null 2>"$T/err"
check "--field agents.orchestrator: a field the schema closes -> exit 2" [ $? -eq 2 ]
run "$SET" -C "$T/r/demo" --field __proto__.x --read >/dev/null 2>"$T/err"
check "--field __proto__.x: exit 2" [ $? -eq 2 ]
fp_ctx="$(run "$SET" -C "$T/r/demo" --field docs.context.path --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field docs.context.path --expect "$fp_ctx" --set '{"docs.context.path":"CONTEXT.md"}' >/dev/null 2>"$T/err"
check "--field docs.context.path: the objects on the way are made" [ "$(at_of "$PJ" docs/context)" = '{"path":"CONTEXT.md"}' ]

# An object on the way of another type (the old string form of language) is not replaced.
node -e 'const f=process.argv[1]; const p=JSON.parse(require("fs").readFileSync(f,"utf8")); p.language="ru"; require("fs").writeFileSync(f, JSON.stringify(p,null,2)+"\n")' "$PJ"
cp "$PJ" "$T/pj-before-lang"
fp_lang="$(run "$SET" -C "$T/r/demo" --field language.team --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field language.team --expect "$fp_lang" --set '{"language.team":"en"}' >"$T/out" 2>"$T/err"
check "language as a string: exit 1" [ $? -eq 1 ]
check "language as a string: the reason names it" grep -qF "language: is a string in the profile" "$T/err"
check "language as a string: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-lang"

# The rules bin/profile reads a profile by: a value it would call a broken profile is not written.
cp "$PJ" "$T/pj-before-rules"
before_commits="$(commits)"
for broken_value in \
    'workflow.ci|{"workflow.ci":"batch"}|workflow.ci "batch" needs workflow.ci_batch_run' \
    'workflow.e2e_lock|{"workflow.e2e_lock":"rel/lock"}|workflow.e2e_lock is an absolute path or null' \
    'cross_machine_gate|{"cross_machine_gate":{"role":"serve","label":"needs-pc","checks_section":"Checks"}}|cross_machine_gate: role "serve" needs check'; do
    f="${broken_value%%|*}"
    rest="${broken_value#*|}"
    value="${rest%%|*}"
    why="${rest#*|}"
    fp_rule="$(run "$SET" -C "$T/r/demo" --field "$f" --read | json_get fingerprint)"
    run "$SET" -C "$T/r/demo" --field "$f" --check "$value" >"$T/out" 2>"$T/err"
    check "bin/profile rules: --check of $f refuses ($why): exit 1" [ $? -eq 1 ]
    check "bin/profile rules: --check of $f: stdout names $f" [ "$(at_of "$T/out" errors/0/path)" = "\"$f\"" ]
    run "$SET" -C "$T/r/demo" --field "$f" --expect "$fp_rule" --set "$value" >"$T/out" 2>"$T/err"
    check "bin/profile rules: --set of $f refuses: exit 1" [ $? -eq 1 ]
    check "bin/profile rules: --set of $f: stderr gives bin/profile's reason" grep -qF -- "$why" "$T/err"
    check "bin/profile rules: --set of $f: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-rules"
done
check "bin/profile rules: no commit" [ "$(commits)" -eq "$before_commits" ]
run "$PROFILE" -C "$T/r/demo" --json >/dev/null 2>"$T/err"
check "bin/profile rules: bin/profile still reads the profile" [ $? -eq 0 ]
# Allowed together; a --reset that leaves "batch" without its command is refused like a --set.
CI2=(--field workflow.ci --field workflow.ci_batch_run)
fp_ci="$(run "$SET" -C "$T/r/demo" "${CI2[@]}" --read | json_get fingerprint)"
out="$(run "$SET" -C "$T/r/demo" "${CI2[@]}" --expect "$fp_ci" --set '{"workflow.ci":"batch","workflow.ci_batch_run":"gh workflow run ci.yml --ref $ref"}' 2>"$T/err")"
check "bin/profile rules: ci batch with its command: exit 0" [ $? -eq 0 ]
check "bin/profile rules: ci batch with its command: bin/profile reads it" [ "$(run "$PROFILE" -C "$T/r/demo" --field workflow.ci)" = batch ]
cp "$PJ" "$T/pj-before-reset"
fp_run="$(run "$SET" -C "$T/r/demo" --field workflow.ci_batch_run --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field workflow.ci_batch_run --expect "$fp_run" --reset >"$T/out" 2>"$T/err"
check "bin/profile rules: --reset of ci_batch_run under batch: exit 1" [ $? -eq 1 ]
check "bin/profile rules: --reset refused: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-reset"
fp_ci="$(run "$SET" -C "$T/r/demo" "${CI2[@]}" --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" "${CI2[@]}" --expect "$fp_ci" --reset >/dev/null 2>"$T/err"
check "bin/profile rules: --reset of both: exit 0" [ $? -eq 0 ]
fp_lock="$(run "$SET" -C "$T/r/demo" --field workflow.e2e_lock --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field workflow.e2e_lock --expect "$fp_lock" --set '{"workflow.e2e_lock":"~/locks/e2e"}' >/dev/null 2>"$T/err"
check "bin/profile rules: e2e_lock under ~/ is written" [ "$(at_of "$PJ" workflow/e2e_lock)" = '"~/locks/e2e"' ]
check "fields: no lock folder left" [ ! -e "$LOCKDIR" ]

# --- --field code_stories.pr: the switch of the story PR ----------------------
# The profile without code_stories, in the form profile-set writes it: the other fields byte for byte.
without_stories() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); delete p.code_stories; process.stdout.write(JSON.stringify(p,null,2)+"\n")' "$1"; }
stories_of() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const c=p.code_stories; process.stdout.write(c===undefined?"absent":JSON.stringify(c))' "$1"; }
cp "$PJ" "$T/pj-before-stories"
check "code_stories.pr: the fixture is in the form profile-set writes" [ "$(without_stories "$PJ")" = "$(cat "$PJ")" ]
before_commits="$(commits)"
out="$(run "$SET" -C "$T/r/demo" --field code_stories.pr --read)"
check "code_stories.pr --read without the field: null" [ "$(json_get fields <<<"$out")" = '{"code_stories.pr":null}' ]
sfp="$(json_get fingerprint <<<"$out")"
check "code_stories.pr absent: bin/profile reads on" [ "$(run "$PROFILE" -C "$T/r/demo" --field code_stories.pr)" = on ]
for bad in '"no"' 'false' 'true' '1' '""' '{"on":true}'; do
    for how in --set --check; do
        if [ "$how" = --set ]; then run "$SET" -C "$T/r/demo" --field code_stories.pr --expect "$sfp" --set "{\"code_stories.pr\":$bad}" >/dev/null 2>"$T/err"; else run "$SET" -C "$T/r/demo" --field code_stories.pr --check "{\"code_stories.pr\":$bad}" >/dev/null 2>"$T/err"; fi
        rc=$?
        check "code_stories.pr $how refuses $bad: exit 1" [ "$rc" -eq 1 ]
        check "code_stories.pr $how refuses $bad: stderr names the field" grep -qF -- "code_stories.pr: must be one of" "$T/err"
    done
done
check "code_stories.pr refused: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-stories"
check "code_stories.pr refused: no commit" [ "$(commits)" -eq "$before_commits" ]
out="$(run "$SET" -C "$T/r/demo" --field code_stories.pr --expect "$sfp" --set '{"code_stories.pr":"off"}' 2>"$T/err")"
rc=$?
check "code_stories.pr off: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "code_stories.pr off: written" [ "$(stories_of "$PJ")" = '{"pr":"off"}' ]
check "code_stories.pr off: the other fields byte for byte" [ "$(without_stories "$PJ")" = "$(cat "$T/pj-before-stories")" ]
check "code_stories.pr off: one commit more" [ "$(commits)" -eq $((before_commits + 1)) ]
check "code_stories.pr off: bin/profile reads off" [ "$(run "$PROFILE" -C "$T/r/demo" --field code_stories.pr)" = off ]
sfp="$(json_get fingerprint <<<"$out")"
run "$SET" -C "$T/r/demo" --field code_stories.pr --expect "$sfp" --set '{"code_stories.pr":"on"}' >/dev/null 2>"$T/err"
check "code_stories.pr on: exit 0" [ $? -eq 0 ]
check "code_stories.pr on: written" [ "$(stories_of "$PJ")" = '{"pr":"on"}' ]
check "code_stories.pr on: bin/profile reads on" [ "$(run "$PROFILE" -C "$T/r/demo" --field code_stories.pr)" = on ]
check "code_stories.pr on: the other fields byte for byte" [ "$(without_stories "$PJ")" = "$(cat "$T/pj-before-stories")" ]
run "$SET" -C "$T/r/demo" --field code_stories.pr --expect "$sfp" --set '{"code_stories.pr":"off"}' >/dev/null 2>"$T/err"
check "code_stories.pr with the fingerprint of before the last write: exit 5" [ $? -eq 5 ]
check "code_stories.pr with that fingerprint: still on" [ "$(stories_of "$PJ")" = '{"pr":"on"}' ]
# code_stories.exempt_paths: the folders whose PR needs no story (bin/land)
for bad in '[".scratch"]' '[""]' '["/"]' '".scratch/"' '[5]'; do
    run "$SET" -C "$T/r/demo" --field code_stories.exempt_paths --check "{\"code_stories.exempt_paths\":$bad}" >/dev/null 2>"$T/err"
    check "code_stories.exempt_paths refuses $bad: exit 1" [ $? -eq 1 ]
done
sfp="$(run "$SET" -C "$T/r/demo" --field code_stories.exempt_paths --read | json_get fingerprint)"
run "$SET" -C "$T/r/demo" --field code_stories.exempt_paths --expect "$sfp" --set '{"code_stories.exempt_paths":[".scratch/","evals-history/"]}' >/dev/null 2>"$T/err"
check "code_stories.exempt_paths: exit 0" [ $? -eq 0 ]
check "code_stories.exempt_paths: written beside pr" [ "$(stories_of "$PJ")" = '{"pr":"on","exempt_paths":[".scratch/","evals-history/"]}' ]
cp "$T/pj-before-stories" "$PJ"
git -C "$HH" -c user.name=t -c user.email=t@t commit -q -am "test: profile before code_stories" >/dev/null 2>&1

# --- --field github.account: the account the Project's agents use for GitHub ------------------------------
# Skill connect-project asks for it in a terminal; a later change of the account goes through profile-set.
without_github() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); delete p.github; process.stdout.write(JSON.stringify(p,null,2)+"\n")' "$1"; }
github_of() { node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const g=p.github; process.stdout.write(g===undefined?"absent":JSON.stringify(g))' "$1"; }
cp "$PJ" "$T/pj-before-github"
check "github.account: the fixture is in the form profile-set writes" [ "$(without_github "$PJ")" = "$(cat "$PJ")" ]
before_commits="$(commits)"
out="$(run "$SET" -C "$T/r/demo" --field github.account --read)"
check "github.account --read without the field: null" [ "$(json_get fields <<<"$out")" = '{"github.account":null}' ]
gfp="$(json_get fingerprint <<<"$out")"
run "$PROFILE" -C "$T/r/demo" --field github.account >/dev/null 2>&1
check "github.account absent: bin/profile --field exits 4" [ $? -eq 4 ]
for bad in '5' 'true' '["demo-bot"]' '{"login":"demo-bot"}'; do
    for how in --set --check; do
        if [ "$how" = --set ]; then run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp" --set "{\"github.account\":$bad}" >/dev/null 2>"$T/err"; else run "$SET" -C "$T/r/demo" --field github.account --check "{\"github.account\":$bad}" >/dev/null 2>"$T/err"; fi
        rc=$?
        check "github.account $how refuses $bad: exit 1" [ "$rc" -eq 1 ]
        check "github.account $how refuses $bad: stderr names the field" grep -qF -- "github.account: must be string or null" "$T/err"
    done
done
check "github.account refused: profile.json is unchanged" cmp -s "$PJ" "$T/pj-before-github"
check "github.account refused: no commit" [ "$(commits)" -eq "$before_commits" ]
out="$(run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp" --set '{"github.account":"demo-bot"}' 2>"$T/err")"
rc=$?
check "github.account demo-bot: exit 0" [ "$rc" -eq 0 ]
[ "$rc" -eq 0 ] || echo "     stderr: $(head -c 400 "$T/err")"
check "github.account demo-bot: written" [ "$(github_of "$PJ")" = '{"account":"demo-bot"}' ]
check "github.account demo-bot: bin/profile prints it" [ "$(run "$PROFILE" -C "$T/r/demo" --field github.account)" = demo-bot ]
check "github.account demo-bot: the other fields byte for byte" [ "$(without_github "$PJ")" = "$(cat "$T/pj-before-github")" ]
check "github.account demo-bot: one commit more" [ "$(commits)" -eq $((before_commits + 1)) ]
check "github.account demo-bot: the commit names the field" grep -qF "github.account" <(git -C "$HH" log -1 --format=%s)
gfp_old="$gfp"
gfp="$(json_get fingerprint <<<"$out")"
out="$(run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp" --set '{"github.account":"other-bot"}' 2>"$T/err")"
check "github.account written again: exit 0" [ $? -eq 0 ]
check "github.account written again: the new value" [ "$(github_of "$PJ")" = '{"account":"other-bot"}' ]
check "github.account written again: bin/profile prints the new value" [ "$(run "$PROFILE" -C "$T/r/demo" --field github.account)" = other-bot ]
check "github.account written again: one more commit" [ "$(commits)" -eq $((before_commits + 2)) ]
run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp_old" --set '{"github.account":"demo-bot"}' >/dev/null 2>"$T/err"
check "github.account with the fingerprint of before the writes: exit 5" [ $? -eq 5 ]
check "github.account with that fingerprint: still other-bot" [ "$(github_of "$PJ")" = '{"account":"other-bot"}' ]
gfp="$(json_get fingerprint <<<"$out")"
# null: the schema requires account in github, so it is written null and bin/profile reads no account.
run "$SET" -C "$T/r/demo" --field github.account --expect "$gfp" --set '{"github.account":null}' >/dev/null 2>"$T/err"
check "github.account null: exit 0" [ $? -eq 0 ]
check "github.account null: written null" [ "$(github_of "$PJ")" = '{"account":null}' ]
cp "$T/pj-before-github" "$PJ"
git -C "$HH" -c user.name=t -c user.email=t@t commit -q -am "test: profile before github.account" >/dev/null 2>&1

# --- a Harness home inside another git repository gets no commit -----------------------------------------
OUTER="$T/outer"
HH3="$OUTER/hh3"
mkdir -p "$HH3/gate" "$HH3/projects/demo"
git -C "$OUTER" init -q -b main
printf 'x\n' >"$OUTER/readme"
git -C "$OUTER" add readme && git -C "$OUTER" -c user.name=t -c user.email=t@t commit -q -m init
cat >"$HH3/gate/config.json" <<EOF
{"repos":[{"key":"demo","match":"$T/r/demo","profile":"demo"}]}
EOF
printf '{"schema":2,"name":"demo","mode":"full"}\n' >"$HH3/projects/demo/profile.json"
out="$(RUN_HH="$HH3" run "$SET" -C "$T/r/demo" --expect null --set "$GOOD" 2>"$T/err")"
rc=$?
check "Harness home inside another repository: exit 0" [ "$rc" -eq 0 ]
check "Harness home inside another repository: written" [ "$(field "$HH3/projects/demo/profile.json")" = "$GOOD" ]
check "Harness home inside another repository: a warning line in stderr" grep -q "^profile-set: warning: " "$T/err"
check "Harness home inside another repository: no commit in the outer repository" [ "$(git -C "$OUTER" rev-list --count HEAD)" -eq 1 ]
check "Harness home inside another repository: nothing staged there" [ -z "$(git -C "$OUTER" diff --cached --name-only)" ]

home_after="$(real_home_snapshot "$REAL_HOME")"
check "the real ~/.claude and ~/.claude/worfy-harness are unchanged" [ "$home_before" = "$home_after" ]
[ "$home_before" = "$home_after" ] || real_home_diff "$home_before" "$home_after"

echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
