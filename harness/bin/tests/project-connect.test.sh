#!/usr/bin/env bash
# Tests of harness/bin/project-connect. Run: bash harness/bin/tests/project-connect.test.sh; exit 0 —
# everything passed.
#
# Sandbox only: HOME, HARNESS_HOME and CLAUDE_CONFIG_DIR point into a temporary directory, and the
# real ~/.claude (the Harness parts) is compared before and after (real-home.sh). Checked: a draft
# goes to projects/<name>/ and the gate registry, and bin/profile then knows the repository; Silent
# mode's default Workflow folder is created with git; --check and --schema-only write nothing;
# a taken name, a registered `match`, Full mode over two repositories and a broken draft are exit 1
# with nothing changed; a failure half-way is rolled back; one commit in the git of HARNESS_HOME;
# the qmd step runs only with qmd and its models, after the commit; the project's repository stays
# clean — a Silent project gets `.claude/worktrees/` in .git/info/exclude, once, and nothing else;
# --facts reads remotes and branches of a repository and of a folder above several, and writes nothing (not in the
# repositories, the Harness home or HOME); skill connect-project runs --facts itself in a terminal and asks for the
# GitHub account from `gh auth status` before the draft is shown and confirmed;
# --no-qmd skips the qmd step; --remove takes the profile, its registry entries, its runs folder and its own
# qmd collections away in one commit, refuses an unknown or unsafe name, and rolls a failure back; the paths it
# frees connect again, and a Workflow folder the user chose stays with everything in it.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="${BIN_DIR:-$HARNESS/bin}"
CONNECT="$BIN/project-connect"
PROFILE="$BIN/profile"
pass=0
fail=0
. "$(dirname "$0")/real-home.sh"
REAL_HOME="$HOME"
home_before="$(real_home_snapshot "$REAL_HOME")"

T="$(mktemp -d)"
. "$(dirname "$0")/gh-stand-in.sh" # node_path, on_windows, node_stand_in
# node_path: C:/… in Git Bash on Windows, the spelling git prints and node reads; the registry's "match" must be
# in that spelling, or bin/profile does not find the repository (/tmp/… is C:\tmp\… to node). Elsewhere: pwd -P.
T="$(cd "$T" && node_path "$(pwd -P)")"
# A path as bin/profile and project-connect print it: with backslashes on Windows (cygpath exists there),
# unchanged elsewhere.
printed() { cygpath -w "$1" 2>/dev/null || printf '%s' "$1"; }
# The same path inside a JSON string, as project-connect prints it: each backslash doubled.
jpath() { local p; p="$(printed "$1")"; printf '%s' "${p//\\/\\\\}"; }
trap 'rm -rf "$T"' EXIT
# The gate exports its own registry to the tests it runs; this test has its own.
unset CLAUDE_GATE_CONFIG CLAUDE_GATE_RESOLVE CLAUDE_GATE_STATE CLAUDE_PROFILES_DIR PROJECT_CONNECT_FAIL_AT PROJECT_CONNECT_QMD_BIN
# USERPROFILE: node's os.homedir() on Windows, where bin/profile and project-connect look for the old registry.
export HOME="$T/home" USERPROFILE="$T/home"
export HARNESS_HOME="$T/home/.claude/worfy-harness"
export CLAUDE_CONFIG_DIR="$T/home/.claude"
mkdir -p "$HOME" "$T/bin"
# No qmd on the PATH unless a case puts its own stub first.
export PROJECT_CONNECT_QMD="$T/bin/no-qmd"
export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-Harness Test}" GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-harness-test@example.invalid}"
export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-Harness Test}" GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-harness-test@example.invalid}"

