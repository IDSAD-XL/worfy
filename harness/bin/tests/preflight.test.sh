#!/usr/bin/env bash
# Tests of harness/bin/preflight on temporary repositories. Run: bash harness/bin/tests/preflight.test.sh;
# exit code 0 — everything passed.
#
# The registry and profiles are temporary (CLAUDE_GATE_CONFIG, CLAUDE_PROFILES_DIR, bin/profile understands them),
# and so are HOME, HARNESS_HOME and CLAUDE_CONFIG_DIR: the lock step (worktree-lock) writes under HARNESS_HOME,
# which used to be the real ~/.claude/worfy-harness. The real one is compared with a snapshot at the end.
# Behaviour on a live project is checked by comparison with earlier output, not here: it depends on
# the live origin/main.
set -u
# The scripts under test are the copies next to this test (harness/); BIN_DIR and HOOKS_DIR
# point it at another copy.
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
HOOKS="${HOOKS_DIR:-$HARNESS/hooks}"
PF="$BIN/preflight"
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
# Git Bash on Windows: `pwd -W` prints C:/…, the spelling git prints and node reads; the registry's "match"
# and the profiles' paths must be in it. TP is the same folder for PATH, where C:/… cannot stand.
T="$(mktemp -d)"; TP="$(cd "$T" && pwd -P)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
# A path as profile prints it: with backslashes on Windows (cygpath exists there), unchanged elsewhere; preflight
# prints the Workflow folder that way and joins its ADR directory with /.
printed() { cygpath -w "$1" 2>/dev/null || printf '%s' "$1"; }
trap 'rm -rf "$T"' EXIT
. "$(dirname "$0")/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME" "$T")"
export HOME="$T/home" HARNESS_HOME="$T/hh" CLAUDE_CONFIG_DIR="$T/claude-config"
mkdir -p "$HOME" "$HARNESS_HOME" "$CLAUDE_CONFIG_DIR"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
# preflight asks gh for the open PRs (and, for a github.com origin, the active account): a stub named gh first on
# PATH answers instead, logging its arguments to $GH_STUB_LOG and refusing (exit 1), as a real gh refuses in these
# repositories whose origin is a local folder; the PR line stays "gh unavailable: …". preflight is a node script
# and starts gh itself: on macOS and Linux node finds the stub on PATH; on Windows node's lookup takes gh.exe only,
# so $PREFLIGHT_GH names a node stand-in that runs the stub, and a refusing gh.exe next to the stub covers a bare
# lookup. The guard stops the test before any check if another gh could be started.
. "$(dirname "$0")/gh-stand-in.sh"
unset PREFLIGHT_GH
mkdir -p "$TP/stubs"
# With $GH_STUB_JSON set, the stub answers `gh pr list` with that file instead of refusing.
printf '#!/usr/bin/env bash\necho "$*" >>"$GH_STUB_LOG"\n[ -n "${GH_STUB_JSON:-}" ] && [ "$1 $2" = "pr list" ] && { cat "$GH_STUB_JSON"; exit 0; }\necho "gh stub: no GitHub in the tests" >&2\nexit 1\n' >"$TP/stubs/gh"
chmod +x "$TP/stubs/gh"; refusing_gh_exe "$TP/stubs/gh"
export PATH="$TP/stubs:$PATH" GH_STUB_LOG="$TP/gh-stub.log"
if on_windows; then node_stand_in "$TP/stubs/gh" "$TP/stubs/gh.mjs"; export PREFLIGHT_GH="$TP/stubs/gh.mjs"; fi
gh_guard PREFLIGHT_GH "$TP/stubs/gh" "$TP/stubs/gh.mjs"

export CLAUDE_GATE_CONFIG="$T/config.json" CLAUDE_PROFILES_DIR="$T/profiles"
mkdir -p "$T/nogit" "$T/unreg" "$T/reg" "$T/profiles/t"
git -C "$T/unreg" init -q && git -C "$T/unreg" commit -q --allow-empty -m init
# A registered project without ADRs and migrations, with one epic "x" of one open ticket, with
# origin in a local bare repository.
git init -q --bare "$T/origin.git"
git -C "$T/reg" init -q -b main
mkdir -p "$T/reg/.scratch/x/issues"
printf '# 01 — a ticket\n\nStatus: open\n' >"$T/reg/.scratch/x/issues/01-a.md"
git -C "$T/reg" add -A && git -C "$T/reg" -c user.email=t@t -c user.name=t commit -q -m init
git -C "$T/reg" remote add origin "$T/origin.git" && git -C "$T/reg" push -q origin main 2>/dev/null
git -C "$T/reg" fetch -q origin
printf '{"repos":[{"key":"t","match":"%s","profile":"t","pm":"npm"}]}\n' "$T/reg" >"$CLAUDE_GATE_CONFIG"
printf '{"schema":1,"name":"t","worktree":{"base":"origin/main"},"numbering":{"adr":null,"migrations":null},"docs":{"adr_dir":null},"tickets":{"epic_status":null}}\n' \
    >"$T/profiles/t/profile.json"
: >"$T/profiles/t/rules.md"

# 1. An unregistered git repository: usage error, exit 2, a clear message.
err="$(cd "$T/unreg" && node "$PF" --no-fetch 2>&1 >/dev/null)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$err" == *"project not registered"* ]] && ok "unregistered repo -> exit 2 + message" \
    || bad "unregistered repo: exit $rc, err: ${err:0:300}"

# 1a. An unregistered git repository inside a profile's common directory (next to two
# repositories of the profile, itself not in the registry): also "not registered", not the neighbours' profile.
mkdir -p "$T/ws/a" "$T/ws/b" "$T/ws/foreign" "$T/profiles/w"
for d in a b foreign; do git -C "$T/ws/$d" init -q -b main && git -C "$T/ws/$d" commit -q --allow-empty -m init; done
printf '{"schema":1,"name":"w"}\n' >"$T/profiles/w/profile.json"
printf '{"repos":[{"key":"a","match":"%s","profile":"w"},{"key":"b","match":"%s","profile":"w"}]}\n' "$T/ws/a" "$T/ws/b" >"$T/ws.json"
err="$(cd "$T/ws/foreign" && CLAUDE_GATE_CONFIG="$T/ws.json" node "$PF" --no-fetch 2>&1 >/dev/null)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$err" == *"project not registered"* ]] && ok "unregistered repo inside a workspace -> exit 2" \
    || bad "foreign repo in workspace: exit $rc, err: ${err:0:300}"

# 2. A non-git directory — also exit 2.
err="$(cd "$T/nogit" && node "$PF" --no-fetch 2>&1 >/dev/null)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$err" == *"not a git repository"* ]] && ok "non-git dir -> exit 2" || bad "non-git dir: exit $rc, err: ${err:0:200}"

# 3. A registered project without ADRs/migrations: steps skipped with a line, the epics come from the
# Harness's own epic-status (the profile names none), verdict GO.
out="$(cd "$T/reg" && CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] \
   && [[ "$out" == *"ADR: no ADR directory in the profile"* ]] && [[ "$out" == *"migrations: no migrations journal in the profile"* ]] \
   && [[ "$out" == *"epics: 1, in progress 1"* ]] && [[ "$out" != *"no epic summary"* ]] && [[ "$out" == *"origin/main: "* ]]; then
    ok "registered, no numbering -> steps skipped aloud, GO exit 0"
else bad "registered no numbering: exit $rc, out: ${out:0:600}"; fi

# 4. The same project with --epic, its profile without tickets.epic_status: the epic is checked through
# the Harness's own epic-status, not BLOCKED.
out="$(cd "$T/reg" && CLAUDE_SESSION_ID= node "$PF" --no-fetch --epic x 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"epic: "*"x 0/1"* ]] \
    && ok "--epic without epic_status in the profile -> checked by the Harness's epic-status, GO" \
    || bad "--epic without epic_status: exit $rc, out: ${out:0:400}"

