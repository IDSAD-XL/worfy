#!/usr/bin/env bash
# Tests of shims/gh and shims/git and of the line of hooks/gh-token-env.mjs that puts them first in PATH: in the
# Chat of worfy's Assistant each command runs under the GitHub account of the Project whose folder it runs in.
# Run: bash harness/hooks/tests/gh-account-shims.test.sh; exit code 0 means everything passed.
#
# `gh`, `git` and `profile` are stubs in a temporary directory: no network, no real login, no registry. The stub of gh
# has one token per account, `gho_TESTSENTINEL_<account>`; both stubs write what GH_TOKEN they were given to a log of
# the test, which is the only place a token may be seen.
set -u
HARNESS="$(cd "$(dirname "$0")/../.." && pwd -P)"
HOOK="$HARNESS/hooks/gh-token-env.mjs"
SHIMS="${SHIMS_DIR:-$HARNESS/shims}"
MARK=gho_TESTSENTINEL
NODE="$(command -v node)"
pass=0 fail=0
ok()  { pass=$((pass + 1)); echo "ok   $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

# TP — the temporary directory as the shell spells it; T — as node does (C:/… in Git Bash on Windows).
T="$(mktemp -d)"; TP="$(cd "$T" && pwd -P)"; T="$(cd "$T" && { pwd -W 2>/dev/null || pwd -P; })"
trap 'rm -rf "$T"' EXIT
mkdir -p "$TP/bin" "$TP/shop/api" "$TP/blog" "$TP/plain" "$TP/unsigned" "$TP/broken" "$TP/odd"
LOG="$TP/ran.log"

# Both stubs log their name, GH_TOKEN and arguments and exit with $FAKE_EXIT.
cat >"$TP/bin/git" <<EOF
#!/usr/bin/env bash
printf '%s\n' "git token=\${GH_TOKEN-none}\${GIT_TERMINAL_PROMPT:+ askpass=\${GIT_ASKPASS-unset} prompt=\$GIT_TERMINAL_PROMPT} \$*" >>"$LOG"
exit "\${FAKE_EXIT:-0}"
EOF
cat >"$TP/bin/gh" <<EOF
#!/usr/bin/env bash
if [ "\${1:-}" = auth ] && [ "\${2:-}" = token ] && [ "\${3:-}" = -u ]; then
    [ -z "\${GH_TOKEN-}\${GITHUB_TOKEN-}" ] || { echo "asked with a token in the environment" >>"$LOG"; exit 1; }
    case "\$4" in shop-org | blog-org) echo "${MARK}_\$4"; exit 0 ;; esac
    echo "no oauth token found for github.com account \$4" >&2
    exit 1