ok() { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
# check <name> <expected exit> <expected stdout substring or ""> <command…>
check() {
    local name="$1" want_rc="$2" want_out="$3"
    shift 3
    local got rc
    got="$("$@" 2>"$T/err")"
    rc=$?
    if [ "$rc" -eq "$want_rc" ] && { [ -z "$want_out" ] || [[ "$got" == *"$want_out"* ]]; }; then ok "$name (exit $rc)"
    else bad "$name: exit $rc (want $want_rc); stdout: ${got:0:300}; stderr: $(head -c 300 "$T/err")"; fi
}

repo() { # $1 path — a git repository with one commit
    mkdir -p "$1"
    git -C "$1" init -q -b main
    printf '{"name":"x","scripts":{"lint":"eslint .","test":"vitest run"}}\n' >"$1/package.json"
    git -C "$1" add package.json
    git -C "$1" commit -q -m init
}

# draft <name> <mode> <folder JSON> <match>… — a draft as skill connect-project proposes it
# (`attribution` off in Silent mode, on in Full mode).
draft() {
    local name="$1" mode="$2" folder="$3"
    shift 3
    node - "$name" "$mode" "$folder" "$@" <<'NODE'
const [name, mode, folder, ...matches] = process.argv.slice(2)
const profile = {
  schema: 2, name, title: name, mode,
  language: { reports: "en", team: "en", docs: "en" }, attribution: mode === "silent" ? "off" : "on",
  layout: { summary: "one package", packages: ["."], repos: null }, stack: ["node"],
  commands: { install: "npm ci", lint: "npm run lint", typecheck: null, test: "npm test", test_one: null, contract: null, e2e: null,
              build: null, verify: "npm run lint && npm test", prepare_tree: "npm ci", requires: [] },
  parallel: "worktrees",
  worktree: { root: matches[0] + "/.claude/worktrees/", base: "origin/main", implementer: null, reviewer: null },
  tickets: { root: ".scratch/", path: ".scratch/<epic>/issues/NN-*.md", trail_section: "## Where in the code", spec: ".scratch/<epic>/spec.md", branch: null },
  workflow: { folder: JSON.parse(folder), ticket_skill: "ship-ticket", implementer_steps: "steps 1-8", finish: "local-green", merge: "orchestrator" },
  numbering: null, deploy: null, github: { account: null }, docs: null, lessons: "repo:docs/lessons",
  mcp: { allowed: ["plugin_worfy_qmd", "worfy-canvas"] }, review: { lenses: ["correctness"], ticket_lenses: ["correctness"] },
}
const gate = matches.map((match) => ({ key: require("path").basename(match), match, profile: name, pm: "npm", root: { fast: ["lint", "test"], full: ["lint", "test"] }, workspace: {} }))
process.stdout.write(JSON.stringify({ profile, rules: "# " + name + "\n\n## Sources\n\n- package.json\n", gate }))
NODE
}

state() { # the files of HARNESS_HOME (without .git) with their contents' hash, and its HEAD
    # node, not shasum: Git Bash has shasum only where perl is on PATH. One node hashes every file.
    (cd "$HARNESS_HOME" 2>/dev/null && find . -path ./.git -prune -o -type f -print | sort | node -e 'const fs = require("node:fs"), crypto = require("node:crypto"); for (const f of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) process.stdout.write(f + " " + crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 12) + "\n")'
     git -C "$HARNESS_HOME" rev-parse -q --verify HEAD 2>/dev/null)
}
commits() { git -C "$HARNESS_HOME" rev-list --count HEAD 2>/dev/null || echo 0; }

# --- a Harness home that is a git repository with one commit, and a registry with another project ---
mkdir -p "$HARNESS_HOME/gate" "$HARNESS_HOME/projects/other"
repo "$T/other"
printf '{"repos":[{"key":"other","match":"%s","profile":"other","pm":"npm","root":{},"workspace":{}}]}\n' "$T/other" >"$HARNESS_HOME/gate/config.json"
printf '{"schema":2,"name":"other","mode":"full"}\n' >"$HARNESS_HOME/projects/other/profile.json"
printf '*/state/\n' >"$HARNESS_HOME/.gitignore"
git -C "$HARNESS_HOME" init -q
git -C "$HARNESS_HOME" add -A
git -C "$HARNESS_HOME" commit -q -m base

# --- --facts: only reads -------------------------------------------------------------------
# Skill connect-project runs --facts itself in a terminal, before the user says yes to anything: it must
# write nothing in the repositories (inside .git too: a `git config` or a ref shows in no `git status`), in the
# Harness home (files, hashes, HEAD) or anywhere else under HOME.
# tree_state <folder> [find tests]: every folder (ending in /) and file (with its contents' hash) under the folder;
# the find tests skip parts of it (-path ./x -prune -o).
tree_state() {
    local dir="$1"
    shift
    (cd "$dir" && find . "$@" -print | sort | node -e 'const fs = require("node:fs"), crypto = require("node:crypto"); for (const f of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) process.stdout.write(fs.statSync(f).isDirectory() ? f + "/\n" : f + " " + crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex").slice(0, 12) + "\n")')
}
home_files() { tree_state "$HOME"; }
facts_hh_before="$(state)"
facts_home_before="$(home_files)"
# Every fixture repository is made before the first --facts call, and its .git is taken then.
repo "$T/f-remote"
git -C "$T/f-remote" remote add origin "https://someone:s3cret@example.com/acme/shop.git"
git -C "$T/f-remote" remote add upstream "git@example.com:acme/shop.git"
repo "$T/f-plain"
mkdir -p "$T/f-ws" "$T/f-none/docs"
repo "$T/f-ws/api"
repo "$T/f-ws/web"
mkdir -p "$T/f-ws/notes"
# A repository with its linked worktree beside it, alone and next to a second repository.
mkdir -p "$T/f-wt1" "$T/f-wt2"
repo "$T/f-wt1/shop"
git -C "$T/f-wt1/shop" worktree add -q -b hotfix "$T/f-wt1/shop-hotfix"
repo "$T/f-wt2/lib"
repo "$T/f-wt2/shop"
git -C "$T/f-wt2/shop" worktree add -q -b hotfix "$T/f-wt2/shop-hotfix"
mkdir -p "$T/f-wt3"
git -C "$T/f-wt2/shop" worktree add -q -b other "$T/f-wt3/other"
mkdir -p "$T/f-wt4"
git clone -q --bare "$T/f-wt2/shop" "$T/f-wt4/.git"
git -C "$T/f-wt4/.git" worktree add -q -b one "$T/f-wt4/one"
git_remote_before="$(tree_state "$T/f-remote/.git")"
git_plain_before="$(tree_state "$T/f-plain/.git")"
git_api_before="$(tree_state "$T/f-ws/api/.git")"
git_web_before="$(tree_state "$T/f-ws/web/.git")"
ws_before="$(tree_state "$T/f-ws" -path ./api/.git -prune -o -path ./web/.git -prune -o)"
check "--facts of a repository: kind git" 0 '"kind": "git"' "$CONNECT" --facts "$T/f-remote"
check "--facts names origin without the credentials" 0 '"origin": "https://example.com/acme/shop.git"' "$CONNECT" --facts "$T/f-remote"
check "--facts never prints the password" 1 "" bash -c '"$1" --facts "$2" | grep -q s3cret' _ "$CONNECT" "$T/f-remote"
check "--facts lists every remote" 0 '"name": "upstream"' "$CONNECT" --facts "$T/f-remote"
check "--facts: the default branch without origin/HEAD is the local main" 0 '"defaultBranch": "main"' "$CONNECT" --facts "$T/f-remote"
[ "$(tree_state "$T/f-remote/.git")" = "$git_remote_before" ] && ok "--facts wrote nothing inside f-remote/.git (before origin/HEAD)" \
    || bad "--facts changed f-remote/.git: $(diff <(printf '%s\n' "$git_remote_before") <(tree_state "$T/f-remote/.git") | head -5)"
# The test's own change of the repository: the snapshot is taken again after it.
git -C "$T/f-remote" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk
mkdir -p "$T/f-remote/src"
git_remote_before="$(tree_state "$T/f-remote/.git")"
check "--facts: the default branch follows origin/HEAD" 0 '"defaultBranch": "trunk"' "$CONNECT" --facts "$T/f-remote"
check "--facts of a subfolder answers for the repository root" 0 "\"folder\": \"$(jpath "$T/f-remote")\"" "$CONNECT" --facts "$T/f-remote/src"
check "--facts of a repository without remotes: none, origin null" 0 '"remotes": [],' "$CONNECT" --facts "$T/f-plain"
check "--facts of a repository without remotes: origin null" 0 '"origin": null' "$CONNECT" --facts "$T/f-plain"
check "--facts of a folder above two repositories: multi-repo" 0 '"kind": "multi-repo"' "$CONNECT" --facts "$T/f-ws"
check "--facts lists both repositories" 0 "$(jpath "$T/f-ws/web")" "$CONNECT" --facts "$T/f-ws"
check "--facts: a linked worktree is not a second repository" 1 "holds only one" "$CONNECT" --facts "$T/f-wt1"
check "--facts of a folder with nothing but a worktree names its repository" 1 "holds only worktrees of $(jpath "$T/f-wt2/shop")" "$CONNECT" --facts "$T/f-wt3"
check "--facts of a folder with a bare repository in .git names a worktree of it" 1 "name a worktree, such as $(jpath "$T/f-wt4/one")" "$CONNECT" --facts "$T/f-wt4"
check "--facts of two repositories and a worktree: multi-repo" 0 '"kind": "multi-repo"' "$CONNECT" --facts "$T/f-wt2"
check "--facts of two repositories and a worktree leaves the worktree out" 1 "" bash -c '"$1" --facts "$2" | grep -q shop-hotfix' _ "$CONNECT" "$T/f-wt2"
check "--facts of a folder without repositories is exit 1" 1 "holds no repositories" "$CONNECT" --facts "$T/f-none"
check "--facts without a folder is exit 2" 2 "" "$CONNECT" --facts
# Inside .git, before any `git status` of the test: git status itself may refresh the index.
[ "$(tree_state "$T/f-remote/.git")" = "$git_remote_before" ] && ok "--facts wrote nothing inside f-remote/.git" \
    || bad "--facts changed f-remote/.git: $(diff <(printf '%s\n' "$git_remote_before") <(tree_state "$T/f-remote/.git") | head -5)"
[ "$(tree_state "$T/f-plain/.git")" = "$git_plain_before" ] && ok "--facts wrote nothing inside f-plain/.git" \
    || bad "--facts changed f-plain/.git: $(diff <(printf '%s\n' "$git_plain_before") <(tree_state "$T/f-plain/.git") | head -5)"
[ "$(tree_state "$T/f-ws/api/.git")" = "$git_api_before" ] && ok "--facts wrote nothing inside f-ws/api/.git" \
    || bad "--facts changed f-ws/api/.git: $(diff <(printf '%s\n' "$git_api_before") <(tree_state "$T/f-ws/api/.git") | head -5)"
[ "$(tree_state "$T/f-ws/web/.git")" = "$git_web_before" ] && ok "--facts wrote nothing inside f-ws/web/.git" \
    || bad "--facts changed f-ws/web/.git: $(diff <(printf '%s\n' "$git_web_before") <(tree_state "$T/f-ws/web/.git") | head -5)"
for r in f-remote f-plain f-ws/api f-ws/web; do
    [ -z "$(git -C "$T/$r" status --porcelain --ignored --untracked-files=all)" ] && ok "--facts left $r clean" || bad "--facts changed $r"
done
[ "$(tree_state "$T/f-ws" -path ./api/.git -prune -o -path ./web/.git -prune -o)" = "$ws_before" ] \
    && ok "--facts wrote nothing in the folder above the repositories" || bad "--facts changed $T/f-ws"
[ "$(state)" = "$facts_hh_before" ] && ok "--facts wrote nothing in the Harness home (files, contents, HEAD)" \
    || bad "--facts changed the Harness home: $(diff <(printf '%s\n' "$facts_hh_before") <(state) | head -5)"
[ "$(home_files)" = "$facts_home_before" ] && ok "--facts wrote no file under HOME" \
    || bad "--facts changed HOME: $(diff <(printf '%s\n' "$facts_home_before") <(home_files) | head -5)"

# --- Silent mode with the default Workflow folder ---------------------------------
repo "$T/shop"
draft shop silent null "$T/shop" >"$T/shop.json"
before="$(state)"
check "--schema-only passes a draft by the schema" 0 '"ok": true' "$CONNECT" --schema-only <"$T/shop.json"
# A draft whose writer is still busy when project-connect starts is read, not taken for broken JSON: the
# script does not touch process.stdin (which would make Node hold the pipe non-blocking) before its
# synchronous read, so the read waits for the writer instead of failing with EAGAIN.
check "--schema-only reads a draft that comes late on its pipe" 0 '"ok": true' bash -c '{ sleep 1; cat "$2"; } | "$1" --schema-only' _ "$CONNECT" "$T/shop.json"
check "--check passes and names the default Workflow folder" 0 "$(jpath "$HARNESS_HOME/projects/shop/workflow")" "$CONNECT" --check <"$T/shop.json"
[ "$before" = "$(state)" ] && ok "--check and --schema-only write nothing" || bad "--check and --schema-only wrote into HARNESS_HOME"
n0="$(commits)"
# The gate registry is open in another process for a moment (Windows: rename answers EPERM): the write waits for it.
. "$(dirname "$0")/busy-rename.sh"
check "a Silent draft is written" 0 '"profileDir": "'"$(jpath "$HARNESS_HOME/projects/shop")"'"' busy_rename 5 config.json "$T/busy.log" bash -c 'set -o pipefail; "$1" <"$2" | tee "$3"' _ "$CONNECT" "$T/shop.json" "$T/shop.out"
[ "$(busy_tries "$T/busy.log")" -eq 6 ] && ok "a busy gate registry: five renames refused, the sixth writes" || bad "a busy gate registry: $(busy_tries "$T/busy.log") tries"
[ -f "$HARNESS_HOME/projects/shop/profile.json" ] && [ -f "$HARNESS_HOME/projects/shop/rules.md" ] && ok "profile.json and rules.md in projects/shop/" || bad "projects/shop/ is incomplete"
check "the gate registry keeps the other project and adds shop" 0 "other shop" \
    node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repos; process.stdout.write(r.map(e=>e.key).join(" "))' "$HARNESS_HOME/gate/config.json"
check "bin/profile -C <repository> --field mode prints silent" 0 "silent" "$PROFILE" -C "$T/shop" --field mode
check "bin/profile -C <repository> --name" 0 "shop" "$PROFILE" -C "$T/shop" --name
[ "$(jq -r .attribution "$HARNESS_HOME/projects/shop/profile.json")" = off ] && [ "$("$PROFILE" -C "$T/shop" --field attribution)" = off ] \
    && ok "a Silent draft is written with attribution off, and bin/profile prints off" || bad "Silent attribution: $(jq -c .attribution "$HARNESS_HOME/projects/shop/profile.json")"
check "the written workflow.folder is the default folder" 0 "$(printed "$HARNESS_HOME/projects/shop/workflow")" "$PROFILE" -C "$T/shop" --field workflow.folder
[ -d "$HARNESS_HOME/projects/shop/workflow/.git" ] && ok "the default Workflow folder is created with git" || bad "no $HARNESS_HOME/projects/shop/workflow/.git"
[ "$(commits)" -eq $((n0 + 1)) ] && ok "exactly one new commit in the git of HARNESS_HOME" || bad "commits: $n0 -> $(commits)"
check "the commit holds the profile, rules.md and the registry" 0 "gate/config.json" git -C "$HARNESS_HOME" show --name-only --format= HEAD
check "the Harness home's history leaves the Workflow folder out" 0 "/projects/*/workflow/" cat "$HARNESS_HOME/.gitignore"
[ -z "$(git -C "$HARNESS_HOME" status --porcelain)" ] && ok "HARNESS_HOME has nothing left uncommitted" || bad "HARNESS_HOME is dirty: $(git -C "$HARNESS_HOME" status --porcelain)"
[ -z "$(git -C "$T/shop" status --porcelain --ignored --untracked-files=all)" ] && ok "the project's repository is untouched" || bad "the repository changed: $(git -C "$T/shop" status --porcelain --ignored --untracked-files=all)"
[ "$(grep -cx '.claude/worktrees/' "$T/shop/.git/info/exclude")" = 1 ] && ok "Silent: .claude/worktrees/ is in .git/info/exclude once" || bad "exclude of shop: $(cat "$T/shop/.git/info/exclude")"
check "the output names the exclude file" 0 "$(jpath "$T/shop/.git/info/exclude")" cat "$T/shop.out"
mkdir -p "$T/shop/.claude/worktrees/05/src"
echo x >"$T/shop/.claude/worktrees/05/src/a.ts"
[ -z "$(git -C "$T/shop" status --porcelain --untracked-files=all)" ] && ok "a ticket worktree folder does not show in git status" || bad "git status shows: $(git -C "$T/shop" status --porcelain --untracked-files=all)"
check "it is ignored by .git/info/exclude, not by a tracked file" 0 ".git/info/exclude" git -C "$T/shop" check-ignore -v .claude/worktrees/05/src/a.ts
rm -rf "$T/shop/.claude"
[ -z "$(git -C "$T/shop" ls-files --others --exclude-standard)" ] && [ ! -e "$T/shop/.gitignore" ] && ok "no .gitignore and no tracked file was written" || bad "a file appeared in shop"

check "the qmd step is skipped without qmd, with the reason" 0 "qmd is not installed" cat "$T/shop.out"

# --- refusals: nothing changes -------------------------------------------------------
before="$(state)"
check "a taken name is exit 1" 1 "the name is taken" "$CONNECT" <"$T/shop.json"
repo "$T/shop2"
draft shop2 full null "$T/other" >"$T/registered.json"
check "a match already in the registry is exit 1" 1 "is already in the gate registry" "$CONNECT" <"$T/registered.json"
check "--check refuses a registered match too" 1 "is already in the gate registry" "$CONNECT" --check <"$T/registered.json"
mkdir -p "$T/ws"
repo "$T/ws/api"
repo "$T/ws/web"
draft ws full null "$T/ws/api" "$T/ws/web" >"$T/ws-full.json"
check "Full mode over two repositories is exit 1" 1 "always in Silent mode" "$CONNECT" <"$T/ws-full.json"
draft shop2 silent null "$T/shop2" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); delete d.profile.mode; d.extra=1; process.stdout.write(JSON.stringify(d))' >"$T/broken.json"
check "a draft off the schema is exit 1, every reason named" 1 '"path": "profile.mode"' "$CONNECT" <"$T/broken.json"
check "a field outside the schema is named" 1 '"path": "extra"' "$CONNECT" --schema-only <"$T/broken.json"
# The names of the document sections: a blank one would make every later profile call warn and fall back.
for f in tickets.done_section tickets.manual_mark docs.adr_status_label docs.feature_pages; do
    jq --arg f "$f" '.profile |= setpath($f | split("."); "")' "$T/shop.json" >"$T/blank.json"
    check "a blank $f is refused by the schema" 1 "\"path\": \"profile.$f\"" "$CONNECT" --schema-only <"$T/blank.json"
