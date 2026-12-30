#!/usr/bin/env bash
# Tests of the cache of hooks/guard.mjs (hooks/hook-cache.mjs): the profile of a folder (bin/profile -C <folder> --json)
# is kept between calls, in the gate state folder, while the files it was computed from stay the same. Since the
# verification paths went (2026-12-07) the guard reads a profile only in section 6, for a command that
# pushes, merges or writes through gh (mergeProject): the cases below drive it with `git push` from a folder of a
# registered project, which section 6 refuses into the main branch the profile names (worktree.base) and lets go into
# any other branch.
#   - A second call in the same folder does not start bin/profile.
#   - A stale entry never gives a call another answer than the guard gives without the cache: a change of the profile
#     file, of the registry, a profile file that appears for a registered name, a .git that appears below a kept folder,
#     a broken entry — each is a miss, and the call gets the answer it gets with the cache off (CLAUDE_HOOK_CACHE=off).
#   - Every command of guard-pipe-corpus.jsonl, and a set of pushes and a merge, gets the same answer with the cache off,
#     with a cold cache and with a warm one, run as a Subagent in a worktree of a registered project.
# Run: bash harness/hooks/tests/guard-cache.test.sh; exit code 0 means everything passed.
#
# HOME, HARNESS_HOME (registry, profiles and the gate state with the cache), CLAUDE_CONFIG_DIR and the repositories are
# temporary. At the end the test compares the real ~/.claude (the Harness parts) and ~/.claude/worfy-harness with a
# snapshot taken before the run.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
GUARD="$HOOKS/guard.mjs"
CORPUS="$HARNESS/hooks/tests/guard-pipe-corpus.jsonl"
REAL_HOME="$HOME"
. "$HARNESS/bin/tests/real-home.sh"
. "$HARNESS/bin/tests/gh-stand-in.sh" # node_path
T="$(mktemp -d)"; T="$(cd "$T" && node_path "$(pwd -P)")"
trap 'rm -rf "$T"' EXIT
before="$(real_home_snapshot "$REAL_HOME" "$T")"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
WINDOWS=""; case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) WINDOWS=1 ;; esac

export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
unset CLAUDE_GATE_CONFIG CLAUDE_GATE_STATE CLAUDE_PROFILES_DIR CLAUDE_TICKET_BIN CLAUDE_SILENT_CHECK_BIN CLAUDE_LAND_BIN WORFY_GUARD_LOG CLAUDE_HOOK_CACHE \
    GIT_DIR GIT_WORK_TREE GIT_COMMON_DIR GIT_CEILING_DIRECTORIES
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
mkdir -p "$HOME" "$CLAUDE_CONFIG_DIR" "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/vp" "$T/bin"