# 4a. An epic that does not exist: epic-status refuses, preflight BLOCKED with its reason, exit 1.
out="$(cd "$T/reg" && CLAUDE_SESSION_ID= node "$PF" --no-fetch --epic nope 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$(printf '%s\n' "$out" | tail -1)" == "BLOCKED: epic-status nope: "* ]] \
    && ok "--epic of a missing epic -> BLOCKED by epic-status, exit 1" || bad "--epic missing epic: exit $rc, out: ${out:0:400}"

# 4a'. A registered project with no tickets folder at all: --epic is BLOCKED too, a run without an epic is GO as before.
git -C "$T" init -q -b main empty && git -C "$T/empty" commit -q --allow-empty -m init
git -C "$T/empty" remote add origin "$T/origin.git" && git -C "$T/empty" fetch -q origin
git -C "$T/empty" reset -q --hard origin/main && git -C "$T/empty" rm -rq .scratch && git -C "$T/empty" commit -q -m "no tickets"
printf '{"repos":[{"key":"t","match":"%s","profile":"t"}]}\n' "$T/empty" >"$T/empty.json"
out="$(cd "$T/empty" && CLAUDE_GATE_CONFIG="$T/empty.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch --epic some-epic 2>&1)"; rc=$?
[ ! -e "$T/empty/.scratch" ] && [ "$rc" -eq 1 ] && [[ "$(printf '%s\n' "$out" | tail -1)" == 'BLOCKED: epic-status some-epic: no epic "some-epic": no tickets folder '* ]] \
    && ok "--epic without a tickets folder -> BLOCKED by epic-status, exit 1" || bad "--epic without a tickets folder: exit $rc, out: ${out:0:600}"
out="$(cd "$T/empty" && CLAUDE_GATE_CONFIG="$T/empty.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"epics: outside tickets (no "* ]] \
    && ok "no --epic, no tickets folder -> GO" || bad "no --epic, no tickets folder: exit $rc, out: ${out:0:600}"

# 4b. A profile that still names an epic summary of its own (schema 1, a stale path) is not consulted.
printf '{"schema":1,"name":"t","worktree":{"base":"origin/main"},"numbering":{"adr":null,"migrations":null},"docs":{"adr_dir":null},"tickets":{"epic_status":"/nonexistent/epic-status"}}\n' \
    >"$T/profiles/t/profile.json"
out="$(cd "$T/reg" && CLAUDE_SESSION_ID= node "$PF" --no-fetch --epic x 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" != *"/nonexistent/"* ]] \
    && ok "tickets.epic_status in the profile is ignored" || bad "stale epic_status: exit $rc, out: ${out:0:400}"

# 4c. Repositories whose main branch is master, in a profile with worktree.base null (a project of several repositories):
# the base is not guessed as origin/main. ext — a clone, origin/HEAD -> origin/master; srv — no
# origin/HEAD, layout.repos.srv.default_branch is master; bare — neither, so origin/main as before.
mkdir -p "$T/m" "$T/profiles/m"
for r in ext srv bare; do
    git init -q --bare -b master "$T/m/$r.git"
    git -C "$T/m" init -q -b master "seed-$r" && git -C "$T/m/seed-$r" -c user.email=t@t -c user.name=t commit -q --allow-empty -m init
    git -C "$T/m/seed-$r" push -q "$T/m/$r.git" master 2>/dev/null
done
git clone -q "$T/m/ext.git" "$T/m/ext" 2>/dev/null
for r in srv bare; do
    git -C "$T/m" init -q -b master "$r" && git -C "$T/m/$r" remote add origin "$T/m/$r.git" && git -C "$T/m/$r" fetch -q origin
    git -C "$T/m/$r" reset -q --hard origin/master
    # git 2.48+ sets origin/HEAD on fetch; these two must have none.
    git -C "$T/m/$r" remote set-head origin -d >/dev/null 2>&1
    git -C "$T/m/$r" config remote.origin.followRemoteHEAD never
done
printf '{"schema":1,"name":"m","worktree":{"base":null},"layout":{"repos":{"srv":{"default_branch":"master"}}},"numbering":{"adr":null,"migrations":null},"docs":{"adr_dir":null}}\n' \
    >"$T/profiles/m/profile.json"
printf '{"repos":[{"key":"ext","match":"%s","profile":"m"},{"key":"srv","match":"%s","profile":"m"},{"key":"bare","match":"%s","profile":"m"}]}\n' \
    "$T/m/ext" "$T/m/srv" "$T/m/bare" >"$T/m.json"
for r in ext srv; do
    out="$(cd "$T/m/$r" && CLAUDE_GATE_CONFIG="$T/m.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
    [ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"origin/master: "* ]] \
        && ok "worktree.base null, main branch master ($r) -> base origin/master, GO" \
        || bad "master base ($r): exit $rc, out: ${out:0:500}"
done
out="$(cd "$T/m/bare" && CLAUDE_GATE_CONFIG="$T/m.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$(printf '%s\n' "$out" | tail -1)" == "BLOCKED: "*"no ref origin/main"* ]] \
    && ok "worktree.base null, no origin/HEAD, no layout.repos -> origin/main (BLOCKED here)" \
    || bad "no hint for the base: exit $rc, out: ${out:0:500}"
# The root as profile prints it on Windows, with backslashes: the repository's name is still its last part, so
# layout.repos gives the base. A stand-in profile prints that root; git runs in the repository on disk.
git -C "$T/m/bare" update-ref refs/remotes/origin/dev HEAD
printf '%s\n' 'console.log(JSON.stringify({ worktree: { base: null }, layout: { repos: { worfy: { default_branch: "dev" } } }, _resolved: { repo_root: "C:\\work\\worfy", mode: "full" } }))' \
    >"$T/win-profile.cjs"
out="$(cd "$T/m/bare" && PREFLIGHT_PROFILE_BIN="$T/win-profile.cjs" CLAUDE_GATE_CONFIG="$T/m.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"origin/dev: "* ]] \
    && ok "repo_root C:\\work\\worfy, layout.repos.worfy.default_branch dev -> base origin/dev, GO" \
    || bad "Windows repo_root: exit $rc, out: ${out:0:500}"

# 4d. Silent mode: the ADR numbers are counted from the files of the ADR directory in
# the Workflow folder, not from git ls-tree of branches; a duplicate number there is BLOCKED, exit 1.
mkdir -p "$T/wf/docs/adr" "$T/profiles/s"
printf '{"schema":2,"name":"s","mode":"silent","workflow":{"folder":"%s"},"worktree":{"base":"origin/main"},"numbering":{"adr":{"dir":"docs/adr","check":null},"migrations":null}}\n' "$T/wf" \
    >"$T/profiles/s/profile.json"
: >"$T/profiles/s/rules.md"
printf '{"repos":[{"key":"s","match":"%s","profile":"s","pm":"npm"}]}\n' "$T/reg" >"$T/s.json"
touch "$T/wf/docs/adr/0001-a.md" "$T/wf/docs/adr/0007-b.md"
mkdir -p "$T/reg/docs/adr" && touch "$T/reg/docs/adr/0042-in-repo.md"   # a decoy: Silent mode does not count the repository
out="$(cd "$T/reg" && CLAUDE_GATE_CONFIG="$T/s.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -1)" = GO ] && [[ "$out" == *"ADR: Silent mode, highest 0007 in the Workflow folder ($(printed "$T/wf")/docs/adr) → next free 0008"* ]] \
    && ok "silent: ADR numbers from the Workflow folder -> next free 0008, GO" || bad "silent ADR: exit $rc, out: ${out:0:600}"
touch "$T/wf/docs/adr/0007-c.md"
out="$(cd "$T/reg" && CLAUDE_GATE_CONFIG="$T/s.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$(printf '%s\n' "$out" | tail -1)" == "BLOCKED: duplicate ADR 0007 in the Workflow folder"* ]] \
    && ok "silent: a duplicate ADR number in the Workflow folder -> BLOCKED, exit 1" || bad "silent ADR dup: exit $rc, out: ${out:0:600}"
rm -rf "$T/reg/docs"