done
# An empty verify and a ticket path without the place of the number (the rules of the shared lib/draft-schema.cjs).
jq '.profile.commands.verify = ""' "$T/shop.json" >"$T/verify-blank.json"
check "an empty commands.verify is refused by the schema" 1 '"message": "must not be empty"' "$CONNECT" --schema-only <"$T/verify-blank.json"
jq '.profile.tickets.path = ".scratch/<epic>/issues/*.md"' "$T/shop.json" >"$T/path-no-nn.json"
check "a tickets.path without NN is refused by the schema" 1 '"path": "profile.tickets.path"' "$CONNECT" --schema-only <"$T/path-no-nn.json"
jq '.profile.tickets.done_section = "## Done when" | .profile.tickets.manual_mark = null | .profile.docs = {adr_status_label: "Status"}' "$T/shop.json" >"$T/named.json"
check "the names of the document sections pass the schema" 0 '"ok": true' "$CONNECT" --schema-only <"$T/named.json"
# docs.feature_pages: optional, a path or null. The draft above has none and passes.
check "the schema describes docs.feature_pages as profiles/README.md does" 0 'The value is read as written and the path is not checked' \
    jq -r '.. | objects | .feature_pages? // empty | .description' "$HARNESS/profiles/draft.schema.json"
for v in 5 false '["docs/pages"]' '{"dir":"docs/pages"}'; do
    jq --argjson v "$v" '.profile.docs = {feature_pages: $v}' "$T/shop.json" >"$T/pages-bad.json"
    check "a docs.feature_pages $v is refused by the schema" 1 '"path": "profile.docs.feature_pages"' "$CONNECT" --schema-only <"$T/pages-bad.json"
done
for v in '"docs/pages"' null; do
    jq --argjson v "$v" '.profile.docs = {feature_pages: $v}' "$T/shop.json" >"$T/pages.json"
    check "docs.feature_pages $v passes the schema" 0 '"ok": true' "$CONNECT" --schema-only <"$T/pages.json"
done
check "a draft that is not JSON is exit 1" 1 "is not JSON" bash -c 'echo "{" | "$1"' _ "$CONNECT"
draft shop2 full '"/tmp"' "$T/shop2" >"$T/full-folder.json"
check "Full mode with a Workflow folder is exit 1" 1 "Full mode has no Workflow folder" "$CONNECT" --check <"$T/full-folder.json"
draft shop2 silent "\"$T/shop2/notes\"" "$T/shop2" >"$T/inside.json"
mkdir -p "$T/shop2/notes"
check "a Workflow folder inside the repository is exit 1" 1 "outside the project's repositories" "$CONNECT" --check <"$T/inside.json"
rmdir "$T/shop2/notes"
check "an unknown flag is exit 2" 2 "" "$CONNECT" --force <"$T/shop.json"
[ "$before" = "$(state)" ] && ok "the refusals changed nothing in HARNESS_HOME" || bad "a refusal changed HARNESS_HOME"

# --- a failure half-way is rolled back -------------------------------------------------
draft shop2 silent null "$T/shop2" >"$T/shop2.json"
for at in workflow gate exclude commit; do
    before="$(state)"
    exclude_before="$(cat "$T/shop2/.git/info/exclude")"
    check "a failure at the step $at is exit 1" 1 "rolled back" env PROJECT_CONNECT_FAIL_AT="$at" "$CONNECT" <"$T/shop2.json"
    [ "$before" = "$(state)" ] && [ ! -e "$HARNESS_HOME/projects/shop2" ] && ok "the failure at $at left nothing behind" || bad "the failure at $at left changes: $(diff <(echo "$before") <(state))"
    [ "$exclude_before" = "$(cat "$T/shop2/.git/info/exclude")" ] && ok "the failure at $at left .git/info/exclude as it was" || bad "the failure at $at changed the exclude file"
done

# --- .git/info/exclude: once, the common git dir of a linked worktree, not in Full mode --------
repo "$T/x-seeded"
printf '# mine\n.claude/worktrees/\n' >>"$T/x-seeded/.git/info/exclude"
seeded="$(cat "$T/x-seeded/.git/info/exclude")"
draft xseeded silent null "$T/x-seeded" >"$T/x-seeded.json"
check "a repository that excludes the folder already is connected" 0 '"excludes": []' "$CONNECT" <"$T/x-seeded.json"
[ "$seeded" = "$(cat "$T/x-seeded/.git/info/exclude")" ] && ok "no second .claude/worktrees/ line" || bad "exclude of x-seeded changed: $(cat "$T/x-seeded/.git/info/exclude")"
repo "$T/x-main"
git -C "$T/x-main" worktree add -q -b side "$T/x-linked"
draft xlinked silent null "$T/x-linked" >"$T/x-linked.json"
check "a linked worktree as the match is connected" 0 "$(jpath "$T/x-main/.git/info/exclude")" "$CONNECT" <"$T/x-linked.json"
[ "$(grep -cx '.claude/worktrees/' "$T/x-main/.git/info/exclude")" = 1 ] && ok "the line went into the common git dir" || bad "common exclude: $(cat "$T/x-main/.git/info/exclude")"
mkdir -p "$T/x-linked/.claude/worktrees/07"
echo x >"$T/x-linked/.claude/worktrees/07/f"
[ -z "$(git -C "$T/x-linked" status --porcelain --untracked-files=all)" ] && ok "the linked worktree does not show its ticket worktrees" || bad "linked status: $(git -C "$T/x-linked" status --porcelain --untracked-files=all)"
rm -rf "$T/x-linked/.claude"
repo "$T/x-full"
full_before="$(cat "$T/x-full/.git/info/exclude")"
draft xfull full null "$T/x-full" >"$T/x-full.json"
check "a Full project is connected" 0 '"excludes": []' "$CONNECT" <"$T/x-full.json"
[ "$full_before" = "$(cat "$T/x-full/.git/info/exclude")" ] && ok "Full mode leaves .git/info/exclude alone" || bad "Full mode changed exclude"

# --- attribution: the draft's value is written as it is; the skill proposes it by the mode -----
[ "$(jq -r .attribution "$HARNESS_HOME/projects/xfull/profile.json")" = on ] && [ "$("$PROFILE" -C "$T/x-full" --field attribution)" = on ] \
    && ok "a Full draft is written with attribution on, and bin/profile prints on" || bad "Full attribution: $(jq -c .attribution "$HARNESS_HOME/projects/xfull/profile.json")"
# The person chose `on` for a Silent project (and `off` for a Full one) in the form: the choice is written, not the default.
repo "$T/a-son"
draft ason silent null "$T/a-son" | jq -c '.profile.attribution = "on"' >"$T/a-son.json"
check "a Silent draft with attribution on is connected" 0 '"profileDir"' "$CONNECT" <"$T/a-son.json"
[ "$(jq -r .attribution "$HARNESS_HOME/projects/ason/profile.json")" = on ] && [ "$("$PROFILE" -C "$T/a-son" --field attribution)" = on ] \
    && ok "attribution on chosen for a Silent project is written as chosen" || bad "Silent with on: $(jq -c .attribution "$HARNESS_HOME/projects/ason/profile.json")"
repo "$T/a-foff"
draft afoff full null "$T/a-foff" | jq -c '.profile.attribution = "off"' >"$T/a-foff.json"
check "a Full draft with attribution off is connected" 0 '"profileDir"' "$CONNECT" <"$T/a-foff.json"
[ "$(jq -r .attribution "$HARNESS_HOME/projects/afoff/profile.json")" = off ] && [ "$("$PROFILE" -C "$T/a-foff" --field attribution)" = off ] \
    && ok "attribution off chosen for a Full project is written as chosen" || bad "Full with off: $(jq -c .attribution "$HARNESS_HOME/projects/afoff/profile.json")"
# The draft always names the value (the schema requires it), so the proposal is the skill's text.
SKILL="$HARNESS/skills/connect-project/SKILL.md"
rule="$(grep -A2 '^- `attribution` — ' "$SKILL" | tr '\n' ' ')"
[[ "$rule" == *'`attribution` — `"off"` in Silent mode, `"on"` in Full mode'* ]] && ok "skill connect-project proposes attribution off in Silent mode and on in Full mode" \
    || bad "skill connect-project, the attribution rule: [$rule]"
[ "$(grep -c '`attribution` — ' "$SKILL")" = 1 ] && ok "skill connect-project names the attribution value once" || bad "attribution rules in the skill: $(grep -c '`attribution` — ' "$SKILL")"
# What worfy does with the value belongs to the part for worfy: a terminal run has no worfy and no form, and
# bin/project-connect writes the draft as it is, so the rule above must not lean on worfy there.
worfy_part="$(sed -n '/^## With `--draft-only`/,/^## Without `--draft-only`/p' "$SKILL" | tr '\n' ' ')"
[[ "$worfy_part" == *'worfy sets `attribution` to `"off"` itself'* ]] && [ "$(grep -c 'worfy sets `attribution`' "$SKILL")" = 1 ] && [[ "$rule" != *"worfy"* ]] \
    && ok "skill connect-project says that worfy sets off only in its --draft-only part" || bad "skill connect-project, worfy's part: [$worfy_part] rule: [$rule]"
check "the draft schema requires attribution" 0 "" jq -e '.properties.profile.required | index("attribution")' "$HARNESS/profiles/draft.schema.json"

# The terminal run of the skill (worfy-harness-standalone 03): it runs the read-only --facts itself (no output pasted
# by the user), asks for the GitHub account from `gh auth status` into the draft, and still shows the draft and waits
# for an explicit yes before the write. Read as an agent reads the skill, step files in place (skill-text.sh).
. "$(dirname "$0")/skill-text.sh"
skill_text "$SKILL" "$T/connect-skill.md" || bad "cannot assemble $SKILL"
ST="$T/connect-skill.md"
terminal="$(sed -n '/^## Without `--draft-only`/,$p' "$ST")"
worfy_only="$(sed -n '/^## With `--draft-only`/,/^## Without `--draft-only`/p' "$ST")"
facts_cmd='"${CLAUDE_PLUGIN_ROOT}/bin/project-connect" --facts <folder>'
# line_of <text> <fixed string>: the number of the first line holding it, or 0.
line_of() { local n; n="$(grep -nF -- "$2" <<<"$1" | head -1 | cut -d: -f1)"; echo "${n:-0}"; }
! grep -qiE 'paste|ask the user to run' "$ST" && ok "skill connect-project never asks the user to run --facts and paste its output" \
    || bad "skill connect-project still asks for pasted output: $(grep -niE 'paste|ask the user to run' "$ST")"
