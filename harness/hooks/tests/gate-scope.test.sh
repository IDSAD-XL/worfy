#!/usr/bin/env bash
# Tests of the paths that narrow the gate's scope to the changed packages (changedPaths in gate.mjs):
#   - a file moved from workspace packages/a to workspace packages/b, staged and then committed on the
#     branch: both packages are in the scope, the one the file left as well as the one it went to;
#   - a workspace whose folder name has a space, and one whose name has a double quote (not on
#     Windows, where a file name cannot hold one): a file changed in it puts that workspace in scope;
#   - a new untracked file in a workspace puts that workspace in scope;
#   - a new folder git does not track yet is read file by file: the first package of a new folder of workspaces is in
#     the scope and red when its script fails, and root_if sees the .ts file in a new folder, also with the person's
#     status.showUntrackedFiles no;
#   - a workspace whose folder name starts with a space: a file changed in it puts that workspace in
#     scope (the gate hands the paths to gate-resolve.mjs NUL-separated, and nothing trims them);
#   - a changed path with a line break in it stays one path: its own workspace is in scope, and the
#     piece after the break neither adds another workspace nor counts as a file outside workspaces
#     (not on Windows, where a file name cannot hold a line break);
#   - a file name that ends with a space is not taken for the name without it: root_if, which asks
#     for names ending in .ts, does not match it, and such a file in a workspace keeps that workspace
#     in scope (not on Windows, which drops a trailing space);
#   - a workspace whose folder name has a tab, and one whose name has a line break, each get their
#     own scope: the gate runs that package's script and names the folder escaped, in quotes, on
#     one line (gate-resolve.mjs prints the plan as JSON, which keeps such a name whole), and the
#     warning about changes outside workspaces names such a file the same way (not on Windows,
#     where a file name cannot hold a tab or a line break);
#   - a workspace that depends on exactly one changed workspace is in scope too, added as its dependent;
#   - under GATE_SCOPE=all, an uncommitted edit in a workspace after a green run runs again the script
#     of the workspace that depends on it, not its old green from the cache (the fingerprint of a
#     package covers its workspace dependencies);
#   - under GATE_SCOPE=all, the root scripts run even when root_if matches none of the changed paths;
#   - pnpm-workspace.yaml in any layout pnpm reads (a list not indented, comments, a list in brackets)
#     puts the changed package in the scope; an entry the gate cannot read is "not verified", exit 3,
#     with the entry as the reason, never green;
#   - after a green run, an uncommitted edit of a file outside every package (a root tsconfig) runs the
#     scripts of the packages again; an edit of a document, a ticket or another package does not;
#   - a package that depends on a folder outside the repository is never answered from the cache, and an edit
#     in a workspace whose folder name starts with two dots does not run the others again;
#   - a workspace whose package.json has no name runs its scripts in its folder and is named by the folder: red
#     when they fail, not "nothing ran" or green without them; a package.json the gate cannot read is "not
#     verified", exit 3, with the file as the reason;
#   - a package that depends on one without a name (by the name of its folder, or by a path: file:, link:, portal:,
#     workspace:) is in the scope of a change there, and its green is not answered from the cache after one;
#   - a plan the gate cannot read (the old tab-separated form) is "not verified", exit 3, not green.
# Run: bash harness/hooks/tests/gate-scope.test.sh; exit code 0 means everything passed.
# HOOKS_DIR runs the test on another copy of the hooks (for example, on the version before an edit).
#
# The registry, the state folder and the repositories are temporary (CLAUDE_GATE_CONFIG,
# CLAUDE_GATE_STATE): the test does not touch the live registry or markers.
set -u
# Git Bash on Windows: `pwd -W` prints C:/…, the spelling git prints and node reads.
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) WIN=1 ;; *) WIN=0 ;; esac
HOOKS="${HOOKS_DIR:-$(cd "$(dirname "$0")/.." && { pwd -W 2>/dev/null || pwd; })}"   # the hooks next to this test (harness/hooks)
GATE="$HOOKS/gate.mjs"
export CLAUDE_GATE_RESOLVE="$HOOKS/gate-resolve.mjs"
unset CLAUDE_CODE_SESSION_ID GATE_SCOPE HARNESS_HOME GATE_MAX_AHEAD GATE_MAX_BEHIND
T="$(mktemp -d)" || exit 1
[ -d "$T" ] || exit 1
T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
export CLAUDE_GATE_STATE="$T/state" CLAUDE_GATE_CONFIG="$T/config.json"
mkdir -p "$T/state"
# A second guard besides the fake npm below: should a real npm ever run, its cache is inside the
# test's own folder, never the user's ~/.npm.
export npm_config_cache="$T/npm-cache"

# The registry entries have workspace scripts only, which the gate runs as
# "npm run <script> --workspace <package>" (pm "npm"), or in the folder of a package with no name. The npm first
# in PATH is this file: every script passes but one run in a folder that holds a file «fails», and the test starts
# no real npm. On Windows it is a .cmd: node starts nothing
# else there without an interpreter, and PATH takes the /c/… spelling.
mkdir -p "$T/npm"
if [ "$WIN" -eq 1 ]; then
    printf '@echo off\r\nif exist fails exit /b 1\r\nexit /b 0\r\n' >"$T/npm/npm.cmd"
    export PATH="$(cygpath -u "$T/npm"):$PATH"
else
    # It also writes down its arguments, one call per line: which package the gate ran.
    cat >"$T/npm/npm" <<EOF
#!/bin/sh
printf '%s\n' "\$*" >>"$T/npm.log"
pwd -P >>"$T/npm.dirs"
[ ! -e fails ]
EOF
    chmod +x "$T/npm/npm"
    export PATH="$T/npm:$PATH"
fi