# 4e. preflight stopped by TERM or Ctrl+C (INT) while a child runs: exit 143 or 130, and the child's process tree is
# gone. The child is a hanging epic-status in a copy of bin/ that starts a grandchild (sleep) and writes its pid.
if on_windows; then
    echo "skip 4e: Git Bash on Windows delivers no TERM or INT to a node process"
else
    mkdir -p "$T/pfcopy" && cp "$BIN/preflight" "$BIN/profile" "$BIN/worktree-lock" "$T/pfcopy/"
    # The scripts require ../hooks/eval-env.cjs, ../lib/pipeline.cjs and ../lib/profile-rules.cjs,
    # as in the plugin, where hooks/ and lib/ lie next to bin/.
    mkdir -p "$T/hooks" "$T/lib" && cp "$HOOKS/eval-env.cjs" "$T/hooks/" &&
        cp "$(dirname "$BIN")/lib/pipeline.cjs" "$(dirname "$BIN")/lib/profile-rules.cjs" "$T/lib/"
    printf '#!/usr/bin/env bash\nsleep 300 &\necho $! >"$SLEEPER"\nwait\n' >"$T/pfcopy/epic-status"; chmod +x "$T/pfcopy/epic-status"
    for sig in TERM:143 INT:130; do
        rm -f "$T/sleeper.pid"
        (cd "$T/reg" && SLEEPER="$T/sleeper.pid" CLAUDE_SESSION_ID= exec node "$T/pfcopy/preflight" --no-fetch --epic x >"$T/sig.out" 2>&1) &
        pid=$!
        for _ in $(seq 1 100); do [ -s "$T/sleeper.pid" ] && break; sleep 0.1; done
        kill -"${sig%%:*}" "$pid"; wait "$pid"; rc=$?
        sp="$(cat "$T/sleeper.pid" 2>/dev/null)"
        for _ in $(seq 1 20); do [ -n "$sp" ] && kill -0 "$sp" 2>/dev/null || break; sleep 0.05; done
        if [ "$rc" -eq "${sig#*:}" ] && [ -n "$sp" ] && ! kill -0 "$sp" 2>/dev/null && ! grep -q '^GO\|^BLOCKED' "$T/sig.out"; then
            ok "SIG${sig%%:*} while epic-status runs -> exit ${sig#*:}, its process tree is stopped, no verdict"
        else
            bad "SIG${sig%%:*}: exit $rc, grandchild ${sp:-none} $(kill -0 "$sp" 2>/dev/null && echo alive), out: $(head -c 300 "$T/sig.out")"
            [ -n "$sp" ] && kill "$sp" 2>/dev/null
        fi
    done
fi

# 4f. Ctrl+C reaching the process group during a synchronous git: git dies of SIGINT, and preflight exits 130 at
# once instead of printing lines built from the missing answer ("branch detached ?"). A git wrapper first on PATH
# kills itself with SIGINT on the branch query of the tree step and passes every other call to the real git.
if on_windows; then
    echo "skip 4f: Git Bash on Windows has no SIGINT death of a child for node to see"
else
    mkdir -p "$TP/intgit"
    printf '#!/usr/bin/env bash\ncase "$*" in "symbolic-ref --short -q HEAD") exec node -e "process.kill(process.pid, \\"SIGINT\\")" ;; esac\nexec "%s" "$@"\n' \
        "$(command -v git)" >"$TP/intgit/git"
    chmod +x "$TP/intgit/git"
    out="$(cd "$T/reg" && PATH="$TP/intgit:$PATH" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
    [ "$rc" -eq 130 ] && [[ "$out" != *"tree: "* ]] && [[ "$out" != *"GO"* ]] && [[ "$out" != *"BLOCKED"* ]] \
        && ok "git killed by SIGINT -> exit 130 at once, no lines from the missing answer" || bad "git SIGINT: exit $rc, out: ${out:0:400}"
fi

# 4g. gh that is not there: the PR line names the reason, not an empty one. PREFLIGHT_GH naming a missing file on
# every OS; on macOS and Linux also a PATH with node and git but no gh.
out="$(cd "$T/reg" && PREFLIGHT_GH="$T/no-such-gh" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [[ "$out" == *"! gh unavailable: gh not found"* ]] && ok "PREFLIGHT_GH names a missing gh -> gh unavailable: gh not found" \
    || bad "missing PREFLIGHT_GH: exit $rc, out: ${out:0:600}"
if ! on_windows; then
    mkdir -p "$TP/nogh" && ln -sf "$(command -v node)" "$TP/nogh/node" && ln -sf "$(command -v git)" "$TP/nogh/git"
    out="$(cd "$T/reg" && env -u PREFLIGHT_GH PATH="$TP/nogh" CLAUDE_SESSION_ID= "$TP/nogh/node" "$PF" --no-fetch 2>&1)"; rc=$?
    [ "$rc" -eq 0 ] && [[ "$out" == *"! gh unavailable: gh not found"* ]] && ok "no gh on PATH -> gh unavailable: gh not found" \
        || bad "no gh on PATH: exit $rc, out: ${out:0:600}"
fi

# 4h. The steps end to end through main, in a Full-mode project with ADRs and a migrations journal:
#   ADR claims of two branches with different files 0098-*.md (a collision), the migration number the local journal
#   would take already on origin/main, a PR list longer than four, a base subject that is not UTF-8, and a live
#   foreign session in the tree.
E="$T/e2e"
git init -q --bare -b main "$T/e2e-origin.git"
git init -q -b main "$E"
mkdir -p "$E/docs/adr" "$E/drizzle/meta" "$T/profiles/e"
touch "$E/docs/adr/0001-a.md"
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2},{"idx":3}]}\n' >"$E/drizzle/meta/_journal.json"
git -C "$E" add -A && git -C "$E" commit -q -m init && git -C "$E" remote add origin "$T/e2e-origin.git" && git -C "$E" push -q origin main
for b in a b; do
    git -C "$E" checkout -q -b "feat/$b" main && touch "$E/docs/adr/0098-$b.md" && git -C "$E" rm -q drizzle/meta/_journal.json
    git -C "$E" add -A && git -C "$E" commit -q -m "adr $b" && git -C "$E" push -q origin "feat/$b"
done
git -C "$E" checkout -q main && git -C "$E" branch -q -D feat/a feat/b
# git commit turns a message that is not UTF-8 into UTF-8 (as Latin-1); the commit object is written by hand instead.
c="$(printf 'tree %s\nparent %s\nauthor t <t@t> 1760000000 +0000\ncommitter t <t@t> 1760000000 +0000\n\nbase \xff subject\n' \
    "$(git -C "$E" rev-parse 'HEAD^{tree}')" "$(git -C "$E" rev-parse HEAD)" | git -C "$E" hash-object -t commit -w --stdin)"
git -C "$E" reset -q --hard "$c" && git -C "$E" push -q origin main
# The branch in work keeps a journal one entry behind; no other local branch (local branches count as claims).
git -C "$E" fetch -q origin && git -C "$E" checkout -q -b work && git -C "$E" branch -q -D main
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2}]}\n' >"$E/drizzle/meta/_journal.json"
git -C "$E" commit -q -am "journal behind"
printf '{"schema":2,"name":"e","mode":"full","worktree":{"base":"origin/main"},"numbering":{"adr":{"dir":"docs/adr","check":null},"migrations":{"journal":"drizzle/meta/_journal.json","generate":"pnpm db:generate"}}}\n' \
    >"$T/profiles/e/profile.json"