[[ "$terminal" == *"$facts_cmd; echo \"EXIT=\$?\""* ]] && ok "the terminal part runs --facts itself, with its exit code" \
    || bad "the terminal part does not run $facts_cmd"
[[ "$worfy_only" == *"no Bash"* ]] && ok "the --draft-only part runs no Bash: worfy gives the facts" || bad "the --draft-only part: [$worfy_only]"
drafting="$(sed -n '/^## You only read files/,/^## /p' "$ST" | tr '\n' ' ')"
[[ "$drafting" == *'**Read, Glob and Grep only**'* && "$drafting" == *'Two commands break this rule, both only read and only in a terminal: `--facts` and `gh auth status`'* ]] \
    && ok "drafting stays Read, Glob and Grep, and names both terminal exceptions: --facts and gh auth status" || bad "the drafting rule: [$drafting]"
n_status="$(line_of "$terminal" 'gh auth status; echo "EXIT=$?"')"
n_account="$(line_of "$terminal" '`profile.github.account`')"
n_show="$(line_of "$terminal" '. Show the draft:')"
n_facts="$(line_of "$terminal" "$facts_cmd")"
n_check="$(line_of "$terminal" 'project-connect" --check')"
n_yes="$(line_of "$terminal" 'Only on an explicit yes')"
n_write="$(line_of "$terminal" "project-connect\" <<'JSON'")"
[ "$n_status" -gt 0 ] && [ "$n_account" -gt 0 ] && [ "$n_status" -le "$n_account" ] \
    && ok "the terminal part asks for the account from gh auth status and puts it into the draft as github.account" \
    || bad "the account question: gh auth status at $n_status, github.account at $n_account"
[ "$n_show" -gt 0 ] && [ "$n_check" -gt "$n_show" ] && [ "$n_yes" -gt "$n_check" ] && [ "$n_write" -gt "$n_yes" ] && [ "$n_status" -gt 0 ] && [ "$n_status" -lt "$n_show" ] \
    && [ "$n_facts" -gt 0 ] && [ "$n_facts" -lt "$n_status" ] \
    && ok "facts, then the account, then the draft shown and checked, and the write only after an explicit yes" \
    || bad "terminal order: facts $n_facts, account $n_status, show $n_show, check $n_check, yes $n_yes, write $n_write"
[[ "$terminal" == *'never `gh auth login`, `gh auth switch`, `gh auth logout` or `--show-token`'* ]] \
    && ok "the account question changes no gh login and prints no token" || bad "the terminal part does not forbid gh auth changes"
# Not only forbidden once: no other line of the terminal part tells to run them.
gh_change_lines="$(grep -nE 'gh auth (login|switch|logout)|--show-token' <<<"$terminal" | grep -v 'never')"
[ -z "$gh_change_lines" ] && ok "the terminal part names gh auth login/switch/logout and --show-token only on a line with never" \
    || bad "the terminal part names a gh login change outside a never: [$gh_change_lines]"
[[ "$terminal" == *'Offer each `github.com` account that gh itself stores'* && "$terminal" == *'Leave out a login'* && "$terminal" == *'from `GH_TOKEN` or `GITHUB_TOKEN` and any other host'* ]] \
    && ok "the account question offers only the github.com accounts gh stores, the ones gh auth token -u knows" \
    || bad "the terminal part does not limit the offer to stored github.com accounts"
account_rule="$(grep -A2 '^- `github.account` — ' "$ST" | tr '\n' ' ')"
[[ "$account_rule" == *'`null` with `--draft-only`'* ]] && ok "the draft's github.account is null with --draft-only" \
    || bad "the github.account rule does not pin null with --draft-only: [$account_rule]"
[[ "$terminal" == *"Full and Silent mode go through the same steps"* ]] && ok "a Silent project connects in the terminal the same way" \
    || bad "the terminal part does not say Silent mode goes the same way"
[[ "$terminal" == *'profile-set" -C <folder> --field github.account'* ]] && ok "the terminal part names profile-set for a later change of the account" \
    || bad "the terminal part does not name profile-set --field github.account"
! grep -qF 'the account is chosen later' "$ST" && [ "$(grep -c '^- `github.account` — ' "$ST")" = 1 ] \
    && ok "the draft's github.account rule names both ways, once" || bad "github.account rules: $(grep -n 'github.account' "$ST")"

# --- a project over two repositories: Silent, the folder above them is the Workflow folder ---
draft ws silent "\"$T/ws\"" "$T/ws/api" "$T/ws/web" >"$T/ws.json"
check "a Silent project over two repositories is written" 0 '"gateKeys": [' "$CONNECT" <"$T/ws.json"
check "both repositories have the profile ws" 0 "ws" "$PROFILE" -C "$T/ws/web" --name
check "the folder above them resolves as the workspace" 0 "$(printed "$T/ws")" "$PROFILE" -C "$T/ws" --field _resolved.workspace
check "its Workflow folder is the folder itself" 0 "$(printed "$T/ws")" "$PROFILE" -C "$T/ws/api" --field workflow.folder
[ ! -e "$T/ws/.git" ] && ok "a chosen Workflow folder is taken as it is (no git init)" || bad "git init ran in $T/ws"
for r in api web; do
    [ "$(grep -cx '.claude/worktrees/' "$T/ws/$r/.git/info/exclude")" = 1 ] && ok "multi-repo: $r excludes .claude/worktrees/" || bad "multi-repo exclude of $r"
    [ -z "$(git -C "$T/ws/$r" status --porcelain --ignored --untracked-files=all)" ] && ok "multi-repo: $r shows nothing in git status --ignored" || bad "multi-repo $r status"
done

# --- a Harness home that is no git repository yet: git init, .gitignore, one commit ----------
SAVED="$HARNESS_HOME"
export HARNESS_HOME="$T/fresh"
repo "$T/solo"
draft solo full null "$T/solo" >"$T/solo.json"
check "a Full draft into a fresh Harness home is written" 0 '"workflowFolder": null' "$CONNECT" <"$T/solo.json"
[ "$(commits)" -eq 1 ] && ok "the fresh Harness home has one commit" || bad "fresh Harness home commits: $(commits)"
check "the fresh Harness home ignores the plugin copy" 0 "!/gate/config.json" cat "$HARNESS_HOME/.gitignore"
check "bin/profile -C prints full" 0 "full" "$PROFILE" -C "$T/solo" --field mode

# --- only the old registry, ~/.claude/gate/config.json ---------------
# bin/profile reads the old registry while HARNESS_HOME has none. The first Connect writes the new one, which from then
# on shadows the old: the Projects of the old registry are carried into it, so they stay known. The old file itself is
# not touched, and its entries count for the checks (a taken key or match).
export HARNESS_HOME="$T/fresh-legacy"
LEGACY="$HOME/.claude/gate/config.json"
mkdir -p "$(dirname "$LEGACY")" "$HOME/.claude/profiles/legacy"
repo "$T/legacy"
# The match as node reads it: C:/… in Git Bash on Windows (cygpath exists there), unchanged elsewhere. A /tmp/… path
# written into the file is not translated, and bin/profile would not find the project there.
LEGACY_MATCH="$(cygpath -m "$T/legacy" 2>/dev/null || printf '%s' "$T/legacy")"
printf '{"repos":[{"key":"legacy","match":"%s","profile":"legacy","pm":"npm","root":{},"workspace":{}}],"note":"kept"}\n' "$LEGACY_MATCH" >"$LEGACY"
printf '{"schema":2,"name":"legacy","mode":"full"}\n' >"$HOME/.claude/profiles/legacy/profile.json"
cp "$LEGACY" "$T/legacy-registry.0"
check "before: bin/profile knows the old registry's project" 0 "legacy" "$PROFILE" -C "$T/legacy" --name
draft taken full null "$T/legacy" >"$T/taken.json"
check "a match that is in the old registry is refused" 1 "already in the gate registry" "$CONNECT" --check <"$T/taken.json"
repo "$T/after-legacy"
draft after-legacy full null "$T/after-legacy" >"$T/after-legacy.json"
check "a Full draft with only the old registry is written" 0 '"workflowFolder": null' "$CONNECT" <"$T/after-legacy.json"
check "the new registry has the old registry's project and the new one" 0 "legacy after-legacy" \
    node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repos; process.stdout.write(r.map(e=>e.key).join(" "))' "$HARNESS_HOME/gate/config.json"
check "the new registry keeps the old registry's other fields" 0 '"note": "kept"' cat "$HARNESS_HOME/gate/config.json"
check "after: bin/profile still knows the old registry's project" 0 "legacy" "$PROFILE" -C "$T/legacy" --name
check "after: bin/profile knows the new project" 0 "after-legacy" "$PROFILE" -C "$T/after-legacy" --name
cmp -s "$LEGACY" "$T/legacy-registry.0" && ok "the old registry is not changed" || bad "the old registry changed: $(cat "$LEGACY")"
export HARNESS_HOME="$T/fresh-legacy-broken"
printf '{"repos": {}}\n' >"$LEGACY"
repo "$T/after-broken"
draft after-broken full null "$T/after-broken" >"$T/after-broken.json"
# The path as the message prints it: on Windows (cygpath exists there) node's C:\… spelling, JSON-escaped, so every
# backslash doubled; unchanged elsewhere.
if command -v cygpath >/dev/null 2>&1; then LEGACY_SHOWN="$(cygpath -w "$LEGACY")"; LEGACY_SHOWN="${LEGACY_SHOWN//\\/\\\\}"
else LEGACY_SHOWN="$LEGACY"; fi
check "a broken old registry is refused with its path, nothing is written" 1 "$LEGACY_SHOWN cannot be read" "$CONNECT" <"$T/after-broken.json"
[ ! -e "$HARNESS_HOME/gate/config.json" ] && ok "a broken old registry: no new registry is written" || bad "a broken old registry: $(cat "$HARNESS_HOME/gate/config.json")"
rm -rf "$T/home/.claude/gate" "$T/home/.claude/profiles"
export HARNESS_HOME="$T/fresh"

