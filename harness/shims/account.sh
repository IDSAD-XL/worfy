# Sourced by shims/gh and shims/git: the program behind the shim, and the GitHub account of a folder's Project.
#
# The Chat of worfy's Assistant works in the folders of many Projects from one shell, so one GH_TOKEN set at the start
# of its Session (hooks/gh-token-env.mjs) would be of the wrong account in all of them but one. That hook puts this folder
# first in PATH of the Chat instead, and each `gh` and `git` finds the account of the folder it runs in: bin/profile
# names it (`github.account`), `gh auth token -u <account>` gives its token. The token goes into the environment of that
# one program: never to stdout, to stderr, to a file or into the shell the Chat works in.
#
# A folder of no Project, or of a Project that names no account: the program runs as it would without the shim. An
# account gh gives no token of: gh does not run, as it would act as another person; one line on stderr says so, exit 1. git
# runs without any password (shims/git): what needs none works, and what needs one fails. The global gh account is never
# switched.
#
# What goes around the shims: a program that sets PATH anew (`bash -lc`), one called by its whole path, and what git starts
# itself (a hook, `git submodule foreach`): git puts its own folder first in PATH for them.
#
# POSIX sh (dash, bash 3.2 of macOS, Git Bash). For tests: CLAUDE_PROFILE_BIN replaces bin/profile.
# Tests: hooks/tests/gh-account-shims.test.sh.

# worfy_program <name> <folder of the shims>: sets `program` to the first <name> in PATH after the last entry of the
# shims. After, not beside: two copies of the shims in one PATH (worfy moved between two starts of a Session) then hand
# over to each other once and never in a circle.
worfy_program() {
    program=
    worfy_ifs=$IFS
    IFS=:
    set -f
    for entry in $PATH; do
        if [ "$entry" = "$2" ]; then
            program=
        elif [ -z "$program" ] && [ -f "$entry/$1" ] && [ -x "$entry/$1" ]; then
            program=$entry/$1
        fi
    done
    set +f
    IFS=$worfy_ifs
    [ -n "$program" ]
}

# worfy_no_token <account> <why>: worfy_why names both; answers 1.
worfy_no_token() {
    worfy_why="worfy: this folder belongs to a Project whose GitHub account is $1, and $2."
    return 1
}

worfy_refuse() {
    printf '%s\n' "$worfy_why The command was not run, as it would run under another account. The user puts it right with gh auth status and gh auth login; do not switch the global gh account." >&2
    exit 1
}

# worfy_use_account <folder> <gh>: exports GH_TOKEN of the account of the Project of <folder>, or leaves the environment
# as it is; <gh>: the real one, empty when there is none. Answers 1, with the reason in worfy_why, when gh gives no token.
worfy_use_account() {
    worfy_account=$(node "${CLAUDE_PROFILE_BIN:-$shims/../bin/profile}" -C "$1" --field github.account 2>/dev/null)
    case $? in
        0) ;;
        # No project here, or its profile has no such field.
        3 | 4) return 0 ;;
        *)
            printf '%s\n' "worfy: the profile of this folder could not be read, so the command runs under the account gh is signed in as." >&2
            return 0
            ;;
    esac
    # A JSON-quoted string is taken too, as hooks/gh-token-env.mjs does.
    worfy_account=${worfy_account#\"}
    worfy_account=${worfy_account%\"}
    case $worfy_account in
        '' | null) return 0 ;;
        -* | *- | *--* | *[!A-Za-z0-9-]*) worfy_no_token 'not a GitHub login' 'the profile names it in github.account'; return 1 ;;
    esac
    [ -n "$2" ] || { worfy_no_token "$worfy_account" 'gh is not installed'; return 1; }
    # gh prefers a token of its environment to the account asked.
    worfy_token=$(unset GH_TOKEN GITHUB_TOKEN; "$2" auth token -u "$worfy_account" 2>/dev/null) || worfy_token=
    [ -n "$worfy_token" ] || { worfy_no_token "$worfy_account" 'gh gives no token of it'; return 1; }
    GH_TOKEN=$worfy_token
    export GH_TOKEN
}