: >"$T/profiles/e/rules.md"
printf '{"repos":[{"key":"e","match":"%s","profile":"e","pm":"npm"}]}\n' "$E" >"$T/e.json"
printf '[%s]\n' "$(for n in 1 2 3 4 5 6 7; do printf '{"number":%s,"headRefName":"b%s","mergeStateStatus":"CLEAN"}' "$n" "$n"; [ "$n" -lt 7 ] && printf ','; done)" >"$T/prs.json"
out="$(cd "$E" && CLAUDE_GATE_CONFIG="$T/e.json" GH_STUB_JSON="$T/prs.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
printf '%s\n' "$out" >"$T/e2e.out"
[ "$rc" -eq 0 ] && [ "$(tail -n 1 "$T/e2e.out")" = GO ] \
    && grep -qxF 'ADR: highest 0001 on origin/main, 0098 in origin/feat/a, locally 0001 → next free 0099' "$T/e2e.out" \
    && grep -qxF '! ADR number taken by different files — 0098: origin/feat/a, origin/feat/b' "$T/e2e.out" \
    && ok "e2e ADR: claims of two branches -> next free 0099, the 0098 collision named" || bad "e2e ADR: exit $rc, out: $(cat "$T/e2e.out")"
# the name of an ADR outside ASCII, on the base and in a branch: git writes it in quotes, and the number is read all the same
git -C "$E" checkout -q -b adr-names origin/main && : >"$E/docs/adr/0120-$(printf '\320\270\320\274\321\217').md"
git -C "$E" add -A && git -C "$E" commit -q -m "adr outside ASCII" && git -C "$E" push -q origin adr-names:main
: >"$E/docs/adr/0131-$(printf '\303\251t\303\251').md"
git -C "$E" add -A && git -C "$E" commit -q -m "another one" && git -C "$E" push -q origin adr-names:feat/name
git -C "$E" fetch -q origin && git -C "$E" checkout -q work && git -C "$E" branch -q -D adr-names
(cd "$E" && CLAUDE_GATE_CONFIG="$T/e.json" GH_STUB_JSON="$T/prs.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch) >"$T/names.out" 2>&1
grep -qxF 'ADR: highest 0120 on origin/main, 0131 in origin/feat/name, locally 0001 → next free 0132' "$T/names.out" \
    && ok "e2e ADR: a file name outside ASCII -> its number is taken, on the base and in a branch" || bad "e2e ADR name: $(cat "$T/names.out")"
grep -qxF 'migrations: last 0003 on origin/main, 0002 in local:work, locally 0002 → next locally 0003' "$T/e2e.out" \
    && grep -qxF '! migration number 0003 taken on origin/main — first rebase onto a fresh main, then pnpm db:generate' "$T/e2e.out" \
    && ok "e2e migrations: the next local number is taken on origin/main -> a warning with the rebase hint" || bad "e2e migrations: $(grep migration "$T/e2e.out")"
prs="$(grep -c '^  #' "$T/e2e.out")"
[ "$prs" -eq 4 ] && grep -qxF 'open PRs: 7' "$T/e2e.out" && grep -qxF '  … and 3 more' "$T/e2e.out" && [ "$(wc -l <"$T/e2e.out")" -le 20 ] \
    && ok "e2e PRs: 7 open -> 4 PR lines and '… and 3 more', at most 20 lines in all" || bad "e2e PRs: $prs PR lines, $(wc -l <"$T/e2e.out") lines: $(grep PR "$T/e2e.out")"
LC_ALL=C grep -q "^origin/main: [0-9a-f]* [0-9T:-]* \"base $(printf '\xff') subject\"\$" "$T/e2e.out" \
    && ok "e2e: a base subject that is not UTF-8 is printed byte for byte" || bad "e2e subject: $(grep '^origin/main' "$T/e2e.out" | od -c | head -3)"
(cd "$E" && printf '{"session_id":"s1-aaaaaaaa","cwd":"%s"}' "$(node_path "$E")" | CLAUDE_GATE_CONFIG="$T/e.json" node "$BIN/worktree-lock" claim >/dev/null 2>&1)
out="$(cd "$E" && CLAUDE_GATE_CONFIG="$T/e.json" CLAUDE_SESSION_ID=s9 node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [ "$(printf '%s\n' "$out" | tail -n 1)" = "BLOCKED: another live session in the tree: s1-aaaaa (heartbeat just now)" ] \
    && ok "e2e lock: a live foreign session -> BLOCKED: another live session in the tree, exit 1" || bad "e2e lock: exit $rc, out: ${out:0:900}"

# 4h2. Three Full-mode guards no case above reaches, each in a repository of its own with origin in a local bare one.
mkdir -p "$T/profiles/j" "$T/profiles/jn"
: >"$T/profiles/j/rules.md"; : >"$T/profiles/jn/rules.md"
printf '{"schema":2,"name":"j","mode":"full","worktree":{"base":"origin/main"},"numbering":{"adr":null,"migrations":null}}\n' >"$T/profiles/j/profile.json"
printf '{"schema":2,"name":"jn","mode":"full","worktree":{"base":"origin/main"},"numbering":{"adr":{"dir":"docs/adr","check":null},"migrations":{"journal":"drizzle/meta/_journal.json","generate":"pnpm db:generate"}}}\n' \
    >"$T/profiles/jn/profile.json"
printf '{"repos":[{"key":"stale","match":"%s","profile":"j","pm":"npm"},{"key":"num","match":"%s","profile":"jn","pm":"npm"}]}\n' "$T/stale" "$T/num" >"$T/j.json"
# A stale main: a second clone pushes a commit after the first clone, the first fetches it, and the session works on
# main itself -> BLOCKED: working on a stale main (behind by 1), exit 1. The same tree on another branch: only a warning, GO.
git init -q --bare -b main "$T/stale-origin.git"
git clone -q "$T/stale-origin.git" "$T/stale-seed" 2>/dev/null
git -C "$T/stale-seed" commit -q --allow-empty -m first && git -C "$T/stale-seed" push -q origin main 2>/dev/null
git clone -q "$T/stale-origin.git" "$T/stale" 2>/dev/null
git -C "$T/stale-seed" commit -q --allow-empty -m "pushed after the clone" && git -C "$T/stale-seed" push -q origin main 2>/dev/null
git -C "$T/stale" fetch -q origin
out="$(cd "$T/stale" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [ "$(printf '%s\n' "$out" | tail -n 1)" = "BLOCKED: working on a stale main (behind by 1)" ] \
    && ok "on main one commit behind origin/main -> BLOCKED: working on a stale main (behind by 1), exit 1" \
    || bad "stale main: exit $rc, out: ${out:0:600}"
git -C "$T/stale" checkout -q -b work
out="$(cd "$T/stale" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -n 1)" = GO ] && [[ "$out" == *"! main is behind origin/main by 1 — "* ]] \
    && ok "a stale main while working on another branch -> a warning, GO" || bad "stale main, other branch: exit $rc, out: ${out:0:600}"
# Numbers: origin/main holds two ADR files 0005 and a journal ending at idx 2; the branch origin/feat/m took idx 3, the
# next number the local journal (idx 2) would give. The duplicate ADR on the base -> BLOCKED: duplicate ADR 0005 on
# origin/main, exit 1; the migration number -> a warning naming the branch, though no file on origin/main has it.
N="$T/num"
git init -q --bare -b main "$T/num-origin.git"
git init -q -b main "$N"
mkdir -p "$N/docs/adr" "$N/drizzle/meta"
touch "$N/docs/adr/0005-a.md" "$N/docs/adr/0005-b.md"
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2}]}\n' >"$N/drizzle/meta/_journal.json"
git -C "$N" add -A && git -C "$N" commit -q -m init && git -C "$N" remote add origin "$T/num-origin.git" && git -C "$N" push -q origin main
git -C "$N" checkout -q -b feat/m
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2},{"idx":3}]}\n' >"$N/drizzle/meta/_journal.json"
git -C "$N" commit -q -am "migration 3" && git -C "$N" push -q origin feat/m
git -C "$N" checkout -q -b work main && git -C "$N" branch -q -D feat/m && git -C "$N" fetch -q origin
out="$(cd "$N" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
printf '%s\n' "$out" >"$T/num.out"
[ "$rc" -eq 1 ] && [[ "$(tail -n 1 "$T/num.out")" == "BLOCKED: duplicate ADR 0005 on origin/main"* ]] \
    && ok "full mode: two ADR files 0005 on origin/main -> BLOCKED: duplicate ADR 0005 on origin/main, exit 1" \
    || bad "full-mode ADR dup: exit $rc, out: $(cat "$T/num.out")"