# --- qmd: run only with qmd and downloaded models ----------------------------------
export QMD_INDEX_YML="$T/qmd/index.yml"
printf '#!/bin/sh\necho "qmd 2.8.3"\n' >"$T/bin/qmd"
# The stand-in qmd-collections notes the call and writes a qmd field into the profile, as the real one does.
cat >"$T/bin/qmd-collections" <<STUB
#!/bin/sh
echo "\$1" >>"$T/qmd-called"
[ -e "\$HARNESS_HOME/.project-connect.lock" ] && echo "\$1" >>"$T/qmd-under-lock"
node -e 'const f=process.argv[1]; const p=JSON.parse(require("fs").readFileSync(f,"utf8")); p.qmd={collections:[process.argv[2]+"-docs"]}; require("fs").writeFileSync(f, JSON.stringify(p,null,2)+"\\n")' "\$HARNESS_HOME/projects/\$1/profile.json" "\$1"
STUB
chmod +x "$T/bin/qmd" "$T/bin/qmd-collections"
# On Windows node starts neither the shell stub of qmd nor an extensionless shell stub of qmd-collections:
# qmd is node itself there (`node --version` exits 0), and each qmd-collections stub runs through a node
# stand-in, which project-connect starts with node. Elsewhere both are the shell stubs themselves.
QMD_STUB="$T/bin/qmd"
on_windows && QMD_STUB="$(command -v node)"
# stub_bin <shell stub>: prints what PROJECT_CONNECT_QMD_BIN names for that stub on this system.
stub_bin() { if on_windows; then node_stand_in "$1" "$1.mjs"; printf '%s' "$1.mjs"; else printf '%s' "$1"; fi; }
repo "$T/q1"
draft q1 full null "$T/q1" >"$T/q1.json"
check "qmd without downloaded models is skipped with the reason" 0 "models were not downloaded" \
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-collections")" "$CONNECT" <"$T/q1.json"
printf 'downloaded\n' >"$HARNESS_HOME/qmd-models"
# A failure of the write itself, with qmd ready: qmd-collections never runs, nothing stays behind.
repo "$T/q0"
draft q0 full null "$T/q0" >"$T/q0.json"
before="$(state)"
check "a failed commit with qmd ready is exit 1" 1 "rolled back" \
    env PROJECT_CONNECT_FAIL_AT=commit PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-collections")" "$CONNECT" <"$T/q0.json"
[ ! -e "$T/qmd-called" ] && ok "qmd-collections did not run for a connection that was rolled back" || bad "qmd-collections ran: $(cat "$T/qmd-called")"
[ "$before" = "$(state)" ] && ok "the failed commit left nothing in the fresh Harness home" || bad "the failed commit left changes"
repo "$T/q2"
draft q2 full null "$T/q2" >"$T/q2.json"
check "qmd with downloaded models adds the collections" 0 '"status": "added"' \
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-collections")" "$CONNECT" <"$T/q2.json"
check "qmd-collections ran for q2 only" 0 "q2" cat "$T/qmd-called"
[ ! -e "$T/qmd-under-lock" ] && ok "qmd-collections, which may take minutes, runs after the lock is given back" || bad "qmd-collections ran under the lock"
check "the qmd field went into the one commit of q2" 0 "q2-docs" git -C "$HARNESS_HOME" show HEAD:projects/q2/profile.json
[ -z "$(git -C "$HARNESS_HOME" status --porcelain)" ] && ok "nothing left uncommitted after qmd" || bad "uncommitted after qmd: $(git -C "$HARNESS_HOME" status --porcelain)"
check "the q2 commit is the connection commit" 0 "Connect the project q2" git -C "$HARNESS_HOME" log -1 --format=%s
n_q="$(commits)"
printf '#!/bin/sh\necho broken >&2\nexit 1\n' >"$T/bin/qmd-fail"
chmod +x "$T/bin/qmd-fail"
repo "$T/q3"
draft q3 full null "$T/q3" >"$T/q3.json"
check "a failing qmd-collections keeps the connection, with the reason" 0 "qmd-collections failed: broken" \
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-fail")" "$CONNECT" <"$T/q3.json"
[ "$(commits)" -eq $((n_q + 1)) ] && ok "q3 is one commit" || bad "q3 commits: $n_q -> $(commits)"
check "a qmd-collections that wrote nothing leaves the profile without a qmd field" 1 "" bash -c 'git -C "$1" show HEAD:projects/q3/profile.json | grep -q "\"qmd\""' _ "$HARNESS_HOME"
# qmd-collections writes index.yml and the profile field, then qmd update fails.
cat >"$T/bin/qmd-late-fail" <<STUB
#!/bin/sh
mkdir -p "$T/qmd"
printf 'collections:\n  %s-docs: {}\n' "\$1" >>"$T/qmd/index.yml"
"$T/bin/qmd-collections" "\$1"
echo "qmd update: refresh.lock is held" >&2
exit 1
STUB
chmod +x "$T/bin/qmd-late-fail"
n_q="$(commits)"
repo "$T/q4"
draft q4 full null "$T/q4" >"$T/q4.json"
check "qmd update failing after index.yml was written reports only that" 0 "the collections are set up, but qmd update failed: qmd update: refresh.lock is held" \
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-late-fail")" "$CONNECT" <"$T/q4.json"
check "the profile keeps its qmd field, committed" 0 "q4-docs" git -C "$HARNESS_HOME" show HEAD:projects/q4/profile.json
[ "$(commits)" -eq $((n_q + 1)) ] && ok "q4 is one commit" || bad "q4 commits: $n_q -> $(commits)"
[ -z "$(git -C "$HARNESS_HOME" status --porcelain)" ] && ok "nothing left uncommitted after the late qmd failure" || bad "uncommitted: $(git -C "$HARNESS_HOME" status --porcelain)"
# qmd-collections gives up and writes nothing, while another project gets its collections into index.yml.
cat >"$T/bin/qmd-gave-up" <<STUB
#!/bin/sh
printf '  another-docs: {}\n' >>"$T/qmd/index.yml"
echo "refresh.lock is held for over 120 s, nothing changed" >&2
exit 1
STUB
chmod +x "$T/bin/qmd-gave-up"
repo "$T/q7"; repo "$T/q8"
draft q7 full null "$T/q7" >"$T/q7.json"
# q8: the draft itself names the collections.
draft q8 full null "$T/q8" | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); d.profile.qmd = { collections: ["q8-docs"] }; process.stdout.write(JSON.stringify(d))' >"$T/q8.json"
# q9: it names none, in so many words.
repo "$T/q9"
draft q9 full null "$T/q9" | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); d.profile.qmd = { collections: [] }; process.stdout.write(JSON.stringify(d))' >"$T/q9.json"
for q in q7 q8 q9; do
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-gave-up")" "$CONNECT" <"$T/$q.json" >"$T/$q.out" 2>&1
    grep -qF '"status": "skipped"' "$T/$q.out" && grep -qF 'qmd-collections failed: refresh.lock is held for over 120 s, nothing changed' "$T/$q.out" && grep -q 'another-docs' "$T/qmd/index.yml" \
        && ok "$q: index.yml written by another project meanwhile is not taken for this one's collections" || bad "$q: $(cat "$T/$q.out")"
done
# A Node qmd-collections (the real one is) runs as `node <script>`, not by its #! line, which Windows
# does not read: this stand-in has no execute bit. "qmd" is node itself here (`node --version`
# exits 0), so the case runs where the shell stub of qmd cannot start (Windows).
cat >"$T/bin/qmd-collections-node" <<'STUB'
#!/usr/bin/env node
const fs = require("fs")
const name = process.argv[2]
fs.appendFileSync(process.env.QMD_NODE_LOG, name + "\n")
const file = require("path").join(process.env.HARNESS_HOME, "projects", name, "profile.json")
const profile = JSON.parse(fs.readFileSync(file, "utf8"))
profile.qmd = { collections: [name + "-docs"] }
fs.writeFileSync(file, JSON.stringify(profile, null, 2) + "\n")
STUB
repo "$T/q5"
draft q5 full null "$T/q5" >"$T/q5.json"
check "a Node qmd-collections without the execute bit runs through node" 0 '"status": "added"' \
    env QMD_NODE_LOG="$T/qmd-node-called" PROJECT_CONNECT_QMD="$(command -v node)" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-node" "$CONNECT" <"$T/q5.json"
check "the Node qmd-collections got the project name" 0 "q5" cat "$T/qmd-node-called"
check "its qmd field went into the q5 commit" 0 "q5-docs" git -C "$HARNESS_HOME" show HEAD:projects/q5/profile.json

# --- --no-qmd: the qmd step is skipped even with qmd and its models ready -------------------
rm -f "$T/qmd-called"
repo "$T/q6"
draft q6 full null "$T/q6" >"$T/q6.json"
check "--no-qmd skips the qmd step with the reason" 0 "skipped: --no-qmd" \
    env PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$T/bin/qmd-collections")" "$CONNECT" --no-qmd <"$T/q6.json"
[ ! -e "$T/qmd-called" ] && ok "--no-qmd: qmd-collections did not run" || bad "--no-qmd: qmd-collections ran: $(cat "$T/qmd-called")"
check "--no-qmd: the profile has no qmd field" 1 "" bash -c 'git -C "$1" show HEAD:projects/q6/profile.json | grep -q "\"qmd\""' _ "$HARNESS_HOME"
check "--no-qmd twice is exit 2" 2 "" "$CONNECT" --no-qmd --no-qmd <"$T/q6.json"
check "--no-qmd with --facts is exit 2" 2 "" "$CONNECT" --no-qmd --facts "$T/q6"
export HARNESS_HOME="$SAVED"

# --- --remove: the profile, its registry entries, its runs folder and its qmd collections, one commit ---
export HARNESS_HOME="$T/rm"
mkdir -p "$HARNESS_HOME"
printf 'downloaded\n' >"$HARNESS_HOME/qmd-models"
# A Node qmd stand-in (it runs through node on every system): `--version` answers, any other call is noted in
# $QMD_LOG, with "under the lock" when the registry's lock is held; with $QMD_FAIL set it fails.
cat >"$T/bin/qmd-node" <<'STUB'
#!/usr/bin/env node
const args = process.argv.slice(2)
if (args[0] === "--version") { console.log("qmd 2.8.3"); process.exit(0) }
require("fs").appendFileSync(process.env.QMD_LOG, args.join(" ") + (require("fs").existsSync(process.env.HARNESS_HOME + "/.project-connect.lock") ? " under the lock" : "") + "\n")
if (process.env.QMD_FAIL) { console.error("collection is locked"); process.exit(1) }
STUB
# qmd-collections that names the project's own collection and one shared with another profile.
cat >"$T/bin/qmd-collections-shared" <<'STUB'
#!/usr/bin/env node
const fs = require("fs")
const name = process.argv[2]
const file = require("path").join(process.env.HARNESS_HOME, "projects", name, "profile.json")
const profile = JSON.parse(fs.readFileSync(file, "utf8"))
profile.qmd = { collections: [name + "-docs", "shared"] }
fs.writeFileSync(file, JSON.stringify(profile, null, 2) + "\n")
STUB
QMD_NODE="$T/bin/qmd-node"
export QMD_LOG="$T/qmd-log"
: >"$QMD_LOG"
repo "$T/demo"
draft demo full null "$T/demo" >"$T/demo.json"
check "the demo project is connected" 0 '"profileDir"' \
    env PROJECT_CONNECT_QMD="$QMD_NODE" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-shared" "$CONNECT" <"$T/demo.json"
repo "$T/keep"
draft keep full null "$T/keep" >"$T/keep.json"
check "a second project is connected" 0 '"profileDir"' \
    env PROJECT_CONNECT_QMD="$QMD_NODE" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-shared" "$CONNECT" <"$T/keep.json"