fi
printf '%s\n' "gh token=\${GH_TOKEN-none} \$*" >>"$LOG"
exit "\${FAKE_EXIT:-0}"
EOF
# profile stub: the account by the folder after -C.
cat >"$TP/profile.mjs" <<'EOF'
const dir = process.argv[process.argv.indexOf("-C") + 1].replaceAll("\\", "/")
const answers = [["/shop", "shop-org"], ["/blog", '"blog-org"'], ["/unsigned", "nobody-here"], ["/odd", "x; touch pwned"], ["/broken", 1]]
const found = answers.find(([part]) => `${dir}/`.includes(`${part}/`))?.[1] ?? 3
if (typeof found === "number") process.exit(found)
console.log(found)
EOF
chmod +x "$TP/bin/gh" "$TP/bin/git"
export PATH="$SHIMS:$TP/bin:$PATH" CLAUDE_PROFILE_BIN="$T/profile.mjs"
unset GH_TOKEN GITHUB_TOKEN GIT_ASKPASS GIT_TERMINAL_PROMPT WORFY_SESSION_KIND
# Behind the shims must be the stubs, never a real program.
if [ "$(command -v gh)" != "$SHIMS/gh" ] || [ "$(PATH="${PATH#*:}" command -v gh)" != "$TP/bin/gh" ]; then
    echo "REFUSED: gh in PATH is not the shim over the stub: the test would reach a real gh" >&2
    exit 1
fi

# in_folder <folder> <command…>: runs it there; its exit code in $rc, what it printed in $T/out and $T/err, what the
# stubs logged in $ran.
in_folder() {
    local folder="$1"; shift
    : >"$LOG"
    (cd "$TP/$folder" && "$@") >"$TP/out" 2>"$TP/err"
    rc=$?
    ran="$(cat "$LOG")"
}
# expect <name> <exit code> <the log>: and no token on stdout or stderr.
expect() {
    [ "$rc" -eq "$2" ] && [ "$ran" = "$3" ] && ok "$1" || bad "$1: exit $rc, ran '$ran', stderr '$(head -c 200 "$TP/err")'"
    grep -qF "$MARK" "$TP/out" "$TP/err" && bad "$1: a token on stdout or stderr" || ok "$1: no token on stdout or stderr"
}

# 1. gh takes the account of the folder it runs in, a deeper folder too, and changes with it.
in_folder shop gh pr list --limit 3; expect "gh in one Project" 0 "gh token=${MARK}_shop-org pr list --limit 3"
in_folder shop/api gh api user; expect "gh in a folder of that Project" 0 "gh token=${MARK}_shop-org api user"
in_folder blog gh pr list; expect "gh in another Project, whose account is JSON-quoted" 0 "gh token=${MARK}_blog-org pr list"
in_folder plain bash -c 'cd ../shop && gh pr view 7'; expect "gh after cd in the same command" 0 "gh token=${MARK}_shop-org pr view 7"
in_folder shop gh pr comment 7 --body 'two  words; $(touch pwned) *'; expect "the arguments reach gh as they are" 0 "gh token=${MARK}_shop-org pr comment 7 --body two  words; \$(touch pwned) *"
for call in '-R acme/shop pr view 7' '--repo=acme/shop pr view 7'; do
    in_folder shop gh $call; expect "gh $call: the account of the Project" 0 "gh token=${MARK}_shop-org $call"
done
for call in --version --help -h; do
    in_folder unsigned gh $call; expect "gh $call: no account" 0 "gh token=none $call"
done
[ ! -e "$TP/shop/pwned" ] && ok "nothing in the arguments is run" || bad "an argument was run"
FAKE_EXIT=4 in_folder shop gh pr list; expect "the exit code of gh is kept" 4 "gh token=${MARK}_shop-org pr list"

# 2. The Project's account wins over a token of the user's environment, which does not decide what gh gives.
export GH_TOKEN=user-own GITHUB_TOKEN=user-other
in_folder shop gh pr list; expect "over a GH_TOKEN of the user" 0 "gh token=${MARK}_shop-org pr list"
in_folder plain gh pr list; expect "a folder of no Project keeps the user's GH_TOKEN" 0 "gh token=user-own pr list"
unset GH_TOKEN GITHUB_TOKEN

# 3. A folder of no Project: as without the shim. A profile that cannot be read: the same, and a line says so.
in_folder plain gh pr list; expect "a folder of no Project" 0 "gh token=none pr list"
[ ! -s "$TP/err" ] && ok "a folder of no Project: nothing on stderr" || bad "a folder of no Project: stderr '$(cat "$TP/err")'"
in_folder broken gh pr list; expect "a profile that cannot be read" 0 "gh token=none pr list"
grep -q 'could not be read' "$TP/err" && ok "a profile that cannot be read: said on stderr" || bad "a profile that cannot be read: silent"

# 4. The account is named and there is no token of it: the command does not run under another one.
for call in 'gh pr merge 7' 'gh -R acme/shop pr comment 7' 'gh --repo=acme/shop pr merge 7'; do
    in_folder unsigned $call; expect "no login of the account: $call" 1 ""
    grep -q 'nobody-here' "$TP/err" && grep -q 'gh auth login' "$TP/err" && ok "no login of the account: $call: stderr names it and what to do" || bad "no login of the account: '$(cat "$TP/err")'"
done
in_folder unsigned gh auth status; expect "gh auth goes through, to put the login right" 0 "gh token=none auth status"
# git has no password then and may not ask for one, also not with a token of the user's environment: what needs none works.
export GH_TOKEN=user-own
in_folder unsigned git push origin main; expect "no login of the account: git push" 0 "git token=none askpass= prompt=0 -c credential.helper= push origin main"
grep -q 'nobody-here' "$TP/err" && grep -q 'without a password' "$TP/err" && ok "no login of the account: git push: stderr says so" || bad "no login of the account: git push: '$(cat "$TP/err")'"
unset GH_TOKEN
in_folder unsigned git status; expect "git that stays on the machine goes on" 0 "git token=none status"
in_folder odd gh pr list; expect "a value that is not a login" 1 ""
[ ! -e "$TP/odd/pwned" ] && ok "a value that is not a login is not run" || bad "the account was run"

# 5. git: the account for what may go to the network, of the folder it is told to work in; the rest at once.
in_folder shop git push -u origin main; expect "git push" 0 "git token=${MARK}_shop-org push -u origin main"
in_folder plain git -C ../shop fetch; expect "git -C <relative>" 0 "git token=${MARK}_shop-org -C ../shop fetch"
in_folder shop git -C "$TP/blog" pull; expect "git -C <absolute>" 0 "git token=${MARK}_blog-org -C $TP/blog pull"
in_folder plain git -C "$TP" -C shop -c a.b=push fetch; expect "git -C twice, and -c" 0 "git token=${MARK}_shop-org -C $TP -C shop -c a.b=push fetch"
in_folder plain git --git-dir=../blog/.git fetch; expect "git --git-dir" 0 "git token=${MARK}_blog-org --git-dir=../blog/.git fetch"
in_folder shop git remote update; expect "git remote update" 0 "git token=${MARK}_shop-org remote update"
in_folder shop git send-all; expect "a command git does not list, an alias" 0 "git token=${MARK}_shop-org send-all"
in_folder shop git submodule update --init; expect "git submodule update" 0 "git token=${MARK}_shop-org submodule update --init"
for call in 'log --oneline' 'commit -m push' 'submodule status' fsck show-branch 'check-attr -a x' count-objects 'remote -v' '--version' '-c push.default=current status'; do
    in_folder shop git $call; expect "git $call: no account" 0 "git token=none $call"
done
in_folder plain git clone https://github.com/acme/shop; expect "git clone in a folder of no Project" 0 "git token=none clone https://github.com/acme/shop"

# The real git: the helpers of the configuration, gh's of github.com too, give nothing once the empty one stands before the command.
REAL_GIT="$(PATH="${PATH#*:}"; PATH="${PATH#*:}" command -v git)"
printf '[credential]\n\thelper = "!echo password=%s_helper #"\n[credential "https://github.com"]\n\thelper = "!echo password=%s_host #"\n' "$MARK" "$MARK" >"$TP/gitconfig"
fill() { printf 'protocol=https\nhost=github.com\nusername=x\n\n' | env GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1 GIT_ASKPASS= GIT_TERMINAL_PROMPT=0 "$REAL_GIT" "$@" credential fill 2>/dev/null; }
fill | grep -q "$MARK" && ok "the real git asks the helpers of the configuration" || bad "the real git: the test's helpers are not asked"
fill -c credential.helper= | grep -q "$MARK" && bad "the real git: a helper is asked past the empty one" || ok "the real git: the empty helper leaves none to ask"

# 6. Two copies of the shims in one PATH (worfy moved between two starts of the Session) end at the real program.
mkdir -p "$TP/other"
cp "$SHIMS/account.sh" "$SHIMS/gh" "$SHIMS/git" "$TP/other/"
in_folder shop env PATH="$TP/other:$PATH" gh pr list; expect "two copies of the shims: gh" 0 "gh token=${MARK}_shop-org pr list"
in_folder shop env PATH="$TP/other:$PATH" git push; expect "two copies of the shims: git" 0 "git token=${MARK}_shop-org push"

# 7. The hook: in the Chat one line, with the shims and no account, however often the Session starts.
ENVF="$T/env-file"
start_kind() { printf '{"cwd":"%s","hook_event_name":"SessionStart"}' "$T/shop" | CLAUDE_ENV_FILE="$ENVF" WORFY_SESSION_KIND="$1" "$NODE" "$2" >"$TP/out" 2>"$TP/err"; }
printf 'export BEFORE=1' >"$ENVF"
start_kind assistant-chat "$HOOK"; start_kind assistant-chat "$HOOK"
[ "$(grep -c shims "$ENVF")" = 1 ] && [ "$(head -n 1 "$ENVF")" = 'export BEFORE=1' ] && ! grep -q GH_TOKEN "$ENVF" && ! grep -qF "$MARK" "$ENVF" && [ ! -s "$TP/out" ] && [ ! -s "$TP/err" ] \
    && ok "hook, assistant-chat: one line that puts the shims into PATH" || bad "hook, assistant-chat: '$(cat "$ENVF")', stderr '$(cat "$TP/err")'"
got="$(PATH="${PATH#*:}" bash -c 'source "$1"; command -v gh; command -v git' _ "$ENVF" | tr '\n' ' ')"
[ "$got" = "$HARNESS/shims/gh $HARNESS/shims/git " ] && ok "hook, assistant-chat: sourced, gh and git are the shims" || bad "hook, assistant-chat: sourced gives '$got'"
# An install folder with a space and a quote, as a user's folder may have.
mkdir -p "$TP/it's a folder/hooks"
cp -R "$HARNESS/shims" "$TP/it's a folder/shims"
cp "$HOOK" "$HARNESS/hooks/hook-stdin.mjs" "$TP/it's a folder/hooks/"
: >"$ENVF"
start_kind assistant-chat "$T/it's a folder/hooks/gh-token-env.mjs"
got="$(PATH="${PATH#*:}" bash -c 'source "$1"; command -v gh' _ "$ENVF")"
# The same file: Git Bash may name the temporary folder in another way (/tmp or /d/a/_temp).
[ -n "$got" ] && [ "$got" -ef "$TP/it's a folder/shims/gh" ] && ok "hook, assistant-chat: a folder with a space and a quote" || bad "hook, a folder with a quote: '$got'"
for kind in '' assistant product; do
    : >"$ENVF"
    PATH="${PATH#*:}" start_kind "$kind" "$HOOK"
    grep -q shims "$ENVF" && bad "hook, kind '$kind': the shims in PATH" || ok "hook, kind '$kind': no shims"
done

echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ]