grep -qxF 'migrations: last 0002 on origin/main, 0003 in origin/feat/m, locally 0002 → next locally 0003' "$T/num.out" \
    && grep -qxF '! migration number 0003 taken in origin/feat/m — a rebase will not free it: wait for origin/feat/m to merge or agree on the number' "$T/num.out" \
    && ok "migrations: the next local number is exactly the one a branch took -> a warning naming the branch" \
    || bad "migration taken in a branch: $(grep migration "$T/num.out")"

# 4i. A repository without a remote named origin. Its absence is allowed only with workflow.finish local-green: then
# there is no fetch, the base is the local main branch, gh is not started, and the verdict is GO. Any other finish
# is one BLOCKED reason that names both facts. An origin that exists keeps the fetch and its failure blocks, with
# local-green too. The cases run without --no-fetch, so the fetch step is reached; gh logs to a file of its own.
NR="$T/noremote"
git init -q -b main "$NR" && git -C "$NR" commit -q --allow-empty -m "local base"
nr_sha="$(git -C "$NR" rev-parse --short HEAD)"
# An origin whose path does not exist.
git init -q -b main "$T/deadorigin" && git -C "$T/deadorigin" commit -q --allow-empty -m init
git -C "$T/deadorigin" remote add origin "$T/no-such-origin.git"
# An origin that answers, and a second clone that pushes a commit after the first one's last fetch.
git init -q --bare -b main "$T/live-origin.git"
git clone -q "$T/live-origin.git" "$T/live-seed" 2>/dev/null
git -C "$T/live-seed" commit -q --allow-empty -m first && git -C "$T/live-seed" push -q origin main 2>/dev/null
git clone -q "$T/live-origin.git" "$T/live" 2>/dev/null && git -C "$T/live" checkout -q -b work
git -C "$T/live-seed" commit -q --allow-empty -m "pushed after the fetch" && git -C "$T/live-seed" push -q origin main 2>/dev/null
live_sha="$(git -C "$T/live-seed" rev-parse --short HEAD)"
# Repositories without a remote for the order of the local base: only master; main and master; main and develop
# (layout.repos names develop); neither main nor master (only trunk).
newrepo() { git init -q -b "$2" "$1" && git -C "$1" commit -q --allow-empty -m "$3"; }
newrepo "$T/nr-master" master "on master"; master_sha="$(git -C "$T/nr-master" rev-parse --short HEAD)"
newrepo "$T/nr-both" main "on main"; git -C "$T/nr-both" branch master; both_sha="$(git -C "$T/nr-both" rev-parse --short HEAD)"
newrepo "$T/nr-dev" main "on main"; git -C "$T/nr-dev" checkout -q -b develop
git -C "$T/nr-dev" commit -q --allow-empty -m "on develop"; dev_sha="$(git -C "$T/nr-dev" rev-parse --short HEAD)"; git -C "$T/nr-dev" checkout -q main
newrepo "$T/nr-trunk" trunk "on trunk"
# A Full-mode repository without a remote, with ADRs and a migrations journal on its local main.
newrepo "$T/nr-full" main init
mkdir -p "$T/nr-full/docs/adr" "$T/nr-full/drizzle/meta" && touch "$T/nr-full/docs/adr/0001-a.md" "$T/nr-full/docs/adr/0003-b.md"
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2}]}\n' >"$T/nr-full/drizzle/meta/_journal.json"
git -C "$T/nr-full" add -A && git -C "$T/nr-full" commit -q -m "adrs and journal"
mkdir -p "$T/profiles/n" "$T/profiles/nf" "$T/wf-n"
: >"$T/profiles/n/rules.md"; : >"$T/profiles/nf/rules.md"
printf '{"schema":2,"name":"nf","mode":"full","workflow":{"finish":"local-green"},"worktree":{"base":"main"},"github":{"account":null},"numbering":{"adr":{"dir":"docs/adr","check":null},"migrations":{"journal":"drizzle/meta/_journal.json","generate":null}}}\n' \
    >"$T/profiles/nf/profile.json"
{
    printf '{"repos":[{"key":"full","match":"%s","profile":"nf","pm":"npm"}' "$T/nr-full"
    for r in "nr:$NR" "dead:$T/deadorigin" "live:$T/live" "master:$T/nr-master" "both:$T/nr-both" "dev:$T/nr-dev" "trunk:$T/nr-trunk"; do
        printf ',{"key":"%s","match":"%s","profile":"n","pm":"npm"}' "${r%%:*}" "${r#*:}"
    done
    printf ']}\n'
} >"$T/n.json"
# nprofile <finish JSON or "none"> <worktree.base JSON> [<more top-level fields>] — the profile of these
# repositories, Silent mode as in a connected project without a remote.
nprofile() {
    local fin=""
    [ "$1" = none ] || fin=",\"finish\":$1"
    printf '{"schema":2,"name":"n","mode":"silent","workflow":{"folder":"%s"%s},"worktree":{"base":%s},"github":{"account":null},"numbering":{"adr":null,"migrations":null}%s}\n' \
        "$T/wf-n" "$fin" "$2" "${3:-}" >"$T/profiles/n/profile.json"
}
# npf <repo> [flags] — runs preflight there; sets out, rc, last, lines, gh_calls (lines in its gh log).
npf() {
    rm -f "$TP/n-gh.log"
    out="$(cd "$1" && shift && CLAUDE_GATE_CONFIG="$T/n.json" GH_STUB_LOG="$TP/n-gh.log" CLAUDE_SESSION_ID= node "$PF" "$@" 2>&1)"; rc=$?
    last="$(printf '%s\n' "$out" | tail -n 1)"
    lines="$(printf '%s\n' "$out" | wc -l | tr -d ' ')"
    gh_calls="$(cat "$TP/n-gh.log" 2>/dev/null | grep -c .)"
}
for base in '"main"' '"origin/main"' null; do
    nprofile '"local-green"' "$base"
    npf "$NR"
    if [ "$rc" -eq 0 ] && [ "$last" = GO ] && [ "$lines" -le 20 ] \
       && [ "$(printf '%s\n' "$out" | grep -c '^origin: none')" -eq 1 ] \
       && printf '%s\n' "$out" | grep -qxF 'origin: none — local finish, the base is the local branch main' \
       && printf '%s\n' "$out" | grep -q "^main: $nr_sha .*\"local base\"\$" \
       && [[ "$out" != *"fetch failed"* ]] && [[ "$out" != *"no ref"* ]] && [[ "$out" != *"behind"* ]]; then
        ok "no origin, local-green, worktree.base $base -> GO, one origin line, base line main: $nr_sha"
    else bad "no origin, local-green, base $base: exit $rc, $lines lines, out: ${out:0:900}"; fi
done
nprofile '"local-green"' '"main"'
npf "$NR" --no-fetch
[ "$rc" -eq 0 ] && [ "$last" = GO ] && [[ "$out" == *"main: $nr_sha "* ]] && [[ "$out" != *"fetch skipped"* ]] \
    && printf '%s\n' "$out" | grep -qxF 'origin: none — local finish, the base is the local branch main' \
    && ok "no origin, local-green, --no-fetch -> GO" || bad "no origin, local-green, --no-fetch: exit $rc, out: ${out:0:600}"
npf "$NR"
[ "$gh_calls" -eq 0 ] && printf '%s\n' "$out" | grep -qxF 'open PRs: no remote origin — step skipped' \
    && ok "no origin -> gh is not started, the PR step is a skipped line" || bad "no origin, gh: $gh_calls calls, out: ${out:0:600}"
# worktree.base null: master when it is the only one, main before master, the default branch of layout.repos
# before both, and with none of them main, which is missing.
nprofile '"local-green"' null
npf "$T/nr-master"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q "^master: $master_sha " \
    && [[ "$out" == *"the base is the local branch master"* ]] \
    && ok "no origin, local-green, base null, only master -> base master" || bad "no origin, only master: exit $rc, out: ${out:0:600}"