mkdir -p "$HARNESS_HOME/runs/demo/marks" "$HARNESS_HOME/runs/keep/marks"
echo '{}' >"$HARNESS_HOME/runs/demo/marks/todo-01.json"
echo '{}' >"$HARNESS_HOME/runs/keep/marks/todo-01.json"
demo_repo_before="$(git -C "$T/demo" status --porcelain --ignored --untracked-files=all; git -C "$T/demo" rev-parse HEAD)"

before="$(state)"
check "--remove of an unknown name is exit 1 with the reason" 1 "no profile" "$CONNECT" --remove nobody
for bad_name in "../keep" "a/b" ".." "demo/../keep"; do
    check "--remove $bad_name is exit 2" 2 "" "$CONNECT" --remove "$bad_name"
done
check "--remove without a name is exit 2" 2 "" "$CONNECT" --remove
check "--remove with --check is exit 2" 2 "" "$CONNECT" --check --remove demo
for at in profile gate runs commit; do
    check "--remove failing at the step $at is exit 1" 1 "rolled back" env PROJECT_CONNECT_FAIL_AT="$at" "$CONNECT" --remove demo
    [ "$before" = "$(state)" ] && ok "--remove failing at $at left HARNESS_HOME as it was" || bad "--remove failing at $at left changes: $(diff <(echo "$before") <(state))"
    check "after the failure at $at bin/profile still knows the repository" 0 "demo" "$PROFILE" -C "$T/demo" --name
done
[ "$before" = "$(state)" ] && ok "the refused and failed removals changed nothing" || bad "a refused removal changed HARNESS_HOME"
[ ! -s "$QMD_LOG" ] && ok "no qmd collection was removed by a refused or failed removal" || bad "qmd ran: $(cat "$QMD_LOG")"

# A rollback step that fails: the staging folder is kept, named, and holds the profile; nothing is deleted.
check "a failing rollback is exit 1 and says so" 1 "the rollback failed" \
    bash -c 'set -o pipefail; PROJECT_CONNECT_FAIL_AT=commit PROJECT_CONNECT_FAIL_ROLLBACK_AT=profile "$1" --remove demo | tee "$2"' _ "$CONNECT" "$T/rollback.out"
staging="$(find "$HARNESS_HOME" -maxdepth 1 -name '.remove-*')"
[ -n "$staging" ] && [ "$(printf '%s\n' "$staging" | wc -l | tr -d ' ')" = 1 ] && ok "a failing rollback keeps one staging folder" || bad "staging folders: [$staging]"
[ -f "$staging/profile/profile.json" ] && ok "the kept staging folder holds the profile" || bad "the profile is lost: $(ls -R "$HARNESS_HOME" | head -20)"
check "the error names the kept staging folder" 0 "is kept in $(jpath "$staging")" cat "$T/rollback.out"
check "a later --remove names the earlier staging folder" 1 "earlier removals left $(jpath "$staging")" "$CONNECT" --remove nobody
mv "$staging/profile" "$HARNESS_HOME/projects/demo"
rmdir "$staging"
[ "$before" = "$(state)" ] && ok "after the profile is moved back by hand, HARNESS_HOME is as it was" || bad "the failing rollback lost more: $(diff <(echo "$before") <(state))"

n_rm="$(commits)"
check "--remove demo is written" 0 '"removed"' \
    env PROJECT_CONNECT_QMD="$QMD_NODE" bash -c 'set -o pipefail; "$1" --remove demo | tee "$2"' _ "$CONNECT" "$T/remove.out"
check "the output names the profile folder" 0 "\"profileDir\": \"$(jpath "$HARNESS_HOME/projects/demo")\"" cat "$T/remove.out"
[ -s "$QMD_LOG" ] && ! grep -q "under the lock" "$QMD_LOG" && ok "--remove gives the lock back before qmd" || bad "qmd at --remove: $(cat "$QMD_LOG")"
check "the output names the gate keys" 0 '"demo"' node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.stdout.write(JSON.stringify(o.removed.gateKeys)); process.exit(o.name==="demo"?0:1)' "$T/remove.out"
check "the output names the runs folder" 0 "\"runs\": \"$(jpath "$HARNESS_HOME/runs/demo")\"" cat "$T/remove.out"
check "bin/profile no longer knows the repository" 3 "" "$PROFILE" -C "$T/demo" --name
check "the gate registry has no entry of demo and keeps keep" 0 "[keep]" \
    node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repos; process.stdout.write("[" + r.map(e=>e.profile).join(" ") + "]")' "$HARNESS_HOME/gate/config.json"
[ ! -e "$HARNESS_HOME/projects/demo" ] && ok "projects/demo/ is gone" || bad "projects/demo/ is still there"
[ ! -e "$HARNESS_HOME/runs/demo" ] && ok "runs/demo/ is gone" || bad "runs/demo/ is still there"
[ -f "$HARNESS_HOME/runs/keep/marks/todo-01.json" ] && [ -f "$HARNESS_HOME/projects/keep/profile.json" ] && ok "the other project keeps its profile and runs" || bad "the other project lost files"
check "bin/profile still knows the other project" 0 "keep" "$PROFILE" -C "$T/keep" --name
[ "$(commits)" -eq $((n_rm + 1)) ] && ok "--remove is exactly one new commit" || bad "--remove commits: $n_rm -> $(commits)"
check "the commit removes the profile and changes the registry" 0 "projects/demo/profile.json" git -C "$HARNESS_HOME" show --name-only --format= HEAD
[ -z "$(git -C "$HARNESS_HOME" status --porcelain)" ] && ok "HARNESS_HOME has nothing left uncommitted after --remove" || bad "dirty after --remove: $(git -C "$HARNESS_HOME" status --porcelain)"
[ -z "$(find "$HARNESS_HOME" -maxdepth 1 -name '.remove-*')" ] && ok "--remove leaves no temporary folder" || bad "a temporary folder is left: $(ls -a "$HARNESS_HOME")"
[ "$demo_repo_before" = "$(git -C "$T/demo" status --porcelain --ignored --untracked-files=all; git -C "$T/demo" rev-parse HEAD)" ] && ok "--remove leaves the project's repository alone" || bad "--remove changed the repository"
check "qmd removed the project's own collection" 0 "collection remove demo-docs" cat "$QMD_LOG"
check "a collection another profile names is not removed" 1 "" grep -q "remove shared" "$QMD_LOG"
check "the output names the shared collection as kept" 0 '"shared"' node -e 'const q=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).removed.qmd; process.stdout.write(JSON.stringify(q)); process.exit(q.removed.includes("demo-docs")?0:1)' "$T/remove.out"
check "--remove of a name already removed is exit 1" 1 "no profile" "$CONNECT" --remove demo

# The paths --remove frees can be connected again (what "Remove project…" of worfy relies on): the same
# repository as a project of its own, and a repository as one of a Silent project over several. A Workflow
# folder the user chose (here the folder above the repositories) is not removed, nor anything in it.
check "after --remove the same repository passes --check" 0 '"ok": true' "$CONNECT" --check <"$T/demo.json"
check "after --remove the same repository is connected again" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/demo.json"
check "bin/profile knows the connected-again repository" 0 "demo" "$PROFILE" -C "$T/demo" --name
check "the connected-again project is removed once more" 0 '"removed"' "$CONNECT" --remove demo --no-qmd
repo "$T/pair/one"
repo "$T/pair/two"
draft one full null "$T/pair/one" >"$T/one.json"
check "one repository is connected as a project of its own" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/one.json"
draft pair silent "\"$T/pair\"" "$T/pair/one" "$T/pair/two" >"$T/pair.json"
check "while it is, a project over it and its neighbour is refused" 1 "is already in the gate registry" "$CONNECT" --check <"$T/pair.json"
check "--remove one" 0 '"removed"' "$CONNECT" --remove one --no-qmd
check "then the project over both repositories is connected" 0 '"gateKeys": [' "$CONNECT" --no-qmd <"$T/pair.json"
check "bin/profile names pair for the freed repository" 0 "pair" "$PROFILE" -C "$T/pair/one" --name
echo "# 01" >"$T/pair/01-ticket.md"
pair_before="$(cd "$T/pair" && find . -path '*/.git' -prune -o -type f -print | sort; git -C "$T/pair/one" rev-parse HEAD; git -C "$T/pair/two" rev-parse HEAD)"
check "--remove of the project over both repositories is written" 0 '"removed"' "$CONNECT" --remove pair --no-qmd
[ "$pair_before" = "$(cd "$T/pair" && find . -path '*/.git' -prune -o -type f -print | sort; git -C "$T/pair/one" rev-parse HEAD; git -C "$T/pair/two" rev-parse HEAD)" ] \
    && [ "$(cat "$T/pair/01-ticket.md")" = "# 01" ] && ok "--remove leaves the chosen Workflow folder, its ticket and both repositories as they were" || bad "--remove changed $T/pair"
check "both repositories are free again" 0 '"ok": true' "$CONNECT" --check <"$T/pair.json"

# --no-qmd with --remove: the collections stay; a failing qmd keeps the removal, with the reason.
: >"$QMD_LOG"
repo "$T/demo2"
draft demo2 full null "$T/demo2" >"$T/demo2.json"
check "demo2 is connected" 0 '"profileDir"' env PROJECT_CONNECT_QMD="$QMD_NODE" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-shared" "$CONNECT" <"$T/demo2.json"
check "--remove --no-qmd skips qmd with the reason" 0 "skipped: --no-qmd" env PROJECT_CONNECT_QMD="$QMD_NODE" "$CONNECT" --remove demo2 --no-qmd
[ ! -s "$QMD_LOG" ] && ok "--remove --no-qmd ran no qmd command" || bad "qmd ran: $(cat "$QMD_LOG")"
repo "$T/demo3"
draft demo3 full null "$T/demo3" >"$T/demo3.json"
check "demo3 is connected" 0 '"profileDir"' env PROJECT_CONNECT_QMD="$QMD_NODE" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-shared" "$CONNECT" <"$T/demo3.json"
check "a failing qmd keeps the removal and names the reason" 0 "collection is locked" env QMD_FAIL=1 PROJECT_CONNECT_QMD="$QMD_NODE" "$CONNECT" --remove demo3
[ ! -e "$HARNESS_HOME/projects/demo3" ] && ok "a failing qmd still removed projects/demo3/" || bad "projects/demo3/ is still there"