# The stand-ins: bin/profile through a node script that logs a line and runs the real one in its own process (the guard
# starts it with the node it runs on, so this works on Windows too); git through a shell script on EVAL_GIT, which node
# on Windows cannot start, so the cases of a refused folder are left out there; bin/land, which `gh pr merge` asks,
# through a script that answers "waits" and touches no network.
PROFILE_LOG="$T/profile.log"
cat >"$T/bin/profile-count.js" <<EOF
require("fs").appendFileSync($(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$PROFILE_LOG"), process.argv.slice(2).join(" ") + "\n")
// GC_PROFILE_FAIL: fail as a broken registry would; GC_PROFILE_SWAP=<from>|<to>: replace a file while it runs.
if (process.env.GC_PROFILE_FAIL) process.exit(1)
if (process.env.GC_PROFILE_SWAP) require("fs").copyFileSync(...process.env.GC_PROFILE_SWAP.split("|"))
process.argv.splice(1, 1, $(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$(node_path "$HARNESS/bin/profile")"))
require(process.argv[1])
EOF
export CLAUDE_PROFILE_BIN="$T/bin/profile-count.js"
printf 'process.stdout.write("#" + process.argv[3] + " waits: the stand-in of bin/land\\n")\nprocess.exit(1)\n' >"$T/bin/land-stub.js"
export CLAUDE_LAND_BIN="$T/bin/land-stub.js"
if [ -z "$WINDOWS" ]; then
    REAL_GIT="$(command -v git)"
    printf '#!/bin/sh\n# GC_GIT_REFUSE: refuse the folder, as git does one of another owner (exit 128).\nif [ -n "$GC_GIT_REFUSE" ]; then case "$*" in *show-toplevel*) exit 128 ;; esac; fi\nexec "%s" "$@"\n' "$REAL_GIT" >"$T/bin/git"
    chmod +x "$T/bin/git"
    export EVAL_GIT="$T/bin/git"
fi
profiles() { grep -c '' "$PROFILE_LOG" 2>/dev/null || echo 0; }

# R — the main checkout of a Full project on main; W — a worktree of it on the branch ep/07; the branch misc is free for
# the worktrees made below.
R="$T/repo"; W="$R/.claude/worktrees/07"
GW=.github/workflows
git init -q -b main "$R"
git -C "$R" config core.autocrlf false
mkdir -p "$R/$GW" "$R/src"
printf 'on: push\n' >"$R/$GW/main.yml"
printf 'export const a = 1\n' >"$R/src/a.ts"
printf '.claude/\n' >"$R/.gitignore"
git -C "$R" add -A && git -C "$R" commit -q -m init
git -C "$R" update-ref refs/remotes/origin/main HEAD
git -C "$R" branch misc main
git -C "$R" worktree add -q -b ep/07 "$W" main

# The profile of vp still carries the field verification.paths, removed on 2026-12-07: bin/profile reads it, and the
# field means nothing.
TICKETS='"tickets":{"root":".scratch/","path":".scratch/<epic>/issues/NN-*.md","branch":"<epic>/<NN>","trail_section":"## Where in code"}'
vp_profile() { # <worktree.base>
    printf '{"schema":2,"name":"vp","mode":"full",%s,"worktree":{"root":"%s","base":"%s","implementer":"x","reviewer":"x"},"verification":{"paths":["tools/check-*.mjs"]}}\n' \
        "$TICKETS" "$R/.claude/worktrees" "$1" >"$HARNESS_HOME/projects/vp/profile.json"
}
registry() { # <extra registry entries, each starting with a comma>
    printf '{"repos":[{"key":"vp","match":"%s","profile":"vp","pm":"npm","root":{},"workspace":{}}%s]}\n' "$R" "${1:-}" >"$HARNESS_HOME/gate/config.json"
}
vp_profile origin/main
registry

IMPL='"agent_type":"worfy:implementer","agent_id":"a4010b9effb32dff6"'
q() { jq -Rn --arg v "$1" '$v'; }   # a JSON string
# push <cwd> <branch>: a Subagent's `git push origin HEAD:<branch>` run in <cwd>
push() { printf '{"tool_name":"Bash","tool_input":{"command":%s},"cwd":%s,%s}' "$(q "git push origin HEAD:$2")" "$(q "$1")" "$IMPL"; }
# decide <json> [VAR=value…] → "deny: <reason>" or "allow"
decide() {
    local input="$1" out; shift
    out="$(printf '%s' "$input" | env "$@" node "$GUARD")"
    if [ -z "$out" ]; then echo allow; else printf 'deny: %s\n' "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.permissionDecisionReason')"; fi
}
# same <description> <json> <allow|deny> [substring]: the answer with the cache, and the same with it off
same() {
    local cached off
    cached="$(decide "$2")"
    off="$(decide "$2" CLAUDE_HOOK_CACHE=off)"
    if [[ "$cached" == "$3"* ]] && { [ -z "${4:-}" ] || [[ "$cached" == *"$4"* ]]; } && [ "$cached" = "$off" ]; then ok "$1"
    else bad "$1: want $3${4:+ ($4)}, got with the cache: ${cached:0:300}; without it: ${off:0:300}"; fi
}
CACHE="$HARNESS_HOME/gate/state/hook-cache"
entries() { find "$CACHE" -name '*.json' 2>/dev/null | grep -c '' || true; }
MAIN="the main branch of this project"

# --- a second call in the same folder ------------------------------------------------------------------------------
p0="$(profiles)"
got="$(decide "$(push "$W" main)")"
p1="$(profiles)"
[[ "$got" == deny*"$MAIN"* ]] && [ "$p1" -gt "$p0" ] && [ "$(entries)" -ge 1 ] && ok "first call: bin/profile runs, the profile is kept in the gate state folder ($(entries) entries), the push into main refused" \
    || bad "first call: ${got:0:200}, bin/profile runs $p0 -> $p1, $(entries) entries in $CACHE"
got="$(decide "$(push "$W" main)")"
p2="$(profiles)"
[[ "$got" == deny*"$MAIN"* ]] && [ "$p2" -eq "$p1" ] && ok "second call in the same folder: no bin/profile (still $p2 runs), the same answer" \
    || bad "second call: ${got:0:200}, bin/profile runs $p1 -> $p2"
# GIT_CONFIG_* variables (the shell tests of the repository run with some, test/git-env.ts) are part of the key: the
# first call with them misses, the second hits; a changed value misses again.
GC=(GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=guardcache.test GIT_CONFIG_VALUE_0=first)
p5="$(profiles)"; a5="$(decide "$(push "$W" ep/07)" "${GC[@]}")"
p6="$(profiles)"; a6="$(decide "$(push "$W" ep/07)" "${GC[@]}")"
p7="$(profiles)"; a7="$(decide "$(push "$W" ep/07)" "${GC[@]/%first/second}")"
p8="$(profiles)"
[ "$a5$a6$a7" = allowallowallow ] && [ "$p6" -gt "$p5" ] && [ "$p7" -eq "$p6" ] && [ "$p8" -gt "$p7" ] \
    && ok "GIT_CONFIG_* variables: a key of their own, kept on the second call, a miss when a value changes" \
    || bad "GIT_CONFIG_* variables: $a5 $a6 $a7, bin/profile runs $p5 -> $p6 -> $p7 -> $p8"
[ -z "$(git -C "$W" status --porcelain)" ] && [ -z "$(git -C "$R" status --porcelain)" ] \
    && ok "the cache writes nothing into the repository or the worktree" || bad "the repository changed: $(git -C "$W" status --porcelain | head -3)"

# --- the profile file ---------------------------------------------------------------------------------------------------
same "a push into ep/07: allowed" "$(push "$W" ep/07)" allow
p4="$(profiles)"
vp_profile origin/trunk
same "the profile names origin/trunk as the base: a miss, the push into main allowed" "$(push "$W" main)" allow
same "and the push into trunk refused" "$(push "$W" trunk)" deny "$MAIN"
[ "$(profiles)" -gt "$p4" ] && ok "a changed profile file: bin/profile runs again" || bad "a changed profile file: bin/profile did not run again"
vp_profile origin/main
same "the profile names origin/main again: the push into main refused" "$(push "$W" main)" deny "$MAIN"

# --- the registry ---------------------------------------------------------------------------------------------------------
# X — a repository on the branch misc, not registered: section 6 is silent there.
X="$T/x"; git init -q -b main "$X" && printf 'x\n' >"$X/a.ts" && git -C "$X" add -A && git -C "$X" commit -q -m init && git -C "$X" checkout -q -b misc
mkdir -p "$HARNESS_HOME/projects/xp"
same "an unregistered repository: the push into main allowed (no profile)" "$(push "$X" main)" allow
same "the same call again: allowed" "$(push "$X" main)" allow
p0="$(profiles)"; decide "$(push "$X" main)" >/dev/null
[ "$(profiles)" -eq "$p0" ] && ok "an unregistered repository where git answered: exit 3 kept, no bin/profile on the next call" || bad "an unregistered repository: bin/profile ran again ($p0 -> $(profiles))"
printf '{"schema":2,"name":"xp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"}}\n' "$TICKETS" "$T/xwt" >"$HARNESS_HOME/projects/xp/profile.json"
registry ",{\"key\":\"xp\",\"match\":\"$X\",\"profile\":\"xp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
same "the registry adds the repository: a miss, the push into main refused" "$(push "$X" main)" deny "$MAIN"

# --- a profile file that appears for a name the registry has ---------------------------------------------------------------
Y="$T/y"; git init -q -b main "$Y" && printf 'x\n' >"$Y/a.ts" && git -C "$Y" add -A && git -C "$Y" commit -q -m init && git -C "$Y" checkout -q -b misc
registry ",{\"key\":\"xp\",\"match\":\"$X\",\"profile\":\"xp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}},{\"key\":\"yp\",\"match\":\"$Y\",\"profile\":\"yp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
same "a registered repository whose profile file is missing: allowed (bin/profile exit 3)" "$(push "$Y" main)" allow
same "the same call again: allowed" "$(push "$Y" main)" allow
mkdir -p "$HARNESS_HOME/projects/yp"
printf '{"schema":2,"name":"yp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"}}\n' "$TICKETS" "$T/ywt" >"$HARNESS_HOME/projects/yp/profile.json"
same "its profile file appears: a miss, the push into main refused" "$(push "$Y" main)" deny "$MAIN"

# --- a .git that appears below a kept folder ---------------------------------------------------------------------------------
# Z — a folder inside X that becomes a repository of its own after X's answer for it was kept: the answer is asked again
# (the registry matches X by the longest prefix, so the project stays xp and the answer stays a refusal).
Z="$X/inner"; mkdir -p "$Z"
same "a folder of X before it is a repository: the push into main refused (X's profile)" "$(push "$Z" main)" deny "$MAIN"
p0="$(profiles)"; decide "$(push "$Z" main)" >/dev/null
[ "$(profiles)" -eq "$p0" ] && ok "the same call again: kept, no bin/profile" || bad "a folder of X: bin/profile ran again ($p0 -> $(profiles))"
printf 'x\n' >"$Z/a.ts"; git init -q -b main "$Z" && git -C "$Z" add -A && git -C "$Z" commit -q -m init && git -C "$Z" checkout -q -b misc
p0="$(profiles)"
same "the folder becomes a repository: the same answer as without the cache" "$(push "$Z" main)" deny "$MAIN"
[ "$(profiles)" -gt "$p0" ] && ok "the folder becomes a repository: a miss, bin/profile runs again" || bad "the folder becomes a repository: bin/profile did not run again"

# --- what is never kept -------------------------------------------------------------------------------------------------------
# Each case starts from an empty cache, so the first call asks bin/profile. The profile names origin/trunk as the base,
# so the answer of a read profile (the push into main allowed) differs from the answer with no profile read (main and
# master refused).
vp_profile origin/trunk
rm -rf "$CACHE"
p0="$(profiles)"; a1="$(decide "$(push "$W" main)" GC_PROFILE_FAIL=1)"
p1="$(profiles)"; decide "$(push "$W" main)" GC_PROFILE_FAIL=1 >/dev/null
p2="$(profiles)"
[ "$p1" -gt "$p0" ] && [ "$p2" -gt "$p1" ] && [[ "$a1" == deny*"$MAIN"* ]] && ok "a failed bin/profile is not kept: asked again on the next call (refused meanwhile: main and master)" \
    || bad "a failed bin/profile: ${a1:0:200}, runs $p0 -> $p1 -> $p2 in two calls"
same "bin/profile answers again: the push into main allowed, as without the cache" "$(push "$W" main)" allow
rm -rf "$CACHE"
p0="$(profiles)"; decide "$(push "$W" main)" GIT_CEILING_DIRECTORIES="$T/none" >/dev/null; decide "$(push "$W" main)" GIT_CEILING_DIRECTORIES="$T/none" >/dev/null
[ "$(profiles)" -eq $((p0 + 2)) ] && ok "GIT_CEILING_DIRECTORIES set: the cache is off, bin/profile runs on each call" \
    || bad "GIT_CEILING_DIRECTORIES set: bin/profile runs $p0 -> $(profiles) in two calls"
# A profile file that changes while bin/profile runs: the answer may be the new file's, so it is not kept against the
# old one. A names origin/trunk (the push into main allowed), B origin/main (refused); after the run the file is A again,
# byte for byte.
rm -rf "$CACHE"
cp "$HARNESS_HOME/projects/vp/profile.json" "$T/profile-a.json"
vp_profile origin/main; cp "$HARNESS_HOME/projects/vp/profile.json" "$T/profile-b.json"
cp "$T/profile-a.json" "$HARNESS_HOME/projects/vp/profile.json"
got="$(decide "$(push "$W" main)" GC_PROFILE_SWAP="$(node_path "$T/profile-b.json")|$(node_path "$HARNESS_HOME/projects/vp/profile.json")")"
[[ "$got" == deny* ]] && ok "the profile changed while bin/profile ran: refused by the new file" || bad "the profile changed during the run: $got"
cp "$T/profile-a.json" "$HARNESS_HOME/projects/vp/profile.json"
p0="$(profiles)"
same "the old file back: allowed, the answer of the changed run was not kept" "$(push "$W" main)" allow
[ "$(profiles)" -gt "$p0" ] && ok "the old file back: bin/profile runs again" || bad "the old file back: bin/profile did not run"
vp_profile origin/main
if [ -n "$WINDOWS" ]; then echo "skip a refused folder: node on Windows cannot start the git stand-in"
else
    rm -rf "$CACHE"
    p0="$(profiles)"; decide "$(push "$W" main)" GC_GIT_REFUSE=1 >/dev/null; decide "$(push "$W" main)" GC_GIT_REFUSE=1 >/dev/null
    [ "$(profiles)" -eq $((p0 + 2)) ] && ok "git refuses a folder with a .git: not kept, bin/profile asked again on the next call" \
        || bad "git refused the folder: bin/profile runs $p0 -> $(profiles) in two calls"
    same "git answers again: the push into main refused, as without the cache" "$(push "$W" main)" deny "$MAIN"
    # O — a worktree of R outside R's folder, on the branch misc. While git refuses, bin/profile falls back to O's own
    # path, which no registry entry matches: exit 3, "no project". That answer must not be kept: with git healthy again
    # the push into main from O is refused, as without the cache.
    O="$T/outside"; git -C "$R" worktree add -q "$O" misc
    err="$(GC_GIT_REFUSE=1 node "$HARNESS/bin/profile" -C "$O" --json 2>&1 >/dev/null)"; rc=$?
    [ "$rc" = 3 ] && [[ "$err" == *"profile: git did not answer for "* ]] && ok "bin/profile while git refuses a folder with a .git: the same exit 3, and the line on stderr the cache looks for" \
        || bad "bin/profile while git refuses: exit $rc, stderr ${err:0:200}"
    rm -rf "$CACHE"
    got="$(decide "$(push "$O" main)" GC_GIT_REFUSE=1)"
    [ "$got" = allow ] && ok "while git refuses, a worktree outside the registry's folder is no project (allowed: the case the cache must not keep)" \
        || bad "the outside worktree while git refuses: ${got:0:200}"
    same "a worktree outside the registry's folder, after a call while git refused it: refused, as without the cache" \
        "$(push "$O" main)" deny "$MAIN"
    # WS — the common folder of a workspace profile wsp (two repositories ws/a and ws/b, no worktree.base); WO — a
    # worktree of R inside it, on the branch misc2. With git healthy WO is R's: vp names main only, so a push into master
    # goes on. While git refuses, bin/profile resolves WO by its own path, which lies in the workspace: wsp, whose main
    # branch git cannot tell, so main and master are refused. Neither that answer nor any other given while git refused
    # may be kept.
    WS="$T/ws"; mkdir -p "$WS/a" "$WS/b" "$HARNESS_HOME/projects/wsp"
    printf '{"schema":2,"name":"wsp","mode":"full"}\n' >"$HARNESS_HOME/projects/wsp/profile.json"
    registry ",{\"key\":\"wa\",\"match\":\"$WS/a\",\"profile\":\"wsp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}},{\"key\":\"wb\",\"match\":\"$WS/b\",\"profile\":\"wsp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
    git -C "$R" branch misc2 main; WO="$WS/o"; git -C "$R" worktree add -q "$WO" misc2
    rm -rf "$CACHE"
    got="$(decide "$(push "$WO" master)" GC_GIT_REFUSE=1)"
    [[ "$got" == deny*"$MAIN"* ]] && ok "while git refuses, a worktree in a workspace's folder takes the workspace profile (master refused: the case the cache must not keep)" \
        || bad "the workspace case does not happen while git refuses: ${got:0:200}"
    same "the guard after a call while git refused a worktree in a workspace's folder: master allowed, as without the cache" \
        "$(push "$WO" master)" allow
    # The same through stage-lines, which asks bin/profile through the asynchronous path of the cache and writes the
    # entry the guard reads.
    rm -rf "$CACHE"
    printf '{"hook_event_name":"UserPromptSubmit","session_id":"s1","cwd":%s,"prompt":"x"}' "$(q "$WO")" \
        | env GC_GIT_REFUSE=1 node "$HOOKS/stage-lines.mjs" >/dev/null 2>&1
    p0="$(profiles)"; got="$(decide "$(push "$WO" master)")"; p1="$(profiles)"
    [ "$got" = allow ] && ok "the guard after a stage-lines prompt while git refused: master allowed, as without the cache" \
        || bad "the guard after a stage-lines prompt while git refused: ${got:0:200}"
    [ "$p1" -gt "$p0" ] && ok "after a stage-lines prompt while git refused: the guard asks bin/profile again" \
        || bad "after a stage-lines prompt while git refused: bin/profile did not run (the entry was kept)"
    # LINK — a symbolic link to a folder of the worktree O: a cwd spelled through it, whose logical path has no .git above. A force push without a lease from there is
    # refused with git healthy; one call while git refused must not change that.
    LINK="$T/link"; ln -s "$O/.github" "$LINK"
    force() { printf '{"tool_name":"Bash","tool_input":{"command":"git push --force origin HEAD:misc"},"cwd":%s,%s}' "$(q "$1")" "$IMPL"; }
    rm -rf "$CACHE"
    decide "$(force "$LINK")" GC_GIT_REFUSE=1 >/dev/null
    same "a force push from a cwd linked into a worktree, after a call while git refused: refused, as without the cache" \
        "$(force "$LINK")" deny "lease"
    # The link pointed elsewhere: first into a folder of the unregistered X (no project: kept), then into O. Neither
    # spelling has a .git on its logical path, so only the resolved folder tells the two apart.
    mkdir -p "$X/sub"; rm -f "$LINK"; ln -s "$X/sub" "$LINK"
    registry
    same "a force push from a cwd linked into an unregistered repository: allowed (no project)" "$(force "$LINK")" allow
    rm -f "$LINK"; ln -s "$O/.github" "$LINK"
    same "the link now points into a worktree of R: a miss, refused, as without the cache" "$(force "$LINK")" deny "lease"
fi
registry

# --- the clean-up of the cache folder -----------------------------------------------------------------------------------------
# A write removes the entries older than a day, at most once an hour (the time of .swept). Each storing call below
# asks from a folder not asked before, so it misses and writes.
aged() { node -e 'const t = Date.now() / 1000 - Number(process.argv[2]); require("fs").utimesSync(process.argv[1], t, t)' "$(node_path "$1")" "$2"; }
mkdir -p "$CACHE"
OLD="$CACHE/profile-0000old.json"
printf '{"key":["x"],"deps":[],"value":null}\n' >"$OLD"; aged "$OLD" $((2 * 86400))
touch "$CACHE/.swept"
n0="$(entries)"; decide "$(push "$W/src" main)" >/dev/null
[ "$(entries)" -gt "$n0" ] && [ -f "$OLD" ] && ok "clean-up: a write within the hour of the last clean-up leaves the old entry" || bad "clean-up within the hour: entries $n0 -> $(entries), old entry $([ -f "$OLD" ] && echo kept || echo gone)"
aged "$CACHE/.swept" $((2 * 3600))
n0="$(entries)"; decide "$(push "$W/$GW" main)" >/dev/null
[ ! -f "$OLD" ] && [ "$(entries)" -ge "$n0" ] && ok "clean-up: an hour after the last one, a write removes the entry older than a day" || bad "clean-up: the old entry is still there"
[ "$(entries)" -ge 2 ] && ok "clean-up: the fresh entries stay ($(entries))" || bad "clean-up removed fresh entries: $(entries) left"

# --- a broken entry ----------------------------------------------------------------------------------------------------------
decide "$(push "$W" main)" >/dev/null
for f in $(find "$CACHE" -name '*.json'); do printf '{"key":' >"$f"; done
same "every entry broken: a miss, the push into main refused as before" "$(push "$W" main)" deny "$MAIN"
same "and the push into ep/07 allowed" "$(push "$W" ep/07)" allow

# --- the corpus: the same answers with the cache off, cold and warm -------------------------------------------------------
# Every command of the review corpus of section 2 and a set of pushes and a merge, as the Subagent in W. A node driver
# runs the guard on them, eight at a time; the three passes must print the same.
cat >"$T/corpus.js" <<'EOF'
const { spawn } = require("child_process")
const fs = require("fs")
const [guard, corpus, W, impl, out, mode] = process.argv.slice(2)
const agent = JSON.parse(`{${impl}}`)
const inputs = fs.readFileSync(corpus, "utf8").split("\n").filter(Boolean).map((l) => ({ tool_name: "Bash", tool_input: { command: JSON.parse(l).command }, cwd: W, ...agent }))
for (const command of [
    "git push origin HEAD:main",
    "git push origin HEAD:ep/07",
    "git push --force origin HEAD:ep/07",
    "git push --force-with-lease=ep/07:0123456789abcdef0123456789abcdef01234567 origin HEAD:ep/07",
    "git push origin :main",
    "gh pr merge 1",
    "gh pr merge 1 --admin",
])
    inputs.push({ tool_name: "Bash", tool_input: { command }, cwd: W, ...agent })
const env = { ...process.env, ...(mode === "off" ? { CLAUDE_HOOK_CACHE: "off" } : {}) }
delete env.WORFY_GUARD_LOG
const answers = new Array(inputs.length)
let next = 0
const one = () => {
    const k = next++
    if (k >= inputs.length) return Promise.resolve()
    return new Promise((done) => {
        const child = spawn(process.execPath, [guard], { env, stdio: ["pipe", "pipe", "ignore"] })
        let text = ""
        child.stdout.on("data", (d) => (text += d))
        child.on("close", (code) => {
            answers[k] = `${code}\t${text}`
            done()
        })
        child.stdin.end(JSON.stringify(inputs[k]))
    }).then(one)
}
Promise.all(Array.from({ length: 8 }, one)).then(() => {
    fs.writeFileSync(out, answers.join("\n") + "\n")
    console.log(`${inputs.length} ${answers.filter((a) => a.includes('"deny"')).length}`)
})
EOF
rm -rf "$CACHE"
counts_off="$(node "$T/corpus.js" "$GUARD" "$CORPUS" "$W" "$IMPL" "$T/off.txt" off)"
counts_cold="$(node "$T/corpus.js" "$GUARD" "$CORPUS" "$W" "$IMPL" "$T/cold.txt" on)"
counts_warm="$(node "$T/corpus.js" "$GUARD" "$CORPUS" "$W" "$IMPL" "$T/warm.txt" on)"
if cmp -s "$T/off.txt" "$T/cold.txt" && cmp -s "$T/off.txt" "$T/warm.txt" && [ "${counts_off#* }" -gt 0 ]; then
    ok "the corpus, the pushes and the merges (${counts_off% *} calls, ${counts_off#* } refused): the same answers with the cache off, cold and warm"
else
    bad "the corpus answers differ: off '$counts_off', cold '$counts_cold', warm '$counts_warm'; $(diff "$T/off.txt" "$T/warm.txt" | head -4)"
fi
# the section-6 commands of the set are answered as section 6 answers them, not only alike
tail -n 7 "$T/warm.txt" | grep -c '"deny"' | grep -qx 5 && ok "the set: the push into main, the force push, the removal of main and both merges refused; the push into ep/07 and the push with a lease allowed" \
    || bad "the set: $(tail -n 7 "$T/warm.txt" | cut -c1-120)"

# --- an entry another process has open (Windows: rename answers EPERM for that moment) ---------------------
. "$HARNESS/bin/tests/busy-rename.sh"
printf 'import(process.argv[2]).then(({ store, lookup }) => {\n    store("busy", ["k"], [], "kept")\n    console.log(lookup("busy", ["k"]))\n})\n' >"$T/busy-store.js"
got="$(busy_rename 5 .json "$T/busy.log" node "$T/busy-store.js" "$(node -p 'require("url").pathToFileURL(process.argv[1]).href' "$(node_path "$HOOKS/hook-cache.mjs")")")"
[ "$got" = kept ] && [ "$(busy_tries "$T/busy.log")" = 6 ] && ok "an entry another process has open: five renames refused, the sixth writes" \
    || bad "a busy entry: '$got', $(busy_tries "$T/busy.log") tries"

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(real_home_diff "$before" "$after")"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
