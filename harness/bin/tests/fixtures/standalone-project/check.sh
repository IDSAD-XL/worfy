#!/usr/bin/env bash
# The Harness without the app: what the CI job harness-standalone of the repository runs on Linux,
# macOS and Windows (Git Bash).
#
#   bash check.sh <marketplace folder> <work folder>
#
# <marketplace folder> holds .claude-plugin/marketplace.json of the marketplace worfy-harness: the root
# of the repository, whose manifest points the plugin worfy at harness/ (the GitHub channel; what the
# CI job passes), or harness/ itself, the app's local marketplace.
# In a fresh Claude Code folder (HOME and CLAUDE_CONFIG_DIR inside <work folder>, which must not hold
# home/ yet) it installs the plugin through that manifest with `claude plugin marketplace add` and
# `claude plugin install worfy@worfy-harness`, then works only with the installed copy: it connects the
# practice project next to this file (project/, copied to <work folder>/project and committed) with
# `project-connect --no-qmd` and the draft draft.json, no question asked; runs `gate.mjs fast` in it,
# which must print `[gate] green (`; and runs `epic-status demo`, which must print the line of the
# practice epic, `demo 0/1`. Exit code 0 when every step holds; 1 with the failed step named on
# stderr otherwise. CLAUDE is the claude command (default: claude from PATH). No step signs in: the
# variables of a key or a token are unset before claude runs.
set -u

fail() {
    printf 'harness-standalone: %s\n' "$*" >&2
    exit 1
}
step() { printf '\n== %s\n' "$*"; }
# The spelling node and git print: C:/… in Git Bash on Windows (pwd -W), the real path elsewhere.
node_dir() { (cd "$1" && { pwd -W 2>/dev/null || pwd -P; }); }

[ "$#" -eq 2 ] || fail "usage: bash check.sh <marketplace folder> <work folder>"
HERE="$(node_dir "$(dirname "$0")")" || fail "cannot read the folder of check.sh"
SOURCE="$(node_dir "$1")" || fail "no marketplace folder $1"
[ -f "$SOURCE/.claude-plugin/marketplace.json" ] || fail "$1 holds no .claude-plugin/marketplace.json: not a marketplace folder"
mkdir -p "$2" || fail "cannot create the work folder $2"
WORK="$(node_dir "$2")" || fail "cannot read the work folder $2"
CLAUDE="${CLAUDE:-claude}"

# A fresh Claude Code folder and a fresh Harness home: nothing of the machine's own setup is read.
# USERPROFILE is node's os.homedir() on Windows.
[ ! -e "$WORK/home" ] || fail "$WORK/home exists: the work folder must be fresh"
mkdir -p "$WORK/home"
export HOME="$WORK/home" USERPROFILE="$WORK/home" CLAUDE_CONFIG_DIR="$WORK/home/.claude"
# EVAL_HARNESS_HOME and EVAL_GIT: hooks/eval-env.cjs falls back to them for the Harness home and git.
unset HARNESS_HOME EVAL_HARNESS_HOME EVAL_GIT CLAUDE_PLUGIN_ROOT CLAUDE_GATE_CONFIG CLAUDE_GATE_RESOLVE CLAUDE_GATE_STATE \
    CLAUDE_PROFILES_DIR CLAUDE_PROFILE_BIN CLAUDE_TICKET_BIN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN
# No update and no telemetry from the runner.
export DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1
# project-connect commits into the git repository of the Harness home; a runner has no git identity.
export GIT_AUTHOR_NAME="${GIT_AUTHOR_NAME:-Harness Standalone}" GIT_AUTHOR_EMAIL="${GIT_AUTHOR_EMAIL:-harness-standalone@example.invalid}"
export GIT_COMMITTER_NAME="${GIT_COMMITTER_NAME:-Harness Standalone}" GIT_COMMITTER_EMAIL="${GIT_COMMITTER_EMAIL:-harness-standalone@example.invalid}"

step "install the plugin through the marketplace of $SOURCE into $CLAUDE_CONFIG_DIR"
"$CLAUDE" plugin marketplace add "$SOURCE" || fail "claude plugin marketplace add failed"
"$CLAUDE" plugin install worfy@worfy-harness || fail "claude plugin install worfy@worfy-harness failed"
# The installed copy must lie inside the fresh Claude Code folder: an entry pointing back at the
# checkout would check the scripts of the repository, not what the install gave (exit 2).
PLUGIN="$(node -e '
const fs = require("node:fs"), path = require("node:path")
const dir = process.env.CLAUDE_CONFIG_DIR
const entry = JSON.parse(fs.readFileSync(path.join(dir, "plugins", "installed_plugins.json"), "utf8")).plugins?.["worfy@worfy-harness"]?.[0]
if (!entry?.installPath) process.exit(1)
const inside = path.relative(fs.realpathSync.native(dir), fs.realpathSync.native(entry.installPath))
if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) { process.stdout.write(entry.installPath); process.exit(2) }
process.stdout.write(entry.installPath)
')"
case $? in
    0) ;;
    2) fail "the installed copy $PLUGIN is not inside the Claude Code folder $CLAUDE_CONFIG_DIR" ;;
    *) fail "worfy@worfy-harness is not in $CLAUDE_CONFIG_DIR/plugins/installed_plugins.json" ;;
esac
[ -f "$PLUGIN/hooks/gate.mjs" ] || fail "the installed copy $PLUGIN has no hooks/gate.mjs"
echo "installed: $PLUGIN"

step "connect the practice project"
PROJECT="$WORK/project"
cp -R "$HERE/project" "$PROJECT" || fail "cannot copy the practice project"
git -C "$PROJECT" init -q -b main || fail "git init failed"
git -C "$PROJECT" add -A || fail "git add failed"
git -C "$PROJECT" commit -q -m "The practice project" || fail "git commit failed"
node -e '
const [file, project] = process.argv.slice(1)
const text = require("node:fs").readFileSync(file, "utf8")
process.stdout.write(JSON.stringify(JSON.parse(text), (key, value) => (typeof value === "string" ? value.replaceAll("<project>", project) : value)))
' "$HERE/draft.json" "$PROJECT" | node "$PLUGIN/bin/project-connect" --no-qmd || fail "project-connect refused the draft"

step "gate fast in the practice project"
out="$(cd "$PROJECT" && node "$PLUGIN/hooks/gate.mjs" fast </dev/null 2>&1)"
rc=$?
printf '%s\n' "$out"
[ "$rc" -eq 0 ] || fail "gate fast: exit $rc"
[[ "$out" == *"[gate] green ("* ]] || fail "gate fast: exit 0 without the line [gate] green (…)"

step "epic-status of the practice epic"
out="$(cd "$PROJECT" && node "$PLUGIN/bin/epic-status" demo 2>&1)"
rc=$?
printf '%s\n' "$out"
[ "$rc" -eq 0 ] || fail "epic-status demo: exit $rc"
[[ "$out" == *"demo 0/1"* ]] || fail "epic-status demo: no line of the practice epic (demo 0/1)"

step "the Harness works without the app"