commit() { git -C "$1" add -A && git -C "$1" -c user.email=t@t -c user.name=t commit -q -m "$2"; }
# $1 = repository, the rest = workspace folders: a package with a "check" script in each, one file
# in each, committed; origin/main is that commit, and the branch "work" starts there.
newrepo() {
    local repo="$1" dir list=""
    shift
    mkdir -p "$repo"
    git -C "$repo" init -q -b main
    for dir in "$@"; do
        mkdir -p "$repo/$dir"
        printf '{ "name": "pkg-%s", "scripts": { "check": "true" } }\n' "$(printf '%s' "${dir##*/}" | tr -c 'a-z' 'x')" >"$repo/$dir/package.json"
        printf 'export const value = "%s"\n' "$dir" | tr -d '"' >"$repo/$dir/mod.ts"
        list="$list${list:+, }$(jq -n --arg d "$dir" '$d')"
    done
    echo "{ \"name\": \"fixture\", \"workspaces\": [$list] }" >"$repo/package.json"
    commit "$repo" base
    git -C "$repo" update-ref refs/remotes/origin/main HEAD
    git -C "$repo" checkout -q -b work
}
# Sets `scope`, the gate's «[gate] scope» line, and `out`, `rc`.
gate() {
    out="$(cd "$1" && node "$GATE" fast </dev/null 2>&1)"; rc=$?
    scope="$(printf '%s\n' "$out" | grep '^\[gate\] scope (fast)' | tr -d '\r')"
}
# $1 = description, the rest = the workspace folders the scope line must list after its «—».
scoped() {
    local what="$1" dir missing=""
    shift
    for dir in "$@"; do
        [[ "${scope#*—}" == *" $dir"* ]] || missing="$missing $dir"
    done
    if [ "$rc" -eq 0 ] && [[ "$scope" == *"narrowed by the diff"* ]] && [ -z "$missing" ]; then ok "$what"
    else bad "$what (missing:${missing:- none}; rc=$rc, out: ${out:0:600})"; fi
}

M="$T/move"       # key "m": two workspaces, a file moves from one to the other
S="$T/space"      # key "s": a workspace whose folder name has a space
Q="$T/quote"      # key "q": a workspace whose folder name has a double quote
V="$T/firstpkg"   # key "v": the first package of services/*, a folder git does not know
I="$T/newfolder"  # key "i": a root script limited by root_if to .ts, a new folder
U="$T/untracked"  # key "u": a new file that git does not track yet
L="$T/lead"       # key "l": a workspace whose folder name starts with a space
N="$T/newline"    # key "n": a changed path with a line break in it
E="$T/edge"       # key "e": a file name that ends with a space, and root scripts limited by root_if
P="$T/trail"      # key "t": a file name that ends with a space, in a workspace
X="$T/tab"        # key "x": a workspace whose folder name has a tab
Y="$T/break"      # key "y": a workspace whose folder name has a line break
newrepo "$M" packages/a packages/b
newrepo "$S" "packages/my pkg" packages/b
[ "$WIN" -eq 1 ] || newrepo "$Q" 'packages/q"t' packages/b
newrepo "$U" packages/a packages/b
newrepo "$L" " lead" packages/b
[ "$WIN" -eq 1 ] || newrepo "$N" packages/a packages/b
[ "$WIN" -eq 1 ] || newrepo "$P" packages/a packages/b
[ "$WIN" -eq 1 ] || newrepo "$X" "packages/a"$'\t'"tab" packages/b
[ "$WIN" -eq 1 ] || newrepo "$Y" "packages/a"$'\n'"break" packages/b
if [ "$WIN" -ne 1 ]; then
    # The root of «edge» has a "check" script of its own, which root_if limits to names ending in .ts.
    newrepo "$E" packages/a
    jq '. + {scripts: {check: "true"}}' "$E/package.json" >"$T/edge-root.json" && mv "$T/edge-root.json" "$E/package.json"
    git -C "$E" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
    git -C "$E" update-ref refs/remotes/origin/main HEAD
fi
D="$T/dependent"    # key "d": packages/api depends on packages/shared, only shared changes
F="$T/fingerprint"  # key "f": the same two packages, checked with GATE_SCOPE=all before and after an edit in shared
W="$T/listed"       # key "w": pnpm-workspace.yaml in one layout after another, apps/web changed
C="$T/cached"       # key "c": apps/web and apps/api, green, then an edit outside both
G="$T/outer/repo"   # key "g": a workspace outside the repository, next to apps/web
O="$T/rootpkg"      # key "o": the root is a workspace itself, next to apps/web
B="$T/beside"       # key "b": apps/api depends on a workspace outside the repository
Z="$T/dots"         # key "z": a workspace in the folder «..odd», next to apps/web
A="$T/nameless"     # key "a": apps/web has no name in its package.json; it depends on libs/ui
H="$T/bypath"       # key "h": apps/web depends on packages without a name
R="$T/rootall"      # key "r": a root script limited by root_if to .ts, checked with GATE_SCOPE=all
# $1 = repository: workspaces packages/shared and packages/api, api depends on shared ("pkg-shared"),
# committed; origin/main is that commit.
deprepo() {
    newrepo "$1" packages/shared packages/api
    jq '. + {dependencies: {"pkg-shared": "workspace:*"}}' "$1/packages/api/package.json" >"$T/api.json" && mv "$T/api.json" "$1/packages/api/package.json"
    git -C "$1" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
    git -C "$1" update-ref refs/remotes/origin/main HEAD
}
deprepo "$D"
deprepo "$F"
newrepo "$W" apps/web apps/old "libs/ui"
newrepo "$C" apps/web apps/api
newrepo "$O" . apps/web
newrepo "$G" ../sib apps/web
newrepo "$B" ../beside-lib apps/web
jq '. + {dependencies: {"pkg-besidexlib": "*"}}' "$B/apps/web/package.json" >"$T/web.json" && mv "$T/web.json" "$B/apps/web/package.json"
newrepo "$Z" ..odd apps/web
newrepo "$A" apps/web apps/api libs/ui
jq 'del(.name) + {dependencies: {"pkg-ui": "*"}}' "$A/apps/web/package.json" >"$T/web.json" && mv "$T/web.json" "$A/apps/web/package.json"
commit "$A" "apps/web without a name"
git -C "$A" update-ref refs/remotes/origin/main HEAD
newrepo "$H" apps/web apps/api libs/ui packages/kit packages/@acme/ui
for dir in libs/ui packages/@acme/ui; do
    jq 'del(.name)' "$H/$dir/package.json" >"$T/lib.json" && mv "$T/lib.json" "$H/$dir/package.json"
done
jq '.name = "ui"' "$H/packages/kit/package.json" >"$T/lib.json" && mv "$T/lib.json" "$H/packages/kit/package.json"
commit "$H" "packages without a name, and one named as a folder"
# The root of «rootall» has a "check" script and no workspaces.
newrepo "$R"
jq '. + {scripts: {check: "true"}}' "$R/package.json" >"$T/rootall-root.json" && mv "$T/rootall-root.json" "$R/package.json"
git -C "$R" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
git -C "$R" update-ref refs/remotes/origin/main HEAD
newrepo "$V" packages/a
jq '.workspaces = ["packages/*", "services/*"]' "$V/package.json" >"$T/first-root.json" && mv "$T/first-root.json" "$V/package.json"
git -C "$V" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
git -C "$V" update-ref refs/remotes/origin/main HEAD
cp -R "$R" "$I"
jq -n --arg v "$V" --arg i "$I" --arg m "$M" --arg s "$S" --arg q "$Q" --arg u "$U" --arg l "$L" --arg n "$N" --arg e "$E" --arg p "$P" --arg x "$X" --arg y "$Y" --arg d "$D" --arg f "$F" --arg r "$R" --arg w "$W" --arg c "$C" --arg o "$O" --arg g "$G" --arg b "$B" --arg z "$Z" --arg a "$A" --arg h "$H" '{repos: [
    {key: "v", match: $v, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "i", match: $i, pm: "npm", root: {fast: ["check"]}, root_if: "\\.ts$", workspace: {}},
    {key: "h", match: $h, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "b", match: $b, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "z", match: $z, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "a", match: $a, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "m", match: $m, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "s", match: $s, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "q", match: $q, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "u", match: $u, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "l", match: $l, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "n", match: $n, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "t", match: $p, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "x", match: $x, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "y", match: $y, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "d", match: $d, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "f", match: $f, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "w", match: $w, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "c", match: $c, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "g", match: $g, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "o", match: $o, pm: "npm", root: {}, workspace: {fast: ["check"]}},
    {key: "r", match: $r, pm: "npm", root: {fast: ["check"]}, root_if: "\\.ts$", workspace: {}},
    {key: "e", match: $e, pm: "npm", root: {fast: ["check"]}, root_if: "\\.ts$", workspace: {}}
]}' >"$CLAUDE_GATE_CONFIG"