# A profile saved with a byte order mark, as Notepad does: its collections are known, of another project and of this one.
with_bom() { cp "$HARNESS_HOME/projects/$1/profile.json" "$T/plain-$1.json"; { printf '\357\273\277'; cat "$T/plain-$1.json"; } >"$HARNESS_HOME/projects/$1/profile.json"; git -C "$HARNESS_HOME" commit -q -am "byte order mark"; }
connect5() { env PROJECT_CONNECT_QMD="$QMD_NODE" PROJECT_CONNECT_QMD_BIN="$T/bin/qmd-collections-shared" "$CONNECT" <"$T/demo5.json"; }
repo "$T/demo5"
draft demo5 full null "$T/demo5" >"$T/demo5.json"
check "demo5 is connected" 0 '"profileDir"' connect5
with_bom keep
: >"$QMD_LOG"
check "--remove demo5 beside a profile with a byte order mark" 0 '"removed"' env PROJECT_CONNECT_QMD="$QMD_NODE" "$CONNECT" --remove demo5
check "the collection of demo5 alone is removed" 0 "collection remove demo5-docs" cat "$QMD_LOG"
check "the collection the profile with a byte order mark names is not" 1 "" grep -q "remove shared" "$QMD_LOG"
cp "$T/plain-keep.json" "$HARNESS_HOME/projects/keep/profile.json"
git -C "$HARNESS_HOME" commit -q -am "no byte order mark"
check "demo5 is connected again" 0 '"profileDir"' connect5
with_bom demo5
: >"$QMD_LOG"
check "--remove of a profile with a byte order mark" 0 '"removed"' env PROJECT_CONNECT_QMD="$QMD_NODE" "$CONNECT" --remove demo5
check "its own collection is removed" 0 "collection remove demo5-docs" cat "$QMD_LOG"

# The staging folder cannot be deleted after the commit: the removal holds, the folder is named in leftover.
repo "$T/demo4"
draft demo4 full null "$T/demo4" >"$T/demo4.json"
check "demo4 is connected" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/demo4.json"
check "a staging folder that cannot be deleted keeps the removal" 0 '"leftover": [' \
    bash -c 'set -o pipefail; PROJECT_CONNECT_FAIL_AT=cleanup "$1" --remove demo4 | tee "$2"' _ "$CONNECT" "$T/demo4.out"
left="$(find "$HARNESS_HOME" -maxdepth 1 -name '.remove-*')"
[ -n "$left" ] && [ -f "$left/profile/profile.json" ] && [ ! -e "$HARNESS_HOME/projects/demo4" ] && ok "the staging folder stays with the removed profile" || bad "leftover: [$left]"
check "leftover names it" 0 "$(jpath "$left")" node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).removed.leftover))' "$T/demo4.out"
check "--remove without qmd installed skips the collections" 0 "qmd is not installed" bash -c 'set -o pipefail; "$1" --remove keep | tee "$2"' _ "$CONNECT" "$T/keep.out"
check "a later removal names the earlier staging folder in leftover" 0 "$(jpath "$left")" node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).removed.leftover))' "$T/keep.out"
[ -f "$left/profile/profile.json" ] && ok "an earlier staging folder is never deleted" || bad "the earlier staging folder is gone"

# A Silent project's default Workflow folder holds the project's tickets: --remove refuses while it holds anything.
repo "$T/wf"
draft wf silent null "$T/wf" >"$T/wf.json"
check "a Silent project is connected" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/wf.json"
WF="$HARNESS_HOME/projects/wf/workflow"
echo "# 01" >"$WF/01-ticket.md"
before="$(state)"
check "--remove refuses a Workflow folder with files" 1 "holds the project's own files" "$CONNECT" --remove wf
git -C "$WF" add 01-ticket.md && git -C "$WF" commit -q -m tickets
check "--remove refuses a Workflow folder with commits" 1 "and commits" "$CONNECT" --remove wf
git -C "$WF" rm -q 01-ticket.md && git -C "$WF" commit -q -m empty
check "--remove refuses a Workflow folder with commits and no files" 1 "and commits" "$CONNECT" --remove wf
[ -d "$WF/.git" ] && [ -f "$HARNESS_HOME/projects/wf/profile.json" ] && [ -z "$(find "$HARNESS_HOME" -maxdepth 1 -name '.remove-*' -newer "$T/wf.json")" ] \
    && ok "the refusals moved nothing" || bad "a refusal moved files: $(ls -a "$HARNESS_HOME" "$HARNESS_HOME/projects/wf")"
check "the refused Silent project is still known" 0 "wf" "$PROFILE" -C "$T/wf" --name
repo "$T/wf2"
draft wf2 silent null "$T/wf2" >"$T/wf2.json"
check "a second Silent project is connected" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/wf2.json"
check "--remove of a Silent project with an empty default Workflow folder is written" 0 '"removed"' "$CONNECT" --remove wf2 --no-qmd
[ ! -e "$HARNESS_HOME/projects/wf2" ] && ok "the empty default Workflow folder went with the profile" || bad "projects/wf2 is still there"
export HARNESS_HOME="$SAVED"

# --- two connections at once: one writer of the registry at a time -----------------------------------
# The first connection is held in its `git init` of the Workflow folder, after it read the registry, by a stub git
# first on its PATH; the second command starts then. It either ends (it did not wait) or says that it waits for the
# lock; only after that the first one goes on. By events, not by pauses.
LOCK="$HARNESS_HOME/.project-connect.lock"
registered() { node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).repos.map(e=>e.key).join(" "))' "$HARNESS_HOME/gate/config.json"; }
wait_for_any() { # <file>…: up to 600 looks, 0.05 s apart, for one of the files; 1 when none appears
    local i=0 f
    while [ "$i" -lt 600 ]; do
        for f in "$@"; do [ -e "$f" ] && return 0; done
        i=$((i + 1))
        sleep 0.05
    done
    return 1
}
if on_windows; then
    echo "skip the two cases of a connection held half-way: node on Windows starts no shell stub for git"
else
    mkdir -p "$T/slow"
    cat >"$T/slow/git" <<EOF
#!/usr/bin/env bash
if [ "\$1" = init ]; then
    touch "\$HOLD/in-init"
    i=0
    while [ ! -e "\$HOLD/release" ] && [ "\$i" -lt 600 ]; do i=\$((i + 1)); sleep 0.05; done
fi
exec "$(command -v git)" "\$@"
EOF
    chmod +x "$T/slow/git"
    # beside_a_connection <name of the first Project> <stdin of the second command> <the second command…>
    # Leaves the exit codes in rc1 and rc2.
    beside_a_connection() {
        local first="$1" input="$2" hold="$T/hold-$1" pid1 pid2
        shift 2
        repo "$T/$first"
        draft "$first" silent null "$T/$first" >"$T/$first.json"
        mkdir -p "$hold"
        touch "$hold/hold-waiting" "$hold/resume-waiting"
        HOLD="$hold" PATH="$T/slow:$PATH" "$CONNECT" --no-qmd <"$T/$first.json" >"$hold/out1" 2>&1 &
        pid1=$!
        wait_for_any "$hold/in-init" || bad "$first: the first connection never came to git init"
        (
            PROJECT_CONNECT_LOCK_SYNC="$hold" PROJECT_CONNECT_LOCK_WAIT_MS=60000 "$@" <"$input" >"$hold/out2" 2>&1
            rc=$?
            touch "$hold/second-ended"
            exit "$rc"
        ) &
        pid2=$!
        wait_for_any "$hold/second-ended" "$hold/waiting" || bad "$first: the second command neither ended nor waited"
        touch "$hold/release"
        wait "$pid1"
        rc1=$?
        wait "$pid2"
        rc2=$?
    }
    repo "$T/twin-b"
    draft twin-b silent null "$T/twin-b" >"$T/twin-b.json"
    beside_a_connection twin-a "$T/twin-b.json" "$CONNECT" --no-qmd
    [ "$rc1/$rc2" = 0/0 ] && ok "two connections at once: both are written" || bad "two connections at once: exit $rc1/$rc2: $(cat "$T/hold-twin-a/out1" "$T/hold-twin-a/out2")"
    [[ " $(registered) " == *" twin-a "* && " $(registered) " == *" twin-b "* ]] && ok "two connections at once: the registry has both Projects" || bad "a Project is lost from the registry: $(registered)"
    [ "$("$PROFILE" -C "$T/twin-b" --name)" = twin-b ] && ok "bin/profile knows the second Project" || bad "bin/profile does not know twin-b"
    beside_a_connection twin-c /dev/null "$CONNECT" --remove twin-b --no-qmd
    [ "$rc1/$rc2" = 0/0 ] && ok "a removal beside a connection: both are done" || bad "a removal beside a connection: exit $rc1/$rc2: $(cat "$T/hold-twin-c/out1" "$T/hold-twin-c/out2")"
    [[ " $(registered) " == *" twin-c "* && " $(registered) " != *" twin-b "* ]] && ok "the registry has the connected Project and not the removed one" || bad "the registry after a removal beside a connection: $(registered)"
    [ -z "$(git -C "$HARNESS_HOME" status --porcelain)" ] && ok "nothing is left uncommitted after them" || bad "HARNESS_HOME is dirty: $(git -C "$HARNESS_HOME" status --porcelain)"
fi

# --- the qmd field of one connection beside another one ----------------------------------------------
# The qmd step runs without the lock, so another connection may commit during it, or be writing when it ends. The
# stand-in of qmd-collections writes the field and then does what the case needs, at that very moment.
printf 'downloaded\n' >"$HARNESS_HOME/qmd-models"
subject_of() { git -C "$HARNESS_HOME" log -1 --format=%s "$1"; }
files_of() { git -C "$HARNESS_HOME" show --format= --name-only "$1" | sort | tr '\n' ' '; }
# connect_with <name> <stand-in, a shell script> [NAME=value]…: connects <name>; its exit code in rc, its output in $T/<name>.out
connect_with() {
    local name="$1" stub="$2"
    shift 2
    repo "$T/$name"
    draft "$name" full null "$T/$name" >"$T/$name.json"
    chmod +x "$stub"
    env "$@" PROJECT_CONNECT_QMD="$QMD_STUB" PROJECT_CONNECT_QMD_BIN="$(stub_bin "$stub")" "$CONNECT" <"$T/$name.json" >"$T/$name.out" 2>&1
    rc=$?
}

# Another connection is committed whole during the qmd step: its commit stays as it was.
repo "$T/during-b"
draft during-b full null "$T/during-b" >"$T/during-b.json"
cat >"$T/bin/qmd-during" <<STUB
#!/bin/sh
"$T/bin/qmd-collections" "\$1"
"$CONNECT" --no-qmd <"$T/during-b.json" >"$T/during-b.out" 2>&1
git -C "\$HARNESS_HOME" rev-parse HEAD >"$T/during-b.sha"
exit 0
STUB
connect_with during-a "$T/bin/qmd-during"
[ "$rc" = 0 ] && grep -qF '"reason": null' "$T/during-a.out" && ok "a connection with another one during its qmd step is written" || bad "during-a: exit $rc: $(cat "$T/during-a.out")"
[ "$(git -C "$HARNESS_HOME" rev-parse HEAD~1)" = "$(cat "$T/during-b.sha")" ] && ok "the commit of the other connection is not amended" || bad "the history beside during-b: $(git -C "$HARNESS_HOME" log -4 --format='%h %s')"
[ "$(subject_of HEAD~1)/$(subject_of HEAD~2)" = "Connect the project during-b/Connect the project during-a" ] && ok "both connections have their commit" || bad "the commits: $(git -C "$HARNESS_HOME" log -4 --format=%s)"
[ "$(files_of HEAD)" = "projects/during-a/profile.json " ] && ok "the qmd field has a commit of its own, with that one file" || bad "the last commit holds $(files_of HEAD)"
check "that commit says what it is" 0 "Set the qmd collections of the project during-a" subject_of HEAD
check "the qmd field is in it" 0 "during-a-docs" git -C "$HARNESS_HOME" show HEAD:projects/during-a/profile.json
[ -z "$(git -C "$HARNESS_HOME" status --porcelain -- projects gate)" ] && ok "nothing is left uncommitted after both" || bad "HARNESS_HOME is dirty: $(git -C "$HARNESS_HOME" status --porcelain -- projects gate)"