npf "$T/nr-both"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q "^main: $both_sha " && [[ "$out" != *"master: "* ]] \
    && ok "no origin, local-green, base null, main and master -> base main" || bad "no origin, main and master: exit $rc, out: ${out:0:600}"
npf "$T/nr-trunk"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no local branch main" ] && [[ "$out" != *"behind"* ]] \
    && ok "no origin, local-green, base null, neither main nor master -> BLOCKED: no local branch main" \
    || bad "no origin, neither main nor master: exit $rc, out: ${out:0:600}"
nprofile '"local-green"' null ',"layout":{"summary":null,"packages":null,"repos":{"nr-dev":{"default_branch":"develop"}}}'
npf "$T/nr-dev"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q "^develop: $dev_sha " \
    && ok "no origin, local-green, base null, layout.repos default branch develop -> base develop" \
    || bad "no origin, layout.repos develop: exit $rc, out: ${out:0:600}"
# The order of worfy itself (mainBranch, the app): with no local main, the branch the HEAD of the only remote points at
# goes before master. Two remotes name none, a branch that is not here gives way to master, and with neither that branch is
# the missing one.
# uprepo <name> <local branches> <remote>=<its HEAD>… — a repository of these branches, the first checked out, with remotes that are not origin.
uprepo() {
    local r="$T/$1" b first=1 up; shift
    for b in $1; do
        if [ "$first" = 1 ]; then newrepo "$r" "$b" "on $b"; first=0; else git -C "$r" checkout -q -b "$b" && git -C "$r" commit -q --allow-empty -m "on $b"; fi
    done
    shift
    for up in "$@"; do
        # Written into the config: a newer git refuses `remote add up/team` beside a remote `up`, but reads such a repository.
        git -C "$r" config "remote.${up%%=*}.url" "$T/no-such-remote.git"
        git -C "$r" config "remote.${up%%=*}.fetch" "+refs/heads/*:refs/remotes/${up%%=*}/*"
        git -C "$r" update-ref "refs/remotes/${up%%=*}/${up#*=}" HEAD
        git -C "$r" symbolic-ref "refs/remotes/${up%%=*}/HEAD" "refs/remotes/${up%%=*}/${up#*=}"
    done
}
uprepo up-dev "master develop" upstream=develop
uprepo up-main "master develop main" upstream=develop
uprepo up-two "master develop" upstream=develop fork=develop
uprepo up-far "master" upstream=develop
uprepo up-none "trunk" upstream=develop
uprepo up-slash "master feature/dev" upstream=feature/dev
uprepo up-long "master team/dev dev" up=dev up/team=dev
uprepo up-whole "master upstream/dev dev" upstream=dev
uprepo up-xhead "master fix/xHEAD" upstream=master
node -e 'const fs=require("fs"),[f,t]=process.argv.slice(1),j=JSON.parse(fs.readFileSync(f,"utf8"));for(const r of ["up-dev","up-main","up-two","up-far","up-none","up-slash","up-long","up-whole","up-xhead"])j.repos.push({key:r,match:`${t}/${r}`,profile:"n",pm:"npm"});fs.writeFileSync(f,JSON.stringify(j))' "$T/n.json" "$T"
# upbase <repo> <worktree.base JSON> <branch> <what> — GO on that local branch.
upbase() {
    nprofile '"local-green"' "$2"
    npf "$T/$1"
    [ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q "^$3: $(git -C "$T/$1" rev-parse --short "refs/heads/$3") " \
        && ok "no origin, local-green, base $2, $4 -> base $3" || bad "no origin, base $2, $4: exit $rc, want $3, out: ${out:0:600}"
}
upbase up-dev null develop "no main, the HEAD of the only remote at develop"
upbase up-slash null feature/dev "no main, the HEAD of the only remote at a branch with a slash"
upbase up-main null main "main and the HEAD of the only remote at develop"
upbase up-two null master "no main and two remotes with a HEAD"
upbase up-far null master "no main, the HEAD of the only remote at a branch that is not here"
upbase up-dev '"origin/HEAD"' develop "which names no branch"
upbase up-dev '"upstream/develop"' develop "a branch of the only remote"
upbase up-slash '"feature/dev"' feature/dev "a branch with a slash and no such remote"
upbase up-long '"up/team/dev"' dev "a branch of the remote up/team, not team/dev of the remote up"
upbase up-whole '"upstream/dev"' upstream/dev "a branch of that whole name before the one of the remote"
upbase up-xhead '"fix/xHEAD"' fix/xHEAD "a branch whose name ends in HEAD"
# worktree.base written in full names one branch: under refs/heads the local one, under refs/remotes that of the remote.
upbase up-dev '"refs/heads/develop"' develop "a local branch in full"
upbase up-dev '"refs/remotes/origin/develop"' develop "the branch of an origin that is not here, in full"
upbase up-whole '"refs/heads/upstream/dev"' upstream/dev "a local branch in full, its name begins with the remote's"
upbase up-whole '"refs/remotes/upstream/dev"' dev "a branch of the remote in full, not the local one of that whole name"
nprofile '"local-green"' '"refs/heads/upstream/develop"'
npf "$T/up-dev"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no local branch upstream/develop" ] \
    && ok "no origin, local-green, base refs/heads/upstream/develop, only develop here -> BLOCKED: no local branch upstream/develop" \
    || bad "no origin, base refs/heads/upstream/develop: exit $rc, out: ${out:0:600}"
nprofile '"local-green"' null
npf "$T/up-none"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no local branch develop" ] \
    && ok "no origin, local-green, base null, neither main, develop of the remote's HEAD nor master -> BLOCKED: no local branch develop" \
    || bad "no origin, only trunk and a remote: exit $rc, out: ${out:0:600}"
# Full mode: the ADR and migration numbers are read from the local base branch.
npf "$T/nr-full"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q '^ADR: highest 0003 on main, ' \
    && printf '%s\n' "$out" | grep -q '^migrations: last 0002 on main, ' \
    && ok "no origin, local-green, Full mode -> ADR and migration numbers from the local main" \
    || bad "no origin, Full mode numbers: exit $rc, out: ${out:0:900}"
nprofile '"local-green"' '"release"'
npf "$NR"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no local branch release" ] && [ "$lines" -le 20 ] \
    && ok "no origin, local-green, no local branch of worktree.base -> BLOCKED: no local branch release" \
    || bad "no origin, missing local base: exit $rc, out: ${out:0:600}"
nprofile '"local-green"' '"origin/main"'
npf "$T/deadorigin"
[ "$rc" -eq 1 ] && [[ "$last" == "BLOCKED: fetch failed: "* ]] && [ "$lines" -le 20 ] \
    && ok "origin whose path is gone, local-green -> BLOCKED: fetch failed, exit 1" || bad "dead origin, local-green: exit $rc, out: ${out:0:600}"
npf "$T/live"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && [[ "$out" == *"origin/main: $live_sha "* ]] && [[ "$out" != *"origin: none"* ]] && [ "$lines" -le 20 ] \
    && ok "origin answers, local-green -> fetched: the commit pushed after the last fetch is the base $live_sha" \
    || bad "live origin, local-green: exit $rc, want origin/main: $live_sha, out: ${out:0:600}"
for base in refs/heads/main refs/remotes/origin/main; do
    nprofile '"local-green"' "\"$base\""
    npf "$T/live"
    [ "$rc" -eq 0 ] && [ "$last" = GO ] && [[ "$out" == *"origin/main: $live_sha "* ]] && [[ "$out" != *"no local branch"* ]] \
        && ok "origin answers, worktree.base $base -> base origin/main" || bad "live origin, base $base: exit $rc, out: ${out:0:600}"
done
git -C "$T/live" update-ref refs/remotes/upstream/dev HEAD
nprofile '"pr-green-ci"' '"refs/remotes/upstream/dev"'
npf "$T/live"
[ "$rc" -eq 0 ] && [ "$last" = GO ] && printf '%s\n' "$out" | grep -q "^upstream/dev: $(git -C "$T/live" rev-parse --short HEAD) " \
    && ok "origin answers, worktree.base refs/remotes/upstream/dev -> base upstream/dev" || bad "live origin, base refs/remotes/upstream/dev: exit $rc, out: ${out:0:600}"
# The demo repository of the eval case for pr-green-ci: no remote, worktree.base "main".
nprofile '"pr-green-ci"' '"main"'
npf "$NR"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no remote origin, and workflow.finish is pr-green-ci: add the remote or set workflow.finish to local-green" ] \
    && [[ "$out" != *"fetch failed"* ]] && [ "$lines" -le 20 ] \
    && ok "no origin, pr-green-ci -> BLOCKED with one reason naming both facts" || bad "no origin, pr-green-ci: exit $rc, out: ${out:0:600}"
# Only master while the base is main: still the one reason, no "no local branch" and no "behind main by ?".
npf "$T/nr-master"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no remote origin, and workflow.finish is pr-green-ci: add the remote or set workflow.finish to local-green" ] \
    && [[ "$out" != *"behind"* ]] && [[ "$out" != *"no local branch"* ]] \
    && ok "no origin, pr-green-ci, base main missing -> still exactly one reason" || bad "no origin, pr-green-ci, only master: exit $rc, out: ${out:0:600}"
nprofile none '"origin/main"'
npf "$NR"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: no remote origin, and workflow.finish is not set: add the remote or set workflow.finish to local-green" ] \
    && [[ "$out" != *"fetch failed"* ]] && [ "$lines" -le 20 ] \
    && ok "no origin, no workflow.finish -> BLOCKED with one reason naming both facts" || bad "no origin, no finish: exit $rc, out: ${out:0:600}"

# 4g. A fork: origin is the fork, the base is upstream/main. The remote the base names is fetched, the main branch is
# main, and what to run names that remote, with the path of a tree in quotes when it has a space.
git init -q --bare -b main "$T/up.git"
newrepo "$T/up-seed" main "first"
git -C "$T/up-seed" push -q "$T/up.git" main 2>/dev/null
git clone -q "$T/up.git" "$T/fork repo" 2>/dev/null
git -C "$T/fork repo" remote add upstream "$T/up.git" && git -C "$T/fork repo" fetch -q upstream
git init -q --bare -b main "$T/fork.git" && git -C "$T/fork repo" remote set-url origin "$T/fork.git" && git -C "$T/fork repo" push -q origin main 2>/dev/null
git -C "$T/fork repo" worktree add -q -b work "$T/fork-work" 2>/dev/null
git -C "$T/up-seed" commit -q --allow-empty -m "second" && git -C "$T/up-seed" push -q "$T/up.git" main 2>/dev/null
up_sha="$(git -C "$T/up-seed" rev-parse --short HEAD)"
printf '{"repos":[{"key":"f1","match":"%s","profile":"n","pm":"npm"},{"key":"f2","match":"%s","profile":"n","pm":"npm"}]}\n' \
    "$T/fork repo" "$T/fork-work" >"$T/fork.json"
n_json="$(cat "$T/n.json")"; cp "$T/fork.json" "$T/n.json"
nprofile '"pr-green-ci"' '"upstream/main"'
npf "$T/fork-work"
[ "$rc" -eq 0 ] && [[ "$out" == *"upstream/main: $up_sha "* ]] && [[ "$out" == *"branch work: behind upstream/main by 1"* ]] \
    && [[ "$out" == *"main is behind upstream/main by 1 — catch up: git -C \"$T/fork repo\" pull --ff-only upstream main"* ]] \
    && ok "base upstream/main: upstream is fetched, main is counted from it, the hint names both" \
    || bad "base upstream/main: exit $rc, want $up_sha, out: ${out:0:900}"
npf "$T/fork repo"
[ "$rc" -eq 1 ] && [ "$last" = "BLOCKED: working on a stale main (behind by 1)" ] && [[ "$out" == *"catch up: git pull --ff-only upstream main"* ]] \
    && ok "base upstream/main, main checked out here and behind it -> BLOCKED" || bad "fork, stale main: exit $rc, out: ${out:0:900}"
git -C "$T/fork repo" checkout -q --detach
npf "$T/fork-work"
[[ "$out" == *"catch up: git fetch upstream main:main (main is not checked out anywhere)"* ]] \
    && ok "base upstream/main, main checked out nowhere -> the hint fetches from upstream" || bad "fork, main nowhere: exit $rc, out: ${out:0:900}"
# origin is fetched as before: its branches claim ADR and migration numbers.
git -C "$T/up-seed" push -q "$T/fork.git" main:claims 2>/dev/null
npf "$T/fork-work"
git -C "$T/fork-work" rev-parse -q --verify refs/remotes/origin/claims >/dev/null \
    && ok "base upstream/main: origin is fetched too" || bad "fork: origin not fetched, out: ${out:0:900}"
git -C "$T/fork repo" config remote.upstream.url "$T/gone.git"
npf "$T/fork-work"
[ "$rc" -eq 1 ] && [[ "$last" == "BLOCKED: fetch of upstream failed: "* ]] \
    && ok "base upstream/main and upstream does not answer -> BLOCKED: fetch of upstream failed" || bad "fork, dead upstream: exit $rc, out: ${out:0:900}"
# Two remotes, one named like the first part of the other: the longer one is the remote of the base.
git -C "$T/fork repo" config remote.upstream.url "$T/up.git"
for r in up up/team; do
    git -C "$T/fork repo" config "remote.$r.url" "$T/up.git"
    git -C "$T/fork repo" config "remote.$r.fetch" "+refs/heads/*:refs/remotes/$r/*"
done
nprofile '"pr-green-ci"' '"up/team/main"'
npf "$T/fork-work"
[ "$rc" -eq 0 ] && [[ "$out" == *"up/team/main: $up_sha "* ]] && [[ "$out" == *"git fetch up/team main:main "* ]] \
    && ok "base up/team/main beside a remote up -> the remote is up/team" || bad "remote up/team: exit $rc, out: ${out:0:900}"
printf '%s\n' "$n_json" >"$T/n.json"

# 5. A broken profile (invalid JSON) — exit 2, not GO.
printf '{broken' >"$T/profiles/t/profile.json"
err="$(cd "$T/reg" && node "$PF" --no-fetch 2>&1 >/dev/null)"; rc=$?
[ "$rc" -eq 2 ] && [[ "$err" == *"profile unreadable"* ]] && ok "broken profile -> exit 2" || bad "broken profile: exit $rc, err: ${err:0:200}"

# The functions below are exported by preflight and called through require; main runs only when the file is run.
# PFN is the script's path as node reads it (C:/… in Git Bash on Windows).
PFN="$(node_path "$PF")"

# 6. Timeout: a child that starts a grandchild and both wait forever. withTimeout(1 s) returns 124 within 3 s,
# and the grandchild is gone too (the whole process tree is stopped, not only the child). The grandchild may need
# a moment to be reaped after the kill, so its absence is polled for up to 1 s.
cat >"$T/tree.js" <<'EOF'
const { spawn } = require("node:child_process")
const g = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
require("node:fs").writeFileSync(process.argv[2], String(g.pid))
setInterval(() => {}, 1000)
EOF
out="$(node -e '
const [pf, tree, pidFile] = process.argv.slice(1)
const { withTimeout } = require(pf)
const t0 = Date.now()
withTimeout(1, process.execPath, [tree, pidFile]).then(async (r) => {
    const ms = Date.now() - t0
    const pid = Number(require("node:fs").readFileSync(pidFile, "utf8"))
    let state = "alive"
    for (let i = 0; i < 20 && state === "alive"; i++) {
        try { process.kill(pid, 0); await new Promise((res) => setTimeout(res, 50)) } catch (e) { state = e.code }
    }
    if (state === "alive") try { process.kill(pid, "SIGKILL") } catch {}
    console.log(`${r.code} ${ms <= 3000 ? "in time" : "late " + ms + " ms"} ${state}`)
})' "$PFN" "$(node_path "$T/tree.js")" "$(node_path "$T/grandchild.pid")" 2>&1)"
[ "$out" = "124 in time ESRCH" ] && ok "timeout: exit 124 within 3 s, the grandchild is stopped too" || bad "timeout: [$out]"

# 6b. Timeout when a grandchild outside the child's process group (detached) holds the output pipe: withTimeout
# still returns 124 within 3 s instead of waiting for the pipe to close. The grandchild lives 15 s; it is killed after.
cat >"$T/holder.js" <<'EOF'
const { spawn } = require("node:child_process")
const g = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { stdio: "inherit", detached: true, windowsHide: true })
require("node:fs").writeFileSync(process.argv[2], String(g.pid))
setInterval(() => {}, 1000)
EOF
out="$(node -e '
const [pf, holder, pidFile] = process.argv.slice(1)
const t0 = Date.now()
require(pf).withTimeout(1, process.execPath, [holder, pidFile]).then((r) => {
    const ms = Date.now() - t0
    try { process.kill(Number(require("node:fs").readFileSync(pidFile, "utf8")), "SIGKILL") } catch {}
    console.log(`${r.code} ${ms <= 3000 ? "in time" : "late " + ms + " ms"}`)
})' "$PFN" "$(node_path "$T/holder.js")" "$(node_path "$T/holder.pid")" 2>&1)"
[ "$out" = "124 in time" ] && ok "timeout: a detached grandchild holding the pipe -> 124 within 3 s" || bad "timeout, pipe held: [$out]"