# --- 1. A file moved between two workspaces, staged ------------------------------------------
# The content is the same, so git takes the pair for a rename unless told otherwise.
git -C "$M" mv packages/a/mod.ts packages/b/moved.ts
gate "$M"
scoped "a staged move from packages/a to packages/b: both packages in the scope" packages/a packages/b

# --- 2. The same move, committed on the branch, the worktree clean ---------------------------
git -C "$M" -c user.email=t@t -c user.name=t commit -q -m move
if [ -z "$(git -C "$M" status --porcelain)" ]; then
    gate "$M"
    scoped "a committed move from packages/a to packages/b: both packages in the scope" packages/a packages/b
else
    bad "the move did not commit: $(git -C "$M" status --porcelain | tr '\n' ' ')"
fi

# --- 3. A path with a space, which git status quotes without -z --------------------------------
echo 'export const more = 1' >>"$S/packages/my pkg/mod.ts"
gate "$S"
scoped "an edit in «packages/my pkg»: that package in the scope" "packages/my pkg"
if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "an edit in «packages/my pkg»: packages/b stays out of the scope"
else bad "an edit in «packages/my pkg» put packages/b in the scope: $scope"; fi

# --- 4. A path with a double quote, which git escapes inside the quotes without -z -------------
if [ "$WIN" -eq 1 ]; then
    echo "skip a path with a double quote: Windows file names cannot hold one"
else
    echo 'export const more = 1' >>"$Q/packages/q\"t/mod.ts"
    gate "$Q"
    scoped 'an edit in «packages/q"t»: that package in the scope' 'packages/q"t'
fi

# --- 5. A new untracked file ------------------------------------------------------------------
echo 'export const added = 1' >"$U/packages/b/added.ts"
gate "$U"
scoped "a new untracked file in packages/b: that package in the scope" packages/b
if [[ "${scope#*—}" != *" packages/a"* ]]; then ok "a new untracked file in packages/b: packages/a stays out of the scope"
else bad "a new untracked file in packages/b put packages/a in the scope: $scope"; fi

# --- 5a. A new folder git does not track yet ---------------------------------------------------------
# git status without --untracked-files=all names «services/» and «src/» alone, which no workspace and no root_if knows.
mkdir -p "$V/services/api" && : >"$V/services/api/fails"
printf '{ "name": "pkg-api", "scripts": { "check": "exit 1" } }\n' >"$V/services/api/package.json"
gate "$V"
[[ "$scope" == *"— services/api"* ]] && ok "the first package of a new folder is in the scope" || bad "the first package of a new folder: scope $scope (rc=$rc)"
mkdir -p "$I/src/deep" && echo 'export const added = 1' >"$I/src/deep/new.ts"
gate "$I"
[ "$rc" -eq 0 ] && [[ "$out" == *"[gate] green (fast): i/.:check"* ]] \
    && ok "a .ts file in a new folder: root_if sees it, the root script runs" || bad "a .ts file in a new folder: the root script expected (rc=$rc, out: ${out:0:400})"