# A person stages a file of the Harness home during the qmd step: it is no part of the commit, and stays staged.
cat >"$T/bin/qmd-staged" <<STUB
#!/bin/sh
"$T/bin/qmd-collections" "\$1"
printf 'mine\n' >"\$HARNESS_HOME/mine.txt"
git -C "\$HARNESS_HOME" add -f mine.txt
exit 0
STUB
connect_with staged "$T/bin/qmd-staged"
[ "$rc" = 0 ] && grep -qF '"reason": null' "$T/staged.out" && ok "a connection with a file staged during its qmd step is written" || bad "staged: exit $rc: $(cat "$T/staged.out")"
check "the qmd field is in the commit of the connection" 0 "staged-docs" git -C "$HARNESS_HOME" show HEAD:projects/staged/profile.json
case " $(files_of HEAD)" in
*" mine.txt "*) bad "the commit of the connection took the staged file: $(files_of HEAD)" ;;
*) ok "the staged file is not in the commit of the connection" ;;
esac
check "the file is still staged" 0 "A  mine.txt" git -C "$HARNESS_HOME" status --porcelain -- mine.txt
git -C "$HARNESS_HOME" rm -q --cached mine.txt
rm -f "$HARNESS_HOME/mine.txt"

# Another connection writes as the qmd step ends: the field waits for its lock.
if on_windows; then
    echo "skip the qmd field beside a connection held half-way: node on Windows starts no shell stub for git"
else
    repo "$T/beside-b"
    draft beside-b silent null "$T/beside-b" >"$T/beside-b.json"
    hold="$T/hold-beside"
    mkdir -p "$hold"
    touch "$hold/hold-waiting" "$hold/resume-waiting"
    # The other connection is held in its git init, under the lock, by the stub git of the cases above.
    cat >"$T/bin/qmd-beside" <<STUB
#!/bin/sh
"$T/bin/qmd-collections" "\$1"
(
    env -u PROJECT_CONNECT_LOCK_SYNC HOLD="$hold" PATH="$T/slow:\$PATH" "$CONNECT" --no-qmd <"$T/beside-b.json"
    echo "\$?" >"$hold/rc2"
) >"$hold/out2" 2>&1 &
i=0
while [ ! -e "$hold/in-init" ] && [ "\$i" -lt 600 ]; do i=\$((i + 1)); sleep 0.05; done
exit 0
STUB
    (
        connect_with beside-a "$T/bin/qmd-beside" PROJECT_CONNECT_LOCK_SYNC="$hold" PROJECT_CONNECT_LOCK_WAIT_MS=60000
        echo "$rc" >"$hold/rc1"
    ) &
    pid1=$!
    wait_for_any "$hold/waiting" "$hold/rc1" || bad "beside-a neither waited nor ended"
    [ -e "$hold/waiting" ] && ok "the qmd field waits for the connection that is writing" || bad "the qmd field was committed beside a connection that is writing"
    touch "$hold/release"
    wait "$pid1"
    wait_for_any "$hold/rc2" || bad "beside-b did not end"
    [ "$(cat "$hold/rc1")/$(cat "$hold/rc2")" = 0/0 ] && ok "both connections are written" || bad "exit $(cat "$hold/rc1")/$(cat "$hold/rc2"): $(cat "$T/beside-a.out" "$hold/out2")"
    [ "$(subject_of HEAD)/$(subject_of HEAD~1)/$(subject_of HEAD~2)" = "Set the qmd collections of the project beside-a/Connect the project beside-b/Connect the project beside-a" ] &&
        ok "the qmd field is committed after the other connection" || bad "the commits: $(git -C "$HARNESS_HOME" log -4 --format=%s)"
    [ -z "$(git -C "$HARNESS_HOME" status --porcelain -- projects gate)" ] && ok "nothing is left uncommitted after the two" || bad "HARNESS_HOME is dirty: $(git -C "$HARNESS_HOME" status --porcelain -- projects gate)"
fi

# The lock is not given back in time: the connection holds, and the answer says what is not committed.
cat >"$T/bin/qmd-locked" <<STUB
#!/bin/sh
"$T/bin/qmd-collections" "\$1"
mkdir "\$HARNESS_HOME/.project-connect.lock"
exit 0
STUB
connect_with locked "$T/bin/qmd-locked" PROJECT_CONNECT_LOCK_WAIT_MS=200
[ "$rc" = 0 ] && grep -qF '"status": "added"' "$T/locked.out" && grep -qF 'the qmd field of profile.json is not committed: another project-connect holds the lock' "$T/locked.out" &&
    ok "a lock not given back in time: the connection holds, with the reason" || bad "locked: exit $rc: $(cat "$T/locked.out")"
check "the last commit is the connection's, without the field" 0 "Connect the project locked" subject_of HEAD
[ -d "$LOCK" ] && ok "the lock is left to its holder" || bad "the held lock is gone"
rmdir "$LOCK"
git -C "$HARNESS_HOME" checkout -q -- projects/locked/profile.json

# A lock another writer holds: the write and the removal wait, then say so and change nothing.
repo "$T/late"
draft late silent null "$T/late" >"$T/late.json"
check "the Project of the refused removal is connected" 0 '"profileDir"' "$CONNECT" --no-qmd <"$T/late.json"
[ ! -e "$LOCK" ] && ok "no lock is left after a write" || bad "a lock is left"
repo "$T/later"
draft later silent null "$T/later" >"$T/later.json"
before="$(state)"
mkdir "$LOCK"
check "a held lock: the write is exit 1, of the kind write" 1 '"kind": "write"' env PROJECT_CONNECT_LOCK_WAIT_MS=200 "$CONNECT" --no-qmd <"$T/later.json"
grep -q "another project-connect is writing" "$T/err" && ok "a held lock: the reason names the other writer" || bad "a held lock: $(cat "$T/err")"
check "a held lock: the removal is exit 1 too" 1 '"kind": "write"' env PROJECT_CONNECT_LOCK_WAIT_MS=200 "$CONNECT" --remove late --no-qmd
[ -d "$LOCK" ] && ok "a held lock is left to its holder" || bad "the held lock is gone"
check "--check waits for no lock" 0 '"ok": true' env PROJECT_CONNECT_LOCK_WAIT_MS=200 "$CONNECT" --check <"$T/later.json"
[ "$before" = "$(state)" ] && [ ! -e "$HARNESS_HOME/projects/later" ] && ok "a held lock: nothing changed" || bad "a held lock: $(diff <(echo "$before") <(state))"
# worfy kills the script when it quits: the lock of a process that is gone is taken over at once.
printf '%s-left' "$(node -e 'process.stdout.write(String(require("child_process").spawnSync(process.execPath, ["-e", ""]).pid))')" >"$LOCK/owner"
check "the lock of a killed writer does not hold the next one up" 0 '"profileDir"' env PROJECT_CONNECT_LOCK_WAIT_MS=200 "$CONNECT" --no-qmd <"$T/later.json"
[ ! -e "$LOCK" ] && ok "the lock of a killed writer is gone" || bad "the lock is still there"
# lib/write-lock.cjs itself: whose lock it leaves alone. `process.kill` is replaced, so that no real process is asked.
cat >"$T/lock-cases.cjs" <<'EOF'
const fs = require("node:fs")
const path = require("node:path")
const [, , library, at] = process.argv
const { takeWriteLock } = require(library)
const heldBy = (name, token) => {
    const lock = path.join(at, name)
    fs.mkdirSync(lock)
    fs.writeFileSync(path.join(lock, "owner"), token)
    return lock
}
const said = (code) => () => {
    throw Object.assign(new Error(code), { code })
}
const owner = (lock) => (fs.existsSync(lock) ? fs.readFileSync(path.join(lock, "owner"), "utf8") : "none")
process.kill = said("EPERM")
const foreign = heldBy("foreign.lock", "4242-other")
console.log("not ours to signal:", takeWriteLock(foreign, { waitMs: 0, deadOwner: true }) === null, owner(foreign))
process.kill = said("ESRCH")
const gone = heldBy("gone.lock", "4242-other")
console.log("gone:", takeWriteLock(gone, { waitMs: 0, deadOwner: true }) !== null)
const mine = path.join(at, "mine.lock")
const taken = takeWriteLock(mine)
fs.writeFileSync(path.join(mine, "owner"), "4242-next")
taken.release()
console.log("another's now:", owner(mine))
EOF
mkdir -p "$T/lock-cases"
lock_cases="$(node "$T/lock-cases.cjs" "$(node_path "$HARNESS/lib/write-lock.cjs")" "$T/lock-cases" 2>&1)"
[[ "$lock_cases" == *"not ours to signal: true 4242-other"* ]] && ok "the lock of a process of another user is waited for, not taken over" || bad "a process that may not be signalled: $lock_cases"
[[ "$lock_cases" == *"gone: true"* ]] && ok "the lock of a process that is gone is taken over" || bad "a process that is gone: $lock_cases"
[[ "$lock_cases" == *"another's now: 4242-next"* ]] && ok "release() leaves a lock another writer holds now" || bad "release() of another writer's lock: $lock_cases"
[ "$(cat "$T/lock-cases/mine.lock/owner" 2>&1)" = 4242-next ] && ok "so does the end of the process" || bad "the end of the process took another writer's lock"
# A refused draft makes no Harness home.
draft lone silent null "$T/no-such-repository" >"$T/lone.json"
check "a refused draft without a Harness home is exit 1" 1 "is not a folder" env HARNESS_HOME="$T/no-home" "$CONNECT" --no-qmd <"$T/lone.json"
[ ! -e "$T/no-home" ] && ok "a refused draft leaves no Harness home behind" || bad "a refused draft left $(ls -A "$T/no-home")"

# A git that knows an email and no name, and guesses none (as on a Linux whose account has no full name).
repo "$T/noname"
draft noname silent null "$T/noname" >"$T/noname.json"
printf '[user]\n\temail = person@example.invalid\n\tuseConfigOnly = true\n' >"$HOME/.gitconfig"
check "a git with an email and no name: connected" 0 "" env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL "$CONNECT" --no-qmd <"$T/noname.json"
who="$(git -C "$HARNESS_HOME" log -1 --format='%s by %an <%ae>')"
[ "$who" = "Connect the project noname by worfy Harness <person@example.invalid>" ] && ok "its commit has the person's email and a stand-in for the name" || bad "the commit: $who"
rm -f "$HOME/.gitconfig"

home_after="$(real_home_snapshot "$REAL_HOME")"
[ "$home_before" = "$home_after" ] && ok "the real ~/.claude and ~/.claude/worfy-harness are unchanged" || bad "the real home changed"

echo "passed: $pass, failed: $fail"
[ "$fail" -eq 0 ]