# 6a. A program that is not there: exit 127 and no output, as a shell reports a command it cannot start.
out="$(node -e 'require(process.argv[1]).withTimeout(5, "preflight-no-such-program", []).then((r) => console.log(r.code, JSON.stringify(r.stdout + r.stderr)))' "$PFN" 2>&1)"
[ "$out" = '127 ""' ] && ok "a missing program -> exit 127, no output" || bad "missing program: [$out]"

# 7. The pure functions on the inputs the header names.
out="$(node -e 'console.log(require(process.argv[1]).adrScan(["0001-a.md", "0001-b.md"]))' "$PFN" 2>&1)"
[ "$out" = "highest 0001 · duplicates 0001" ] && ok "adrScan: 0001-a.md 0001-b.md -> highest 0001 · duplicates 0001" || bad "adrScan: [$out]"
out="$(node -e 'console.log(require(process.argv[1]).adrScan(["docs/adr/0005-x.md", "0005-y.md", "0007-z.md", "README.md"]))' "$PFN" 2>&1)"
[ "$out" = "highest 0007 · duplicates 0005" ] && ok "adrScan: paths and a non-ADR name -> highest 0007 · duplicates 0005" || bad "adrScan paths: [$out]"
out="$(node -e 'console.log(require(process.argv[1]).adrScan([]))' "$PFN" 2>&1)"
[ "$out" = "highest none · duplicates none" ] && ok "adrScan: no names -> highest none · duplicates none" || bad "adrScan empty: [$out]"
out="$(node -e 'console.log(require(process.argv[1]).adrCollisions("0098\tfoo.md\torigin/a\n0098\tbar.md\torigin/b\n0099\tsame.md\torigin/a\n0099\tsame.md\tlocal:c\n").join("; "))' "$PFN" 2>&1)"
[ "$out" = "0098: origin/a, origin/b" ] && ok "adrCollisions: 0098 in two branches with different files -> 0098: origin/a, origin/b" || bad "adrCollisions: [$out]"
out="$(node -e 'const { migLast } = require(process.argv[1]); console.log([`{"entries":[{"idx":"0077"}]}`, `{"entries":[{"idx":3},{"idx":12}]}`, `{"entries":[]}`, `{"entries":[{"idx":"7a"}]}`, "not json", ""].map((s) => JSON.stringify(migLast(s))).join(" "))' "$PFN" 2>&1)"
[ "$out" = '"77" "12" "" "" "" ""' ] && ok "migLast: \"0077\" -> 77, the last entry, empty for no entries, a non-number, broken JSON" || bad "migLast: [$out]"
# Cyrillic "privet", a waving-hand emoji (two UTF-16 units), Cyrillic "mir": spelled as escapes, the file stays ASCII.
out="$(node -e '
const { cutChars } = require(process.argv[1])
const s = "\u043f\u0440\u0438\u0432\u0435\u0442 \u{1F44B} \u043c\u0438\u0440"
const got = [cutChars(s, 8), cutChars(s, 7), cutChars("short", 60)]
const want = ["\u043f\u0440\u0438\u0432\u0435\u0442 \u{1F44B}\u2026", "\u043f\u0440\u0438\u0432\u0435\u0442 \u2026", "short"]
console.log(JSON.stringify(got) === JSON.stringify(want) ? "whole" : JSON.stringify(got))' "$PFN" 2>&1)"
[ "$out" = whole ] && ok "cutChars: cuts by characters, Cyrillic and an emoji are whole" || bad "cutChars: [$out]"
# Child output that is not valid UTF-8 comes out byte for byte, and each stray byte counts as one character.
out="$(node -e '
const { decode, encode, cutChars } = require(process.argv[1])
const b = Buffer.from([0x61, 0xff, 0xd0, 0xbf, 0xf0, 0x9f, 0x91, 0x8b, 0xed, 0xa0, 0x80, 0xc3])
const s = decode(b)
console.log(encode(s).equals(b), Array.from(s).length, encode(cutChars(s, 2)).toString("hex"))' "$PFN" 2>&1)"
[ "$out" = "true 8 61ffe280a6" ] && ok "decode/encode: invalid UTF-8 passes through unchanged, a stray byte is one character" || bad "decode/encode: [$out]"
LOCK_OUT='/r:
  holds a0184940  since 06:54  seen 7 min ago  ← this
   also b1234567  since 06:00  seen 45 min ago'