git -C "$I" config status.showUntrackedFiles no
: >"$I/fails"
gate "$I"
[ "$rc" -eq 2 ] && ok "the same with status.showUntrackedFiles no: the root script runs and is red" || bad "showUntrackedFiles no: red expected (rc=$rc, out: ${out:0:400})"

# --- 6. A workspace whose folder name starts with a space -------------------------------------
# Trimmed, the path « lead/mod.ts» becomes «lead/mod.ts», which lies in no workspace, and the scope
# loses the package that changed.
echo 'export const more = 1' >>"$L/ lead/mod.ts"
gate "$L"
scoped "an edit in « lead»: that package in the scope" " lead"
if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "an edit in « lead»: packages/b stays out of the scope"
else bad "an edit in « lead» put packages/b in the scope: $scope"; fi

# --- 7. A changed path with a line break in it ---------------------------------------------------
# The file is «packages/a/x<line break>packages/b». Untracked, git status names its new folder,
# «packages/a/x<line break>packages/»: split by lines, the piece «packages/» lies in no workspace.
# Staged or committed, git names the file itself: split by lines, the piece «packages/b» is the folder
# of another workspace.
if [ "$WIN" -eq 1 ]; then
    echo "skip a path with a line break: Windows file names cannot hold one"
else
    mkdir -p "$N/packages/a/x"$'\n'"packages"
    echo 'export const added = 1' >"$N/packages/a/x"$'\n'"packages/b"
    gate "$N"
    scoped "a new untracked folder whose path has a line break, in packages/a: that package in the scope" packages/a
    if [[ "$out" != *"changes outside workspaces"* ]]; then ok "an untracked path with a line break: no piece of it counts as a file outside workspaces"
    else bad "an untracked path with a line break left a piece outside workspaces: ${out:0:600}"; fi
    # Staged: git status lists the full file path.
    git -C "$N" add -A
    gate "$N"
    scoped "a staged path with a line break, in packages/a: that package in the scope" packages/a
    if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "a staged path with a line break: the piece after the break does not put packages/b in the scope"
    else bad "a staged path with a line break put packages/b in the scope: $scope"; fi
    # The same path, committed on the branch: it now comes from the diff against the merge-base.
    commit "$N" "a path with a line break"
    gate "$N"
    scoped "a committed path with a line break, in packages/a: that package in the scope" packages/a
    if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "a committed path with a line break: packages/b stays out of the scope"
    else bad "a committed path with a line break put packages/b in the scope: $scope"; fi
fi

# --- 8. A file name that ends with a space ---------------------------------------------------------
# root_if asks for names ending in «.ts». «notes.ts » does not end so; trimmed, it would, and the root
# scripts would run for a file they do not look at.
if [ "$WIN" -eq 1 ]; then
    echo "skip a file name that ends with a space: Windows drops a trailing space from file names"
else
    echo 'not a source file' >"$E/notes.ts "
    gate "$E"
    if [ "$rc" -eq 0 ] && [[ "$scope" == *"narrowed by the diff"*"— none."* ]] && [[ "$out" == *"[gate] nothing ran (fast): the changes touch no checked package"* ]]; then
        ok "a new file «notes.ts »: root_if does not match it, and no root script runs"
    else bad "a new file «notes.ts » ran the root scripts (rc=$rc, out: ${out:0:600})"; fi
    # Kept, not dropped: the same kind of name inside a workspace puts that workspace in scope.
    echo 'export const added = 1' >"$P/packages/a/mod.ts "
    gate "$P"
    scoped "a new file «packages/a/mod.ts »: packages/a in the scope" packages/a
    if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "a new file «packages/a/mod.ts »: packages/b stays out of the scope"
    else bad "a new file «packages/a/mod.ts » put packages/b in the scope: $scope"; fi
fi

# --- 9. A workspace whose folder name has a tab or a line break ------------------------------------
# The plan used to be tab-separated lines: the tab split «packages/a<tab>tab» into a folder
# «packages/a» and a package «tab», and the line break split the plan line in two. Each such workspace
# must get its own scope: its own script runs (npm.log), and the gate names the folder escaped, in
# quotes, on the scope line.
if [ "$WIN" -eq 1 ]; then
    echo "skip folder names with a tab or a line break: Windows file names cannot hold them"
else
    # $1 = key, $2 = repository, $3 = workspace folder, $4 = its package, $5 = the folder as the gate names it
    own_scope() {
        local key="$1" repo="$2" dir="$3" pkg="$4" shown="$5"
        : >"$T/npm.log"
        echo 'export const more = 1' >>"$repo/$dir/mod.ts"
        gate "$repo"
        scoped "an edit in the folder $shown: that package in the scope, named escaped" "$shown"
        if [[ "${scope#*—}" != *" packages/b"* ]]; then ok "an edit in the folder $shown: packages/b stays out of the scope"
        else bad "an edit in the folder $shown put packages/b in the scope: $scope"; fi
        if grep -qxF "run check --workspace $pkg" "$T/npm.log" && [ "$(wc -l <"$T/npm.log" | tr -d ' ')" = 1 ]; then
            ok "an edit in the folder $shown: the gate runs the script of $pkg and nothing else"
        else bad "an edit in the folder $shown: npm calls: $(tr '\n' ';' <"$T/npm.log"), out: ${out:0:600}"; fi
        if printf '%s\n' "$out" | grep -qxF "[gate] green (fast): $key/$shown:check"; then
            ok "an edit in the folder $shown: the green line names it escaped, on one line"
        else bad "an edit in the folder $shown: no one-line green line: ${out:0:600}"; fi
    }
    own_scope x "$X" "packages/a"$'\t'"tab" pkg-axtab '"packages/a\ttab"'
    own_scope y "$Y" "packages/a"$'\n'"break" pkg-axbreak '"packages/a\nbreak"'
    # A file outside workspaces whose name has a tab or a line break: the warning names it in quotes,
    # escaped, on one line.
    printf 'notes\n' >"$X/top"$'\t'"tab.md"
    printf 'notes\n' >"$X/top"$'\n'"break.md"
    gate "$X"
    warn="$(printf '%s\n' "$out" | grep '^\[gate\] x: changes outside workspaces')"
    if [[ "$warn" == *'"top\ttab.md"'* && "$warn" == *'"top\nbreak.md"'* ]]; then
        ok "files outside workspaces with a tab or a line break: the warning names them escaped, in quotes, on one line"
    else bad "the warning about files outside workspaces: «${warn}», out: ${out:0:600}"; fi
