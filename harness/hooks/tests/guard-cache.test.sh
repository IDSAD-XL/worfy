#!/usr/bin/env bash
# Tests of the cache of hooks/guard.mjs (hooks/hook-cache.mjs): the profile of a folder
# (bin/profile -C <folder> --json) and the work tree of a folder (git rev-parse --show-toplevel --abbrev-ref HEAD) are
# kept between calls, in the gate state folder, while the files they were computed from stay the same.
#   - A second call in the same folder starts neither bin/profile nor that git rev-parse.
#   - A stale entry never lets through a call the guard refuses without the cache: a change of the branch, of the
#     profile file, of the registry, a profile file that appears for a registered name, a broken entry — each is a miss,
#     and the call gets the refusal it gets with the cache off (CLAUDE_HOOK_CACHE=off).
#   - Every command of guard-pipe-corpus.jsonl, and a set of edits of verification paths, gets the same answer with the
#     cache off, with a cold cache and with a warm one, run as a Subagent in a worktree of a registered project.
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

# The stand-ins that count: bin/profile through a node script that logs a line and runs the real one in its own process
# (the guard starts it with the node it runs on, so this works on Windows too); git through a shell script on EVAL_GIT,
# which node on Windows cannot start, so the git count is left out there.
PROFILE_LOG="$T/profile.log" GIT_LOG="$T/git.log"
cat >"$T/bin/profile-count.js" <<EOF
require("fs").appendFileSync($(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$PROFILE_LOG"), process.argv.slice(2).join(" ") + "\n")
// GC_PROFILE_FAIL: fail as a broken registry would; GC_PROFILE_SWAP=<from>|<to>: replace a file while it runs.
if (process.env.GC_PROFILE_FAIL) process.exit(1)
if (process.env.GC_PROFILE_SWAP) require("fs").copyFileSync(...process.env.GC_PROFILE_SWAP.split("|"))
process.argv.splice(1, 1, $(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$(node_path "$HARNESS/bin/profile")"))
require(process.argv[1])
EOF
export CLAUDE_PROFILE_BIN="$T/bin/profile-count.js"
if [ -z "$WINDOWS" ]; then
    REAL_GIT="$(command -v git)"
    printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s"\n# GC_GIT_REFUSE: refuse the folder, as git does one of another owner (exit 128).\nif [ -n "$GC_GIT_REFUSE" ]; then case "$*" in *show-toplevel*) exit 128 ;; esac; fi\nexec "%s" "$@"\n' "$GIT_LOG" "$REAL_GIT" >"$T/bin/git"
    chmod +x "$T/bin/git"
    export EVAL_GIT="$T/bin/git"
fi
profiles() { grep -c '' "$PROFILE_LOG" 2>/dev/null || echo 0; }
toplevels() { grep -c 'rev-parse --show-toplevel --abbrev-ref HEAD' "$GIT_LOG" 2>/dev/null || echo 0; }

# R — the main checkout of a Full project on main; W — a worktree of it on the branch of ticket ep 07, whose trail on
# origin/main names tools/check-run.mjs and the workflow file named.yml; the branch misc names no ticket.
R="$T/repo"; W="$R/.claude/worktrees/07"
GW=.github/workflows
git init -q -b main "$R"
git -C "$R" config core.autocrlf false
mkdir -p "$R/.scratch/ep/issues" "$R/$GW" "$R/tools" "$R/src"
printf '# 07: x\n\nStatus: claimed\n\n## Where in code\n\n- `tools/check-run.mjs`\n- `%s/named.yml`\n\n## Done when\n\n- [ ] x\n' "$GW" >"$R/.scratch/ep/issues/07-x.md"
printf 'on: push\n' >"$R/$GW/main.yml"
printf 'export const a = 1\n' >"$R/src/a.ts"
printf '.claude/\n' >"$R/.gitignore"
git -C "$R" add -A && git -C "$R" commit -q -m init
git -C "$R" update-ref refs/remotes/origin/main HEAD
git -C "$R" branch misc main
git -C "$R" worktree add -q -b ep/07 "$W" main

TICKETS='"tickets":{"root":".scratch/","path":".scratch/<epic>/issues/NN-*.md","branch":"<epic>/<NN>","trail_section":"## Where in code"}'
vp_profile() { # <verification paths as a JSON array>
    printf '{"schema":2,"name":"vp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"},"verification":{"paths":%s}}\n' \
        "$TICKETS" "$R/.claude/worktrees" "$1" >"$HARNESS_HOME/projects/vp/profile.json"
}
registry() { # <extra registry entries, each starting with a comma>
    printf '{"repos":[{"key":"vp","match":"%s","profile":"vp","pm":"npm","root":{},"workspace":{}}%s]}\n' "$R" "${1:-}" >"$HARNESS_HOME/gate/config.json"
}
vp_profile '["tools/check-*.mjs"]'
registry

IMPL='"agent_type":"worfy:implementer","agent_id":"a4010b9effb32dff6"'
q() { jq -Rn --arg v "$1" '$v'; }   # a JSON string
edit() { printf '{"tool_name":"Edit","tool_input":{"file_path":%s,"old_string":"a","new_string":"b"},"cwd":%s,%s}' "$(q "$1")" "$(q "$2")" "$IMPL"; }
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

# --- a second call in the same folder ------------------------------------------------------------------------------
RUN="$W/tools/check-run.mjs"
p0="$(profiles)"; g0="$(toplevels)"
got="$(decide "$(edit "$RUN" "$W")")"
p1="$(profiles)"; g1="$(toplevels)"
[ "$got" = allow ] && [ "$p1" -gt "$p0" ] && [ "$(entries)" -ge 2 ] && ok "first call: bin/profile runs, the profile and the work tree are kept in the gate state folder ($(entries) entries)" \
    || bad "first call: $got, bin/profile runs $p0 -> $p1, $(entries) entries in $CACHE"
got="$(decide "$(edit "$RUN" "$W")")"
p2="$(profiles)"; g2="$(toplevels)"
[ "$got" = allow ] && [ "$p2" -eq "$p1" ] && ok "second call in the same folder: no bin/profile (still $p2 runs), the same answer" \
    || bad "second call: $got, bin/profile runs $p1 -> $p2"
if [ -n "$WINDOWS" ]; then echo "skip the git count: node on Windows cannot start a shell script as EVAL_GIT"
else
    [ "$g1" -gt "$g0" ] && [ "$g2" -eq "$g1" ] && ok "second call in the same folder: no git rev-parse --show-toplevel (runs $g0 -> $g1 -> $g2)" \
        || bad "git rev-parse --show-toplevel runs $g0 -> $g1 -> $g2"
fi
# GIT_CONFIG_* variables (the shell tests of the repository run with some, test/git-env.ts) are part of the key: the
# first call with them misses, the second hits; a changed value misses again.
GC=(GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=guardcache.test GIT_CONFIG_VALUE_0=first)
p5="$(profiles)"; a5="$(decide "$(edit "$RUN" "$W")" "${GC[@]}")"
p6="$(profiles)"; a6="$(decide "$(edit "$RUN" "$W")" "${GC[@]}")"
p7="$(profiles)"; a7="$(decide "$(edit "$RUN" "$W")" "${GC[@]/%first/second}")"
p8="$(profiles)"
[ "$a5$a6$a7" = allowallowallow ] && [ "$p6" -gt "$p5" ] && [ "$p7" -eq "$p6" ] && [ "$p8" -gt "$p7" ] \
    && ok "GIT_CONFIG_* variables: a key of their own, kept on the second call, a miss when a value changes" \
    || bad "GIT_CONFIG_* variables: $a5 $a6 $a7, bin/profile runs $p5 -> $p6 -> $p7 -> $p8"
[ -z "$(git -C "$W" status --porcelain)" ] && [ -z "$(git -C "$R" status --porcelain)" ] \
    && ok "the cache writes nothing into the repository or the worktree" || bad "the repository changed: $(git -C "$W" status --porcelain | head -3)"

# --- the branch -------------------------------------------------------------------------------------------------------
git -C "$W" checkout -q misc
p3="$(profiles)"; g3="$(toplevels)"
same "another branch in the same tree: a miss, refused as without the cache (the branch names no ticket)" "$(edit "$RUN" "$W")" deny "the branch misc names no ticket"
[ -n "$WINDOWS" ] || { [ "$(toplevels)" -gt "$g3" ] && ok "another branch: git rev-parse runs again" || bad "another branch: git rev-parse did not run again"; }
git -C "$W" checkout -q ep/07
same "back on ep/07: allowed again" "$(edit "$RUN" "$W")" allow
same "a detached HEAD (a review tree): refused" "$(git -C "$W" checkout -q --detach && edit "$RUN" "$W")" deny "detached HEAD"
git -C "$W" checkout -q ep/07

# --- the profile file ---------------------------------------------------------------------------------------------------
same "src/a.ts is no verification path: allowed" "$(edit "$W/src/a.ts" "$W")" allow
p4="$(profiles)"
vp_profile '["tools/check-*.mjs","src/*.ts"]'
same "the profile adds src/*.ts to verification.paths: a miss, refused" "$(edit "$W/src/a.ts" "$W")" deny "src/a.ts is a verification path"
[ "$(profiles)" -gt "$p4" ] && ok "a changed profile file: bin/profile runs again" || bad "a changed profile file: bin/profile did not run again"
vp_profile '["tools/check-*.mjs"]'
same "the profile drops it again: allowed" "$(edit "$W/src/a.ts" "$W")" allow

# --- the registry ---------------------------------------------------------------------------------------------------------
# X — a repository on a branch that names no ticket, not registered: the section is silent there.
X="$T/x"; git init -q -b main "$X" && mkdir -p "$X/$GW" && printf 'on: push\n' >"$X/$GW/a.yml" && git -C "$X" add -A && git -C "$X" commit -q -m init && git -C "$X" checkout -q -b misc
mkdir -p "$HARNESS_HOME/projects/xp"
same "an unregistered repository: allowed (no profile)" "$(edit "$X/$GW/a.yml" "$X")" allow
same "the same call again: allowed" "$(edit "$X/$GW/a.yml" "$X")" allow
p0="$(profiles)"; decide "$(edit "$X/$GW/a.yml" "$X")" >/dev/null
[ "$(profiles)" -eq "$p0" ] && ok "an unregistered repository where git answered: exit 3 kept, no bin/profile on the next call" || bad "an unregistered repository: bin/profile ran again ($p0 -> $(profiles))"
printf '{"schema":2,"name":"xp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"}}\n' "$TICKETS" "$T/xwt" >"$HARNESS_HOME/projects/xp/profile.json"
registry ",{\"key\":\"xp\",\"match\":\"$X\",\"profile\":\"xp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
same "the registry adds the repository: a miss, refused" "$(edit "$X/$GW/a.yml" "$X")" deny "names no ticket"

# --- a profile file that appears for a name the registry has ---------------------------------------------------------------
Y="$T/y"; git init -q -b main "$Y" && mkdir -p "$Y/$GW" && printf 'on: push\n' >"$Y/$GW/a.yml" && git -C "$Y" add -A && git -C "$Y" commit -q -m init && git -C "$Y" checkout -q -b misc
registry ",{\"key\":\"xp\",\"match\":\"$X\",\"profile\":\"xp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}},{\"key\":\"yp\",\"match\":\"$Y\",\"profile\":\"yp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
same "a registered repository whose profile file is missing: allowed (bin/profile exit 3)" "$(edit "$Y/$GW/a.yml" "$Y")" allow
same "the same call again: allowed" "$(edit "$Y/$GW/a.yml" "$Y")" allow
mkdir -p "$HARNESS_HOME/projects/yp"
printf '{"schema":2,"name":"yp","mode":"full",%s,"worktree":{"root":"%s","base":"origin/main","implementer":"x","reviewer":"x"}}\n' "$TICKETS" "$T/ywt" >"$HARNESS_HOME/projects/yp/profile.json"
same "its profile file appears: a miss, refused" "$(edit "$Y/$GW/a.yml" "$Y")" deny "names no ticket"

# --- a .git that appears below a kept folder ---------------------------------------------------------------------------------
# Z — a folder inside X that becomes a repository of its own after X's answer for it was kept: git now answers Z, and
# from Z's root the workflow file b.yml is a verification path (from X's root, inner/.github/… is none).
Z="$X/inner"; mkdir -p "$Z/$GW" && printf 'on: push\n' >"$Z/$GW/b.yml"
same "a folder of X before it is a repository: the workflow file inner/…/b.yml is no verification path, allowed" "$(edit "$Z/$GW/b.yml" "$X")" allow
same "the same call again: allowed" "$(edit "$Z/$GW/b.yml" "$X")" allow
git init -q -b main "$Z" && git -C "$Z" add -A && git -C "$Z" commit -q -m init && git -C "$Z" checkout -q -b misc
same "the folder becomes a repository: a miss, refused from its own root" "$(edit "$Z/$GW/b.yml" "$X")" deny "names no ticket"

# --- what is never kept -------------------------------------------------------------------------------------------------------
# Each case starts from an empty cache, so the first call asks bin/profile and git.
SRC="$W/src/a.ts"
rm -rf "$CACHE"
# Each call asks at least once; one call may ask twice: with no profile the guard also asks for its cwd (guard.mjs,
# `own`), and on Windows that is another spelling of the same folder (git prints D:/…, the cwd is D:\… or /d/…).
p0="$(profiles)"; decide "$(edit "$SRC" "$W")" GC_PROFILE_FAIL=1 >/dev/null
p1="$(profiles)"; decide "$(edit "$SRC" "$W")" GC_PROFILE_FAIL=1 >/dev/null
p2="$(profiles)"
[ "$p1" -gt "$p0" ] && [ "$p2" -gt "$p1" ] && ok "a failed bin/profile is not kept: asked again on the next call" \
    || bad "a failed bin/profile: runs $p0 -> $p1 -> $p2 in two calls"
same "bin/profile answers again: allowed, as without the cache" "$(edit "$SRC" "$W")" allow
rm -rf "$CACHE"
p0="$(profiles)"; decide "$(edit "$SRC" "$W")" GIT_CEILING_DIRECTORIES="$T/none" >/dev/null; decide "$(edit "$SRC" "$W")" GIT_CEILING_DIRECTORIES="$T/none" >/dev/null
[ "$(profiles)" -eq $((p0 + 2)) ] && ok "GIT_CEILING_DIRECTORIES set: the cache is off, bin/profile runs on each call" \
    || bad "GIT_CEILING_DIRECTORIES set: bin/profile runs $p0 -> $(profiles) in two calls"
# A profile file that changes while bin/profile runs: the answer may be the new file's, so it is not kept against the
# old one. B adds src/*.ts to the verification paths; after the run the file is A again, byte for byte.
rm -rf "$CACHE"
cp "$HARNESS_HOME/projects/vp/profile.json" "$T/profile-a.json"
vp_profile '["tools/check-*.mjs","src/*.ts"]'; cp "$HARNESS_HOME/projects/vp/profile.json" "$T/profile-b.json"
cp "$T/profile-a.json" "$HARNESS_HOME/projects/vp/profile.json"
got="$(decide "$(edit "$SRC" "$W")" GC_PROFILE_SWAP="$(node_path "$T/profile-b.json")|$(node_path "$HARNESS_HOME/projects/vp/profile.json")")"
[[ "$got" == deny* ]] && ok "the profile changed while bin/profile ran: refused by the new file" || bad "the profile changed during the run: $got"
cp "$T/profile-a.json" "$HARNESS_HOME/projects/vp/profile.json"
p0="$(profiles)"
same "the old file back: allowed, the answer of the changed run was not kept" "$(edit "$SRC" "$W")" allow
[ "$(profiles)" -gt "$p0" ] && ok "the old file back: bin/profile runs again" || bad "the old file back: bin/profile did not run"
if [ -n "$WINDOWS" ]; then echo "skip a refused folder: node on Windows cannot start the git stand-in"
else
    rm -rf "$CACHE"
    g0="$(toplevels)"; decide "$(edit "$SRC" "$W")" GC_GIT_REFUSE=1 >/dev/null; decide "$(edit "$SRC" "$W")" GC_GIT_REFUSE=1 >/dev/null
    [ "$(toplevels)" -eq $((g0 + 2)) ] && ok "git refuses a folder with a .git: not kept, git asked again on the next call" \
        || bad "git refused the folder: rev-parse runs $g0 -> $(toplevels) in two calls"
    same "git answers again: allowed, as without the cache" "$(edit "$SRC" "$W")" allow
    # O — a worktree of R outside R's folder, on the branch misc. While git refuses, bin/profile falls back to O's own
    # path, which no registry entry matches: exit 3, "no project". That answer must not be kept: with git healthy again
    # the edit of a workflow file in O is refused, as without the cache.
    O="$T/outside"; git -C "$R" worktree add -q "$O" misc
    err="$(GC_GIT_REFUSE=1 node "$HARNESS/bin/profile" -C "$O" --json 2>&1 >/dev/null)"; rc=$?
    [ "$rc" = 3 ] && [[ "$err" == *"profile: git did not answer for "* ]] && ok "bin/profile while git refuses a folder with a .git: the same exit 3, and the line on stderr the cache looks for" \
        || bad "bin/profile while git refuses: exit $rc, stderr ${err:0:200}"
    rm -rf "$CACHE"
    decide "$(edit "$O/$GW/main.yml" "$O")" GC_GIT_REFUSE=1 >/dev/null
    same "a worktree outside the registry's folder, after a call while git refused it: refused, as without the cache" \
        "$(edit "$O/$GW/main.yml" "$O")" deny
    # WS — the common folder of a workspace profile wsp (two repositories ws/a and ws/b, no tickets); WO — a worktree of
    # R inside it, on the branch misc2. With git healthy WO is R's (refused: misc2 names no ticket). While git refuses,
    # bin/profile resolves WO by its own path, which lies in the workspace: exit 0 with wsp, which checks no paths.
    # Neither that answer nor any other given while git refused may be kept.
    WS="$T/ws"; mkdir -p "$WS/a" "$WS/b" "$HARNESS_HOME/projects/wsp"
    printf '{"schema":2,"name":"wsp","mode":"full"}\n' >"$HARNESS_HOME/projects/wsp/profile.json"
    registry ",{\"key\":\"wa\",\"match\":\"$WS/a\",\"profile\":\"wsp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}},{\"key\":\"wb\",\"match\":\"$WS/b\",\"profile\":\"wsp\",\"pm\":\"npm\",\"root\":{},\"workspace\":{}}"
    git -C "$R" branch misc2 main; WO="$WS/o"; git -C "$R" worktree add -q "$WO" misc2
    rm -rf "$CACHE"
    got="$(decide "$(edit "$WO/$GW/main.yml" "$WO")" GC_GIT_REFUSE=1)"
    [ "$got" = allow ] && ok "while git refuses, a worktree in a workspace's folder takes the workspace profile (allowed: the case the cache must not keep)" \
        || bad "the workspace case does not happen while git refuses: $got"
    same "the guard after a call while git refused a worktree in a workspace's folder: refused, as without the cache" \
        "$(edit "$WO/$GW/main.yml" "$WO")" deny "names no ticket"
    # The same through stage-lines, which asks bin/profile through the asynchronous path of the cache and writes the
    # entry the guard reads.
    rm -rf "$CACHE"
    printf '{"hook_event_name":"UserPromptSubmit","session_id":"s1","cwd":%s,"prompt":"x"}' "$(q "$WO")" \
        | env GC_GIT_REFUSE=1 node "$HOOKS/stage-lines.mjs" >/dev/null 2>&1
    p0="$(profiles)"; got="$(decide "$(edit "$WO/$GW/main.yml" "$WO")")"; p1="$(profiles)"
    [[ "$got" == deny*"names no ticket"* ]] && ok "the guard after a stage-lines prompt while git refused: refused, as without the cache" \
        || bad "the guard after a stage-lines prompt while git refused: ${got:0:200}"
    [ "$p1" -gt "$p0" ] && ok "after a stage-lines prompt while git refused: the guard asks bin/profile again" \
        || bad "after a stage-lines prompt while git refused: bin/profile did not run (the entry was kept)"
    # LINK — a symbolic link to a folder of the worktree O: a cwd spelled through it, whose logical path has no .git above. A force push without a lease from there is
    # refused with git healthy; one call while git refused must not change that.
    LINK="$T/link"; ln -s "$O/.github" "$LINK"
    push() { printf '{"tool_name":"Bash","tool_input":{"command":"git push --force origin HEAD:misc"},"cwd":%s,%s}' "$(q "$1")" "$IMPL"; }
    rm -rf "$CACHE"
    decide "$(push "$LINK")" GC_GIT_REFUSE=1 >/dev/null
    same "a force push from a cwd linked into a worktree, after a call while git refused: refused, as without the cache" \
        "$(push "$LINK")" deny "lease"
    # The link pointed elsewhere: first into a folder of the unregistered X (no project: kept), then into O. Neither
    # spelling has a .git on its logical path, so only the resolved folder tells the two apart.
    mkdir -p "$X/sub"; rm -f "$LINK"; ln -s "$X/sub" "$LINK"
    same "a force push from a cwd linked into an unregistered repository: allowed (no project)" "$(push "$LINK")" allow
    rm -f "$LINK"; ln -s "$O/.github" "$LINK"
    same "the link now points into a worktree of R: a miss, refused, as without the cache" "$(push "$LINK")" deny "lease"
fi

# --- the clean-up of the cache folder -----------------------------------------------------------------------------------------
# A write removes the entries older than a day, at most once an hour (the time of .swept). Each storing call below
# asks from a folder not asked before, so it misses and writes.
aged() { node -e 'const t = Date.now() / 1000 - Number(process.argv[2]); require("fs").utimesSync(process.argv[1], t, t)' "$(node_path "$1")" "$2"; }
OLD="$CACHE/tree-0000old.json"
printf '{"key":["x"],"deps":[],"value":null}\n' >"$OLD"; aged "$OLD" $((2 * 86400))
touch "$CACHE/.swept"
n0="$(entries)"; decide "$(edit "$RUN" "$W")" >/dev/null
[ "$(entries)" -gt "$n0" ] && [ -f "$OLD" ] && ok "clean-up: a write within the hour of the last clean-up leaves the old entry" || bad "clean-up within the hour: entries $n0 -> $(entries), old entry $([ -f "$OLD" ] && echo kept || echo gone)"
aged "$CACHE/.swept" $((2 * 3600))
n0="$(entries)"; decide "$(edit "$W/$GW/named.yml" "$W")" >/dev/null
[ ! -f "$OLD" ] && [ "$(entries)" -ge "$n0" ] && ok "clean-up: an hour after the last one, a write removes the entry older than a day" || bad "clean-up: the old entry is still there"
[ "$(entries)" -ge 2 ] && ok "clean-up: the fresh entries stay ($(entries))" || bad "clean-up removed fresh entries: $(entries) left"

# --- a broken entry ----------------------------------------------------------------------------------------------------------
for f in $(find "$CACHE" -name '*.json'); do printf '{"key":' >"$f"; done
same "every entry broken: a miss, refused as before" "$(edit "$W/$GW/main.yml" "$W")" deny "does not name it"
same "and allowed where the trail names the path" "$(edit "$W/$GW/named.yml" "$W")" allow

# --- the corpus: the same answers with the cache off, cold and warm -------------------------------------------------------
# Every command of the review corpus of section 2 and a set of edits, as the Subagent of ep 07 in W. A node driver runs
# the guard on them, eight at a time; the three passes must print the same.
cat >"$T/corpus.js" <<'EOF'
const { spawn } = require("child_process")
const fs = require("fs")
const [guard, corpus, W, impl, out, mode] = process.argv.slice(2)
const agent = JSON.parse(`{${impl}}`)
const inputs = fs.readFileSync(corpus, "utf8").split("\n").filter(Boolean).map((l) => ({ tool_name: "Bash", tool_input: { command: JSON.parse(l).command }, cwd: W, ...agent }))
for (const file of ["tools/check-run.mjs", "tools/check-new.mjs", ".github/workflows/" + "main.yml", ".github/workflows/" + "named.yml", "src/a.ts", ".claude/settings.json"]) {
    inputs.push({ tool_name: "Edit", tool_input: { file_path: `${W}/${file}`, old_string: "a", new_string: "b" }, cwd: W, ...agent })
    inputs.push({ tool_name: "Bash", tool_input: { command: `echo x > ${file}` }, cwd: W, ...agent })
}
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
    ok "the corpus and the edits (${counts_off% *} calls, ${counts_off#* } refused): the same answers with the cache off, cold and warm"
else
    bad "the corpus answers differ: off '$counts_off', cold '$counts_cold', warm '$counts_warm'; $(diff "$T/off.txt" "$T/warm.txt" | head -4)"
fi

# --- the real home -----------------------------------------------------------------------
after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$before" = "$after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(real_home_diff "$before" "$after")"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