out="$(node -e 'console.log(JSON.stringify(require(process.argv[1]).lockReport(process.argv[2], process.argv[3])))' "$PFN" "$LOCK_OUT" a0184940-full-id 2>&1)"
[ "$out" = '[["say","lock: another live session b1234567 (heartbeat 45 min ago, possibly abandoned)"],["block","another live session in the tree: b1234567 (heartbeat 45 min ago, possibly abandoned)"]]' ] \
    && ok "lockReport: holds … ← this and a foreign also … -> another live session, BLOCKED" || bad "lockReport foreign: [$out]"
out="$(node -e 'console.log(JSON.stringify(require(process.argv[1]).lockReport(process.argv[2], "")))' "$PFN" "$LOCK_OUT" 2>&1)"
[ "$out" = '[["warn","lock: a live session in the tree b1234567 (heartbeat 45 min ago, possibly abandoned); ours or another — cannot tell, no CLAUDE_SESSION_ID"]]' ] \
    && ok "lockReport: a foreign session without CLAUDE_SESSION_ID -> a warning, not BLOCKED" || bad "lockReport no id: [$out]"
out="$(node -e 'console.log(JSON.stringify(require(process.argv[1]).lockReport(process.argv[2], "s")))' "$PFN" '/r:
  holds a0184940  since 06:54  seen just now  ← this' 2>&1)"
[ "$out" = '[["say","lock: held by this session (heartbeat just now)"]]' ] && ok "lockReport: only this session, the holder -> held by this session" || bad "lockReport own: [$out]"

# preflight's gh calls reached the stub: at least one, each a PR list (or the account query)
calls="$(grep -c . "$GH_STUB_LOG" 2>/dev/null)"
[ "${calls:-0}" -ge 1 ] && ! grep -qvE '^(pr list |api user)' "$GH_STUB_LOG" \
    && ok "preflight's gh calls went to the stub (gh pr list)" || bad "gh stub log: ${calls:-0} calls [$(head -n 3 "$GH_STUB_LOG" 2>/dev/null)]"

home_after="$(real_home_snapshot "$REAL_HOME" "$T")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" \
    || bad "the real home changed: $(diff <(printf '%s\n' "$home_before") <(printf '%s\n' "$home_after") | head -5)"

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