fi

# --- 9a. A dependent workspace, its fingerprint, and root scripts under GATE_SCOPE=all ------------
# The green line of the gate without the trailing «\r» Git Bash may leave; empty when there is none.
green_line() { printf '%s\n' "$out" | tr -d '\r' | grep '^\[gate\] green (fast):'; }
# packages/api depends on packages/shared alone: an edit in shared alone puts api in scope too.
echo 'export const more = 1' >>"$D/packages/shared/mod.ts"
gate "$D"
scoped "an edit in packages/shared alone: packages/api, which depends on it, is in the scope too" packages/shared packages/api
if [[ "$scope" == *"added as dependents: packages/api (from packages/shared)"* ]]; then ok "an edit in packages/shared alone: the scope line says packages/api was added as its dependent"
else bad "an edit in packages/shared alone: packages/api is not named as its dependent: $scope"; fi

# Green under GATE_SCOPE=all, then an uncommitted edit in shared: the fingerprint of api covers
# shared, so the script of api runs again instead of coming from the cache. The check reads the
# green line, not npm.log: on Windows the fake npm writes no log.
out="$(cd "$F" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
first="$(green_line)"
echo 'export const more = 1' >>"$F/packages/shared/mod.ts"
out="$(cd "$F" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
second="$(green_line)"
fresh="${second%% (cache*}"
if [ -n "$first" ] && [ "$rc" -eq 0 ] && [ -n "$second" ] && [[ "$second" != *"(cache)" ]] && [[ "$fresh" == *" f/packages/api:check"* ]] && [[ "$fresh" == *" f/packages/shared:check"* ]]; then
    ok "GATE_SCOPE=all, an uncommitted edit in packages/shared after a green run: the script of packages/api runs again, not from the cache"
else bad "GATE_SCOPE=all, an edit in packages/shared after a green run: first green «${first}», then rc=$rc, «${second}», out: ${out:0:600}"; fi

# root_if limits the root script to .ts, and only notes.md changes: GATE_SCOPE=all still runs it
# (wave-gate runs every gate as GATE_SCOPE=all and must not get «nothing ran» for documents).
printf 'notes\n' >"$R/notes.md"
out="$(cd "$R" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [ "$(green_line)" = "[gate] green (fast): r/.:check" ]; then
    ok "GATE_SCOPE=all with only notes.md changed and root_if on .ts: the root script runs"
else bad "GATE_SCOPE=all with only notes.md changed and root_if on .ts: rc=$rc, out: ${out:0:600}"; fi

# --- 9b. The layouts of pnpm-workspace.yaml ---------------------------------------------------------
# apps/web is changed in every case. An entry dropped in silence would leave it out of the scope, and
# the run would say green or "nothing ran" without its script.
echo 'export const more = 1' >>"$W/apps/web/mod.ts"
commit "$W" "a change in apps/web"
listed() { # <description> <pnpm-workspace.yaml, for printf>
    printf "$2" >"$W/pnpm-workspace.yaml"
    gate "$W"
    if [ "$rc" -eq 0 ] && [ "$(green_line)" = "[gate] green (fast): w/apps/web:check" ]; then ok "pnpm-workspace.yaml, $1: the script of apps/web runs"
    else bad "pnpm-workspace.yaml, $1: rc=$rc, out: ${out:0:600}"; fi
}
listed "an indented list" 'packages:\n  - "apps/*"\n'
listed "a list not indented" 'packages:\n- libs/*\n- "apps/*"\nallowBuilds:\n  esbuild: true\n'
listed "a comment after an entry" "packages:\n  - 'libs/*' # the libraries\n  - apps/* # the applications\n"
listed "comments and an empty line in the list" 'packages: # all of them\n  - "libs/*"\n# applications\n\n  # more\n  - "apps/*"\n'
listed "a list in brackets" 'packages: ["libs/*", "apps/*"] # all\nallowBuilds: {}\n'
listed "a list in brackets without quotes" 'packages: [libs/*, apps/* ]\n'
listed "a list in brackets on several lines" 'packages: [\n  "libs/*", # the libraries\n  # applications\n  "apps/*",\n]\n'
listed "a commented entry after the last comma of a list in brackets" 'packages: [\n  "apps/*",\n  # "old/*",\n]\n'
listed "the same entry without quotes" 'packages: [\n  apps/*,\n  # old/*,\n]\n'
listed "line breaks of Windows" 'packages:\r\n  - "libs/*"\r\n  - "apps/*"\r\n'
listed "a key in quotes after other keys" 'nodeLinker: hoisted\n"packages":\n  - apps/web\n'
listed "./ in front and / at the end" 'packages:\n  - ./apps/*/\n'
listed "entries that take other folders away" 'packages:\n  - "apps/*"\n  - "!**/test/**"\n  - "!apps/old"\n'

# A comment of many "#" is read in one way. The resolver runs alone here, so that one that tries them all
# is ended after a minute and does not hold the test.
printf 'packages: [\n  "apps/*",\n  %s\n]\n' "$(printf '# %.0s' 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40)" >"$W/pnpm-workspace.yaml"
out="$(GATE_ALL=1 node -e '
const run = require("node:child_process").spawnSync(process.execPath, process.argv.slice(1), { input: "", encoding: "utf8", timeout: 60000 })
console.log(run.signal ?? run.status, run.stdout, run.stderr)
' "$CLAUDE_GATE_RESOLVE" "$W" fast w 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [[ "$out" == "0 "*'"dir":"apps/web"'* ]]; then ok "pnpm-workspace.yaml, a comment of forty # in a list in brackets: read at once"
else bad "pnpm-workspace.yaml, a comment of forty # in a list in brackets: ${out:0:600}"; fi

# apps/web taken away: it is no package of the workspace, so its script is not said to have passed.
taken() {
    printf "$2" >"$W/pnpm-workspace.yaml"
    gate "$W"
    if [ "$rc" -eq 0 ] && [ -z "$(green_line)" ] && [[ "$out" == *"[gate] nothing ran (fast)"* ]]; then ok "pnpm-workspace.yaml, $1: apps/web is not in the scope"
    else bad "pnpm-workspace.yaml, $1: rc=$rc, out: ${out:0:600}"; fi
}
taken "!apps/web" 'packages:\n  - "apps/*"\n  - "!apps/web"\n'
taken "!**/web/**" 'packages:\n  - "apps/*"\n  - "!**/web/**"\n'
taken "no list of packages" 'allowBuilds:\n  packages: true\n'

# What the gate cannot read is said, with the entry, in the output and in the verdict file.
unlisted() { # <description> <pnpm-workspace.yaml, for printf> <the entry in the reason>
    printf "$2" >"$W/pnpm-workspace.yaml"
    gate "$W"
    local reason
    reason="$(cat "$T/state"/verdict-*.json | jq -r --arg w "$(git -C "$W" rev-parse --show-toplevel | tr -d '\r')" 'select(.worktree == $w) | "\(.outcome) \(.exit) \(.reason)"' | tr -d '\r')"
    if [ "$rc" -eq 3 ] && [[ "$out" == *"[gate] not verified: the workspaces are not known, pnpm-workspace.yaml holds an entry the gate cannot read: $3 "* ]] &&
        [ -z "$(green_line)" ] && [ "$reason" = "unverified 3 the workspaces are not known, pnpm-workspace.yaml holds an entry the gate cannot read: $3" ]; then
        ok "pnpm-workspace.yaml, $1: not verified, exit 3, the entry named"
    else bad "pnpm-workspace.yaml, $1: rc=$rc, verdict «${reason}», out: ${out:0:600}"; fi
}
unlisted "a glob over any folders" 'packages:\n  - "apps/**"\n' '"apps/**"'
unlisted "a glob in the middle" 'packages:\n  - "*/web"\n' '"*/web"'
unlisted "braces in an entry" 'packages:\n  - "{apps,libs}/*"\n' '"{apps,libs}/*"'
unlisted "an entry of another kind" 'packages:\n  - "libs/*"\n  - *apps\n' '- *apps'
unlisted "a value that is no list" 'packages: *all\n' 'packages: *all'
unlisted "a list in brackets that does not end" 'packages: ["apps/*"\n' 'packages: ["apps/*"'
unlisted "all keys indented" '  packages:\n    - "apps/*"\n' 'packages:'
unlisted "the whole file in braces" '{ packages: ["apps/*"] }\n' '{ packages: ["apps/*"] }'

# --- 9c. The cache and the files outside every package ----------------------------------------------
# Both packages are changed on the branch and green. $1 = description, $2 = "cache" or "again", $3 = the
# repository: how the next run must answer for apps/web.
answers() {
    gate "$3"
    local line key=c
    case "$3" in "$O") key=o ;; "$G") key=g ;; "$B") key=b ;; "$Z") key=z ;; "$H") key=h ;; esac
    line="$(green_line)"
    if [ "$rc" -eq 0 ] && { { [ "$2" = again ] && [[ "${line%% (cache*}" == *" $key/apps/web:check"* ]] && [[ "$line" != *"(cache)" ]]; } ||
        { [ "$2" = cache ] && [[ "$line" == *"cache"*"$key/apps/web:check"* || "$line" == *"$key/apps/web:check"*"(cache)" ]]; }; }; then ok "$1"
    else bad "$1: rc=$rc, green line «${line}», out: ${out:0:600}"; fi
}
echo '{ "strict": false }' >"$C/tsconfig.base.json"
echo '# Notes' >"$C/README.md"
echo 'export const more = 1' >>"$C/apps/web/mod.ts"
commit "$C" "a change in apps/web"
answers "the first run of apps/web runs its script" again "$C"
answers "nothing edited: apps/web is answered from the cache" cache "$C"
echo '{ "strict": true }' >"$C/tsconfig.base.json"
answers "an uncommitted edit of the root tsconfig.base.json: apps/web runs again" again "$C"
answers "the same edit once more: from the cache" cache "$C"
mkdir -p "$C/config" "$C/docs" "$C/.scratch/ep/issues"
echo '{}' >"$C/config/lint.json"
answers "a new file in a folder that is no package: apps/web runs again" again "$C"
echo 'more' >>"$C/README.md"
echo 'a guide' >"$C/docs/Guide.MD"
echo '# 01' >"$C/.scratch/ep/issues/01-x.md"
echo '{}' >"$C/.scratch/ep/state.json"
answers "documents and tickets edited: from the cache" cache "$C"
echo 'export const more = 1' >>"$C/apps/api/mod.ts"
answers "an edit in apps/api, on which apps/web does not depend: apps/web from the cache" cache "$C"
echo 'export const last = 1' >>"$C/apps/web/mod.ts"
answers "an edit in apps/web itself: apps/web runs again" again "$C"
# With the root a workspace too, its files are still outside apps/web.
echo '{ "strict": false }' >"$O/tsconfig.base.json"
echo 'export const more = 1' >>"$O/apps/web/mod.ts"
commit "$O" "a change in apps/web"
answers "the root is a workspace: the first run of apps/web runs its script" again "$O"
echo '{ "strict": true }' >"$O/tsconfig.base.json"
answers "the root is a workspace: an edit of its tsconfig.base.json runs apps/web again" again "$O"

# A workspace outside the repository: git names no path there, and apps/web is cached all the same.
echo 'export const more = 1' >>"$G/apps/web/mod.ts"
commit "$G" "a change in apps/web"
answers "a workspace outside the repository: the first run of apps/web runs its script" again "$G"
answers "a workspace outside the repository: apps/web from the cache" cache "$G"
# One that apps/web depends on: git cannot say what it holds, so a green of apps/web is not kept. From the cache
# the second run would call green a package whose dependency was edited since.
commit "$B" "a change in apps/web"
answers "a dependency outside the repository: the first run of apps/web runs its script" again "$B"
echo 'export const more = 1' >>"$T/beside-lib/mod.ts"
answers "a dependency outside the repository, edited since: apps/web runs again, not from the cache" again "$B"
# «..odd» is a folder of the repository, whatever its name starts with: an edit there is not one outside every package.
echo 'export const more = 1' >>"$Z/apps/web/mod.ts"
commit "$Z" "a change in apps/web"
answers "a workspace in the folder ..odd: the first run of apps/web runs its script" again "$Z"
echo 'export const more = 1' >>"$Z/..odd/mod.ts"
answers "an edit in the workspace ..odd, on which apps/web does not depend: apps/web from the cache" cache "$Z"
# A git that cannot say what lies outside the packages: nothing is known of those files, so no green is
# kept and each run starts the script.
if [ "$WIN" -eq 1 ]; then
    echo "skip a git that fails for the files outside every package: node on Windows starts no shell script as git"
else
    mkdir -p "$T/badgit"
    printf '#!/bin/sh\ncase "$*" in *"(exclude)"*) exit 128 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" >"$T/badgit/git"
    chmod +x "$T/badgit/git"
    export EVAL_GIT="$T/badgit/git"
    answers "git fails for the files outside every package: apps/web runs" again "$C"
    answers "git fails for them again: apps/web runs again, not from the cache" again "$C"
    unset EVAL_GIT
fi

# --- 9d. A package.json without a name, and one that cannot be read -------------------------------
# Left out in silence, the package would stand under a green line (here that of apps/api) or under "nothing ran".
: >"$T/npm.log"; : >"$T/npm.dirs"
echo 'export const more = 1' >>"$A/apps/web/mod.ts"
echo 'export const more = 1' >>"$A/apps/api/mod.ts"
gate "$A"
if [ "$rc" -eq 0 ] && [ "$(green_line)" = "[gate] green (fast): a/apps/api:check a/apps/web:check" ]; then ok "a package without a name: its script runs, and the line names its folder"
else bad "a package without a name: rc=$rc, out: ${out:0:600}"; fi
if [ "$WIN" -eq 1 ]; then echo "skip where the script of a package without a name runs: the npm of this test writes no log on Windows"
elif [ "$(cat "$T/npm.log")" = "run check --workspace pkg-api"$'\n'"run check" ] && [ "$(cat "$T/npm.dirs")" = "$(cd "$A" && pwd -P)"$'\n'"$(cd "$A/apps/web" && pwd -P)" ]; then
    ok "a package without a name: npm runs in its folder and is given no name; for one with a name it runs in the root"
else bad "a package without a name: npm calls $(tr '\n' ';' <"$T/npm.log") in $(tr '\n' ';' <"$T/npm.dirs")"; fi
# Its script fails: red. The npm of this test fails in the folder that holds «fails», so this holds on Windows too.
: >"$A/apps/web/fails"
gate "$A"
if [ "$rc" -eq 2 ] && [[ "$out" == *"[gate] red (fast): a/apps/web:check"* ]]; then ok "a package without a name whose script fails: red"
else bad "a package without a name whose script fails: rc=$rc, out: ${out:0:600}"; fi
rm -f "$A/apps/web/fails"
commit "$A" "both packages"
git -C "$A" update-ref refs/remotes/origin/main HEAD
echo 'export const more = 1' >>"$A/libs/ui/mod.ts"
gate "$A"
if [ "$rc" -eq 0 ] && [[ "$scope" == *"added as dependents: apps/web (from libs/ui)"* ]] && [ "$(green_line)" = "[gate] green (fast): a/apps/web:check a/libs/ui:check" ]; then
    ok "a package without a name that depends on the changed one: in the scope"
else bad "a package without a name that depends on the changed one: rc=$rc, out: ${out:0:600}"; fi
# a name that is no text is no name: the script fails only when it runs in the folder of the package
for name in 7 '""'; do
    echo "{ \"name\": $name, \"scripts\": { \"check\": \"true\" } }" >"$A/apps/web/package.json"
    : >"$A/apps/web/fails"
    gate "$A"
    if [ "$rc" -eq 2 ] && [[ "$out" == *"[gate] red (fast): a/apps/web:check"* ]]; then ok "the name $name: the script of the package runs in its folder"
    else bad "the name $name: rc=$rc, out: ${out:0:600}"; fi
    rm -f "$A/apps/web/fails"
done
# a byte order mark, which the package managers read over
printf '\357\273\277{ "name": "pkg-web", "scripts": { "check": "true" } }\n' >"$A/apps/web/package.json"
gate "$A"
if [ "$rc" -eq 0 ] && [[ "$(green_line)" == *" a/apps/web:check"* ]]; then ok "a package.json with a byte order mark: the script of the package runs"
else bad "a package.json with a byte order mark: rc=$rc, out: ${out:0:600}"; fi

unread() { # <description> <file, relative to the repository> <its text>
    printf '%s\n' "$3" >"$A/$2"
    gate "$A"
    local reason
    reason="$(cat "$T/state"/verdict-*.json | jq -r --arg w "$(git -C "$A" rev-parse --show-toplevel | tr -d '\r')" 'select(.worktree == $w) | "\(.outcome) \(.exit) \(.reason)"' | tr -d '\r')"
    if [ "$rc" -eq 3 ] && [[ "$out" == *"[gate] not verified: the packages are not known, \"$2\" cannot be read: "* ]] && [ -z "$(green_line)" ] &&
        [[ "$reason" == "unverified 3 the packages are not known, \"$2\" cannot be read: "* ]]; then ok "$1: not verified, exit 3, the file named"
    else bad "$1: rc=$rc, verdict «${reason}», out: ${out:0:600}"; fi
}
unread "a package.json cut short" apps/web/package.json '{ "name": "pkg-web",'
unread "a package.json that is no object" apps/web/package.json '["pkg-web"]'
# no file changed in it: what it depends on is not known either, so the scope is not
git -C "$A" checkout -q -- apps/web/package.json
printf '<<<<<<< HEAD\n' >"$A/apps/api/package.json"
git -C "$A" add -A && commit "$A" "a broken package"
git -C "$A" update-ref refs/remotes/origin/main HEAD
echo 'export const last = 1' >>"$A/libs/ui/mod.ts"
unread "an unchanged package with a package.json cut short, another one changed" apps/api/package.json '<<<<<<< HEAD'
# the package.json of the root, which lists the workspaces
git -C "$A" checkout -q -- .
unread "the package.json of the root cut short" package.json '{ "workspaces": ['

# --- 9e. A package that depends on one without a name ----------------------------------------------
# $1 = description, $2 = the dependencies of apps/web, $3 = the package they lead to. An edit there alone puts apps/web in
# the scope, so its failure is red (it has no name either, so the npm of this test sees its «fails»); and a green of
# apps/web does not outlive the next edit there.
leads() {
    printf '{ "scripts": { "check": "true" }, "dependencies": %s }\n' "$2" >"$H/apps/web/package.json"
    : >"$H/apps/web/fails"
    commit "$H" "$1"
    git -C "$H" update-ref refs/remotes/origin/main HEAD
    echo 'export const more = 1' >>"$H/$3/mod.ts"
    gate "$H"
    if [ "$rc" -eq 2 ] && [[ "$scope" == *"added as dependents: apps/web (from $3)"* ]] && [[ "$out" == *"[gate] red (fast): h/apps/web:check"* ]] && [[ "${scope#*—}" != *" apps/api"* ]]; then
        ok "$1: an edit in $3 puts apps/web in the scope, and its failure is red"
    else bad "$1: rc=$rc, out: ${out:0:600}"; fi
    rm -f "$H/apps/web/fails"
    answers "$1: apps/web runs" again "$H"
    answers "$1: nothing edited, from the cache" cache "$H"
    echo 'export const last = 1' >>"$H/$3/mod.ts"
    answers "$1: edited again, apps/web is not answered from the cache" again "$H"
}
leads "a dependency by the name of a folder" '{ "ui": "*" }' libs/ui
leads "a dependency by a name another package has" '{ "ui": "*" }' packages/kit
leads "a dependency by the name of a folder in a scope" '{ "@acme/ui": "workspace:^" }' packages/@acme/ui
leads "a dependency by file:" '{ "design": "file:../../libs/ui" }' libs/ui
leads "a dependency by link:" '{ "design": "link:../../libs/ui/" }' libs/ui
leads "a dependency by portal:" '{ "design": "portal:../../libs/ui" }' libs/ui
leads "a dependency by workspace: and a path" '{ "design": "workspace:../../libs/ui" }' libs/ui
leads "a dependency by workspace: and a path from the root" '{ "design": "workspace:libs/ui" }' libs/ui
leads "a dependency by a path alone" '{ "design": "../../libs/ui" }' libs/ui
# a version that is no text breaks nothing, and one that leads to no package adds none
leads "a dependency by file: among others" '{ "a": 1, "b": null, "c": "file:../../vendor", "design": "file:../../libs/ui" }' libs/ui

# --- 10. A plan the gate cannot read -----------------------------------------------------------------
# A resolver that prints the old tab-separated plan (an old copy of the hooks), or JSON of another
# shape (scripts as one string): the gate must not read either as a plan, and says "not verified",
# exit 3.
# $1 = description, $2 = the plan line the fake resolver prints (a JavaScript expression)
unreadable() {
    cat >"$T/bad-plan.mjs" <<EOF
import { spawnSync } from "node:child_process"
if (process.argv[2] !== "--which") {
    console.log($2)
    process.exit(0)
}
const r = spawnSync(process.execPath, [process.env.REAL_RESOLVE, ...process.argv.slice(2)], { stdio: "inherit" })
process.exit(r.status ?? 1)
EOF
    out="$(cd "$U" && REAL_RESOLVE="$CLAUDE_GATE_RESOLVE" CLAUDE_GATE_RESOLVE="$T/bad-plan.mjs" node "$GATE" fast </dev/null 2>&1)"; rc=$?
    if [ "$rc" -eq 3 ] && [[ "$out" == *"[gate] not verified: the plan resolver gate-resolve.mjs printed a plan the gate cannot read"* ]] && [[ "$out" != *"[gate] green"* ]]; then
        ok "$1: not verified, exit 3"
    else bad "$1: rc=$rc, out: ${out:0:600}"; fi
}
echo 'export const more = 1' >>"$U/packages/b/mod.ts"
unreadable "a tab-separated plan" '["packages/b", "pkg-b", "check", "packages/b", ""].join("\t")'
unreadable "a JSON plan whose scripts are one string" 'JSON.stringify({ dir: "packages/b", name: "pkg-b", scripts: "check" })'
unreadable "a JSON plan whose workspace has no name" 'JSON.stringify({ dir: "packages/b", scripts: ["check"] })'

echo
echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
